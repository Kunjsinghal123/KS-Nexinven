import { Router } from 'express';
import { z } from 'zod';
import { runInTransaction } from '../config/db';
import {
  Account,
  Customer,
  Expense,
  JournalEntry,
  LedgerEntry,
  Payment,
  Supplier,
} from '../models';
import { AuthenticatedRequest, requireAuth, requirePermission } from '../middleware/auth';
import {
  computeFinancialStatements,
  postJournalEntry,
  recordAuditLog,
} from '../services/accountingService';
import { dec128ToNumber, dec128ToPaise, paiseToDec128 } from '../utils/decimal';
import { fromPaise, toPaise } from '../../shared/decimal';
import { SYSTEM_ACCOUNT_CODES } from '../../shared/constants';

export const financeRouter = Router();

financeRouter.get('/accounts', requireAuth, requirePermission('finance:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const accounts = await Account.find({ companyId: req.auth!.companyId, isDeleted: false })
      .sort({ code: 1 })
      .lean();
    res.json({
      accounts: accounts.map((a) => ({
        ...a,
        _id: String(a._id),
        openingBalance: dec128ToNumber(a.openingBalance),
        balance: dec128ToNumber(a.balance),
      })),
    });
  } catch (err) {
    next(err);
  }
});

const createAccountSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2).max(100),
  type: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']),
  normalBalance: z.enum(['DEBIT', 'CREDIT']),
  openingBalance: z.number().optional().default(0),
});

financeRouter.post('/accounts', requireAuth, requirePermission('finance:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = createAccountSchema.parse(req.body);
    const openingPaise = toPaise(input.openingBalance);
    const created = await Account.create({
      companyId: req.auth!.companyId,
      code: input.code.trim().toUpperCase(),
      name: input.name.trim(),
      type: input.type,
      normalBalance: input.normalBalance,
      openingBalance: paiseToDec128(openingPaise),
      balance: paiseToDec128(openingPaise),
    });
    res.status(201).json({ account: { ...created.toObject(), balance: fromPaise(openingPaise) } });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/statements', requireAuth, requirePermission('finance:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const statements = await computeFinancialStatements(req.auth!.companyId);
    res.json(statements);
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/journals', requireAuth, requirePermission('finance:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const journals = await JournalEntry.find({ companyId: req.auth!.companyId })
      .sort({ date: -1, createdAt: -1 })
      .limit(100)
      .lean();
    res.json({
      journals: journals.map((j) => ({
        ...j,
        _id: String(j._id),
        totalDebit: dec128ToNumber(j.totalDebit),
        totalCredit: dec128ToNumber(j.totalCredit),
        lines: j.lines.map((l: { accountCode: string; accountName: string; debit: unknown; credit: unknown; narration: string }) => ({
          ...l,
          debit: dec128ToNumber(l.debit as never),
          credit: dec128ToNumber(l.credit as never),
        })),
      })),
    });
  } catch (err) {
    next(err);
  }
});

const manualJournalSchema = z.object({
  narration: z.string().min(3),
  date: z.string().optional(),
  lines: z
    .array(
      z.object({
        accountId: z.string(),
        debit: z.number().min(0),
        credit: z.number().min(0),
        narration: z.string().optional(),
      })
    )
    .min(2),
});

financeRouter.post('/journals', requireAuth, requirePermission('finance:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = manualJournalSchema.parse(req.body);
    const entry = await runInTransaction(async (session) => {
      return postJournalEntry(
        {
          companyId: req.auth!.companyId,
          branchId: req.auth!.branchId,
          voucherType: 'JOURNAL',
          date: input.date ? new Date(input.date) : new Date(),
          narration: input.narration,
          lines: input.lines.map((l) => ({
            accountId: l.accountId,
            debitPaise: toPaise(l.debit),
            creditPaise: toPaise(l.credit),
            narration: l.narration,
          })),
          createdBy: req.auth!.userId,
        },
        session
      );
    });
    res.status(201).json({ journal: entry });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/ledger', requireAuth, requirePermission('finance:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const filter: Record<string, unknown> = { companyId: req.auth!.companyId };
    if (req.query.accountId) filter.accountId = String(req.query.accountId);
    const entries = await LedgerEntry.find(filter)
      .populate('accountId', 'code name')
      .sort({ date: -1, createdAt: -1 })
      .limit(150)
      .lean();
    res.json({
      entries: entries.map((e) => ({
        ...e,
        _id: String(e._id),
        debit: dec128ToNumber(e.debit),
        credit: dec128ToNumber(e.credit),
        runningBalance: dec128ToNumber(e.runningBalance),
      })),
    });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/books', requireAuth, requirePermission('finance:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const companyId = req.auth!.companyId;
    const [cashAcc, bankAcc] = await Promise.all([
      Account.findOne({ companyId, code: SYSTEM_ACCOUNT_CODES.CASH }).lean(),
      Account.findOne({ companyId, code: SYSTEM_ACCOUNT_CODES.BANK_UPI }).lean(),
    ]);
    const [cashEntries, bankEntries, dayBook] = await Promise.all([
      cashAcc
        ? LedgerEntry.find({ companyId, accountId: cashAcc._id }).sort({ date: -1 }).limit(60).lean()
        : [],
      bankAcc
        ? LedgerEntry.find({ companyId, accountId: bankAcc._id }).sort({ date: -1 }).limit(60).lean()
        : [],
      JournalEntry.find({ companyId }).sort({ date: -1 }).limit(60).lean(),
    ]);

    const mapLedger = (list: Array<Record<string, unknown>>) =>
      list.map((e) => ({
        ...e,
        _id: String(e._id),
        debit: dec128ToNumber(e.debit as never),
        credit: dec128ToNumber(e.credit as never),
        runningBalance: dec128ToNumber(e.runningBalance as never),
      }));

    res.json({
      cashBalance: dec128ToNumber(cashAcc?.balance),
      bankBalance: dec128ToNumber(bankAcc?.balance),
      cashBook: mapLedger(cashEntries as Array<Record<string, unknown>>),
      bankBook: mapLedger(bankEntries as Array<Record<string, unknown>>),
      dayBook: dayBook.map((d) => ({
        _id: String(d._id),
        voucherNumber: d.voucherNumber,
        voucherType: d.voucherType,
        date: d.date,
        narration: d.narration,
        amount: dec128ToNumber(d.totalDebit),
      })),
    });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/payments', requireAuth, requirePermission('finance:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const payments = await Payment.find({ companyId: req.auth!.companyId })
      .sort({ date: -1 })
      .limit(100)
      .lean();
    res.json({
      payments: payments.map((p) => ({
        ...p,
        _id: String(p._id),
        amount: dec128ToNumber(p.amount),
      })),
    });
  } catch (err) {
    next(err);
  }
});

const createPaymentSchema = z.object({
  direction: z.enum(['RECEIPT', 'PAYMENT']),
  partyType: z.enum(['CUSTOMER', 'SUPPLIER']),
  partyId: z.string(),
  mode: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'CHEQUE']),
  amount: z.number().positive(),
  transactionRef: z.string().optional().default(''),
  notes: z.string().optional().default(''),
});

financeRouter.post('/payments', requireAuth, requirePermission('finance:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = createPaymentSchema.parse(req.body);
    const result = await runInTransaction(async (session) => {
      const amountPaise = toPaise(input.amount);
      const bankOrCashCode =
        input.mode === 'CASH' ? SYSTEM_ACCOUNT_CODES.CASH : SYSTEM_ACCOUNT_CODES.BANK_UPI;

      let partyName = '';
      if (input.partyType === 'CUSTOMER') {
        const cust = await Customer.findOne({ _id: input.partyId, companyId: req.auth!.companyId }).session(session);
        if (!cust) throw new Error('Customer not found');
        partyName = cust.name;
        const prev = dec128ToPaise(cust.outstandingBalance);
        cust.outstandingBalance = paiseToDec128(Math.max(0, prev - amountPaise));
        await cust.save({ session });
      } else {
        const sup = await Supplier.findOne({ _id: input.partyId, companyId: req.auth!.companyId }).session(session);
        if (!sup) throw new Error('Supplier not found');
        partyName = sup.name;
        const prev = dec128ToPaise(sup.outstandingBalance);
        sup.outstandingBalance = paiseToDec128(Math.max(0, prev - amountPaise));
        await sup.save({ session });
      }

      const lines =
        input.direction === 'RECEIPT'
          ? [
              { accountCode: bankOrCashCode, debitPaise: amountPaise, creditPaise: 0 },
              {
                accountCode: SYSTEM_ACCOUNT_CODES.ACCOUNTS_RECEIVABLE,
                debitPaise: 0,
                creditPaise: amountPaise,
                partyType: 'CUSTOMER' as const,
                partyId: input.partyId,
              },
            ]
          : [
              {
                accountCode: SYSTEM_ACCOUNT_CODES.ACCOUNTS_PAYABLE,
                debitPaise: amountPaise,
                creditPaise: 0,
                partyType: 'SUPPLIER' as const,
                partyId: input.partyId,
              },
              { accountCode: bankOrCashCode, debitPaise: 0, creditPaise: amountPaise },
            ];

      const journal = await postJournalEntry(
        {
          companyId: req.auth!.companyId,
          branchId: req.auth!.branchId,
          voucherType: input.direction,
          narration: `${input.direction} voucher (${input.mode}) - ${partyName}`,
          lines,
          createdBy: req.auth!.userId,
        },
        session
      );

      const count = await Payment.countDocuments({ companyId: req.auth!.companyId }).session(session);
      const [payment] = await Payment.create(
        [
          {
            companyId: req.auth!.companyId,
            branchId: req.auth!.branchId,
            voucherNumber: `${input.direction === 'RECEIPT' ? 'RCP' : 'PAY'}-${String(count + 1).padStart(5, '0')}`,
            direction: input.direction,
            partyType: input.partyType,
            partyId: input.partyId,
            partyName,
            referenceType: 'ON_ACCOUNT',
            mode: input.mode,
            amount: paiseToDec128(amountPaise),
            transactionRef: input.transactionRef,
            notes: input.notes,
            journalEntryId: journal._id,
            createdBy: req.auth!.userId,
          },
        ],
        { session }
      );

      await recordAuditLog(
        {
          companyId: req.auth!.companyId,
          userId: req.auth!.userId,
          userEmail: req.auth!.email,
          action: `${input.direction}_VOUCHER`,
          module: 'FINANCE',
          entityId: String(payment._id),
          summary: `${input.direction} of INR ${fromPaise(amountPaise).toFixed(2)} for ${partyName}`,
        },
        session
      );

      return payment;
    });

    res.status(201).json({ payment: { ...result.toObject(), amount: dec128ToNumber(result.amount) } });
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/expenses', requireAuth, requirePermission('finance:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const expenses = await Expense.find({ companyId: req.auth!.companyId }).sort({ date: -1 }).limit(100).lean();
    res.json({
      expenses: expenses.map((e) => ({
        ...e,
        _id: String(e._id),
        amount: dec128ToNumber(e.amount),
        gstAmount: dec128ToNumber(e.gstAmount),
      })),
    });
  } catch (err) {
    next(err);
  }
});

const createExpenseSchema = z.object({
  category: z.string().min(2),
  vendorName: z.string().optional().default(''),
  paymentMode: z.enum(['CASH', 'UPI', 'BANK_TRANSFER', 'CARD']),
  amount: z.number().positive(),
  notes: z.string().optional().default(''),
});

financeRouter.post('/expenses', requireAuth, requirePermission('finance:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = createExpenseSchema.parse(req.body);
    const expense = await runInTransaction(async (session) => {
      const amountPaise = toPaise(input.amount);
      const payCode =
        input.paymentMode === 'CASH' ? SYSTEM_ACCOUNT_CODES.CASH : SYSTEM_ACCOUNT_CODES.BANK_UPI;
      const expAcc = await Account.findOne({
        companyId: req.auth!.companyId,
        code: SYSTEM_ACCOUNT_CODES.OPERATING_EXPENSES,
      }).session(session);
      if (!expAcc) throw new Error('Operating expense account missing');

      const journal = await postJournalEntry(
        {
          companyId: req.auth!.companyId,
          branchId: req.auth!.branchId,
          voucherType: 'EXPENSE',
          narration: `${input.category} expense${input.vendorName ? ` (${input.vendorName})` : ''}`,
          lines: [
            { accountCode: SYSTEM_ACCOUNT_CODES.OPERATING_EXPENSES, debitPaise: amountPaise, creditPaise: 0 },
            { accountCode: payCode, debitPaise: 0, creditPaise: amountPaise },
          ],
          createdBy: req.auth!.userId,
        },
        session
      );

      const count = await Expense.countDocuments({ companyId: req.auth!.companyId }).session(session);
      const [created] = await Expense.create(
        [
          {
            companyId: req.auth!.companyId,
            branchId: req.auth!.branchId,
            voucherNumber: `EXP-${String(count + 1).padStart(5, '0')}`,
            category: input.category,
            vendorName: input.vendorName,
            accountId: expAcc._id,
            paymentMode: input.paymentMode,
            amount: paiseToDec128(amountPaise),
            notes: input.notes,
            journalEntryId: journal._id,
            createdBy: req.auth!.userId,
          },
        ],
        { session }
      );
      return created;
    });
    res.status(201).json({ expense: { ...expense.toObject(), amount: dec128ToNumber(expense.amount) } });
  } catch (err) {
    next(err);
  }
});
