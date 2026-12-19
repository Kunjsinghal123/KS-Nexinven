import mongoose, { Schema } from 'mongoose';

const verificationAuditEntrySchema = new Schema(
  {
    step: { type: String, required: true },
    status: { type: String, required: true },
    message: { type: String, default: '' },
    providerName: { type: String, default: 'MockIdentityVerificationProvider' },
    isMockProvider: { type: Boolean, default: true },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

/**
 * Stores identity verification metadata without ever storing full Aadhaar numbers or OTPs.
 */
const verificationRecordSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    panMasked: { type: String, default: '' },
    panEncrypted: { type: String, default: '' },
    panHash: { type: String, default: '' },
    panStatus: {
      type: String,
      enum: ['PENDING_VERIFICATION', 'IN_PROGRESS', 'VERIFIED', 'FAILED', 'REVERIFICATION_REQUIRED'],
      default: 'PENDING_VERIFICATION',
    },
    panVerifiedAt: { type: Date, default: null },
    aadhaarMasked: { type: String, default: '' },
    aadhaarLast4Hash: { type: String, default: '' },
    aadhaarStatus: {
      type: String,
      enum: ['PENDING_VERIFICATION', 'IN_PROGRESS', 'VERIFIED', 'FAILED', 'REVERIFICATION_REQUIRED'],
      default: 'PENDING_VERIFICATION',
    },
    aadhaarVerifiedAt: { type: Date, default: null },
    overallStatus: {
      type: String,
      enum: ['PENDING_VERIFICATION', 'IN_PROGRESS', 'VERIFIED', 'FAILED', 'REVERIFICATION_REQUIRED'],
      default: 'PENDING_VERIFICATION',
      index: true,
    },
    providerName: { type: String, default: 'MockIdentityVerificationProvider' },
    isMockProvider: { type: Boolean, default: true },
    consentAccepted: { type: Boolean, default: false },
    consentAt: { type: Date, default: null },
    consentText: { type: String, default: '' },
    activatedAt: { type: Date, default: null },
    lastError: { type: String, default: '' },
    auditHistory: { type: [verificationAuditEntrySchema], default: [] },
  },
  { timestamps: true }
);

const passwordResetTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true, index: true },
    expiresAt: { type: Date, required: true, index: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const sharedDocumentItemSchema = new Schema(
  {
    productName: { type: String, required: true },
    sku: { type: String, default: '' },
    hsnCode: { type: String, default: '' },
    qty: { type: Number, required: true, min: 0.001 },
    unit: { type: String, default: 'PCS' },
    unitPrice: { type: Number, required: true, min: 0 },
    gstRate: { type: Number, default: 0 },
    taxableValue: { type: Number, required: true },
    taxAmount: { type: Number, default: 0 },
    lineTotal: { type: Number, required: true },
  },
  { _id: false }
);

const sharedDocumentSchema = new Schema(
  {
    senderCompanyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    senderCompanyName: { type: String, required: true },
    senderGstin: { type: String, default: '' },
    senderEmail: { type: String, default: '' },
    senderPhone: { type: String, default: '' },
    senderStateCode: { type: String, default: '27' },
    receiverCompanyId: { type: Schema.Types.ObjectId, ref: 'Company', default: null, index: true },
    receiverCompanyName: { type: String, default: '' },
    receiverEmailOrGstin: { type: String, required: true, trim: true },
    receiverPhone: { type: String, default: '' },
    documentType: {
      type: String,
      enum: ['TAX_INVOICE', 'PROFORMA', 'QUOTATION', 'PURCHASE_ORDER', 'BILL_OF_SUPPLY', 'DELIVERY_CHALLAN'],
      default: 'TAX_INVOICE',
    },
    documentNumber: { type: String, required: true, trim: true },
    documentDate: { type: Date, default: Date.now },
    items: { type: [sharedDocumentItemSchema], default: [] },
    taxableTotal: { type: Number, required: true, default: 0 },
    taxTotal: { type: Number, default: 0 },
    grandTotal: { type: Number, required: true, default: 0 },
    isInterState: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ['SHARED', 'ACCEPTED', 'REJECTED', 'CANCELLED'],
      default: 'SHARED',
      index: true,
    },
    linkedSaleId: { type: Schema.Types.ObjectId, ref: 'Sale', default: null },
    linkedPurchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase', default: null },
    whatsappShareStatus: {
      type: String,
      enum: ['NOT_SENT', 'INITIATED_CLICK_TO_WA', 'QUEUED', 'SENT', 'DELIVERED', 'FAILED'],
      default: 'NOT_SENT',
    },
    notes: { type: String, default: '' },
    responseNote: { type: String, default: '' },
    respondedAt: { type: Date, default: null },
    respondedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);
sharedDocumentSchema.index({ senderCompanyId: 1, createdAt: -1 });
sharedDocumentSchema.index({ receiverCompanyId: 1, status: 1, createdAt: -1 });

const deliveryOrderSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    saleId: { type: Schema.Types.ObjectId, ref: 'Sale', default: null },
    invoiceNumber: { type: String, default: '' },
    customerName: { type: String, required: true, trim: true },
    customerPhone: { type: String, default: '' },
    deliveryAddress: { type: String, required: true, trim: true },
    itemsSummary: { type: String, default: '' },
    assignedToUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    assignedToName: { type: String, default: '' },
    status: {
      type: String,
      enum: ['ASSIGNED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED'],
      default: 'ASSIGNED',
      index: true,
    },
    scheduledDate: { type: Date, default: Date.now },
    deliveredAt: { type: Date, default: null },
    recipientName: { type: String, default: '' },
    proofNote: { type: String, default: '' },
    failureReason: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
deliveryOrderSchema.index({ companyId: 1, status: 1, createdAt: -1 });

const messageLogSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    channel: {
      type: String,
      enum: ['WHATSAPP_LINK', 'WHATSAPP_CLOUD_API'],
      required: true,
    },
    recipientPhone: { type: String, required: true, trim: true },
    recipientName: { type: String, default: '' },
    documentType: { type: String, default: 'GENERAL' },
    referenceId: { type: String, default: '' },
    referenceNumber: { type: String, default: '' },
    consentConfirmed: { type: Boolean, required: true, default: false },
    status: {
      type: String,
      enum: ['INITIATED_CLICK_TO_WA', 'QUEUED', 'SENT', 'DELIVERED', 'FAILED'],
      default: 'INITIATED_CLICK_TO_WA',
      index: true,
    },
    providerMessageId: { type: String, default: '' },
    errorMessage: { type: String, default: '' },
    previewText: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
messageLogSchema.index({ companyId: 1, createdAt: -1 });

const professionalClientSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    ownerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true, trim: true },
    companyName: { type: String, default: '', trim: true },
    clientType: {
      type: String,
      enum: ['BUSINESS', 'INDIVIDUAL', 'CORPORATE', 'NGO_TRUST'],
      default: 'BUSINESS',
    },
    email: { type: String, default: '', trim: true, lowercase: true },
    phone: { type: String, default: '', trim: true },
    panMasked: { type: String, default: '' },
    gstin: { type: String, default: '', uppercase: true, trim: true },
    status: { type: String, enum: ['ACTIVE', 'ON_HOLD', 'INACTIVE'], default: 'ACTIVE' },
    assignedToUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    notes: { type: String, default: '' },
    documentsRequested: [
      {
        title: { type: String, required: true },
        status: { type: String, enum: ['REQUESTED', 'RECEIVED', 'VERIFIED'], default: 'REQUESTED' },
        updatedAt: { type: Date, default: Date.now },
      },
    ],
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);
professionalClientSchema.index({ companyId: 1, isDeleted: 1, createdAt: -1 });

const complianceTaskSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    clientId: { type: Schema.Types.ObjectId, ref: 'ProfessionalClient', default: null },
    clientName: { type: String, required: true, trim: true },
    category: {
      type: String,
      enum: ['GST', 'INCOME_TAX', 'TDS', 'ROC_MCA', 'LEGAL', 'AUDIT', 'OTHER'],
      default: 'GST',
    },
    title: { type: String, required: true, trim: true },
    dueDate: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: ['PENDING', 'IN_PROGRESS', 'PREPARED', 'FILED_CONFIRMED', 'OVERDUE'],
      default: 'PENDING',
    },
    assignedToUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    filingReference: { type: String, default: '' },
    notes: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
complianceTaskSchema.index({ companyId: 1, dueDate: 1 });

const legalCaseSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    clientId: { type: Schema.Types.ObjectId, ref: 'ProfessionalClient', default: null },
    clientName: { type: String, required: true, trim: true },
    caseNumber: { type: String, required: true, trim: true },
    title: { type: String, required: true, trim: true },
    courtOrForum: { type: String, default: '', trim: true },
    opposingParty: { type: String, default: '', trim: true },
    status: {
      type: String,
      enum: ['ACTIVE', 'HEARING_SCHEDULED', 'STAYED', 'DISPOSED'],
      default: 'ACTIVE',
      index: true,
    },
    nextHearingDate: { type: Date, default: null, index: true },
    assignedToUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    notes: { type: String, default: '' },
    documents: [
      {
        name: { type: String, required: true },
        addedAt: { type: Date, default: Date.now },
      },
    ],
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
legalCaseSchema.index({ companyId: 1, nextHearingDate: 1 });

export const VerificationRecord =
  mongoose.models.VerificationRecord || mongoose.model('VerificationRecord', verificationRecordSchema);
export const PasswordResetToken =
  mongoose.models.PasswordResetToken || mongoose.model('PasswordResetToken', passwordResetTokenSchema);
export const SharedDocument =
  mongoose.models.SharedDocument || mongoose.model('SharedDocument', sharedDocumentSchema);
export const DeliveryOrder =
  mongoose.models.DeliveryOrder || mongoose.model('DeliveryOrder', deliveryOrderSchema);
export const MessageLog =
  mongoose.models.MessageLog || mongoose.model('MessageLog', messageLogSchema);
export const ProfessionalClient =
  mongoose.models.ProfessionalClient || mongoose.model('ProfessionalClient', professionalClientSchema);
export const ComplianceTask =
  mongoose.models.ComplianceTask || mongoose.model('ComplianceTask', complianceTaskSchema);
export const LegalCase =
  mongoose.models.LegalCase || mongoose.model('LegalCase', legalCaseSchema);
