import mongoose, { Schema } from 'mongoose';

const dec0 = () => mongoose.Types.Decimal128.fromString('0.00');

const itcHistoryEntrySchema = new Schema(
  {
    action: { type: String, required: true },
    previousStatus: { type: String, default: '' },
    newStatus: { type: String, required: true },
    amount: { type: Schema.Types.Decimal128, default: dec0 },
    reason: { type: String, default: '' },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    actorEmail: { type: String, default: 'system' },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const itcRecordSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    purchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase', required: true, index: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null, index: true },
    billNumber: { type: String, required: true },
    supplierBillNo: { type: String, default: '' },
    supplierName: { type: String, required: true },
    supplierGstin: { type: String, uppercase: true, trim: true, default: '' },
    invoiceDate: { type: Date, required: true, index: true },
    period: { type: String, required: true, index: true }, // YYYY-MM
    taxableValue: { type: Schema.Types.Decimal128, default: dec0 },
    cgst: { type: Schema.Types.Decimal128, default: dec0 },
    sgst: { type: Schema.Types.Decimal128, default: dec0 },
    igst: { type: Schema.Types.Decimal128, default: dec0 },
    totalItc: { type: Schema.Types.Decimal128, default: dec0 },
    systemSuggestedStatus: {
      type: String,
      enum: ['ELIGIBLE', 'INELIGIBLE', 'PENDING_REVIEW'],
      default: 'PENDING_REVIEW',
    },
    eligibilityStatus: {
      type: String,
      enum: ['ELIGIBLE', 'INELIGIBLE', 'PENDING_REVIEW', 'REVERSED', 'REAVAILED'],
      default: 'PENDING_REVIEW',
      index: true,
    },
    ruleFlags: { type: [String], default: [] },
    eligibilityReason: { type: String, default: '' },
    reversedAmount: { type: Schema.Types.Decimal128, default: dec0 },
    reavailedAmount: { type: Schema.Types.Decimal128, default: dec0 },
    reversalReason: { type: String, default: '' },
    reavailmentReason: { type: String, default: '' },
    isBlockedCredit: { type: Boolean, default: false },
    gstr2bMatched: { type: Boolean, default: false },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    history: { type: [itcHistoryEntrySchema], default: [] },
  },
  { timestamps: true }
);
itcRecordSchema.index({ companyId: 1, purchaseId: 1 }, { unique: true });
itcRecordSchema.index({ companyId: 1, period: 1, eligibilityStatus: 1 });
itcRecordSchema.index({ companyId: 1, supplierId: 1, period: 1 });

const gstr2bImportSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    period: { type: String, required: true, index: true }, // YYYY-MM
    filename: { type: String, required: true },
    format: { type: String, enum: ['JSON', 'XLSX', 'CSV'], required: true },
    gstin: { type: String, uppercase: true, trim: true, default: '' },
    totalRows: { type: Number, default: 0 },
    totalTaxableValue: { type: Schema.Types.Decimal128, default: dec0 },
    totalCgst: { type: Schema.Types.Decimal128, default: dec0 },
    totalSgst: { type: Schema.Types.Decimal128, default: dec0 },
    totalIgst: { type: Schema.Types.Decimal128, default: dec0 },
    entries: { type: [Schema.Types.Mixed], default: [] },
    status: { type: String, enum: ['IMPORTED', 'RECONCILED', 'FAILED'], default: 'IMPORTED' },
    errorMessage: { type: String, default: '' },
    importedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);
gstr2bImportSchema.index({ companyId: 1, period: 1, createdAt: -1 });

const gstReconciliationSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    importId: { type: Schema.Types.ObjectId, ref: 'GSTR2BImport', required: true, index: true },
    period: { type: String, required: true, index: true },
    toleranceAmount: { type: Schema.Types.Decimal128, default: () => mongoose.Types.Decimal128.fromString('1.00') },
    totalBookInvoices: { type: Number, default: 0 },
    totalPortalInvoices: { type: Number, default: 0 },
    matchedCount: { type: Number, default: 0 },
    missingIn2bCount: { type: Number, default: 0 },
    missingInBooksCount: { type: Number, default: 0 },
    mismatchedCount: { type: Number, default: 0 },
    duplicateCount: { type: Number, default: 0 },
    gstinDiffCount: { type: Number, default: 0 },
    invoiceNoDiffCount: { type: Number, default: 0 },
    taxableDiffCount: { type: Number, default: 0 },
    taxDiffCount: { type: Number, default: 0 },
    status: { type: String, enum: ['COMPLETED', 'FAILED'], default: 'COMPLETED' },
    runBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);
gstReconciliationSchema.index({ companyId: 1, period: 1, createdAt: -1 });

const gstReconciliationItemSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    reconciliationId: { type: Schema.Types.ObjectId, ref: 'GSTReconciliation', required: true, index: true },
    importId: { type: Schema.Types.ObjectId, ref: 'GSTR2BImport', required: true },
    period: { type: String, required: true, index: true },
    purchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase', default: null, index: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },
    supplierName: { type: String, default: '' },
    supplierGstinBook: { type: String, uppercase: true, trim: true, default: '' },
    supplierGstin2b: { type: String, uppercase: true, trim: true, default: '' },
    invoiceNoBook: { type: String, default: '' },
    invoiceNo2b: { type: String, default: '' },
    invoiceDateBook: { type: Date, default: null },
    invoiceDate2b: { type: Date, default: null },
    invoiceType: { type: String, default: 'B2B' },
    taxableBook: { type: Schema.Types.Decimal128, default: dec0 },
    taxable2b: { type: Schema.Types.Decimal128, default: dec0 },
    cgstBook: { type: Schema.Types.Decimal128, default: dec0 },
    cgst2b: { type: Schema.Types.Decimal128, default: dec0 },
    sgstBook: { type: Schema.Types.Decimal128, default: dec0 },
    sgst2b: { type: Schema.Types.Decimal128, default: dec0 },
    igstBook: { type: Schema.Types.Decimal128, default: dec0 },
    igst2b: { type: Schema.Types.Decimal128, default: dec0 },
    matchCategory: {
      type: String,
      enum: ['MATCHED', 'MISSING_IN_2B', 'MISSING_IN_BOOKS', 'MISMATCHED', 'DUPLICATE'],
      required: true,
      index: true,
    },
    mismatchReasons: { type: [String], default: [] },
    reviewStatus: {
      type: String,
      enum: ['PENDING', 'ACCEPTED', 'REJECTED'],
      default: 'PENDING',
      index: true,
    },
    reviewNote: { type: String, default: '' },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
gstReconciliationItemSchema.index({ companyId: 1, reconciliationId: 1, matchCategory: 1 });

const eInvoiceRecordSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    saleId: { type: Schema.Types.ObjectId, ref: 'Sale', required: true, index: true },
    invoiceNumber: { type: String, required: true },
    documentType: { type: String, default: 'TAX_INVOICE' },
    customerName: { type: String, required: true },
    customerGstin: { type: String, uppercase: true, trim: true, default: '' },
    invoiceDate: { type: Date, required: true },
    taxableValue: { type: Schema.Types.Decimal128, default: dec0 },
    taxTotal: { type: Schema.Types.Decimal128, default: dec0 },
    grandTotal: { type: Schema.Types.Decimal128, default: dec0 },
    eligibilityStatus: {
      type: String,
      enum: ['ELIGIBLE', 'EXEMPT_B2C', 'EXEMPT_BELOW_THRESHOLD', 'INVALID_DATA'],
      default: 'ELIGIBLE',
    },
    validationErrors: { type: [String], default: [] },
    status: {
      type: String,
      enum: ['PREPARED', 'SUBMITTED', 'GENERATED', 'FAILED', 'CANCELLED'],
      default: 'PREPARED',
      index: true,
    },
    source: {
      type: String,
      enum: ['PREPARED_IN_APP', 'JSON_IMPORT', 'IRP_API'],
      default: 'PREPARED_IN_APP',
    },
    irn: { type: String, trim: true, default: '' },
    ackNumber: { type: String, trim: true, default: '' },
    ackDate: { type: Date, default: null },
    signedInvoice: { type: String, default: '' },
    signedQrCode: { type: String, default: '' },
    irpPayload: { type: Schema.Types.Mixed, default: {} },
    irpResponse: { type: Schema.Types.Mixed, default: null },
    errorMessage: { type: String, default: '' },
    cancelReason: { type: String, default: '' },
    cancelledAt: { type: Date, default: null },
    history: {
      type: [
        {
          status: String,
          note: String,
          actorEmail: String,
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);
eInvoiceRecordSchema.index({ companyId: 1, saleId: 1 }, { unique: true });
eInvoiceRecordSchema.index(
  { companyId: 1, irn: 1 },
  { unique: true, partialFilterExpression: { irn: { $type: 'string', $gt: '' } } }
);

const eWayBillRecordSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    transactionType: { type: String, enum: ['SALE', 'PURCHASE'], required: true },
    saleId: { type: Schema.Types.ObjectId, ref: 'Sale', default: null, index: true },
    purchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase', default: null, index: true },
    documentNumber: { type: String, required: true },
    documentDate: { type: Date, required: true },
    partyName: { type: String, required: true },
    partyGstin: { type: String, uppercase: true, trim: true, default: '' },
    documentValue: { type: Schema.Types.Decimal128, default: dec0 },
    transporterName: { type: String, default: '' },
    transporterId: { type: String, uppercase: true, trim: true, default: '' },
    transportMode: { type: String, enum: ['ROAD', 'RAIL', 'AIR', 'SHIP'], default: 'ROAD' },
    vehicleNumber: { type: String, uppercase: true, trim: true, default: '' },
    vehicleType: { type: String, enum: ['REGULAR', 'ODC'], default: 'REGULAR' },
    transDocNo: { type: String, default: '' },
    transDocDate: { type: Date, default: null },
    dispatchAddress: { type: String, required: true },
    dispatchPincode: { type: String, default: '' },
    dispatchStateCode: { type: String, default: '27' },
    deliveryAddress: { type: String, required: true },
    deliveryPincode: { type: String, default: '' },
    deliveryStateCode: { type: String, default: '27' },
    distanceKm: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ['PREPARED', 'SUBMITTED', 'GENERATED', 'FAILED', 'CANCELLED', 'EXPIRED'],
      default: 'PREPARED',
      index: true,
    },
    ewbNumber: { type: String, trim: true, default: '' },
    ewbDate: { type: Date, default: null },
    validUpto: { type: Date, default: null, index: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    apiResponse: { type: Schema.Types.Mixed, default: null },
    errorMessage: { type: String, default: '' },
    cancelReason: { type: String, default: '' },
    cancelledAt: { type: Date, default: null },
    history: {
      type: [
        {
          status: String,
          note: String,
          actorEmail: String,
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);
eWayBillRecordSchema.index(
  { companyId: 1, ewbNumber: 1 },
  { unique: true, partialFilterExpression: { ewbNumber: { $type: 'string', $gt: '' } } }
);
eWayBillRecordSchema.index({ companyId: 1, documentNumber: 1 });

const gstAuditReportSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    period: { type: String, required: true, index: true },
    returnScope: { type: String, enum: ['ALL', 'GSTR1', 'GSTR3B', 'PURCHASE_ITC'], default: 'ALL' },
    totalChecksRun: { type: Number, default: 0 },
    criticalCount: { type: Number, default: 0 },
    warningCount: { type: Number, default: 0 },
    infoCount: { type: Number, default: 0 },
    resolvedCount: { type: Number, default: 0 },
    checklist: {
      type: [
        {
          key: String,
          label: String,
          passed: Boolean,
          details: String,
        },
      ],
      default: [],
    },
    status: { type: String, enum: ['ISSUES_FOUND', 'CLEAN'], default: 'ISSUES_FOUND' },
    runBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);
gstAuditReportSchema.index({ companyId: 1, period: 1, createdAt: -1 });

const gstAuditIssueSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    reportId: { type: Schema.Types.ObjectId, ref: 'GSTAuditReport', required: true, index: true },
    period: { type: String, required: true, index: true },
    severity: { type: String, enum: ['CRITICAL', 'WARNING', 'INFO'], required: true, index: true },
    category: {
      type: String,
      enum: [
        'GSTIN_VALIDATION',
        'HSN_SAC',
        'TAX_RATE',
        'DUPLICATE_INVOICE',
        'MISSING_INVOICE',
        'SALES_VERIFICATION',
        'PURCHASE_VERIFICATION',
        'GSTR1_VALIDATION',
        'GSTR3B_VALIDATION',
        'ITC_DIFFERENCE',
        'TAXABLE_DIFF',
        'CREDIT_DEBIT_NOTE',
      ],
      required: true,
    },
    entityType: {
      type: String,
      enum: ['SALE', 'PURCHASE', 'CUSTOMER', 'SUPPLIER', 'PRODUCT', 'ITC', 'TAX_RECORD'],
      required: true,
    },
    entityId: { type: String, default: '' },
    referenceNumber: { type: String, default: '' },
    title: { type: String, required: true },
    description: { type: String, required: true },
    expectedValue: { type: String, default: '' },
    actualValue: { type: String, default: '' },
    status: { type: String, enum: ['OPEN', 'RESOLVED', 'IGNORED'], default: 'OPEN', index: true },
    resolutionNote: { type: String, default: '' },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
gstAuditIssueSchema.index({ companyId: 1, reportId: 1, severity: 1, status: 1 });

const gstActivityLogSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    userEmail: { type: String, default: 'system' },
    module: {
      type: String,
      enum: ['ITC', 'GSTR2B', 'EINVOICE', 'EWAYBILL', 'GST_AUDIT', 'GST_PAYMENT'],
      required: true,
      index: true,
    },
    action: { type: String, required: true },
    entityType: { type: String, default: '' },
    entityId: { type: String, default: '' },
    referenceNumber: { type: String, default: '' },
    summary: { type: String, required: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);
gstActivityLogSchema.index({ companyId: 1, createdAt: -1 });

export const ITCRecord = mongoose.models.ITCRecord || mongoose.model('ITCRecord', itcRecordSchema);
export const GSTR2BImport = mongoose.models.GSTR2BImport || mongoose.model('GSTR2BImport', gstr2bImportSchema);
export const GSTReconciliation = mongoose.models.GSTReconciliation || mongoose.model('GSTReconciliation', gstReconciliationSchema);
export const GSTReconciliationItem =
  mongoose.models.GSTReconciliationItem || mongoose.model('GSTReconciliationItem', gstReconciliationItemSchema);
export const EInvoiceRecord = mongoose.models.EInvoiceRecord || mongoose.model('EInvoiceRecord', eInvoiceRecordSchema);
export const EWayBillRecord = mongoose.models.EWayBillRecord || mongoose.model('EWayBillRecord', eWayBillRecordSchema);
export const GSTAuditReport = mongoose.models.GSTAuditReport || mongoose.model('GSTAuditReport', gstAuditReportSchema);
export const GSTAuditIssue = mongoose.models.GSTAuditIssue || mongoose.model('GSTAuditIssue', gstAuditIssueSchema);
export const GSTActivityLog = mongoose.models.GSTActivityLog || mongoose.model('GSTActivityLog', gstActivityLogSchema);
