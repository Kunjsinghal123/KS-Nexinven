import mongoose, { Schema } from 'mongoose';

const dec0 = () => mongoose.Types.Decimal128.fromString('0.00');

const accountSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    code: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    type: {
      type: String,
      required: true,
      enum: ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'],
    },
    subType: {
      type: String,
      enum: [
        'CASH',
        'BANK',
        'RECEIVABLE',
        'INVENTORY',
        'TAX_INPUT',
        'PAYABLE',
        'TAX_OUTPUT',
        'EQUITY',
        'REVENUE',
        'COGS',
        'OPERATING_EXPENSE',
        'OTHER',
      ],
      default: 'OTHER',
    },
    normalBalance: { type: String, enum: ['DEBIT', 'CREDIT'], required: true },
    openingBalance: { type: Schema.Types.Decimal128, default: dec0 },
    balance: { type: Schema.Types.Decimal128, default: dec0 },
    isSystem: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
accountSchema.index({ companyId: 1, code: 1 }, { unique: true });

const journalLineSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true },
    accountCode: { type: String, required: true },
    accountName: { type: String, required: true },
    debit: { type: Schema.Types.Decimal128, default: dec0 },
    credit: { type: Schema.Types.Decimal128, default: dec0 },
    narration: { type: String, default: '' },
  },
  { _id: false }
);

const journalEntrySchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    voucherNumber: { type: String, required: true },
    voucherType: {
      type: String,
      required: true,
      enum: ['SALES', 'PURCHASE', 'RECEIPT', 'PAYMENT', 'EXPENSE', 'JOURNAL', 'SALES_RETURN', 'PURCHASE_RETURN', 'OPENING'],
    },
    date: { type: Date, required: true, default: Date.now, index: true },
    financialYear: { type: String, required: true, default: '2026-27' },
    referenceType: { type: String, default: '' },
    referenceId: { type: Schema.Types.ObjectId, default: null },
    referenceNumber: { type: String, default: '' },
    narration: { type: String, required: true },
    lines: {
      type: [journalLineSchema],
      validate: [(v: unknown[]) => Array.isArray(v) && v.length >= 2, 'Journal entry requires at least 2 lines'],
    },
    totalDebit: { type: Schema.Types.Decimal128, required: true },
    totalCredit: { type: Schema.Types.Decimal128, required: true },
    idempotencyKey: { type: String, default: undefined },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
journalEntrySchema.index({ companyId: 1, voucherNumber: 1 }, { unique: true });
journalEntrySchema.index(
  { companyId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

const ledgerEntrySchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    journalEntryId: { type: Schema.Types.ObjectId, ref: 'JournalEntry', required: true, index: true },
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
    partyType: { type: String, enum: ['NONE', 'CUSTOMER', 'SUPPLIER'], default: 'NONE' },
    partyId: { type: Schema.Types.ObjectId, default: null, index: true },
    date: { type: Date, required: true, index: true },
    voucherNumber: { type: String, required: true },
    voucherType: { type: String, required: true },
    debit: { type: Schema.Types.Decimal128, default: dec0 },
    credit: { type: Schema.Types.Decimal128, default: dec0 },
    runningBalance: { type: Schema.Types.Decimal128, default: dec0 },
    narration: { type: String, default: '' },
  },
  { timestamps: true }
);
ledgerEntrySchema.index({ companyId: 1, accountId: 1, date: 1 });
ledgerEntrySchema.index({ companyId: 1, partyType: 1, partyId: 1, date: 1 });

const paymentSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    voucherNumber: { type: String, required: true },
    direction: { type: String, enum: ['RECEIPT', 'PAYMENT'], required: true },
    partyType: { type: String, enum: ['CUSTOMER', 'SUPPLIER', 'OTHER'], required: true },
    partyId: { type: Schema.Types.ObjectId, default: null },
    partyName: { type: String, required: true },
    referenceType: { type: String, enum: ['SALE', 'PURCHASE', 'ON_ACCOUNT', 'TAX'], default: 'ON_ACCOUNT' },
    referenceId: { type: Schema.Types.ObjectId, default: null },
    mode: { type: String, enum: ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'CHEQUE'], required: true },
    amount: { type: Schema.Types.Decimal128, required: true },
    date: { type: Date, default: Date.now, index: true },
    transactionRef: { type: String, default: '' },
    notes: { type: String, default: '' },
    journalEntryId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    idempotencyKey: { type: String, default: undefined },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
paymentSchema.index({ companyId: 1, voucherNumber: 1 }, { unique: true });
paymentSchema.index(
  { companyId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);

const expenseSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    voucherNumber: { type: String, required: true },
    category: { type: String, required: true },
    vendorName: { type: String, default: '' },
    accountId: { type: Schema.Types.ObjectId, ref: 'Account', required: true },
    paymentMode: { type: String, enum: ['CASH', 'UPI', 'BANK_TRANSFER', 'CARD'], default: 'CASH' },
    amount: { type: Schema.Types.Decimal128, required: true },
    gstAmount: { type: Schema.Types.Decimal128, default: dec0 },
    date: { type: Date, default: Date.now, index: true },
    notes: { type: String, default: '' },
    journalEntryId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
expenseSchema.index({ companyId: 1, voucherNumber: 1 }, { unique: true });

const taxRecordSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    taxType: { type: String, enum: ['GST_OUTPUT', 'GST_INPUT', 'GST_PAYMENT', 'TDS', 'TCS', 'INCOME_TAX'], required: true },
    period: { type: String, required: true, index: true }, // YYYY-MM
    referenceType: { type: String, required: true },
    referenceId: { type: Schema.Types.ObjectId, default: null },
    referenceNumber: { type: String, default: '' },
    partyName: { type: String, default: '' },
    partyGstin: { type: String, default: '' },
    hsnCode: { type: String, default: '' },
    gstRate: { type: Number, default: 0 },
    taxableValue: { type: Schema.Types.Decimal128, default: dec0 },
    cgst: { type: Schema.Types.Decimal128, default: dec0 },
    sgst: { type: Schema.Types.Decimal128, default: dec0 },
    igst: { type: Schema.Types.Decimal128, default: dec0 },
    tdsOrTcsAmount: { type: Schema.Types.Decimal128, default: dec0 },
    status: { type: String, enum: ['RECORDED', 'PAID', 'CLAIMED', 'HELD', 'REVERSED'], default: 'RECORDED' },
    notes: { type: String, default: '' },
    date: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
taxRecordSchema.index({ companyId: 1, taxType: 1, period: 1 });

export const Account = mongoose.models.Account || mongoose.model('Account', accountSchema);
export const JournalEntry = mongoose.models.JournalEntry || mongoose.model('JournalEntry', journalEntrySchema);
export const LedgerEntry = mongoose.models.LedgerEntry || mongoose.model('LedgerEntry', ledgerEntrySchema);
export const Payment = mongoose.models.Payment || mongoose.model('Payment', paymentSchema);
export const Expense = mongoose.models.Expense || mongoose.model('Expense', expenseSchema);
export const TaxRecord = mongoose.models.TaxRecord || mongoose.model('TaxRecord', taxRecordSchema);
