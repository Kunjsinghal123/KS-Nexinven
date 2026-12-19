import mongoose, { Schema, Types } from 'mongoose';
import { ALL_USER_ROLES, ROLE_PERMISSIONS, UserRoleName } from '../../shared/constants';

const dec0 = () => mongoose.Types.Decimal128.fromString('0.00');

const companySchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    legalName: { type: String, required: true, trim: true },
    accountCategory: { type: String, enum: ['BUSINESS', 'PROFESSIONAL'], default: 'BUSINESS' },
    businessCategory: { type: String, default: 'General Retail' },
    businessCategories: { type: [String], default: ['General Retail'] },
    gstin: { type: String, trim: true, uppercase: true, default: '' },
    pan: { type: String, trim: true, uppercase: true, default: '' },
    stateCode: { type: String, required: true, default: '27' },
    stateName: { type: String, required: true, default: 'Maharashtra' },
    city: { type: String, default: '' },
    pinCode: { type: String, default: '' },
    address: { type: String, default: '' },
    phone: { type: String, default: '' },
    email: { type: String, default: '' },
    upiId: { type: String, default: '' },
    bankAccountName: { type: String, default: '' },
    bankAccountNumber: { type: String, default: '' },
    bankIfsc: { type: String, default: '' },
    paymentInstructions: { type: String, default: '' },
    whatsappEnabled: { type: Boolean, default: true },
    whatsappConsentRequired: { type: Boolean, default: true },
    verificationStatus: {
      type: String,
      enum: ['PENDING_VERIFICATION', 'IN_PROGRESS', 'VERIFIED', 'FAILED', 'REVERIFICATION_REQUIRED'],
      default: 'VERIFIED',
    },
    activeSegments: {
      type: [String],
      enum: ['GROCERY', 'STATIONERY', 'FOOTWEAR', 'GARMENTS'],
      default: ['GROCERY', 'STATIONERY', 'FOOTWEAR', 'GARMENTS'],
    },
    currentFinancialYear: { type: String, default: '2026-27' },
    currency: { type: String, default: 'INR' },
    annualTurnoverCr: { type: Number, default: 0 },
    eInvoiceApplicable: { type: Boolean, default: false },
    schemaVersion: { type: Number, default: 2 },
  },
  { timestamps: true }
);

const branchSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    code: { type: String, required: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true },
    address: { type: String, default: '' },
    stateCode: { type: String, default: '27' },
    phone: { type: String, default: '' },
    gstin: { type: String, trim: true, uppercase: true, default: '' },
    isHeadOffice: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
branchSchema.index({ companyId: 1, code: 1 }, { unique: true });

const roleSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: {
      type: String,
      required: true,
      enum: ALL_USER_ROLES,
    },
    displayName: { type: String, required: true },
    permissions: {
      type: [String],
      default: function (this: { name?: UserRoleName }) {
        return this.name ? ROLE_PERMISSIONS[this.name] : [];
      },
    },
  },
  { timestamps: true }
);
roleSchema.index({ companyId: 1, name: 1 }, { unique: true });

const userSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    allowedBranchIds: [{ type: Schema.Types.ObjectId, ref: 'Branch' }],
    roleId: { type: Schema.Types.ObjectId, ref: 'Role', required: true },
    roleName: {
      type: String,
      required: true,
      enum: ALL_USER_ROLES,
    },
    roleNames: {
      type: [String],
      enum: ALL_USER_ROLES,
      default: [],
    },
    accountCategory: { type: String, enum: ['BUSINESS', 'PROFESSIONAL'], default: 'BUSINESS' },
    customPermissions: { type: [String], default: [] },
    revokedPermissions: { type: [String], default: [] },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    phone: { type: String, default: '', index: true },
    city: { type: String, default: '' },
    pinCode: { type: String, default: '' },
    stateName: { type: String, default: '' },
    passwordHash: { type: String, required: true, select: false },
    googleSub: { type: String, default: undefined, sparse: true, index: true },
    authProvider: { type: String, enum: ['LOCAL', 'GOOGLE', 'LINKED'], default: 'LOCAL' },
    verificationStatus: {
      type: String,
      enum: ['PENDING_VERIFICATION', 'IN_PROGRESS', 'VERIFIED', 'FAILED', 'REVERIFICATION_REQUIRED'],
      default: 'VERIFIED',
      index: true,
    },
    panMasked: { type: String, default: '' },
    aadhaarMasked: { type: String, default: '' },
    kycConsentAccepted: { type: Boolean, default: false },
    kycConsentAt: { type: Date, default: null },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date, default: null },
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
userSchema.index({ email: 1 }, { unique: true });

const financialYearSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    label: { type: String, required: true }, // e.g. 2026-27
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    isClosed: { type: Boolean, default: false },
    isCurrent: { type: Boolean, default: false },
    openingEquity: { type: Schema.Types.Decimal128, default: dec0 },
  },
  { timestamps: true }
);
financialYearSchema.index({ companyId: 1, label: 1 }, { unique: true });

const migrationSchema = new Schema(
  {
    version: { type: Number, required: true, unique: true },
    name: { type: String, required: true },
    appliedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

const auditLogSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    userEmail: { type: String, default: 'system' },
    action: { type: String, required: true, index: true },
    module: { type: String, required: true, index: true },
    entityType: { type: String, default: '' },
    entityId: { type: String, default: '' },
    summary: { type: String, required: true },
    metadata: { type: Schema.Types.Mixed, default: {} },
    ipAddress: { type: String, default: '' },
  },
  { timestamps: true }
);
auditLogSchema.index({ companyId: 1, createdAt: -1 });

const notificationSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
    type: { type: String, enum: ['LOW_STOCK', 'EXPIRY', 'LICENSE', 'GST', 'SYSTEM'], required: true },
    severity: { type: String, enum: ['INFO', 'WARNING', 'CRITICAL'], default: 'INFO' },
    title: { type: String, required: true },
    message: { type: String, required: true },
    isRead: { type: Boolean, default: false },
    linkModule: { type: String, default: '' },
  },
  { timestamps: true }
);
notificationSchema.index({ companyId: 1, isRead: 1, createdAt: -1 });

const backupRecordSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    filename: { type: String, required: true },
    format: { type: String, enum: ['JSON', 'ARCHIVE'], default: 'JSON' },
    collectionsCount: { type: Number, default: 0 },
    documentsCount: { type: Number, default: 0 },
    sizeBytes: { type: Number, default: 0 },
    checksum: { type: String, default: '' },
    status: { type: String, enum: ['COMPLETED', 'RESTORED', 'FAILED'], default: 'COMPLETED' },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

export const Company = mongoose.models.Company || mongoose.model('Company', companySchema);
export const Branch = mongoose.models.Branch || mongoose.model('Branch', branchSchema);
export const Role = mongoose.models.Role || mongoose.model('Role', roleSchema);
export const User = mongoose.models.User || mongoose.model('User', userSchema);
export const FinancialYear = mongoose.models.FinancialYear || mongoose.model('FinancialYear', financialYearSchema);
export const Migration = mongoose.models.Migration || mongoose.model('Migration', migrationSchema);
export const AuditLog = mongoose.models.AuditLog || mongoose.model('AuditLog', auditLogSchema);
export const Notification = mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
export const BackupRecord = mongoose.models.BackupRecord || mongoose.model('BackupRecord', backupRecordSchema);

export type ObjectIdLike = Types.ObjectId | string;
