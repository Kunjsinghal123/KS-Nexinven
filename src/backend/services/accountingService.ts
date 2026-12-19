
import mongoose from 'mongoose';
import {
  Account,
  AuditLog,
  JournalEntry,
  LedgerEntry,
  Notification,
} from '../models';
import {
  dec128ToNumber,
  dec128ToPaise,
  paiseToDec128,
} from '../utils/decimal';
import { fromPaise } from '../../shared/decimal';
import { SYSTEM_ACCOUNT_CODES } from '../../shared/constants';

export interface JournalLineInput {
  accountCode?: string;
  accountId?: string;
  debitPaise: number;
  creditPaise: number;
  narration?: string;
  partyType?: 'NONE' | 'CUSTOMER' | 'SUPPLIER';
  partyId?: string | null;
}

export interface PostJournalParams {
  companyId: string;
  branchId: string;
  voucherType:
    | 'SALES'
    | 'PURCHASE'
    | 'RECEIPT'
    | 'PAYMENT'
    | 'EXPENSE'
    | 'JOURNAL'
    | 'SALES_RETURN'
    | 'PURCHASE_RETURN'
    | 'OPENING';
  date?: Date;
  financialYear?: string;
  referenceType?: string;
  referenceId?: string | null;
  referenceNumber?: string;
  narration: string;
  lines: JournalLineInput[];
  idempotencyKey?: string;
  createdBy?: string;
}

/**
 * Default system accounts.
 *
 * IMPORTANT:
 * Only constants defined in shared/constants.ts are used here.
 * Existing account balances are never overwritten by this setup.
 */
const DEFAULT_ACCOUNTS = [
  {
    code: SYSTEM_ACCOUNT_CODES.CASH,
    name: 'Cash in Hand',
    type: 'ASSET',
    subType: 'CASH',
    normalBalance: 'DEBIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.BANK,
    name: 'Bank & UPI Settlement Account',
    type: 'ASSET',
    subType: 'BANK',
    normalBalance: 'DEBIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.RECEIVABLE,
    name: 'Accounts Receivable (Debtors)',
    type: 'ASSET',
    subType: 'RECEIVABLE',
    normalBalance: 'DEBIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.INVENTORY,
    name: 'Inventory Stock in Hand',
    type: 'ASSET',
    subType: 'INVENTORY',
    normalBalance: 'DEBIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.INPUT_CGST,
    name: 'Input CGST Credit',
    type: 'ASSET',
    subType: 'TAX_INPUT',
    normalBalance: 'DEBIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.INPUT_SGST,
    name: 'Input SGST Credit',
    type: 'ASSET',
    subType: 'TAX_INPUT',
    normalBalance: 'DEBIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.INPUT_IGST,
    name: 'Input IGST Credit',
    type: 'ASSET',
    subType: 'TAX_INPUT',
    normalBalance: 'DEBIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.PAYABLE,
    name: 'Accounts Payable (Creditors)',
    type: 'LIABILITY',
    subType: 'PAYABLE',
    normalBalance: 'CREDIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.OUTPUT_CGST,
    name: 'Output CGST Payable',
    type: 'LIABILITY',
    subType: 'TAX_OUTPUT',
    normalBalance: 'CREDIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.OUTPUT_SGST,
    name: 'Output SGST Payable',
    type: 'LIABILITY',
    subType: 'TAX_OUTPUT',
    normalBalance: 'CREDIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.OUTPUT_IGST,
    name: 'Output IGST Payable',
    type: 'LIABILITY',
    subType: 'TAX_OUTPUT',
    normalBalance: 'CREDIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.CAPITAL,
    name: 'Owner Capital Account',
    type: 'EQUITY',
    subType: 'EQUITY',
    normalBalance: 'CREDIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.SALES,
    name: 'Sales Revenue',
    type: 'INCOME',
    subType: 'REVENUE',
    normalBalance: 'CREDIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.PURCHASE,
    name: 'Purchase Account',
    type: 'EXPENSE',
    subType: 'OTHER',
    normalBalance: 'DEBIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.COGS,
    name: 'Cost of Goods Sold',
    type: 'EXPENSE',
    subType: 'COGS',
    normalBalance: 'DEBIT',
  },
  {
    code: SYSTEM_ACCOUNT_CODES.EXPENSE,
    name: 'Operating & Store Expenses',
    type: 'EXPENSE',
    subType: 'OTHER',
    normalBalance: 'DEBIT',
  },
] as const;

/**
 * Ensures all required system accounts exist for a company.
 *
 * - Creates missing accounts.
 * - Reactivates soft-deleted system accounts.
 * - Does not overwrite existing account balances.
 * - Does not overwrite opening balances.
 */
export async function ensureSystemAccounts(
  companyId: string,
  session?: mongoose.ClientSession
): Promise<void> {
  if (!companyId) {
    throw new Error('Company ID is required to initialize system accounts.');
  }

  for (const acc of DEFAULT_ACCOUNTS) {
    await Account.updateOne(
      {
        companyId,
        code: acc.code,
      },
      {
        $set: {
          isSystem: true,
          isActive: true,
          isDeleted: false,
          deletedAt: null,
        },
        $setOnInsert: {
          companyId,
          code: acc.code,
          name: acc.name,
          type: acc.type,
          subType: acc.subType,
          normalBalance: acc.normalBalance,
        },
      },
      {
        upsert: true,
        ...(session ? { session } : {}),
      }
    );
  }
}

/**
 * Generates a voucher number.
 */
export async function generateVoucherNumber(
  companyId: string,
  prefix: string,
  session?: mongoose.ClientSession
): Promise<string> {
  const countQuery = JournalEntry.countDocuments({ companyId });

  if (session) {
    countQuery.session(session);
  }

  const count = await countQuery;
  const rand = Math.floor(100 + Math.random() * 900);

  return `${prefix}-${new Date()
    .getFullYear()
    .toString()
    .slice(-2)}${String(count + 1).padStart(4, '0')}-${rand}`;
}

/**
 * Posts a balanced double-entry journal.
 *
 * System accounts are initialized before resolving journal lines.
 * All changes are performed inside the supplied MongoDB transaction.
 */
export async function postJournalEntry(
  params: PostJournalParams,
  session: mongoose.ClientSession
) {
  if (!params.companyId) {
    throw new Error('Company ID is required.');
  }

  if (!params.branchId) {
    throw new Error('Branch ID is required.');
  }

  if (!params.lines || !Array.isArray(params.lines)) {
    throw new Error('Journal lines are required.');
  }

  // Check idempotency before doing any account or balance updates.
  if (params.idempotencyKey) {
    const existing = await JournalEntry.findOne({
      companyId: params.companyId,
      idempotencyKey: params.idempotencyKey,
    }).session(session);

    if (existing) {
      return existing;
    }
  }

  // Ensure all default accounts exist before resolving journal lines.
  await ensureSystemAccounts(params.companyId, session);

  const nonZeroLines = params.lines.filter(
    (line) =>
      line.debitPaise > 0 || line.creditPaise > 0
  );

  if (nonZeroLines.length < 2) {
    throw new Error(
      'Double-entry journal requires at least two non-zero lines.'
    );
  }

  let totalDebitPaise = 0;
  let totalCreditPaise = 0;

  for (const line of nonZeroLines) {
    if (
      !Number.isFinite(line.debitPaise) ||
      !Number.isFinite(line.creditPaise)
    ) {
      throw new Error('Journal amounts must be valid numbers.');
    }

    if (line.debitPaise < 0 || line.creditPaise < 0) {
      throw new Error(
        'Negative debit or credit amounts are not permitted.'
      );
    }

    if (line.debitPaise > 0 && line.creditPaise > 0) {
      throw new Error(
        'A single journal line cannot carry both debit and credit.'
      );
    }

    if (!line.accountCode && !line.accountId) {
      throw new Error(
        'Every journal line must contain an account code or account ID.'
      );
    }

    totalDebitPaise += Math.round(line.debitPaise);
    totalCreditPaise += Math.round(line.creditPaise);
  }

  if (
    totalDebitPaise !== totalCreditPaise ||
    totalDebitPaise <= 0
  ) {
    throw new Error(
      `Unbalanced journal entry: Debit (${fromPaise(
        totalDebitPaise
      )}) != Credit (${fromPaise(totalCreditPaise)})`
    );
  }

  const voucherNumber = await generateVoucherNumber(
    params.companyId,
    params.voucherType.slice(0, 3),
    session
  );

  const resolvedLines: Array<{
    accountId: mongoose.Types.ObjectId;
    accountCode: string;
    accountName: string;
    debit: ReturnType<typeof paiseToDec128>;
    credit: ReturnType<typeof paiseToDec128>;
    narration: string;
  }> = [];

  const ledgerPayloads: Array<{
    accountId: mongoose.Types.ObjectId;
    debitPaise: number;
    creditPaise: number;
    runningBalancePaise: number;
    narration: string;
    partyType: 'NONE' | 'CUSTOMER' | 'SUPPLIER';
    partyId: string | null;
  }> = [];

  for (const line of nonZeroLines) {
    const query = line.accountId
      ? {
          _id: line.accountId,
          companyId: params.companyId,
          isDeleted: { $ne: true },
          isActive: { $ne: false },
        }
      : {
          code: line.accountCode,
          companyId: params.companyId,
          isDeleted: { $ne: true },
          isActive: { $ne: false },
        };

    const account = await Account.findOne(query).session(session);

    if (!account) {
      throw new Error(
        `Account not found or inactive for journal line (${
          line.accountCode || line.accountId
        }). Please verify the account setup.`
      );
    }

    const debitPaise = Math.round(line.debitPaise);
    const creditPaise = Math.round(line.creditPaise);

    const currentPaise = dec128ToPaise(account.balance);

    const delta =
      account.normalBalance === 'DEBIT'
        ? debitPaise - creditPaise
        : creditPaise - debitPaise;

    const nextPaise = currentPaise + delta;

    account.balance = paiseToDec128(nextPaise);

    await account.save({ session });

    resolvedLines.push({
      accountId: account._id,
      accountCode: account.code,
      accountName: account.name,
      debit: paiseToDec128(debitPaise),
      credit: paiseToDec128(creditPaise),
      narration: line.narration || params.narration,
    });

    ledgerPayloads.push({
      accountId: account._id,
      debitPaise,
      creditPaise,
      runningBalancePaise: nextPaise,
      narration: line.narration || params.narration,
      partyType: line.partyType || 'NONE',
      partyId: line.partyId || null,
    });
  }

  const entryDate = params.date || new Date();

  const [journal] = await JournalEntry.create(
    [
      {
        companyId: params.companyId,
        branchId: params.branchId,
        voucherNumber,
        voucherType: params.voucherType,
        date: entryDate,
        financialYear: params.financialYear || '2026-27',
        referenceType: params.referenceType || '',
        referenceId: params.referenceId || null,
        referenceNumber: params.referenceNumber || '',
        narration: params.narration,
        lines: resolvedLines,
        totalDebit: paiseToDec128(totalDebitPaise),
        totalCredit: paiseToDec128(totalCreditPaise),
        idempotencyKey: params.idempotencyKey,
        createdBy: params.createdBy || null,
      },
    ],
    { session }
  );

  await LedgerEntry.insertMany(
    ledgerPayloads.map((lp) => ({
      companyId: params.companyId,
      branchId: params.branchId,
      journalEntryId: journal._id,
      accountId: lp.accountId,
      partyType: lp.partyType,
      partyId: lp.partyId || null,
      date: entryDate,
      voucherNumber,
      voucherType: params.voucherType,
      debit: paiseToDec128(lp.debitPaise),
      credit: paiseToDec128(lp.creditPaise),
      runningBalance: paiseToDec128(lp.runningBalancePaise),
      narration: lp.narration,
    })),
    { session }
  );

  return journal;
}

/**
 * Records an audit log.
 */
export async function recordAuditLog(
  params: {
    companyId: string;
    branchId?: string;
    userId?: string;
    userEmail?: string;
    action: string;
    module: string;
    entityType?: string;
    entityId?: string;
    summary: string;
    metadata?: Record<string, unknown>;
  },
  session?: mongoose.ClientSession
) {
  await AuditLog.create(
    [params],
    session ? { session } : {}
  );
}

/**
 * Creates a system notification.
 */
export async function createSystemNotification(
  params: {
    companyId: string;
    branchId?: string;
    type: 'LOW_STOCK' | 'EXPIRY' | 'LICENSE' | 'GST' | 'SYSTEM';
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    title: string;
    message: string;
    linkModule?: string;
  },
  session?: mongoose.ClientSession
) {
  await Notification.create(
    [params],
    session ? { session } : {}
  );
}

/**
 * Computes trial balance, profit & loss and balance sheet.
 */
export async function computeFinancialStatements(
  companyId: string
) {
  const accounts = await Account.find({
    companyId,
    isDeleted: { $ne: true },
  })
    .sort({ code: 1 })
    .lean();

  let trialDebitPaise = 0;
  let trialCreditPaise = 0;

  const trialBalance = accounts.map((acc) => {
    const balPaise = dec128ToPaise(acc.balance);

    let debitPaise = 0;
    let creditPaise = 0;

    if (acc.normalBalance === 'DEBIT') {
      if (balPaise >= 0) {
        debitPaise = balPaise;
      } else {
        creditPaise = Math.abs(balPaise);
      }
    } else {
      if (balPaise >= 0) {
        creditPaise = balPaise;
      } else {
        debitPaise = Math.abs(balPaise);
      }
    }

    trialDebitPaise += debitPaise;
    trialCreditPaise += creditPaise;

    return {
      _id: String(acc._id),
      code: acc.code,
      name: acc.name,
      type: acc.type,
      subType: acc.subType,
      normalBalance: acc.normalBalance,
      balance: fromPaise(balPaise),
      debit: fromPaise(debitPaise),
      credit: fromPaise(creditPaise),
    };
  });

  const incomeRows = trialBalance.filter(
    (account) => account.type === 'INCOME'
  );

  const expenseRows = trialBalance.filter(
    (account) => account.type === 'EXPENSE'
  );

  const assetRows = trialBalance.filter(
    (account) => account.type === 'ASSET'
  );

  const liabilityRows = trialBalance.filter(
    (account) => account.type === 'LIABILITY'
  );

  const equityRows = trialBalance.filter(
    (account) => account.type === 'EQUITY'
  );

  const totalIncomePaise = incomeRows.reduce(
    (sum, row) =>
      sum + Math.round(row.balance * 100),
    0
  );

  const cogsPaise = expenseRows
    .filter((row) => row.subType === 'COGS')
    .reduce(
      (sum, row) =>
        sum + Math.round(row.balance * 100),
      0
    );

  const totalExpensePaise = expenseRows.reduce(
    (sum, row) =>
      sum + Math.round(row.balance * 100),
    0
  );

  const grossProfitPaise =
    totalIncomePaise - cogsPaise;

  const netProfitPaise =
    totalIncomePaise - totalExpensePaise;

  const totalAssetsPaise = assetRows.reduce(
    (sum, row) =>
      sum + Math.round(row.balance * 100),
    0
  );

  const totalLiabilitiesPaise = liabilityRows.reduce(
    (sum, row) =>
      sum + Math.round(row.balance * 100),
    0
  );

  const totalEquityPaise =
    equityRows.reduce(
      (sum, row) =>
        sum + Math.round(row.balance * 100),
      0
    ) + netProfitPaise;

  return {
    trialBalance,

    trialTotals: {
      totalDebit: fromPaise(trialDebitPaise),
      totalCredit: fromPaise(trialCreditPaise),
      isBalanced: trialDebitPaise === trialCreditPaise,
    },

    profitAndLoss: {
      income: incomeRows,
      expenses: expenseRows,
      totalIncome: fromPaise(totalIncomePaise),
      cogs: fromPaise(cogsPaise),
      grossProfit: fromPaise(grossProfitPaise),
      totalExpenses: fromPaise(totalExpensePaise),
      netProfit: fromPaise(netProfitPaise),
    },

    balanceSheet: {
      assets: assetRows,
      liabilities: liabilityRows,
      equity: equityRows,
      currentPeriodProfit: fromPaise(netProfitPaise),
      totalAssets: fromPaise(totalAssetsPaise),
      totalLiabilities: fromPaise(totalLiabilitiesPaise),
      totalEquityAndLiabilities: fromPaise(
        totalLiabilitiesPaise + totalEquityPaise
      ),
      isBalanced:
        totalAssetsPaise ===
        totalLiabilitiesPaise + totalEquityPaise,
    },
  };
}
