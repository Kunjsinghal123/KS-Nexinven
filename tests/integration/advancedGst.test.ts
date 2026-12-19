import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'http';
import ExcelJS from 'exceljs';
import { createNexinvenApp } from '../../server';
import { disconnectDatabase } from '../../src/backend/config/db';
import { ITCRecord, Product, Purchase, Sale, Supplier, TaxRecord } from '../../src/backend/models';
import { computeFinancialStatements } from '../../src/backend/services/accountingService';

let server: http.Server;
let baseUrl = '';
let ownerToken = '';
let bizBToken = '';
let cashierToken = '';
let companyId = '';

async function api(path: string, options: RequestInit = {}, token = ownerToken) {
  const headers: Record<string, string> = {
    ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers as Record<string, string>),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { ...options, headers });
  const text = await res.text();
  let data: any = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, headers: res.headers };
}

beforeAll(async () => {
  const app = await createNexinvenApp({ ephemeralDb: true });
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  // Bootstrap Company A
  const boot = await api(
    '/api/auth/bootstrap',
    {
      method: 'POST',
      body: JSON.stringify({
        companyName: 'Apex Retail Traders',
        gstin: '27AABCA1234E1Z5',
        upiId: 'apex@okaxis',
        ownerName: 'Rohan Mehta',
        email: 'rohan@apexretail.in',
        password: 'ApexPassword123',
        seedSampleData: true,
      }),
    },
    ''
  );
  expect(boot.status).toBe(201);
  ownerToken = boot.data.token;
  companyId = boot.data.company._id;

  // Create Cashier to verify RBAC enforcement on Advanced GST routes
  await api('/api/auth/users', {
    method: 'POST',
    body: JSON.stringify({
      name: 'POS Counter',
      email: 'cashier@apexretail.in',
      password: 'CashierPassword123',
      roleName: 'POS_CASHIER',
    }),
  });
  const cashierLogin = await api(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ email: 'cashier@apexretail.in', password: 'CashierPassword123' }),
    },
    ''
  );
  cashierToken = cashierLogin.data.token;

  // Register Company B for strict tenant isolation checks
  const bizB = await api(
    '/api/auth/register-business',
    {
      method: 'POST',
      body: JSON.stringify({
        companyName: 'Metro Stationery House',
        gstin: '29AABCM9999K1Z2',
        ownerName: 'Sneha Rao',
        email: 'sneha@metrostationery.in',
        password: 'MetroPassword123',
        seedSampleData: false,
      }),
    },
    ''
  );
  expect(bizB.status).toBe(201);
  bizBToken = bizB.data.token;
}, 30000);

afterAll(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await disconnectDatabase();
});

describe('NEXINVEN Advanced GST Modules (A–F) End-to-End', () => {
  it('enforces RBAC on all Advanced GST endpoints (denies POS_CASHIER with 403)', async () => {
    const endpoints = [
      '/api/gst/advanced/overview',
      '/api/gst/itc',
      '/api/gst/gstr2b/workspace',
      '/api/gst/einvoice/workspace',
      '/api/gst/eway/workspace',
      '/api/gst/audit/workspace',
    ];
    for (const ep of endpoints) {
      const res = await api(ep, {}, cashierToken);
      expect(res.status).toBe(403);
    }
  });

  it('Module A: manages ITC records, duplicate prevention, rule evaluation, reversal, and re-availment', async () => {
    const prodRes = await api('/api/inventory/products?search=Maggi');
    const product = prodRes.data.products[0];
    const suppliersRes = await api('/api/contacts/suppliers');
    const supplier = suppliersRes.data.suppliers[0];

    // Create a purchase via existing endpoint -> must create unique ITCRecord automatically
    const purchaseRes = await api('/api/trade/purchases', {
      method: 'POST',
      body: JSON.stringify({
        supplierId: supplier._id,
        supplierBillNo: 'SUP-ADV-101',
        gstr2bStatus: 'MATCHED',
        items: [{ productId: product._id, qty: 20, unitCost: 100 }],
      }),
    });
    expect(purchaseRes.status).toBe(201);

    const itcRes = await api('/api/gst/itc');
    expect(itcRes.status).toBe(200);
    expect(itcRes.data.summary.eligibleItc).toBeGreaterThan(0);

    const targetItc = itcRes.data.records.find((r: any) => r.supplierBillNo === 'SUP-ADV-101');
    expect(targetItc).toBeTruthy();
    expect(targetItc.eligibilityStatus).toBe('ELIGIBLE');

    // Duplicate prevention: unique index per companyId + purchaseId
    const countForPurchase = await ITCRecord.countDocuments({
      companyId,
      purchaseId: purchaseRes.data.purchase._id,
    });
    expect(countForPurchase).toBe(1);

    // Reverse ITC
    const revRes = await api(`/api/gst/itc/${targetItc._id}/decision`, {
      method: 'POST',
      body: JSON.stringify({
        action: 'REVERSE_ITC',
        amount: targetItc.totalItc,
        reason: 'Rule 37 supplier payment hold test',
      }),
    });
    expect(revRes.status).toBe(200);
    expect(revRes.data.record.eligibilityStatus).toBe('REVERSED');

    // Re-avail ITC
    const reavailRes = await api(`/api/gst/itc/${targetItc._id}/decision`, {
      method: 'POST',
      body: JSON.stringify({
        action: 'REAVAIL_ITC',
        amount: targetItc.totalItc,
        reason: 'Supplier payment settled',
      }),
    });
    expect(reavailRes.status).toBe(200);
    expect(reavailRes.data.record.eligibilityStatus).toBe('REAVAILED');

    // Rule re-evaluation must NOT overwrite manual REAVAILED status
    const evalRes = await api('/api/gst/itc/evaluate-rules', {
      method: 'POST',
      body: JSON.stringify({
        requireGstr2bMatch: true,
        requireValidSupplierGstin: true,
        blockedHsnPrefixes: ['8703', '2402'],
      }),
    });
    expect(evalRes.status).toBe(200);

    const afterEval = await ITCRecord.findById(targetItc._id).lean();
    expect(afterEval?.eligibilityStatus).toBe('REAVAILED');

    // Export ITC Excel
    const exportRes = await fetch(`${baseUrl}/api/gst/itc/export?format=xlsx`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get('content-type')).toContain('spreadsheetml');
  });

  it('Module B: imports GSTR-2B JSON & XLSX, classifies matched/mismatched/missing/duplicate without auto-claiming ITC', async () => {
    const purchases = await Purchase.find({ companyId, returnStatus: { $ne: 'RETURNED' } }).lean();
    expect(purchases.length).toBeGreaterThanOrEqual(2);

    const first = purchases[0];
    const second = purchases[1];
    const period = new Date(first.date).toISOString().slice(0, 7);

    // Hold ITC on first purchase before 2B import to verify import does NOT auto-claim it!
    await ITCRecord.updateOne(
      { companyId, purchaseId: first._id },
      { $set: { eligibilityStatus: 'PENDING_REVIEW', reviewedAt: new Date() } }
    );

    const gstr2bPayload = {
      gstin: '27AABCA1234E1Z5',
      rtnprd: `${period.slice(5, 7)}${period.slice(0, 4)}`,
      docdata: {
        b2b: [
          {
            ctin: first.supplierGstin || '27AAACA8821B1Z2',
            trdnm: first.supplierName,
            inv: [
              {
                inum: first.supplierBillNo || first.billNumber,
                dt: '10-04-2026',
                typ: 'R',
                txval: Number(first.taxableTotal.toString()),
                cgst: Number(first.cgstTotal.toString()),
                sgst: Number(first.sgstTotal.toString()),
                igst: Number(first.igstTotal.toString()),
              },
            ],
          },
          {
            ctin: second.supplierGstin || '27AAACA8821B1Z2',
            trdnm: second.supplierName,
            inv: [
              // Intentional taxable value mismatch & duplicate
              {
                inum: second.supplierBillNo || second.billNumber,
                dt: '11-04-2026',
                typ: 'R',
                txval: Number(second.taxableTotal.toString()) + 500,
                cgst: Number(second.cgstTotal.toString()),
                sgst: Number(second.sgstTotal.toString()),
                igst: Number(second.igstTotal.toString()),
              },
              {
                inum: second.supplierBillNo || second.billNumber,
                dt: '11-04-2026',
                typ: 'R',
                txval: Number(second.taxableTotal.toString()) + 500,
                cgst: Number(second.cgstTotal.toString()),
                sgst: Number(second.sgstTotal.toString()),
                igst: Number(second.igstTotal.toString()),
              },
            ],
          },
          {
            ctin: '27AABCU9603R1ZM',
            trdnm: 'Portal Only Supplier',
            inv: [{ inum: 'PORTAL-ONLY-99', dt: '12-04-2026', typ: 'R', txval: 2000, cgst: 180, sgst: 180, igst: 0 }],
          },
        ],
      },
    };

    const jsonRes = await api('/api/gst/gstr2b/import', {
      method: 'POST',
      body: JSON.stringify({
        period,
        filename: 'gstr2b-portal.json',
        toleranceAmount: 1,
        jsonPayload: gstr2bPayload,
      }),
    });
    expect(jsonRes.status).toBe(201);
    expect(jsonRes.data.reconciliation.matchedCount).toBeGreaterThanOrEqual(1);
    expect(jsonRes.data.reconciliation.missingInBooksCount).toBeGreaterThanOrEqual(1);
    expect(jsonRes.data.reconciliation.duplicateCount).toBeGreaterThanOrEqual(1);

    // Ensure GSTR-2B import NEVER auto-claimed PENDING_REVIEW ITC!
    const itcAfterImport = await ITCRecord.findOne({ companyId, purchaseId: first._id }).lean();
    expect(itcAfterImport?.eligibilityStatus).toBe('PENDING_REVIEW');

    // Internal NEXINVEN review action
    const portalOnlyItem = jsonRes.data.items.find((i: any) => i.invoiceNo2b === 'PORTAL-ONLY-99');
    expect(portalOnlyItem).toBeTruthy();
    const revItem = await api(`/api/gst/gstr2b/items/${portalOnlyItem._id}/review`, {
      method: 'POST',
      body: JSON.stringify({ reviewStatus: 'REJECTED', reviewNote: 'Invoice not received in store' }),
    });
    expect(revItem.status).toBe(200);
    expect(revItem.data.item.reviewStatus).toBe('REJECTED');

    // Also verify XLSX multipart upload parsing
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('GSTR2B');
    ws.addRow(['Supplier GSTIN', 'Supplier Name', 'Invoice Number', 'Taxable Value', 'CGST', 'SGST', 'IGST']);
    ws.addRow([
      first.supplierGstin || '27AAACA8821B1Z2',
      first.supplierName,
      first.supplierBillNo || first.billNumber,
      Number(first.taxableTotal.toString()),
      Number(first.cgstTotal.toString()),
      Number(first.sgstTotal.toString()),
      Number(first.igstTotal.toString()),
    ]);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());
    const form = new FormData();
    form.append('period', period);
    form.append(
      'file',
      new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      'gstr2b.xlsx'
    );
    const xlsxRes = await api('/api/gst/gstr2b/import', { method: 'POST', body: form });
    expect(xlsxRes.status).toBe(201);
    expect(xlsxRes.data.reconciliation.totalPortalInvoices).toBe(1);
  });

  it('Module C: prepares E-Invoice, respects B2C exemptions, rejects unconfigured IRP without fake IRN, imports real JSON & cancels', async () => {
    const prodRes = await api('/api/inventory/products?search=Maggi');
    const product = prodRes.data.products[0];

    // Create B2B Customer & Sale
    const custRes = await api('/api/contacts/customers', {
      method: 'POST',
      body: JSON.stringify({
        name: 'B2B Corporate Client',
        phone: '9820012345',
        gstin: '27AABCU9603R1ZM',
        stateCode: '27',
      }),
    });
    expect(custRes.status).toBe(201);

    // Enable E-Invoice applicability
    await api('/api/gst/einvoice/config', {
      method: 'PUT',
      body: JSON.stringify({ annualTurnoverCr: 12, eInvoiceApplicable: true }),
    });

    const b2bSaleRes = await api('/api/trade/sales', {
      method: 'POST',
      body: JSON.stringify({
        documentType: 'TAX_INVOICE',
        customerId: custRes.data.customer._id,
        items: [{ productId: product._id, qty: 10 }],
        payments: [{ mode: 'BANK_TRANSFER', amount: 140 }],
      }),
    });
    expect(b2bSaleRes.status).toBe(201);
    const b2bSaleId = b2bSaleRes.data.sale._id;

    // Prepare E-Invoice payload
    const prepRes = await api('/api/gst/einvoice/prepare', {
      method: 'POST',
      body: JSON.stringify({ saleId: b2bSaleId }),
    });
    expect(prepRes.status).toBe(201);
    expect(prepRes.data.record.status).toBe('PREPARED');
    expect(prepRes.data.record.eligibilityStatus).toBe('ELIGIBLE');
    expect(prepRes.data.record.irn).toBe(''); // Never generate fake IRN

    // Submit to unconfigured IRP must fail explicitly with 422 and NO fake IRN
    const submitRes = await api(`/api/gst/einvoice/${prepRes.data.record._id}/submit`, {
      method: 'POST',
    });
    expect(submitRes.status).toBe(422);
    expect(submitRes.data.error).toContain('Cannot simulate or fabricate IRN');

    // Create B2C sale -> preparing must mark EXEMPT_B2C
    const b2cSaleRes = await api('/api/trade/sales', {
      method: 'POST',
      body: JSON.stringify({
        documentType: 'POS_BILL',
        items: [{ productId: product._id, qty: 2 }],
        payments: [{ mode: 'CASH', amount: 28 }],
      }),
    });
    const b2cPrep = await api('/api/gst/einvoice/prepare', {
      method: 'POST',
      body: JSON.stringify({ saleId: b2cSaleRes.data.sale._id }),
    });
    expect(b2cPrep.data.record.eligibilityStatus).toBe('EXEMPT_B2C');

    // Import official IRP JSON with genuine IRN & SignedQRCode
    const officialIrn = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
    const importRes = await api('/api/gst/einvoice/import-json', {
      method: 'POST',
      body: JSON.stringify({
        saleId: b2bSaleId,
        jsonContent: JSON.stringify({
          Irn: officialIrn,
          AckNo: '112604000999',
          AckDt: '2026-04-14T10:00:00.000Z',
          SignedQRCode: `eyJhbGciOiJSUzI1NiJ9.${officialIrn}`,
        }),
      }),
    });
    expect(importRes.status).toBe(201);
    expect(importRes.data.record.status).toBe('GENERATED');
    expect(importRes.data.record.irn).toBe(officialIrn);

    // PDF download works
    const pdfRes = await fetch(`${baseUrl}/api/gst/einvoice/${importRes.data.record._id}/download?format=pdf`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toContain('application/pdf');

    // Cancel E-Invoice
    const cancelRes = await api(`/api/gst/einvoice/${importRes.data.record._id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Test order cancelled' }),
    });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.data.record.status).toBe('CANCELLED');
  });

  it('Module D: prepares E-Way Bill, validates vehicle/PIN, rejects unconfigured API without fake EWB, records portal EWB & expires/cancels', async () => {
    const sales = await Sale.find({ companyId, status: 'COMPLETED' }).lean();
    const sale = sales[0];

    const prepRes = await api('/api/gst/eway/prepare', {
      method: 'POST',
      body: JSON.stringify({
        transactionType: 'SALE',
        transactionId: String(sale._id),
        transportMode: 'ROAD',
        vehicleNumber: 'MH01AB1234',
        vehicleType: 'REGULAR',
        transporterName: 'SafeExpress Logistics',
        dispatchAddress: 'Andheri East Warehouse, Mumbai',
        dispatchPincode: '400069',
        dispatchStateCode: '27',
        deliveryAddress: 'Vashi Sector 17, Navi Mumbai',
        deliveryPincode: '400703',
        deliveryStateCode: '27',
        distanceKm: 42,
      }),
    });
    expect(prepRes.status).toBe(201);
    expect(prepRes.data.record.status).toBe('PREPARED');
    expect(prepRes.data.record.ewbNumber).toBe('');

    // GSP API submission without credentials must fail cleanly without fake EWB #
    const apiSubmit = await api(`/api/gst/eway/${prepRes.data.record._id}/submit`, {
      method: 'POST',
      body: JSON.stringify({ mode: 'SUBMIT_API' }),
    });
    expect(apiSubmit.status).toBe(422);

    // Record genuine 12-digit portal EWB # with expiry within 12 hours -> must show up in expiringAlerts
    const in12h = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
    const recRes = await api(`/api/gst/eway/${prepRes.data.record._id}/submit`, {
      method: 'POST',
      body: JSON.stringify({
        mode: 'RECORD_PORTAL_EWB',
        ewbNumber: '181000000777',
        validUpto: in12h,
      }),
    });
    expect(recRes.status).toBe(200);
    expect(recRes.data.record.status).toBe('GENERATED');
    expect(recRes.data.record.ewbNumber).toBe('181000000777');

    const wsRes = await api('/api/gst/eway/workspace');
    expect(wsRes.status).toBe(200);
    expect(wsRes.data.expiringAlerts.some((a: any) => a.ewbNumber === '181000000777')).toBe(true);

    // Cancel E-Way Bill
    const cancelRes = await api(`/api/gst/eway/${prepRes.data.record._id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Vehicle reassigned' }),
    });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.data.record.status).toBe('CANCELLED');
  });

  it('Module E & F: runs GST Pre-Filing Audit, detects bad GSTIN without mutating invoices, resolves issues, records GST payment & preserves tenant isolation', async () => {
    const prodRes = await api('/api/inventory/products?search=Tata');
    const product = prodRes.data.products[0];
    const saleCountBefore = await Sale.countDocuments({ companyId });

    // Create a supplier with malformed GSTIN so Audit catches CRITICAL GSTIN_VALIDATION
    await Supplier.create({
      companyId,
      name: 'Invalid GSTIN Vendor',
      gstin: '27BADGSTIN',
      stateCode: '27',
    });

    const period = new Date().toISOString().slice(0, 7);
    const auditRes = await api('/api/gst/audit/run', {
      method: 'POST',
      body: JSON.stringify({ period, returnScope: 'ALL' }),
    });
    expect(auditRes.status).toBe(201);
    expect(auditRes.data.activeReport.criticalCount).toBeGreaterThanOrEqual(1);
    const badGstinIssue = auditRes.data.issues.find(
      (i: any) => i.category === 'GSTIN_VALIDATION' && i.severity === 'CRITICAL'
    );
    expect(badGstinIssue).toBeTruthy();

    // Ensure audit never mutated sales count or invoices
    const saleCountAfter = await Sale.countDocuments({ companyId });
    expect(saleCountAfter).toBe(saleCountBefore);

    // Resolve issue
    const resolveRes = await api(`/api/gst/audit/issues/${badGstinIssue._id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ status: 'RESOLVED', resolutionNote: 'Requested corrected GSTIN certificate' }),
    });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.data.issue.status).toBe('RESOLVED');

    // Module F: Record GST Challan Payment and verify balanced accounting + overview
    const payRes = await api('/api/gst/payments', {
      method: 'POST',
      body: JSON.stringify({
        period,
        challanNumber: 'CPIN-2026-0001',
        paymentMode: 'BANK_TRANSFER',
        cgstAmount: 100,
        sgstAmount: 100,
        igstAmount: 0,
        notes: 'Monthly GSTR-3B tax payment',
      }),
    });
    expect(payRes.status).toBe(201);
    expect(payRes.data.record.taxType).toBe('GST_PAYMENT');

    const statements = await computeFinancialStatements(companyId);
    expect(statements.trialTotals.isBalanced).toBe(true);
    expect(statements.balanceSheet.isBalanced).toBe(true);

    const overviewRes = await api('/api/gst/advanced/overview');
    expect(overviewRes.status).toBe(200);
    expect(overviewRes.data.inputOutputSummary.paidGstTotal).toBe(200);
    expect(overviewRes.data.upcomingDueDates).toHaveLength(4);
    expect(overviewRes.data.activityHistory.length).toBeGreaterThan(0);

    // Tenant Isolation: Business B must see ZERO of Business A's ITC/2B/E-Invoice/E-Way/Audit data
    const [bItc, b2b, bEinv, bEwb, bAudit] = await Promise.all([
      api('/api/gst/itc', {}, bizBToken),
      api('/api/gst/gstr2b/workspace', {}, bizBToken),
      api('/api/gst/einvoice/workspace', {}, bizBToken),
      api('/api/gst/eway/workspace', {}, bizBToken),
      api('/api/gst/audit/workspace', {}, bizBToken),
    ]);
    expect(bItc.data.records).toHaveLength(0);
    expect(b2b.data.reconciliations).toHaveLength(0);
    expect(bEinv.data.records).toHaveLength(0);
    expect(bEwb.data.records).toHaveLength(0);
    expect(bAudit.data.reports).toHaveLength(0);
    expect(product).toBeTruthy();
  });
});
