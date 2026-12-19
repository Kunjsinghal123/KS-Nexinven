import mongoose, { Schema } from 'mongoose';

const dec0 = () => mongoose.Types.Decimal128.fromString('0.00');

const customerSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, default: '', index: true },
    altPhones: { type: [String], default: [] },
    email: { type: String, default: '' },
    gstin: { type: String, uppercase: true, trim: true, default: '' },
    stateCode: { type: String, default: '27' },
    address: { type: String, default: '' },
    creditLimit: { type: Schema.Types.Decimal128, default: dec0 },
    outstandingBalance: { type: Schema.Types.Decimal128, default: dec0 },
    loyaltyPoints: { type: Number, default: 0 },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const supplierSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, default: '', index: true },
    altPhones: { type: [String], default: [] },
    email: { type: String, default: '' },
    gstin: { type: String, uppercase: true, trim: true, default: '' },
    pan: { type: String, uppercase: true, trim: true, default: '' },
    stateCode: { type: String, default: '27' },
    address: { type: String, default: '' },
    paymentTermsDays: { type: Number, default: 30 },
    outstandingBalance: { type: Schema.Types.Decimal128, default: dec0 },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const contactSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    ownerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    category: {
      type: String,
      enum: ['CUSTOMER', 'SUPPLIER', 'VENDOR', 'BUSINESS_PARTNER', 'PRIVATE'],
      default: 'BUSINESS_PARTNER',
    },
    isPrivate: { type: Boolean, default: false, index: true },
    name: { type: String, required: true, trim: true },
    companyName: { type: String, default: '' },
    phones: { type: [String], default: [] },
    emails: { type: [String], default: [] },
    gstin: { type: String, default: '' },
    address: { type: String, default: '' },
    notes: { type: String, default: '' },
    interactionHistory: [
      {
        date: { type: Date, default: Date.now },
        channel: { type: String, default: 'CALL' },
        summary: { type: String, required: true },
      },
    ],
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const purchaseItemSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    purchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', default: null },
    productName: { type: String, required: true },
    sku: { type: String, required: true },
    hsnCode: { type: String, default: '' },
    batchNumber: { type: String, default: 'DEFAULT' },
    expiryDate: { type: Date, default: null },
    qty: { type: Number, required: true },
    unit: { type: String, default: 'PCS' },
    unitCost: { type: Schema.Types.Decimal128, required: true },
    discount: { type: Schema.Types.Decimal128, default: dec0 },
    gstRate: { type: Number, default: 0 },
    taxableValue: { type: Schema.Types.Decimal128, required: true },
    cgst: { type: Schema.Types.Decimal128, default: dec0 },
    sgst: { type: Schema.Types.Decimal128, default: dec0 },
    igst: { type: Schema.Types.Decimal128, default: dec0 },
    lineTotal: { type: Schema.Types.Decimal128, required: true },
  },
  { timestamps: true }
);

const purchaseSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    warehouseId: { type: Schema.Types.ObjectId, ref: 'Warehouse', required: true },
    billNumber: { type: String, required: true },
    supplierBillNo: { type: String, default: '' },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true, index: true },
    supplierName: { type: String, required: true },
    supplierGstin: { type: String, default: '' },
    date: { type: Date, default: Date.now, index: true },
    dueDate: { type: Date, default: null },
    isInterState: { type: Boolean, default: false },
    itemsCount: { type: Number, default: 0 },
    taxableTotal: { type: Schema.Types.Decimal128, required: true },
    cgstTotal: { type: Schema.Types.Decimal128, default: dec0 },
    sgstTotal: { type: Schema.Types.Decimal128, default: dec0 },
    igstTotal: { type: Schema.Types.Decimal128, default: dec0 },
    grandTotal: { type: Schema.Types.Decimal128, required: true },
    paidAmount: { type: Schema.Types.Decimal128, default: dec0 },
    balanceDue: { type: Schema.Types.Decimal128, default: dec0 },
    paymentStatus: { type: String, enum: ['UNPAID', 'PARTIAL', 'PAID'], default: 'UNPAID' },
    gstr2bStatus: {
      type: String,
      enum: ['MATCHED', 'MISSING_IN_2B', 'VALUE_MISMATCH', 'ACCEPTED', 'HOLD_ITC'],
      default: 'MATCHED',
    },
    gstr2bReportedAmount: { type: Schema.Types.Decimal128, default: null },
    returnStatus: { type: String, enum: ['NONE', 'PARTIAL', 'RETURNED'], default: 'NONE' },
    journalEntryId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    idempotencyKey: { type: String, default: undefined },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
purchaseSchema.index({ companyId: 1, billNumber: 1 }, { unique: true });
purchaseSchema.index(
  { companyId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

const saleItemSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true },
    saleId: { type: Schema.Types.ObjectId, ref: 'Sale', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', default: null },
    productName: { type: String, required: true },
    sku: { type: String, required: true },
    hsnCode: { type: String, default: '' },
    qty: { type: Number, required: true },
    returnedQty: { type: Number, default: 0 },
    unit: { type: String, default: 'PCS' },
    unitPrice: { type: Schema.Types.Decimal128, required: true },
    discount: { type: Schema.Types.Decimal128, default: dec0 },
    gstRate: { type: Number, default: 0 },
    taxableValue: { type: Schema.Types.Decimal128, required: true },
    cgst: { type: Schema.Types.Decimal128, default: dec0 },
    sgst: { type: Schema.Types.Decimal128, default: dec0 },
    igst: { type: Schema.Types.Decimal128, default: dec0 },
    lineTotal: { type: Schema.Types.Decimal128, required: true },
    costOfGoods: { type: Schema.Types.Decimal128, default: dec0 },
  },
  { timestamps: true }
);

const saleSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    warehouseId: { type: Schema.Types.ObjectId, ref: 'Warehouse', required: true },
    invoiceNumber: { type: String, required: true },
    documentType: {
      type: String,
      enum: [
        'POS_BILL',
        'TAX_INVOICE',
        'BILL_OF_SUPPLY',
        'QUOTATION',
        'PROFORMA',
        'SALES_ORDER',
        'DELIVERY_CHALLAN',
        'CREDIT_NOTE',
        'DEBIT_NOTE',
      ],
      default: 'POS_BILL',
    },
    status: {
      type: String,
      enum: ['COMPLETED', 'HELD', 'QUOTATION', 'DRAFT', 'ORDER_CONFIRMED', 'DISPATCHED', 'RETURNED', 'PARTIAL_RETURN', 'CANCELLED'],
      default: 'COMPLETED',
    },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null, index: true },
    customerName: { type: String, default: 'Walk-in Customer' },
    customerPhone: { type: String, default: '' },
    customerGstin: { type: String, default: '' },
    date: { type: Date, default: Date.now, index: true },
    isInterState: { type: Boolean, default: false },
    itemsCount: { type: Number, default: 0 },
    taxableTotal: { type: Schema.Types.Decimal128, required: true },
    discountTotal: { type: Schema.Types.Decimal128, default: dec0 },
    cgstTotal: { type: Schema.Types.Decimal128, default: dec0 },
    sgstTotal: { type: Schema.Types.Decimal128, default: dec0 },
    igstTotal: { type: Schema.Types.Decimal128, default: dec0 },
    grandTotal: { type: Schema.Types.Decimal128, required: true },
    paidAmount: { type: Schema.Types.Decimal128, default: dec0 },
    balanceDue: { type: Schema.Types.Decimal128, default: dec0 },
    paymentBreakdown: [
      {
        mode: { type: String, enum: ['CASH', 'UPI', 'CARD', 'CREDIT', 'BANK_TRANSFER'] },
        amount: { type: Schema.Types.Decimal128 },
        reference: { type: String, default: '' },
      },
    ],
    paymentStatus: { type: String, enum: ['UNPAID', 'PARTIAL', 'PAID'], default: 'PAID' },
    journalEntryId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    idempotencyKey: { type: String, default: undefined },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
saleSchema.index({ companyId: 1, invoiceNumber: 1 }, { unique: true });
saleSchema.index(
  { companyId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

const invoiceSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    saleId: { type: Schema.Types.ObjectId, ref: 'Sale', required: true, unique: true },
    invoiceNumber: { type: String, required: true },
    irn: { type: String, default: '' },
    qrPayload: { type: String, default: '' },
    printCount: { type: Number, default: 0 },
    lastPrintedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const licenseSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', default: null },
    licenseType: {
      type: String,
      enum: ['GST_REGISTRATION', 'PAN_CARD', 'TRADE_LICENSE', 'FSSAI', 'SHOP_ESTABLISHMENT', 'UDYAM_MSME', 'OTHER'],
      required: true,
    },
    title: { type: String, required: true },
    registrationNumber: { type: String, required: true },
    issuingAuthority: { type: String, default: '' },
    issueDate: { type: Date, required: true },
    expiryDate: { type: Date, default: null, index: true },
    reminderDaysBefore: { type: Number, default: 30 },
    status: { type: String, enum: ['ACTIVE', 'EXPIRING_SOON', 'EXPIRED', 'RENEWAL_PENDING'], default: 'ACTIVE' },
    documentName: { type: String, default: '' },
    documentMime: { type: String, default: '' },
    documentBase64: { type: String, default: '' },
    history: [
      {
        date: { type: Date, default: Date.now },
        note: String,
        updatedBy: String,
      },
    ],
  },
  { timestamps: true }
);

const importJobSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    filename: { type: String, required: true },
    sourcePath: { type: String, default: '' },
    format: { type: String, enum: ['XLSX', 'CSV', 'XML', 'JSON'], required: true },
    targetModule: { type: String, enum: ['PRODUCTS', 'CUSTOMERS', 'SUPPLIERS', 'OPENING_BALANCES'], required: true },
    mapping: { type: Schema.Types.Mixed, default: {} },
    totalRows: { type: Number, default: 0 },
    importedCount: { type: Number, default: 0 },
    skippedDuplicates: { type: Number, default: 0 },
    errorCount: { type: Number, default: 0 },
    errors: { type: [String], default: [] },
    // Retained for compatibility with earlier jobs; new jobs use MigrationImportItem.
    importedEntityIds: { type: [Schema.Types.ObjectId], default: [] },
    lastProcessedRow: { type: Number, default: 0 },
    failureReason: { type: String, default: '' },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    workerHeartbeatAt: { type: Date, default: null },
    status: { type: String, enum: ['QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'ROLLED_BACK'], default: 'QUEUED', index: true },
  },
  { timestamps: true, suppressReservedKeysWarning: true }
);

const migrationImportItemSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    jobId: { type: Schema.Types.ObjectId, ref: 'ImportJob', required: true, index: true },
    targetModule: { type: String, enum: ['PRODUCTS', 'CUSTOMERS', 'SUPPLIERS', 'OPENING_BALANCES'], required: true },
    entityId: { type: Schema.Types.ObjectId, required: true },
  },
  { timestamps: true }
);
migrationImportItemSchema.index({ companyId: 1, jobId: 1, entityId: 1 }, { unique: true });

const tallySyncLogSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    direction: { type: String, enum: ['EXPORT', 'IMPORT'], required: true },
    financialYear: { type: String, required: true },
    includeVouchers: { type: Boolean, default: true },
    includeGstMasters: { type: Boolean, default: true },
    includeStockItems: { type: Boolean, default: true },
    recordsProcessed: { type: Number, default: 0 },
    duplicatesSkipped: { type: Number, default: 0 },
    status: { type: String, enum: ['SUCCESS', 'PARTIAL', 'FAILED'], default: 'SUCCESS' },
    summary: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const Customer = mongoose.models.Customer || mongoose.model('Customer', customerSchema);
export const Supplier = mongoose.models.Supplier || mongoose.model('Supplier', supplierSchema);
export const Contact = mongoose.models.Contact || mongoose.model('Contact', contactSchema);
export const Purchase = mongoose.models.Purchase || mongoose.model('Purchase', purchaseSchema);
export const PurchaseItem = mongoose.models.PurchaseItem || mongoose.model('PurchaseItem', purchaseItemSchema);
export const Sale = mongoose.models.Sale || mongoose.model('Sale', saleSchema);
export const SaleItem = mongoose.models.SaleItem || mongoose.model('SaleItem', saleItemSchema);
export const Invoice = mongoose.models.Invoice || mongoose.model('Invoice', invoiceSchema);
export const License = mongoose.models.License || mongoose.model('License', licenseSchema);
export const ImportJob = mongoose.models.ImportJob || mongoose.model('ImportJob', importJobSchema);
export const MigrationImportItem = mongoose.models.MigrationImportItem || mongoose.model('MigrationImportItem', migrationImportItemSchema);
export const TallySyncLog = mongoose.models.TallySyncLog || mongoose.model('TallySyncLog', tallySyncLogSchema);
