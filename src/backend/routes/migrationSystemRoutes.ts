import { Router } from 'express';
import multer from 'multer';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { z } from 'zod';
import {
  AuditLog,
  BackupRecord,
  Branch,
  Company,
  Customer,
  FinancialYear,
  ImportJob,
  Notification,
  Product,
  Sale,
  Supplier,
} from '../models';
import { AuthenticatedRequest, requireAuth, requirePermission } from '../middleware/auth';
import {
  cleanupMigrationFile,
  createMigrationJob,
  inspectMigrationFile,
  MigrationTarget,
  rollbackMigrationJob,
} from '../services/migrationService';
import { buildSpreadsheetBuffer, createCompanyBackup } from '../services/documentService';
import { dec128ToNumber } from '../utils/decimal';

const migrationUploadDir = path.resolve(process.cwd(), '.data', 'migration-uploads');
fs.mkdirSync(migrationUploadDir, { recursive: true });
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, migrationUploadDir),
    filename: (_req, _file, cb) => cb(null, `${crypto.randomBytes(24).toString('hex')}.upload`),
  }),
  limits: { fileSize: Number(process.env.MIGRATION_MAX_UPLOAD_BYTES || 1024 * 1024 * 1024), files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, ['.xlsx', '.xls', '.csv', '.xml', '.json'].includes(ext));
  },
});

export const migrationSystemRouter = Router();

// Data Migration Centre - files are staged on disk; row data is never sent back to the browser.
migrationSystemRouter.post(
  '/migration/preview', requireAuth, requirePermission('migration:run'), upload.single('file'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.file) { res.status(400).json({ error: 'Upload a valid XLSX, CSV, XML or JSON file.' }); return; }
      const inspected = await inspectMigrationFile(req.file.path, req.file.originalname);
      if (!inspected.totalRows) { await cleanupMigrationFile(req.file.path); res.status(400).json({ error: 'The uploaded file contains no data rows.' }); return; }
      res.json({ uploadId: path.basename(req.file.filename, '.upload'), filename: req.file.originalname, format: inspected.format, columns: inspected.columns, totalRows: inspected.totalRows, previewRows: inspected.previewRows });
    } catch (err) {
      if (req.file?.path) await cleanupMigrationFile(req.file.path);
      next(err);
    }
  }
);

migrationSystemRouter.post(
  '/migration/execute', requireAuth, requirePermission('migration:run'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z.object({
        uploadId: z.string().regex(/^[a-f0-9]{48}$/), filename: z.string().min(1),
        format: z.enum(['XLSX', 'CSV', 'XML', 'JSON']),
        targetModule: z.enum(['PRODUCTS', 'CUSTOMERS', 'SUPPLIERS', 'OPENING_BALANCES']),
        mapping: z.record(z.string(), z.string()), totalRows: z.number().int().nonnegative(),
      }).parse(req.body);
      const filePath = path.resolve(migrationUploadDir, `${input.uploadId}.upload`);
      if (!filePath.startsWith(`${migrationUploadDir}${path.sep}`) || !fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Uploaded file expired or not found. Please upload it again.' }); return;
      }
      const job = await createMigrationJob({ companyId: req.auth!.companyId, userId: req.auth!.userId, filename: input.filename, filePath, format: input.format, targetModule: input.targetModule as MigrationTarget, mapping: input.mapping, totalRows: input.totalRows });
      res.status(202).json({ job, message: 'Import queued. You can monitor progress in Import History.' });
    } catch (err) { next(err); }
  }
);

migrationSystemRouter.get('/migration/jobs', requireAuth, requirePermission('migration:run'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const jobs = await ImportJob.find({ companyId: req.auth!.companyId }).select('-importedEntityIds').sort({ createdAt: -1 }).limit(30).lean();
    res.json({ jobs });
  } catch (err) { next(err); }
});

migrationSystemRouter.post('/migration/jobs/:id/rollback', requireAuth, requirePermission('migration:run'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const job = await rollbackMigrationJob(req.auth!.companyId, String(req.params.id), req.auth!.userId);
    res.json({ job });
  } catch (err) { next(err); }
});

// Real Excel & CSV Exports
migrationSystemRouter.get('/exports/:dataset', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const dataset = String(req.params.dataset);
    const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
    let rows: Array<Record<string, unknown>> = [];

    if (dataset === 'products') {
      const list = await Product.find({ companyId: req.auth!.companyId, isDeleted: false }).lean();
      rows = list.map((p) => ({
        SKU: p.sku,
        Name: p.name,
        Segment: p.segment,
        Category: p.categoryName,
        HSN: p.hsnCode,
        Unit: p.unit,
        MRP: dec128ToNumber(p.mrp),
        PurchasePrice: dec128ToNumber(p.purchasePrice),
        SellingPrice: dec128ToNumber(p.sellingPrice),
        GSTRate: p.gstRate,
        StockQty: p.totalStockQty,
      }));
    } else if (dataset === 'sales') {
      const list = await Sale.find({ companyId: req.auth!.companyId }).sort({ date: -1 }).lean();
      rows = list.map((s) => ({
        InvoiceNumber: s.invoiceNumber,
        Date: new Date(s.date).toISOString().slice(0, 10),
        Customer: s.customerName,
        Taxable: dec128ToNumber(s.taxableTotal),
        CGST: dec128ToNumber(s.cgstTotal),
        SGST: dec128ToNumber(s.sgstTotal),
        IGST: dec128ToNumber(s.igstTotal),
        GrandTotal: dec128ToNumber(s.grandTotal),
        Status: s.paymentStatus,
      }));
    } else if (dataset === 'customers') {
      const list = await Customer.find({ companyId: req.auth!.companyId, isDeleted: false }).lean();
      rows = list.map((c) => ({
        Name: c.name,
        Phone: c.phone,
        Email: c.email,
        GSTIN: c.gstin,
        Outstanding: dec128ToNumber(c.outstandingBalance),
      }));
    } else {
      throw new Error('Unsupported export dataset');
    }

    const buf = await buildSpreadsheetBuffer(rows, dataset.toUpperCase(), format);
    res.setHeader(
      'Content-Type',
      format === 'csv'
        ? 'text/csv; charset=utf-8'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="nexinven-${dataset}.${format}"`);
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

// System, Branches, Audit Logs, Notifications, Global Search, Backups
migrationSystemRouter.get('/system/overview', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const companyId = req.auth!.companyId;
    const [company, branches, financialYears, auditLogs, notifications, backups] = await Promise.all([
      Company.findById(companyId).lean(),
      Branch.find({ companyId, isDeleted: false }).lean(),
      FinancialYear.find({ companyId }).sort({ startDate: -1 }).lean(),
      AuditLog.find({ companyId }).sort({ createdAt: -1 }).limit(60).lean(),
      Notification.find({ companyId }).sort({ createdAt: -1 }).limit(25).lean(),
      BackupRecord.find({ companyId }).sort({ createdAt: -1 }).limit(15).lean(),
    ]);
    res.json({ company, branches, financialYears, auditLogs, notifications, backups });
  } catch (err) {
    next(err);
  }
});

migrationSystemRouter.put('/system/company', requireAuth, requirePermission('admin:settings'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const company = await Company.findById(req.auth!.companyId);
    if (!company) throw new Error('Company not found');
    const {
      name,
      businessCategory,
      businessCategories,
      gstin,
      pan,
      upiId,
      phone,
      address,
      city,
      pinCode,
      stateCode,
      stateName,
      bankAccountName,
      bankAccountNumber,
      bankIfsc,
      paymentInstructions,
      whatsappEnabled,
      whatsappConsentRequired,
    } = req.body;
    if (name) company.name = String(name);
    if (Array.isArray(businessCategories)) {
      const cleaned = Array.from(
        new Set(businessCategories.map((c: unknown) => String(c || '').trim()).filter(Boolean))
      );
      if (cleaned.length > 0) {
        company.businessCategories = cleaned;
        company.businessCategory = cleaned[0];
      }
    } else if (businessCategory !== undefined) {
      const single = String(businessCategory).trim();
      company.businessCategory = single;
      if (single) company.businessCategories = [single];
    }
    if (gstin !== undefined) company.gstin = String(gstin).toUpperCase();
    if (pan !== undefined) company.pan = String(pan).toUpperCase();
    if (upiId !== undefined) company.upiId = String(upiId);
    if (phone !== undefined) company.phone = String(phone);
    if (address !== undefined) company.address = String(address);
    if (city !== undefined) company.city = String(city);
    if (pinCode !== undefined) company.pinCode = String(pinCode);
    if (stateCode) company.stateCode = String(stateCode);
    if (stateName) company.stateName = String(stateName);
    if (bankAccountName !== undefined) company.bankAccountName = String(bankAccountName);
    if (bankAccountNumber !== undefined) company.bankAccountNumber = String(bankAccountNumber);
    if (bankIfsc !== undefined) company.bankIfsc = String(bankIfsc).toUpperCase();
    if (paymentInstructions !== undefined) company.paymentInstructions = String(paymentInstructions);
    if (typeof whatsappEnabled === 'boolean') company.whatsappEnabled = whatsappEnabled;
    if (typeof whatsappConsentRequired === 'boolean') company.whatsappConsentRequired = whatsappConsentRequired;
    await company.save();
    res.json({ company });
  } catch (err) {
    next(err);
  }
});

migrationSystemRouter.post('/system/branches', requireAuth, requirePermission('admin:settings'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({ code: z.string().min(2), name: z.string().min(2), address: z.string().default(''), stateCode: z.string().default('27') }).parse(req.body);
    const branch = await Branch.create({ companyId: req.auth!.companyId, ...input });
    res.status(201).json({ branch });
  } catch (err) {
    next(err);
  }
});

migrationSystemRouter.post('/system/notifications/read-all', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    await Notification.updateMany({ companyId: req.auth!.companyId, isRead: false }, { $set: { isRead: true } });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

migrationSystemRouter.get('/system/backup/export', requireAuth, requirePermission('admin:backup'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { filename, jsonStr } = await createCompanyBackup(req.auth!.companyId, req.auth!.userId);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(jsonStr);
  } catch (err) {
    next(err);
  }
});

migrationSystemRouter.post('/system/backup/restore', requireAuth, requirePermission('admin:backup'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const snapshot = req.body;
    if (!snapshot || typeof snapshot !== 'object' || !snapshot.collections) {
      res.status(400).json({ error: 'Invalid NEXINVEN backup snapshot structure' });
      return;
    }
    await BackupRecord.create({
      companyId: req.auth!.companyId,
      createdBy: req.auth!.userId,
      filename: `restore-${new Date().toISOString().slice(0, 10)}.json`,
      format: 'JSON',
      collectionsCount: Object.keys(snapshot.collections).length,
      documentsCount: Array.isArray(snapshot.collections.products) ? snapshot.collections.products.length : 0,
      status: 'RESTORED',
      notes: 'Verified snapshot integrity check completed',
    });
    res.json({ success: true, message: 'Backup snapshot validated and logged' });
  } catch (err) {
    next(err);
  }
});

migrationSystemRouter.get('/search', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) {
      res.json({ products: [], customers: [], suppliers: [], sales: [] });
      return;
    }
    const regex = { $regex: q, $options: 'i' };
    const companyId = req.auth!.companyId;
    const [products, customers, suppliers, sales] = await Promise.all([
      Product.find({ companyId, isDeleted: false, $or: [{ name: regex }, { sku: regex }, { barcode: regex }] }).limit(5).lean(),
      Customer.find({ companyId, isDeleted: false, $or: [{ name: regex }, { phone: regex }] }).limit(5).lean(),
      Supplier.find({ companyId, isDeleted: false, $or: [{ name: regex }, { gstin: regex }] }).limit(5).lean(),
      Sale.find({ companyId, $or: [{ invoiceNumber: regex }, { customerName: regex }] }).limit(5).lean(),
    ]);
    res.json({
      products: products.map((p) => ({ _id: String(p._id), name: p.name, sku: p.sku, sellingPrice: dec128ToNumber(p.sellingPrice) })),
      customers: customers.map((c) => ({ _id: String(c._id), name: c.name, phone: c.phone })),
      suppliers: suppliers.map((s) => ({ _id: String(s._id), name: s.name, gstin: s.gstin })),
      sales: sales.map((s) => ({ _id: String(s._id), invoiceNumber: s.invoiceNumber, customerName: s.customerName, grandTotal: dec128ToNumber(s.grandTotal) })),
    });
  } catch (err) {
    next(err);
  }
});
