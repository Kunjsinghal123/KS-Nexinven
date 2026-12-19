import path from 'path';
import multer from 'multer';
import { Router } from 'express';
import { z } from 'zod';
import { Company, EInvoiceRecord, Purchase, TallySyncLog, TaxRecord } from '../models';
import { AuthenticatedRequest, requireAuth, requirePermission } from '../middleware/auth';
import { generateTallyExportXml, getGstComplianceSummary, importTallyXml } from '../services/gstTallyService';
import { paiseToDec128 } from '../utils/decimal';
import { toPaise } from '../../shared/decimal';
import { recordAuditLog } from '../services/accountingService';
import {
  getItcDashboardData,
  runItcRuleReEvaluation,
  updateItcDecision,
} from '../services/gstItcService';
import {
  getGstr2bWorkspace,
  importAndReconcileGstr2b,
  reviewGstr2bItem,
} from '../services/gst2bReconciliationService';
import {
  cancelEInvoiceRecord,
  cancelEWayBillRecord,
  getEInvoiceQrImageDataUrl,
  getEInvoiceWorkspace,
  getEWayBillWorkspace,
  importEInvoiceJsonRecord,
  prepareEInvoice,
  prepareEWayBill,
  submitEInvoiceToIrp,
  submitOrRecordEWayBill,
} from '../services/gstEInvoiceWayService';
import {
  getAdvancedGstDashboard,
  getGstAuditWorkspace,
  recordGstTaxPayment,
  resolveGstAuditIssue,
  runGstPreFilingAudit,
} from '../services/gstAuditDashboardService';
import {
  exportEInvoiceDocument,
  exportEWayBillDocument,
  exportGstAuditReportBuffer,
  exportGstr2bReconciliationBuffer,
  exportItcReportBuffer,
} from '../services/gstDocumentService';

export const gstTallyRouter = Router();

const gstUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    cb(null, ['.json', '.xlsx', '.xls', '.csv'].includes(ext));
  },
});

const eInvoiceJsonUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    cb(null, ext === '.json');
  },
});

// ============================================================================
// EXISTING PRESERVED GST & TALLY BRIDGE ROUTES
// ============================================================================

// Keep summary and sync history independent so one slow query does not block the other.
gstTallyRouter.get('/summary', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const period = typeof req.query.period === 'string' ? req.query.period : undefined;
    const [summary, syncLogs] = await Promise.all([
      getGstComplianceSummary(req.auth!.companyId, period),
      TallySyncLog.find({ companyId: req.auth!.companyId }).sort({ createdAt: -1 }).limit(15).lean(),
    ]);
    res.json({ ...summary, syncLogs });
  } catch (err) { next(err); }
});

gstTallyRouter.post('/gstr2b/:purchaseId/action', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { action } = z.object({ action: z.enum(['ACCEPT', 'HOLD_ITC']) }).parse(req.body);
    const purchase = await Purchase.findOne({ _id: req.params.purchaseId, companyId: req.auth!.companyId });
    if (!purchase) { res.status(404).json({ error: 'Purchase invoice not found' }); return; }
    purchase.gstr2bStatus = action === 'ACCEPT' ? 'ACCEPTED' : 'HOLD_ITC';
    await purchase.save();
    await TaxRecord.updateMany(
      { companyId: req.auth!.companyId, referenceType: 'PURCHASE', referenceId: purchase._id },
      { $set: { status: action === 'ACCEPT' ? 'CLAIMED' : 'HELD' } },
    );
    await recordAuditLog({
      companyId: req.auth!.companyId, userId: req.auth!.userId, userEmail: req.auth!.email,
      action: `GSTR2B_${action}`, module: 'GST_COMPLIANCE', entityId: String(purchase._id),
      summary: `${action === 'ACCEPT' ? 'Accepted' : 'Held ITC for'} supplier invoice ${purchase.supplierBillNo || purchase.billNumber} (${purchase.supplierName})`,
    });
    res.json({ purchase });
  } catch (err) { next(err); }
});

gstTallyRouter.post('/tax-records', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const schema = z.object({
      taxType: z.enum(['TDS', 'TCS', 'INCOME_TAX']), partyName: z.string().min(2),
      partyGstin: z.string().optional().default(''), taxableValue: z.number().min(0),
      tdsOrTcsAmount: z.number().positive(), referenceNumber: z.string().min(2),
      status: z.enum(['RECORDED', 'PAID']).optional().default('RECORDED'),
    });
    const input = schema.parse(req.body);
    const record = await TaxRecord.create({
      companyId: req.auth!.companyId, branchId: req.auth!.branchId, taxType: input.taxType,
      period: new Date().toISOString().slice(0, 7), referenceType: 'STATUTORY',
      referenceNumber: input.referenceNumber, partyName: input.partyName, partyGstin: input.partyGstin,
      taxableValue: paiseToDec128(toPaise(input.taxableValue)),
      tdsOrTcsAmount: paiseToDec128(toPaise(input.tdsOrTcsAmount)), status: input.status,
    });
    res.status(201).json({ record });
  } catch (err) { next(err); }
});

gstTallyRouter.post('/tally/export-xml', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({
      financialYear: z.string().regex(/^\d{4}-\d{2}$/).default('2026-27'),
      includeVouchers: z.boolean().default(true), includeGstMasters: z.boolean().default(true),
      includeStockItems: z.boolean().default(true),
    }).parse(req.body);
    const { xml, recordsCount } = await generateTallyExportXml({ companyId: req.auth!.companyId, userId: req.auth!.userId, ...input });
    res.json({ xml, recordsCount, filename: `nexinven-tally-${input.financialYear}.xml` });
  } catch (err) { next(err); }
});

gstTallyRouter.post('/tally/import-xml', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    // XML is large; the app-level express.json limit must also be >= 15mb.
    const input = z.object({
      xmlContent: z.string().min(20).max(15 * 1024 * 1024, 'XML file exceeds the 15 MB import limit.'),
      financialYear: z.string().regex(/^\d{4}-\d{2}$/).default('2026-27'),
    }).parse(req.body);
    const result = await importTallyXml({ companyId: req.auth!.companyId, userId: req.auth!.userId, ...input });
    res.status(200).json(result);
  } catch (err) { next(err); }
});

// Clean Accounting XML aliases
gstTallyRouter.post('/xml/export', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({
      financialYear: z.string().regex(/^\d{4}-\d{2}$/).default('2026-27'),
      includeVouchers: z.boolean().default(true), includeGstMasters: z.boolean().default(true),
      includeStockItems: z.boolean().default(true),
    }).parse(req.body);
    const { xml, recordsCount } = await generateTallyExportXml({ companyId: req.auth!.companyId, userId: req.auth!.userId, ...input });
    res.json({ xml, recordsCount, filename: `nexinven-accounting-${input.financialYear}.xml` });
  } catch (err) { next(err); }
});

gstTallyRouter.post('/xml/import', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({
      xmlContent: z.string().min(20).max(15 * 1024 * 1024, 'XML file exceeds the 15 MB import limit.'),
      financialYear: z.string().regex(/^\d{4}-\d{2}$/).default('2026-27'),
    }).parse(req.body);
    const result = await importTallyXml({ companyId: req.auth!.companyId, userId: req.auth!.userId, ...input });
    res.status(200).json(result);
  } catch (err) { next(err); }
});

// ============================================================================
// MODULE F: ADVANCED GST DASHBOARD & TAX PAYMENT TRACKING
// ============================================================================

gstTallyRouter.get('/advanced/overview', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const period = typeof req.query.period === 'string' ? req.query.period : undefined;
    const overview = await getAdvancedGstDashboard({ companyId: req.auth!.companyId, period });
    res.json(overview);
  } catch (err) { next(err); }
});

gstTallyRouter.post('/payments', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({
      period: z.string().regex(/^\d{4}-\d{2}$/).default(new Date().toISOString().slice(0, 7)),
      challanNumber: z.string().min(2).max(60),
      paymentMode: z.enum(['BANK_TRANSFER', 'UPI', 'CASH']).default('BANK_TRANSFER'),
      cgstAmount: z.number().min(0).default(0),
      sgstAmount: z.number().min(0).default(0),
      igstAmount: z.number().min(0).default(0),
      notes: z.string().max(300).optional().default(''),
      postToLedger: z.boolean().optional().default(true),
    }).parse(req.body);

    const record = await recordGstTaxPayment({
      companyId: req.auth!.companyId,
      branchId: req.auth!.branchId,
      ...input,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
    });
    res.status(201).json({ record });
  } catch (err) { next(err); }
});

// ============================================================================
// MODULE A: ADVANCED ITC MANAGEMENT
// ============================================================================

gstTallyRouter.get('/itc', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = await getItcDashboardData({
      companyId: req.auth!.companyId,
      period: typeof req.query.period === 'string' ? req.query.period : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      supplierId: typeof req.query.supplierId === 'string' ? req.query.supplierId : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    res.json(data);
  } catch (err) { next(err); }
});

gstTallyRouter.post('/itc/:id/decision', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({
      action: z.enum(['MARK_ELIGIBLE', 'MARK_INELIGIBLE', 'MARK_PENDING', 'REVERSE_ITC', 'REAVAIL_ITC']),
      amount: z.number().min(0).optional(),
      reason: z.string().min(2).max(400),
    }).parse(req.body);

    const record = await updateItcDecision({
      companyId: req.auth!.companyId,
      itcId: String(req.params.id),
      action: input.action,
      amount: input.amount,
      reason: input.reason,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
    });
    res.json({ record });
  } catch (err) { next(err); }
});

gstTallyRouter.post('/itc/evaluate-rules', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const config = z.object({
      requireGstr2bMatch: z.boolean().default(true),
      requireValidSupplierGstin: z.boolean().default(true),
      blockedHsnPrefixes: z.array(z.string().trim().min(2).max(8)).default(['8703', '2402']),
    }).parse(req.body);

    const result = await runItcRuleReEvaluation({
      companyId: req.auth!.companyId,
      config,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
    });
    res.json(result);
  } catch (err) { next(err); }
});

gstTallyRouter.get('/itc/export', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
    const period = typeof req.query.period === 'string' ? req.query.period : undefined;
    const { buffer, filename } = await exportItcReportBuffer({ companyId: req.auth!.companyId, period, format });
    res.setHeader(
      'Content-Type',
      format === 'csv'
        ? 'text/csv; charset=utf-8'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) { next(err); }
});

// ============================================================================
// MODULE B: ADVANCED GSTR-2B RECONCILIATION
// ============================================================================

gstTallyRouter.get('/gstr2b/workspace', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const reconciliationId = typeof req.query.reconciliationId === 'string' ? req.query.reconciliationId : undefined;
    const workspace = await getGstr2bWorkspace({ companyId: req.auth!.companyId, reconciliationId });
    res.json(workspace);
  } catch (err) { next(err); }
});

gstTallyRouter.post(
  '/gstr2b/import',
  requireAuth,
  requirePermission('gst:write'),
  gstUpload.single('file'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      let filename = '';
      let format: 'JSON' | 'XLSX' | 'CSV' = 'JSON';
      let buffer: Buffer;

      if (req.file) {
        filename = req.file.originalname;
        const ext = path.extname(filename).toLowerCase();
        format = ext === '.json' ? 'JSON' : ext === '.csv' ? 'CSV' : 'XLSX';
        buffer = req.file.buffer;
      } else if (typeof req.body?.content === 'string' && req.body.content.trim()) {
        filename = String(req.body.filename || 'gstr2b-import.json');
        const ext = path.extname(filename).toLowerCase();
        format = ext === '.csv' ? 'CSV' : 'JSON';
        buffer = Buffer.from(req.body.content, 'utf8');
      } else if (req.body?.jsonPayload && typeof req.body.jsonPayload === 'object') {
        filename = String(req.body.filename || 'gstr2b-import.json');
        format = 'JSON';
        buffer = Buffer.from(JSON.stringify(req.body.jsonPayload), 'utf8');
      } else {
        res.status(400).json({ error: 'Upload a GSTR-2B JSON, XLSX, or CSV file.' });
        return;
      }

      const rawPeriod = typeof req.body?.period === 'string' ? req.body.period.trim() : '';
      const period = /^\d{4}-\d{2}$/.test(rawPeriod) ? rawPeriod : new Date().toISOString().slice(0, 7);
      const toleranceAmount = Number(req.body?.toleranceAmount ?? 1);

      const result = await importAndReconcileGstr2b({
        companyId: req.auth!.companyId,
        period,
        filename,
        format,
        buffer,
        toleranceAmount: Number.isFinite(toleranceAmount) && toleranceAmount >= 0 ? toleranceAmount : 1,
        userId: req.auth!.userId,
        userEmail: req.auth!.email,
      });

      res.status(201).json(result);
    } catch (err) { next(err); }
  }
);

gstTallyRouter.post('/gstr2b/items/:itemId/review', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({
      reviewStatus: z.enum(['ACCEPTED', 'REJECTED', 'PENDING']),
      reviewNote: z.string().max(400).optional().default(''),
    }).parse(req.body);

    const item = await reviewGstr2bItem({
      companyId: req.auth!.companyId,
      itemId: String(req.params.itemId),
      reviewStatus: input.reviewStatus,
      reviewNote: input.reviewNote,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
    });
    res.json({ item });
  } catch (err) { next(err); }
});

gstTallyRouter.get('/gstr2b/export', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const format = req.query.format === 'csv' ? 'csv' : 'xlsx';
    const reconciliationId = typeof req.query.reconciliationId === 'string' ? req.query.reconciliationId : undefined;
    const { buffer, filename } = await exportGstr2bReconciliationBuffer({
      companyId: req.auth!.companyId,
      reconciliationId,
      format,
    });
    res.setHeader(
      'Content-Type',
      format === 'csv'
        ? 'text/csv; charset=utf-8'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) { next(err); }
});

// ============================================================================
// MODULE C: E-INVOICE & IRN MANAGEMENT
// ============================================================================

gstTallyRouter.get('/einvoice/workspace', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const workspace = await getEInvoiceWorkspace(req.auth!.companyId);
    res.json(workspace);
  } catch (err) { next(err); }
});

gstTallyRouter.put('/einvoice/config', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({
      annualTurnoverCr: z.number().min(0).max(100000),
      eInvoiceApplicable: z.boolean(),
    }).parse(req.body);
    const company = await Company.findByIdAndUpdate(
      req.auth!.companyId,
      { $set: { annualTurnoverCr: input.annualTurnoverCr, eInvoiceApplicable: input.eInvoiceApplicable } },
      { returnDocument: 'after' }
    ).lean();
    res.json({ company });
  } catch (err) { next(err); }
});

gstTallyRouter.post('/einvoice/prepare', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { saleId } = z.object({ saleId: z.string().min(8) }).parse(req.body);
    const record = await prepareEInvoice({
      companyId: req.auth!.companyId,
      saleId,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
    });
    res.status(201).json({ record });
  } catch (err) { next(err); }
});

gstTallyRouter.post('/einvoice/:id/submit', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const record = await submitEInvoiceToIrp({
      companyId: req.auth!.companyId,
      recordId: String(req.params.id),
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
    });
    res.json({ record });
  } catch (err) { next(err); }
});

gstTallyRouter.post(
  '/einvoice/import-json',
  requireAuth,
  requirePermission('gst:write'),
  eInvoiceJsonUpload.single('file'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const jsonContent = req.file
        ? req.file.buffer.toString('utf8')
        : typeof req.body?.jsonContent === 'string'
          ? req.body.jsonContent
          : typeof req.body?.jsonPayload === 'object'
            ? JSON.stringify(req.body.jsonPayload)
            : '';

      if (!jsonContent.trim()) {
        res.status(400).json({ error: 'Provide an E-Invoice JSON file or payload containing official IRN details.' });
        return;
      }

      const saleId = typeof req.body?.saleId === 'string' && req.body.saleId.trim() ? req.body.saleId.trim() : undefined;
      const record = await importEInvoiceJsonRecord({
        companyId: req.auth!.companyId,
        saleId,
        jsonContent,
        userId: req.auth!.userId,
        userEmail: req.auth!.email,
      });
      res.status(201).json({ record });
    } catch (err) { next(err); }
  }
);

gstTallyRouter.post('/einvoice/:id/cancel', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { reason } = z.object({ reason: z.string().min(3).max(300) }).parse(req.body);
    const record = await cancelEInvoiceRecord({
      companyId: req.auth!.companyId,
      recordId: String(req.params.id),
      reason,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
    });
    res.json({ record });
  } catch (err) { next(err); }
});

gstTallyRouter.get('/einvoice/:id/qr', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const record = await EInvoiceRecord.findOne({ _id: req.params.id, companyId: req.auth!.companyId }).lean();
    if (!record) { res.status(404).json({ error: 'E-Invoice record not found' }); return; }
    const qrDataUrl = await getEInvoiceQrImageDataUrl(record.signedQrCode || '');
    res.json({ qrDataUrl, hasOfficialQr: Boolean(record.signedQrCode) });
  } catch (err) { next(err); }
});

gstTallyRouter.get('/einvoice/:id/download', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const format = req.query.format === 'json' ? 'json' : 'pdf';
    const { buffer, filename, contentType } = await exportEInvoiceDocument({
      companyId: req.auth!.companyId,
      recordId: String(req.params.id),
      format,
    });
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) { next(err); }
});

// ============================================================================
// MODULE D: E-WAY BILL MANAGEMENT
// ============================================================================

gstTallyRouter.get('/eway/workspace', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const workspace = await getEWayBillWorkspace(req.auth!.companyId);
    res.json(workspace);
  } catch (err) { next(err); }
});

gstTallyRouter.post('/eway/prepare', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({
      transactionType: z.enum(['SALE', 'PURCHASE']),
      transactionId: z.string().min(8),
      transporterName: z.string().max(120).optional().default(''),
      transporterId: z.string().max(30).optional().default(''),
      transportMode: z.enum(['ROAD', 'RAIL', 'AIR', 'SHIP']).default('ROAD'),
      vehicleNumber: z.string().max(24).optional().default(''),
      vehicleType: z.enum(['REGULAR', 'ODC']).optional().default('REGULAR'),
      transDocNo: z.string().max(40).optional().default(''),
      transDocDate: z.string().optional(),
      dispatchAddress: z.string().min(3).max(250),
      dispatchPincode: z.string().regex(/^\d{6}$/, 'Dispatch PIN code must be 6 digits'),
      dispatchStateCode: z.string().min(2).max(2),
      deliveryAddress: z.string().min(3).max(250),
      deliveryPincode: z.string().regex(/^\d{6}$/, 'Delivery PIN code must be 6 digits'),
      deliveryStateCode: z.string().min(2).max(2),
      distanceKm: z.number().positive(),
    }).parse(req.body);

    const record = await prepareEWayBill({
      companyId: req.auth!.companyId,
      ...input,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
    });
    res.status(201).json({ record });
  } catch (err) { next(err); }
});

gstTallyRouter.post('/eway/:id/submit', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({
      mode: z.enum(['SUBMIT_API', 'RECORD_PORTAL_EWB']),
      ewbNumber: z.string().optional(),
      ewbDate: z.string().optional(),
      validUpto: z.string().optional(),
    }).parse(req.body);

    const record = await submitOrRecordEWayBill({
      companyId: req.auth!.companyId,
      recordId: String(req.params.id),
      ...input,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
    });
    res.json({ record });
  } catch (err) { next(err); }
});

gstTallyRouter.post('/eway/:id/cancel', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const { reason } = z.object({ reason: z.string().min(3).max(300) }).parse(req.body);
    const record = await cancelEWayBillRecord({
      companyId: req.auth!.companyId,
      recordId: String(req.params.id),
      reason,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
    });
    res.json({ record });
  } catch (err) { next(err); }
});

gstTallyRouter.get('/eway/:id/download', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const format = req.query.format === 'json' ? 'json' : 'pdf';
    const { buffer, filename, contentType } = await exportEWayBillDocument({
      companyId: req.auth!.companyId,
      recordId: String(req.params.id),
      format,
    });
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) { next(err); }
});

// ============================================================================
// MODULE E: GST PRE-FILING AUDIT & ERROR DETECTION
// ============================================================================

gstTallyRouter.get('/audit/workspace', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const period = typeof req.query.period === 'string' ? req.query.period : undefined;
    const reportId = typeof req.query.reportId === 'string' ? req.query.reportId : undefined;
    const workspace = await getGstAuditWorkspace({ companyId: req.auth!.companyId, period, reportId });
    res.json(workspace);
  } catch (err) { next(err); }
});

gstTallyRouter.post('/audit/run', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({
      period: z.string().default(new Date().toISOString().slice(0, 7)),
      returnScope: z.enum(['ALL', 'GSTR1', 'GSTR3B', 'PURCHASE_ITC']).default('ALL'),
    }).parse(req.body);

    const workspace = await runGstPreFilingAudit({
      companyId: req.auth!.companyId,
      period: input.period,
      returnScope: input.returnScope,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
    });
    res.status(201).json(workspace);
  } catch (err) { next(err); }
});

gstTallyRouter.post('/audit/issues/:issueId/resolve', requireAuth, requirePermission('gst:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z.object({
      status: z.enum(['RESOLVED', 'IGNORED', 'OPEN']),
      resolutionNote: z.string().max(400).optional().default(''),
    }).parse(req.body);

    const issue = await resolveGstAuditIssue({
      companyId: req.auth!.companyId,
      issueId: String(req.params.issueId),
      status: input.status,
      resolutionNote: input.resolutionNote,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
    });
    res.json({ issue });
  } catch (err) { next(err); }
});

gstTallyRouter.get('/audit/export', requireAuth, requirePermission('gst:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const format = req.query.format === 'pdf' ? 'pdf' : 'xlsx';
    const reportId = typeof req.query.reportId === 'string' ? req.query.reportId : undefined;
    const { buffer, filename, contentType } = await exportGstAuditReportBuffer({
      companyId: req.auth!.companyId,
      reportId,
      format,
    });
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) { next(err); }
});
