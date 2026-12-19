import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { MetricCard, ModalDialog, PageFrame } from '../components/ui/MotionPrimitives';
import { formatINR } from '../../shared/decimal';

type FinanceTab =
  | 'ACCOUNTS'
  | 'TRIAL_BALANCE'
  | 'PNL'
  | 'BALANCE_SHEET'
  | 'JOURNALS'
  | 'BOOKS'
  | 'PAYMENTS'
  | 'EXPENSES';

interface AccountRow {
  _id: string;
  code: string;
  name: string;
  type: string;
  normalBalance: string;
  balance: number;
  debit?: number;
  credit?: number;
}

export function FinanceView() {
  const [tab, setTab] = useState<FinanceTab>('ACCOUNTS');
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [statements, setStatements] = useState<{
    trialBalance: AccountRow[];
    trialTotals: { totalDebit: number; totalCredit: number; isBalanced: boolean };
    profitAndLoss: {
      income: AccountRow[];
      expenses: AccountRow[];
      totalIncome: number;
      cogs: number;
      grossProfit: number;
      totalExpenses: number;
      netProfit: number;
    };
    balanceSheet: {
      assets: AccountRow[];
      liabilities: AccountRow[];
      equity: AccountRow[];
      currentPeriodProfit: number;
      totalAssets: number;
      totalLiabilities: number;
      totalEquityAndLiabilities: number;
      isBalanced: boolean;
    };
  } | null>(null);
  const [journals, setJournals] = useState<Array<{ _id: string; voucherNumber: string; voucherType: string; date: string; narration: string; totalDebit: number; lines: Array<{ accountCode: string; accountName: string; debit: number; credit: number }> }>>([]);
  const [books, setBooks] = useState<{ cashBalance: number; bankBalance: number; cashBook: Array<{ _id: string; date: string; voucherNumber: string; narration: string; debit: number; credit: number; runningBalance: number }>; bankBook: Array<{ _id: string; date: string; voucherNumber: string; narration: string; debit: number; credit: number; runningBalance: number }>; dayBook: Array<{ _id: string; date: string; voucherNumber: string; voucherType: string; narration: string; amount: number }> } | null>(null);
  const [payments, setPayments] = useState<Array<{ _id: string; voucherNumber: string; direction: string; partyName: string; mode: string; amount: number; date: string }>>([]);
  const [expenses, setExpenses] = useState<Array<{ _id: string; voucherNumber: string; category: string; vendorName: string; paymentMode: string; amount: number; date: string }>>([]);
  const [customers, setCustomers] = useState<Array<{ _id: string; name: string; outstandingBalance: number }>>([]);
  const [suppliers, setSuppliers] = useState<Array<{ _id: string; name: string; outstandingBalance: number }>>([]);

  const [journalModal, setJournalModal] = useState(false);
  const [paymentModal, setPaymentModal] = useState(false);
  const [expenseModal, setExpenseModal] = useState(false);
  const [error, setError] = useState('');

  // Journal form
  const [jNarration, setJNarration] = useState('');
  const [jLines, setJLines] = useState<Array<{ accountId: string; debit: number; credit: number }>>([
    { accountId: '', debit: 0, credit: 0 },
    { accountId: '', debit: 0, credit: 0 },
  ]);

  // Payment form
  const [pDir, setPDir] = useState<'RECEIPT' | 'PAYMENT'>('RECEIPT');
  const [pPartyType, setPPartyType] = useState<'CUSTOMER' | 'SUPPLIER'>('CUSTOMER');
  const [pPartyId, setPPartyId] = useState('');
  const [pMode, setPMode] = useState<'CASH' | 'UPI' | 'BANK_TRANSFER' | 'CARD'>('UPI');
  const [pAmount, setPAmount] = useState(0);
  const [pRef, setPRef] = useState('');

  // Expense form
  const [eCategory, setECategory] = useState('Store Rent & Utilities');
  const [eVendor, setEVendor] = useState('');
  const [eMode, setEMode] = useState<'CASH' | 'UPI' | 'BANK_TRANSFER'>('BANK_TRANSFER');
  const [eAmount, setEAmount] = useState(0);

  const loadAll = async () => {
    try {
      const [accRes, stRes, jRes, bRes, pRes, eRes, cRes, sRes] = await Promise.all([
        apiRequest<{ accounts: AccountRow[] }>('/api/finance/accounts'),
        apiRequest<NonNullable<typeof statements>>('/api/finance/statements'),
        apiRequest<{ journals: typeof journals }>('/api/finance/journals'),
        apiRequest<NonNullable<typeof books>>('/api/finance/books'),
        apiRequest<{ payments: typeof payments }>('/api/finance/payments'),
        apiRequest<{ expenses: typeof expenses }>('/api/finance/expenses'),
        apiRequest<{ customers: typeof customers }>('/api/contacts/customers'),
        apiRequest<{ suppliers: typeof suppliers }>('/api/contacts/suppliers'),
      ]);
      setAccounts(accRes.accounts);
      setStatements(stRes);
      setJournals(jRes.journals);
      setBooks(bRes);
      setPayments(pRes.payments);
      setExpenses(eRes.expenses);
      setCustomers(cRes.customers);
      setSuppliers(sRes.suppliers);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleCreateJournal = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/finance/journals', {
        method: 'POST',
        body: JSON.stringify({ narration: jNarration, lines: jLines }),
      });
      setJournalModal(false);
      setJNarration('');
      await loadAll();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleCreatePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/finance/payments', {
        method: 'POST',
        body: JSON.stringify({
          direction: pDir,
          partyType: pPartyType,
          partyId: pPartyId,
          mode: pMode,
          amount: Number(pAmount),
          transactionRef: pRef,
        }),
      });
      setPaymentModal(false);
      setPAmount(0);
      await loadAll();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/finance/expenses', {
        method: 'POST',
        body: JSON.stringify({
          category: eCategory,
          vendorName: eVendor,
          paymentMode: eMode,
          amount: Number(eAmount),
        }),
      });
      setExpenseModal(false);
      setEAmount(0);
      await loadAll();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const totalJDebit = jLines.reduce((s, l) => s + Number(l.debit || 0), 0);
  const totalJCredit = jLines.reduce((s, l) => s + Number(l.credit || 0), 0);

  return (
    <PageFrame
      title="Finance & Double-Entry Accounting"
      subtitle="General Ledger, Trial Balance, P&L, Balance Sheet, Cash/Bank/Day Books, and Vouchers"
      actions={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setPPartyId(customers[0]?._id || '');
              setPaymentModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Payment / Receipt</span>
          </button>
          <button
            type="button"
            onClick={() => setExpenseModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Record Expense</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (accounts.length >= 2) {
                setJLines([
                  { accountId: accounts[0]._id, debit: 0, credit: 0 },
                  { accountId: accounts[1]._id, debit: 0, credit: 0 },
                ]);
              }
              setJournalModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0947B0]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Journal Entry</span>
          </button>
        </div>
      }
    >
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
          {error}
        </div>
      )}

      {/* Segmented Navigation Tabs */}
      <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1.5">
        {(
          [
            ['ACCOUNTS', 'Chart of Accounts'],
            ['TRIAL_BALANCE', 'Trial Balance'],
            ['PNL', 'Profit & Loss'],
            ['BALANCE_SHEET', 'Balance Sheet'],
            ['JOURNALS', 'Journal Entries'],
            ['BOOKS', 'Cash / Bank / Day Book'],
            ['PAYMENTS', 'Receipts & Payments'],
            ['EXPENSES', 'Expenses'],
          ] as Array<[FinanceTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
              tab === key
                ? 'bg-[#0D59D9] text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'ACCOUNTS' && (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2.5 font-medium">Code</th>
                <th className="py-2.5 font-medium">Ledger Name</th>
                <th className="py-2.5 font-medium">Group</th>
                <th className="py-2.5 font-medium">Normal</th>
                <th className="py-2.5 text-right font-medium">Current Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {accounts.map((a) => (
                <tr key={a._id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 font-mono font-semibold text-slate-900">{a.code}</td>
                  <td className="py-2.5 font-medium text-slate-900">{a.name}</td>
                  <td className="py-2.5 text-slate-600">{a.type}</td>
                  <td className="py-2.5 text-slate-500">{a.normalBalance}</td>
                  <td className="py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                    {formatINR(a.balance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'TRIAL_BALANCE' && statements && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <MetricCard label="Total Debits" value={formatINR(statements.trialTotals.totalDebit)} />
            <MetricCard label="Total Credits" value={formatINR(statements.trialTotals.totalCredit)} />
            <MetricCard
              label="Double-Entry Integrity"
              value={statements.trialTotals.isBalanced ? 'BALANCED' : 'VARIANCE'}
              tone={statements.trialTotals.isBalanced ? 'positive' : 'danger'}
              subtext="Sum of all ledger debits equals credits"
            />
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2.5">Code</th>
                  <th className="py-2.5">Account</th>
                  <th className="py-2.5 text-right">Debit</th>
                  <th className="py-2.5 text-right">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {statements.trialBalance.map((r) => (
                  <tr key={r._id}>
                    <td className="py-2 font-mono text-slate-600">{r.code}</td>
                    <td className="py-2 font-medium text-slate-900">{r.name}</td>
                    <td className="py-2 text-right font-mono tabular-nums">{r.debit ? formatINR(r.debit) : '-'}</td>
                    <td className="py-2 text-right font-mono tabular-nums">{r.credit ? formatINR(r.credit) : '-'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-slate-300 font-bold">
                <tr>
                  <td colSpan={2} className="py-3">Total</td>
                  <td className="py-3 text-right font-mono tabular-nums">{formatINR(statements.trialTotals.totalDebit)}</td>
                  <td className="py-3 text-right font-mono tabular-nums">{formatINR(statements.trialTotals.totalCredit)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {tab === 'PNL' && statements && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <MetricCard label="Operating Revenue" value={formatINR(statements.profitAndLoss.totalIncome)} tone="primary" />
            <MetricCard label="Cost of Goods Sold" value={formatINR(statements.profitAndLoss.cogs)} />
            <MetricCard label="Gross Profit" value={formatINR(statements.profitAndLoss.grossProfit)} tone="positive" />
            <MetricCard
              label="Net Profit"
              value={formatINR(statements.profitAndLoss.netProfit)}
              tone={statements.profitAndLoss.netProfit >= 0 ? 'positive' : 'danger'}
            />
          </div>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="rounded-xl border border-slate-200/80 bg-white p-5">
              <h3 className="mb-3 font-display text-sm font-bold text-slate-900">Income Accounts</h3>
              {statements.profitAndLoss.income.map((i) => (
                <div key={i._id} className="flex justify-between border-b border-slate-100 py-2 text-xs">
                  <span>{i.name}</span>
                  <span className="font-mono font-semibold tabular-nums">{formatINR(i.balance)}</span>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white p-5">
              <h3 className="mb-3 font-display text-sm font-bold text-slate-900">Expense Accounts</h3>
              {statements.profitAndLoss.expenses.map((e) => (
                <div key={e._id} className="flex justify-between border-b border-slate-100 py-2 text-xs">
                  <span>{e.name}</span>
                  <span className="font-mono font-semibold tabular-nums">{formatINR(e.balance)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'BALANCE_SHEET' && statements && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <MetricCard label="Total Assets" value={formatINR(statements.balanceSheet.totalAssets)} tone="primary" />
            <MetricCard
              label="Total Equity & Liabilities"
              value={formatINR(statements.balanceSheet.totalEquityAndLiabilities)}
            />
            <MetricCard
              label="Accounting Equation"
              value={statements.balanceSheet.isBalanced ? 'ASSETS = L + E' : 'CHECK LEDGER'}
              tone={statements.balanceSheet.isBalanced ? 'positive' : 'danger'}
            />
          </div>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="rounded-xl border border-slate-200/80 bg-white p-5">
              <h3 className="mb-3 font-display text-sm font-bold text-slate-900">Assets</h3>
              {statements.balanceSheet.assets.map((a) => (
                <div key={a._id} className="flex justify-between border-b border-slate-100 py-2 text-xs">
                  <span>{a.name}</span>
                  <span className="font-mono font-semibold tabular-nums">{formatINR(a.balance)}</span>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-slate-200/80 bg-white p-5">
              <h3 className="mb-3 font-display text-sm font-bold text-slate-900">Liabilities & Equity</h3>
              {[...statements.balanceSheet.liabilities, ...statements.balanceSheet.equity].map((l) => (
                <div key={l._id} className="flex justify-between border-b border-slate-100 py-2 text-xs">
                  <span>{l.name}</span>
                  <span className="font-mono font-semibold tabular-nums">{formatINR(l.balance)}</span>
                </div>
              ))}
              <div className="flex justify-between py-2 text-xs font-semibold text-emerald-700">
                <span>Current Period Net Profit</span>
                <span className="font-mono tabular-nums">{formatINR(statements.balanceSheet.currentPeriodProfit)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'JOURNALS' && (
        <div className="space-y-3">
          {journals.map((j) => (
            <div key={j._id} className="rounded-xl border border-slate-200/80 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 text-xs">
                <div className="font-semibold text-slate-900">
                  <span className="font-mono text-[#0D59D9]">{j.voucherNumber}</span> · {j.voucherType} · {j.narration}
                </div>
                <div className="font-mono text-slate-500">
                  {new Date(j.date).toLocaleDateString('en-IN')} · {formatINR(j.totalDebit)}
                </div>
              </div>
              <div className="mt-2 space-y-1 text-xs">
                {j.lines.map((l, idx) => (
                  <div key={idx} className="flex justify-between text-slate-700">
                    <span>
                      <span className="font-mono text-slate-400">{l.accountCode}</span> {l.accountName}
                    </span>
                    <span className="font-mono tabular-nums">
                      {l.debit > 0 ? `DR ${formatINR(l.debit)}` : `CR ${formatINR(l.credit)}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'BOOKS' && books && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <MetricCard label="Cash Book Balance" value={formatINR(books.cashBalance)} tone="positive" />
            <MetricCard label="Bank & UPI Book Balance" value={formatINR(books.bankBalance)} tone="primary" />
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <h3 className="mb-3 font-display text-sm font-bold text-slate-900">Day Book (All Vouchers)</h3>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2">Date</th>
                  <th className="py-2">Voucher</th>
                  <th className="py-2">Type</th>
                  <th className="py-2">Narration</th>
                  <th className="py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {books.dayBook.map((d) => (
                  <tr key={d._id}>
                    <td className="py-2 font-mono text-slate-500">{new Date(d.date).toLocaleDateString('en-IN')}</td>
                    <td className="py-2 font-mono font-medium">{d.voucherNumber}</td>
                    <td className="py-2">{d.voucherType}</td>
                    <td className="py-2 text-slate-700">{d.narration}</td>
                    <td className="py-2 text-right font-mono font-semibold tabular-nums">{formatINR(d.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'PAYMENTS' && (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2">Voucher</th>
                <th className="py-2">Direction</th>
                <th className="py-2">Party</th>
                <th className="py-2">Mode</th>
                <th className="py-2">Date</th>
                <th className="py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.map((p) => (
                <tr key={p._id}>
                  <td className="py-2.5 font-mono font-medium">{p.voucherNumber}</td>
                  <td className="py-2.5">{p.direction}</td>
                  <td className="py-2.5 font-medium">{p.partyName}</td>
                  <td className="py-2.5">{p.mode}</td>
                  <td className="py-2.5 font-mono text-slate-500">{new Date(p.date).toLocaleDateString('en-IN')}</td>
                  <td className="py-2.5 text-right font-mono font-semibold tabular-nums">{formatINR(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'EXPENSES' && (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2">Voucher</th>
                <th className="py-2">Category</th>
                <th className="py-2">Vendor</th>
                <th className="py-2">Mode</th>
                <th className="py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {expenses.map((ex) => (
                <tr key={ex._id}>
                  <td className="py-2.5 font-mono font-medium">{ex.voucherNumber}</td>
                  <td className="py-2.5 font-medium">{ex.category}</td>
                  <td className="py-2.5 text-slate-600">{ex.vendorName || '-'}</td>
                  <td className="py-2.5">{ex.paymentMode}</td>
                  <td className="py-2.5 text-right font-mono font-semibold tabular-nums">{formatINR(ex.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Journal Modal */}
      <ModalDialog open={journalModal} onClose={() => setJournalModal(false)} title="Post Balanced Journal Entry">
        <form onSubmit={handleCreateJournal} className="space-y-4 text-xs">
          <div>
            <label className="mb-1 block font-medium text-slate-700">Narration</label>
            <input
              required
              value={jNarration}
              onChange={(e) => setJNarration(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
              placeholder="e.g., Cash deposited into bank"
            />
          </div>
          <div className="space-y-2">
            {jLines.map((line, i) => (
              <div key={i} className="grid grid-cols-12 gap-2">
                <select
                  value={line.accountId}
                  onChange={(e) => {
                    const next = [...jLines];
                    next[i].accountId = e.target.value;
                    setJLines(next);
                  }}
                  className="col-span-6 rounded-lg border border-slate-200 px-2 py-2"
                >
                  {accounts.map((a) => (
                    <option key={a._id} value={a._id}>
                      {a.code} · {a.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={line.debit}
                  onChange={(e) => {
                    const next = [...jLines];
                    next[i].debit = Number(e.target.value);
                    if (next[i].debit > 0) next[i].credit = 0;
                    setJLines(next);
                  }}
                  placeholder="Debit"
                  className="col-span-3 rounded-lg border border-slate-200 px-2 py-2 font-mono"
                />
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={line.credit}
                  onChange={(e) => {
                    const next = [...jLines];
                    next[i].credit = Number(e.target.value);
                    if (next[i].credit > 0) next[i].debit = 0;
                    setJLines(next);
                  }}
                  placeholder="Credit"
                  className="col-span-3 rounded-lg border border-slate-200 px-2 py-2 font-mono"
                />
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between rounded-lg bg-slate-50 p-3 font-mono">
            <span>DR: {formatINR(totalJDebit)}</span>
            <span>CR: {formatINR(totalJCredit)}</span>
            <span className={totalJDebit === totalJCredit && totalJDebit > 0 ? 'text-emerald-700 font-bold' : 'text-red-600 font-bold'}>
              {totalJDebit === totalJCredit && totalJDebit > 0 ? 'BALANCED' : 'UNBALANCED'}
            </span>
          </div>
          <button
            type="submit"
            disabled={totalJDebit !== totalJCredit || totalJDebit <= 0}
            className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white disabled:opacity-50"
          >
            Post Journal to MongoDB Ledger
          </button>
        </form>
      </ModalDialog>

      {/* Payment / Receipt Modal */}
      <ModalDialog open={paymentModal} onClose={() => setPaymentModal(false)} title="Record Receipt / Payment Voucher">
        <form onSubmit={handleCreatePayment} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">Voucher Type</label>
              <select
                value={pDir}
                onChange={(e) => {
                  const dir = e.target.value as 'RECEIPT' | 'PAYMENT';
                  setPDir(dir);
                  const pt = dir === 'RECEIPT' ? 'CUSTOMER' : 'SUPPLIER';
                  setPPartyType(pt);
                  setPPartyId(pt === 'CUSTOMER' ? customers[0]?._id || '' : suppliers[0]?._id || '');
                }}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                <option value="RECEIPT">Receipt Voucher (Customer Inflow)</option>
                <option value="PAYMENT">Payment Voucher (Supplier Outflow)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Party</label>
              <select
                required
                value={pPartyId}
                onChange={(e) => setPPartyId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                {(pPartyType === 'CUSTOMER' ? customers : suppliers).map((party) => (
                  <option key={party._id} value={party._id}>
                    {party.name} (Due {formatINR(party.outstandingBalance)})
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">Mode</label>
              <select
                value={pMode}
                onChange={(e) => setPMode(e.target.value as typeof pMode)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                <option value="UPI">UPI</option>
                <option value="CASH">Cash</option>
                <option value="BANK_TRANSFER">NEFT / IMPS</option>
                <option value="CARD">Card</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Amount (INR)</label>
              <input
                required
                type="number"
                step="0.01"
                min={0.01}
                value={pAmount}
                onChange={(e) => setPAmount(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">Transaction Reference</label>
            <input
              value={pRef}
              onChange={(e) => setPRef(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
              placeholder="UTR / UPI Ref"
            />
          </div>
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">
            Save Voucher & Update Ledger
          </button>
        </form>
      </ModalDialog>

      {/* Expense Modal */}
      <ModalDialog open={expenseModal} onClose={() => setExpenseModal(false)} title="Record Operating Expense">
        <form onSubmit={handleCreateExpense} className="space-y-4 text-xs">
          <div>
            <label className="mb-1 block font-medium">Expense Category</label>
            <input
              required
              value={eCategory}
              onChange={(e) => setECategory(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">Vendor / Payee</label>
              <input
                value={eVendor}
                onChange={(e) => setEVendor(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Payment Mode</label>
              <select
                value={eMode}
                onChange={(e) => setEMode(e.target.value as typeof eMode)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                <option value="BANK_TRANSFER">Bank / NEFT</option>
                <option value="UPI">UPI</option>
                <option value="CASH">Cash</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">Amount (INR)</label>
            <input
              required
              type="number"
              step="0.01"
              min={1}
              value={eAmount}
              onChange={(e) => setEAmount(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
            />
          </div>
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">
            Record Expense
          </button>
        </form>
      </ModalDialog>
    </PageFrame>
  );
}
