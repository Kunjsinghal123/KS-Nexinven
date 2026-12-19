import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'http';
import { createNexinvenApp } from '../../server';
import { disconnectDatabase } from '../../src/backend/config/db';
import { Account, Contact, Product, Purchase, Sale } from '../../src/backend/models';
import { computeFinancialStatements } from '../../src/backend/services/accountingService';
import { startMigrationWorker, stopMigrationWorker } from '../../src/backend/services/migrationService';

let server: http.Server;
let baseUrl = '';
let ownerToken = '';
let cashierToken = '';
let companyId = '';

async function api(path: string, options: RequestInit = {}, token = ownerToken) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

beforeAll(async () => {
  const app = await createNexinvenApp({ ephemeralDb: true });
  startMigrationWorker();
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
}, 30000);

afterAll(async () => {
  stopMigrationWorker();
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await disconnectDatabase();
});

describe('NEXINVEN End-to-End ERP & Accounting Suite', () => {
  it('registers initial business owner with sample data and rejects duplicate emails with 409', async () => {
    const status1 = await api('/api/auth/status', {}, '');
    expect(status1.data.needsBootstrap).toBe(true);
    expect(status1.data.allowSelfSignup).toBe(true);

    const boot = await api(
      '/api/auth/bootstrap',
      {
        method: 'POST',
        body: JSON.stringify({
          companyName: 'Test Retail Mart',
          gstin: '27AABCT1234E1Z5',
          upiId: 'testmart@okaxis',
          ownerName: 'Aarav Sharma',
          email: 'owner@testmart.in',
          password: 'SecurePassword123',
          seedSampleData: true,
        }),
      },
      ''
    );

    expect(boot.status).toBe(201);
    expect(boot.data.token).toBeTruthy();
    ownerToken = boot.data.token;
    companyId = boot.data.company._id;

    // Duplicate email registration must fail with 409 Conflict
    const dup = await api(
      '/api/auth/register-business',
      {
        method: 'POST',
        body: JSON.stringify({
          companyName: 'Another Store',
          ownerName: 'Duplicate User',
          email: 'owner@testmart.in',
          password: 'Password123',
        }),
      },
      ''
    );
    expect(dup.status).toBe(409);
  });

  it('maintains balanced double-entry Trial Balance & Balance Sheet across seeded operations', async () => {
    const res = await api('/api/finance/statements');
    expect(res.status).toBe(200);
    expect(res.data.trialTotals.isBalanced).toBe(true);
    expect(res.data.trialTotals.totalDebit).toBe(res.data.trialTotals.totalCredit);
    expect(res.data.balanceSheet.isBalanced).toBe(true);
  });

  it('processes POS checkout with split payment, FEFO stock deduction, and balanced accounting', async () => {
    const prodRes = await api('/api/inventory/products?search=Maggi');
    const maggi = prodRes.data.products[0];
    expect(maggi).toBeTruthy();
    const initialStock = maggi.totalStockQty;

    const saleRes = await api('/api/trade/sales', {
      method: 'POST',
      body: JSON.stringify({
        documentType: 'POS_BILL',
        items: [{ productId: maggi._id, qty: 3 }],
        payments: [
          { mode: 'CASH', amount: 20 },
          { mode: 'UPI', amount: 22 },
        ],
      }),
    });

    expect(saleRes.status).toBe(201);
    expect(saleRes.data.sale.grandTotal).toBe(42);
    expect(saleRes.data.upiQrDataUrl).toContain('data:image/png;base64');

    const updatedProd = await Product.findById(maggi._id).lean();
    expect(updatedProd?.totalStockQty).toBe(initialStock - 3);

    const statements = await computeFinancialStatements(companyId);
    expect(statements.trialTotals.isBalanced).toBe(true);
  });

  it('rolls back entire transaction when stock is insufficient (no partial sale or journal)', async () => {
    const prodRes = await api('/api/inventory/products?search=Tata');
    const salt = prodRes.data.products[0];
    const salesBefore = await Sale.countDocuments({ companyId });

    const failedSale = await api('/api/trade/sales', {
      method: 'POST',
      body: JSON.stringify({
        documentType: 'POS_BILL',
        items: [{ productId: salt._id, qty: 999999 }],
        payments: [{ mode: 'CASH', amount: 100 }],
      }),
    });

    expect(failedSale.status).toBe(400);
    expect(failedSale.data.error).toContain('Insufficient stock');

    const salesAfter = await Sale.countDocuments({ companyId });
    expect(salesAfter).toBe(salesBefore);
  });

  it('enforces RBAC permissions and Private Contact Book isolation for POS Cashier', async () => {
    const createCashier = await api('/api/auth/users', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Counter Cashier',
        email: 'cashier@testmart.in',
        password: 'CashierPass123',
        roleName: 'POS_CASHIER',
      }),
    });
    expect(createCashier.status).toBe(201);

    const loginRes = await api(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email: 'cashier@testmart.in', password: 'CashierPass123' }),
      },
      ''
    );
    expect(loginRes.status).toBe(200);
    cashierToken = loginRes.data.token;

    // Cashier cannot access accounting statements or admin users
    const forbiddenFinance = await api('/api/finance/statements', {}, cashierToken);
    expect(forbiddenFinance.status).toBe(403);

    // Cashier cannot see private owner contacts
    const contactsRes = await api('/api/contacts/book', {}, cashierToken);
    expect(contactsRes.status).toBe(200);
    expect(contactsRes.data.canAccessPrivate).toBe(false);
    expect(contactsRes.data.contacts.some((c: { isPrivate: boolean }) => c.isPrivate)).toBe(false);

    // Cashier cannot create a private contact
    const createPrivate = await api(
      '/api/contacts/book',
      {
        method: 'POST',
        body: JSON.stringify({ name: 'Secret', isPrivate: true }),
      },
      cashierToken
    );
    expect(createPrivate.status).toBe(403);
  });

  it('handles GSTR-2B reconciliation actions and TallyPrime XML export/import with duplicate detection', async () => {
    const gstRes = await api('/api/gst/summary');
    expect(gstRes.status).toBe(200);
    expect(gstRes.data.gstr2b.mismatchedInvoices.length).toBeGreaterThan(0);

    const firstMismatchId = gstRes.data.gstr2b.mismatchedInvoices[0]._id;
    const actionRes = await api(`/api/gst/gstr2b/${firstMismatchId}/action`, {
      method: 'POST',
      body: JSON.stringify({ action: 'ACCEPT' }),
    });
    expect(actionRes.status).toBe(200);

    const purchaseDoc = await Purchase.findById(firstMismatchId).lean();
    expect(purchaseDoc?.gstr2bStatus).toBe('ACCEPTED');

    const tallyExport = await api('/api/gst/tally/export-xml', {
      method: 'POST',
      body: JSON.stringify({
        financialYear: '2026-27',
        includeVouchers: true,
        includeGstMasters: true,
        includeStockItems: true,
      }),
    });
    expect(tallyExport.status).toBe(200);
    expect(tallyExport.data.xml).toContain('<ENVELOPE>');
    expect(tallyExport.data.recordsCount).toBeGreaterThan(5);

    const tallyImport = await api('/api/gst/tally/import-xml', {
      method: 'POST',
      body: JSON.stringify({
        xmlContent: tallyExport.data.xml,
        financialYear: '2026-27',
      }),
    });
    expect(tallyImport.status).toBe(200);
    expect(tallyImport.data.duplicatesSkipped).toBeGreaterThan(0);
  });

  it('imports products via Data Migration engine and supports full rollback', async () => {
    const beforeCount = await Product.countDocuments({ companyId });
    const rows = [
      { ItemName: 'Imported Basmati Rice 5kg', ItemSku: 'MIG-RICE-5KG', Rate: 450 },
      { ItemName: 'Imported Gel Pen Pack', ItemSku: 'MIG-PEN-10', Rate: 120 },
    ];
    const form = new FormData();
    form.append(
      'file',
      new Blob([JSON.stringify(rows)], { type: 'application/json' }),
      'import-batch.json'
    );

    const previewHttp = await fetch(`${baseUrl}/api/admin/migration/preview`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
      body: form,
    });
    const preview = await previewHttp.json();
    expect(previewHttp.status).toBe(200);
    expect(preview.totalRows).toBe(2);

    const execRes = await api('/api/admin/migration/execute', {
      method: 'POST',
      body: JSON.stringify({
        uploadId: preview.uploadId,
        filename: preview.filename,
        format: preview.format,
        targetModule: 'PRODUCTS',
        mapping: { name: 'ItemName', sku: 'ItemSku', sellingPrice: 'Rate' },
        totalRows: preview.totalRows,
      }),
    });
    expect(execRes.status).toBe(202);

    // Wait briefly for the background worker to complete the queued job
    let finishedJob: any = null;
    for (let i = 0; i < 30; i++) {
      const jobsRes = await api('/api/admin/migration/jobs');
      finishedJob = (jobsRes.data.jobs || []).find((j: any) => j._id === execRes.data.job._id);
      if (finishedJob && !['QUEUED', 'RUNNING'].includes(finishedJob.status)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(finishedJob?.status).toBe('COMPLETED');
    expect(finishedJob?.importedCount).toBe(2);

    const afterImport = await Product.countDocuments({ companyId });
    expect(afterImport).toBe(beforeCount + 2);

    const rollbackRes = await api(`/api/admin/migration/jobs/${execRes.data.job._id}/rollback`, {
      method: 'POST',
    });
    expect(rollbackRes.status).toBe(200);
    expect(rollbackRes.data.job.status).toBe('ROLLED_BACK');

    const afterRollback = await Product.countDocuments({ companyId });
    expect(afterRollback).toBe(beforeCount);
  });

  it('blocks NoSQL operator injection attempts on login and API payloads', async () => {
    const inj = await api(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email: { $gt: '' }, password: { $ne: '' } }),
      },
      ''
    );
    expect(inj.status).toBe(400);
    const totalAcc = await Account.countDocuments({ companyId });
    expect(totalAcc).toBeGreaterThan(10);
    const totalContacts = await Contact.countDocuments({ companyId });
    expect(totalContacts).toBeGreaterThan(0);
  });

  it('supports independent marketplace business accounts with strict tenant isolation', async () => {
    const bizB = await api(
      '/api/auth/register-business',
      {
        method: 'POST',
        body: JSON.stringify({
          companyName: 'Patel Footwear Studio',
          gstin: '24AABCP9912K1Z3',
          upiId: 'patelfootwear@okicici',
          ownerName: 'Kiran Patel',
          email: 'kiran@patelfootwear.in',
          password: 'PatelPassword123',
          seedSampleData: false,
        }),
      },
      ''
    );

    expect(bizB.status).toBe(201);
    expect(bizB.data.company._id).not.toBe(companyId);
    expect(bizB.data.company.stateCode).toBe('24');

    const bizBToken = bizB.data.token;

    // Business B must see zero products, sales, or contacts from Business A
    const [bProducts, bSales, bContacts, bStatements] = await Promise.all([
      api('/api/inventory/products', {}, bizBToken),
      api('/api/trade/sales', {}, bizBToken),
      api('/api/contacts/book', {}, bizBToken),
      api('/api/finance/statements', {}, bizBToken),
    ]);

    expect(bProducts.status).toBe(200);
    expect(bProducts.data.products).toHaveLength(0);
    expect(bSales.data.sales).toHaveLength(0);
    expect(bContacts.data.contacts).toHaveLength(0);
    expect(bStatements.data.trialTotals.isBalanced).toBe(true);
    expect(bStatements.data.trialTotals.totalDebit).toBe(0);
  });
});
