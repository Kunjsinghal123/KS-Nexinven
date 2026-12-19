import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, History, RefreshCw, ShieldAlert, SlidersHorizontal } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../lib/api';
import { ModalDialog } from '../../components/ui/MotionPrimitives';
import { formatINR } from '../../../shared/decimal';

interface ItcRecordItem {
  _id: string;
  purchaseId: string;
  billNumber: string;
  supplierBillNo: string;
  supplierName: string;
  supplierGstin: string;
  invoiceDate: string;
  period: string;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalItc: number;
  systemSuggestedStatus: 'ELIGIBLE' | 'INELIGIBLE' | 'PENDING_REVIEW';
  eligibilityStatus: 'ELIGIBLE' | 'INELIGIBLE' | 'PENDING_REVIEW' | 'REVERSED' | 'REAVAILED';
  ruleFlags: string[];
  eligibilityReason: string;
  reversedAmount: number;
  reavailedAmount: number;
  isBlockedCredit: boolean;
  gstr2bMatched: boolean;
  history: Array<{
    action: string;
    previousStatus: string;
    newStatus: string;
    amount: number;
    reason: string;
    actorEmail: string;
    timestamp: string;
  }>;
}

interface ItcDashboardResponse {
  summary: {
    totalRecords: number;
    eligibleItc: number;
    eligibleCgst: number;
    eligibleSgst: number;
    eligibleIgst: number;
    ineligibleItc: number;
    pendingReviewItc: number;
    reversedItc: number;
    reavailedItc: number;
    missingItcCount: number;
    mismatchAlertCount: number;
  };
  records: ItcRecordItem[];
  supplierSummary: Array<{
    supplierId: string;
    supplierName: string;
    supplierGstin: string;
    invoiceCount: number;
    taxableValue: number;
    eligibleItc: number;
    ineligibleItc: number;
    pendingItc: number;
    reversedItc: number;
    totalItc: number;
  }>;
  history: Array<{
    _id: string;
    action: string;
    referenceNumber: string;
    summary: string;
    userEmail: string;
    createdAt: string;
  }>;
}

const STATUS_BADGE: Record<string, string> = {
  ELIGIBLE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  REAVAILED: 'bg-teal-50 text-teal-700 border-teal-200',
  INELIGIBLE: 'bg-red-50 text-red-700 border-red-200',
  PENDING_REVIEW: 'bg-amber-50 text-amber-800 border-amber-200',
  REVERSED: 'bg-slate-100 text-slate-700 border-slate-300',
};

export function ItcManagementTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const [data, setData] = useState<ItcDashboardResponse | null>(null);
  const [subView, setSubView] = useState<'INVOICES' | 'SUPPLIERS' | 'HISTORY'>('INVOICES');
  const [periodFilter, setPeriodFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);

  // Rule engine modal
  const [rulesModal, setRulesModal] = useState(false);
  const [req2b, setReq2b] = useState(true);
  const [reqGstin, setReqGstin] = useState(true);
  const [blockedHsn, setBlockedHsn] = useState('8703,2402');

  // Decision modal
  const [selectedItc, setSelectedItc] = useState<ItcRecordItem | null>(null);
  const [decisionAction, setDecisionAction] = useState<
    'MARK_ELIGIBLE' | 'MARK_INELIGIBLE' | 'MARK_PENDING' | 'REVERSE_ITC' | 'REAVAIL_ITC'
  >('MARK_ELIGIBLE');
  const [decisionAmount, setDecisionAmount] = useState(0);
  const [decisionReason, setDecisionReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Record history modal
  const [historyItem, setHistoryItem] = useState<ItcRecordItem | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (periodFilter !== 'ALL') qs.set('period', periodFilter);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiRequest<ItcDashboardResponse>(`/api/gst/itc?${qs.toString()}`);
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [periodFilter, statusFilter]);

  const openDecisionModal = (
    item: ItcRecordItem,
    action: 'MARK_ELIGIBLE' | 'MARK_INELIGIBLE' | 'MARK_PENDING' | 'REVERSE_ITC' | 'REAVAIL_ITC'
  ) => {
    setSelectedItc(item);
    setDecisionAction(action);
    setDecisionAmount(item.totalItc);
    setDecisionReason('');
  };

  const handleDecisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItc || submitting) return;
    setSubmitting(true);
    try {
      await apiRequest(`/api/gst/itc/${selectedItc._id}/decision`, {
        method: 'POST',
        body: JSON.stringify({
          action: decisionAction,
          amount: decisionAmount,
          reason: decisionReason.trim(),
        }),
      });
      onNotify(`ITC decision saved for ${selectedItc.supplierBillNo || selectedItc.billNumber}.`);
      setSelectedItc(null);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update ITC record.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEvaluateRules = async (e: React.FormEvent) => {
    e.preventDefault();
    const prefixes = blockedHsn
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    const res = await apiRequest<{ evaluatedCount: number }>('/api/gst/itc/evaluate-rules', {
      method: 'POST',
      body: JSON.stringify({
        requireGstr2bMatch: req2b,
        requireValidSupplierGstin: reqGstin,
        blockedHsnPrefixes: prefixes,
      }),
    });
    setRulesModal(false);
    onNotify(`Re-evaluated ${res.evaluatedCount} ITC records with updated compliance rules.`);
    await load();
  };

  const handleExport = async (format: 'xlsx' | 'csv') => {
    const qs = new URLSearchParams({ format });
    if (periodFilter !== 'ALL') qs.set('period', periodFilter);
    await downloadProtectedFile(`/api/gst/itc/export?${qs.toString()}`, `nexinven-itc-report.${format}`);
    onNotify(`ITC ${format.toUpperCase()} report downloaded.`);
  };

  return (
    <div className="space-y-5">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white p-4">
        <div>
          <h2 className="font-display text-base font-bold text-slate-900">
            Advanced Input Tax Credit (ITC) Register & Rules
          </h2>
          <p className="text-xs text-slate-500">
            Track eligible/ineligible ITC, Sec 17(5) rule suggestions, reversals & re-availments without overwriting finalized retailer decisions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRulesModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>ITC Rules</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('xlsx')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => load()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0947B0]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Sync Purchases</span>
          </button>
        </div>
      </div>

      {data && (
        <>
          {/* Summary KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-emerald-200/80 bg-white p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
                Eligible ITC (Incl. Re-availed)
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(data.summary.eligibleItc)}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-2 font-mono text-[11px] text-slate-600 tabular-nums">
                <span>CGST {formatINR(data.summary.eligibleCgst)}</span>
                <span>· SGST {formatINR(data.summary.eligibleSgst)}</span>
                <span>· IGST {formatINR(data.summary.eligibleIgst)}</span>
              </div>
            </div>

            <div className="rounded-xl border border-red-200/80 bg-white p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-red-700">
                Ineligible / Blocked ITC
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(data.summary.ineligibleItc)}
              </div>
              <div className="mt-1.5 text-[11px] text-slate-500">
                Invalid GSTIN, Sec 17(5) blocked HSN, or manual disallowance
              </div>
            </div>

            <div className="rounded-xl border border-amber-200/80 bg-white p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-700">
                Pending ITC Review
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(data.summary.pendingReviewItc)}
              </div>
              <div className="mt-1.5 text-[11px] text-amber-700">
                {data.summary.missingItcCount} missing in 2B · {data.summary.mismatchAlertCount} mismatch alerts
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-white p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                Reversed / Re-availed ITC
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {formatINR(data.summary.reversedItc)}
              </div>
              <div className="mt-1.5 font-mono text-[11px] text-teal-700 tabular-nums">
                Re-availed: {formatINR(data.summary.reavailedItc)}
              </div>
            </div>
          </div>

          {(data.summary.missingItcCount > 0 || data.summary.mismatchAlertCount > 0) && (
            <div className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                <strong>ITC Risk Alert:</strong> {data.summary.missingItcCount} purchase invoice(s) are missing from GSTR-2B and {data.summary.mismatchAlertCount} have value mismatches. Review before GSTR-3B claim.
              </span>
            </div>
          )}

          {/* Sub-tabs + Filters */}
          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex gap-1.5">
                {(['INVOICES', 'SUPPLIERS', 'HISTORY'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setSubView(tab)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      subView === tab
                        ? 'bg-[#0D59D9] text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {tab === 'INVOICES'
                      ? `Purchase ITC Register (${data.records.length})`
                      : tab === 'SUPPLIERS'
                        ? `Supplier Summary (${data.supplierSummary.length})`
                        : `Audit History (${data.history.length})`}
                  </button>
                ))}
              </div>

              {subView === 'INVOICES' && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <input
                    type="month"
                    value={periodFilter === 'ALL' ? '' : periodFilter}
                    onChange={(e) => setPeriodFilter(e.target.value || 'ALL')}
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                  />
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="ELIGIBLE">Eligible</option>
                    <option value="PENDING_REVIEW">Pending Review</option>
                    <option value="INELIGIBLE">Ineligible</option>
                    <option value="REVERSED">Reversed</option>
                    <option value="REAVAILED">Re-availed</option>
                  </select>
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void load(); }}
                    placeholder="Search bill / supplier / GSTIN..."
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => load()}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Filter
                  </button>
                </div>
              )}
            </div>

            {subView === 'INVOICES' && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2.5 font-medium">Purchase / Bill No</th>
                      <th className="px-3 py-2.5 font-medium">Supplier & GSTIN</th>
                      <th className="px-3 py-2.5 text-right font-medium">CGST / SGST / IGST</th>
                      <th className="px-3 py-2.5 text-right font-medium">Total ITC</th>
                      <th className="px-3 py-2.5 font-medium">Rule Suggestion</th>
                      <th className="px-3 py-2.5 font-medium">Final Status</th>
                      <th className="px-3 py-2.5 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.records.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                          No purchase ITC records match the selected filters.
                        </td>
                      </tr>
                    ) : (
                      data.records.map((r) => (
                        <tr key={r._id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-3">
                            <div className="font-mono font-semibold text-slate-900">{r.supplierBillNo || r.billNumber}</div>
                            <div className="text-[11px] text-slate-500">
                              {r.billNumber} · {new Date(r.invoiceDate).toLocaleDateString('en-IN')}
                            </div>
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-slate-900">{r.supplierName}</div>
                            <div className="font-mono text-[11px] text-slate-500">{r.supplierGstin || 'Unregistered'}</div>
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-[11px] text-slate-600 tabular-nums">
                            {formatINR(r.cgst)} / {formatINR(r.sgst)} / {formatINR(r.igst)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                            {formatINR(r.totalItc)}
                            {r.reversedAmount > 0 && (
                              <div className="text-[10px] font-normal text-red-600">Rev: {formatINR(r.reversedAmount)}</div>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <span className="inline-block rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                              Suggested: {r.systemSuggestedStatus}
                            </span>
                            {r.ruleFlags.length > 0 && (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {r.ruleFlags.map((flag) => (
                                  <span key={flag} className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-800">
                                    {flag}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUS_BADGE[r.eligibilityStatus] || ''}`}>
                              {r.eligibilityStatus}
                            </span>
                            <div className="mt-0.5 max-w-[190px] truncate text-[10px] text-slate-500" title={r.eligibilityReason}>
                              {r.eligibilityReason}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-right">
                            <div className="inline-flex flex-wrap justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => openDecisionModal(r, 'MARK_ELIGIBLE')}
                                className="rounded bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-700"
                              >
                                Eligible
                              </button>
                              <button
                                type="button"
                                onClick={() => openDecisionModal(r, 'MARK_INELIGIBLE')}
                                className="rounded border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-100"
                              >
                                Ineligible
                              </button>
                              {r.eligibilityStatus !== 'REVERSED' ? (
                                <button
                                  type="button"
                                  onClick={() => openDecisionModal(r, 'REVERSE_ITC')}
                                  className="rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  Reverse
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => openDecisionModal(r, 'REAVAIL_ITC')}
                                  className="rounded bg-teal-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-teal-700"
                                >
                                  Re-avail
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setHistoryItem(r)}
                                title="View ITC audit trail"
                                className="rounded border border-slate-200 p-1 text-slate-500 hover:bg-slate-50"
                              >
                                <History className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {subView === 'SUPPLIERS' && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2.5 font-medium">Supplier</th>
                      <th className="px-3 py-2.5 font-medium">GSTIN</th>
                      <th className="px-3 py-2.5 text-right font-medium">Bills</th>
                      <th className="px-3 py-2.5 text-right font-medium">Taxable</th>
                      <th className="px-3 py-2.5 text-right font-medium">Eligible ITC</th>
                      <th className="px-3 py-2.5 text-right font-medium">Pending</th>
                      <th className="px-3 py-2.5 text-right font-medium">Ineligible / Rev</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.supplierSummary.map((s) => (
                      <tr key={s.supplierId || s.supplierName} className="hover:bg-slate-50/70">
                        <td className="px-3 py-3 font-medium text-slate-900">{s.supplierName}</td>
                        <td className="px-3 py-3 font-mono text-slate-600">{s.supplierGstin || 'Unregistered'}</td>
                        <td className="px-3 py-3 text-right font-mono">{s.invoiceCount}</td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">{formatINR(s.taxableValue)}</td>
                        <td className="px-3 py-3 text-right font-mono font-semibold text-emerald-700 tabular-nums">{formatINR(s.eligibleItc)}</td>
                        <td className="px-3 py-3 text-right font-mono text-amber-700 tabular-nums">{formatINR(s.pendingItc)}</td>
                        <td className="px-3 py-3 text-right font-mono text-red-700 tabular-nums">
                          {formatINR(s.ineligibleItc + s.reversedItc)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {subView === 'HISTORY' && (
              <div className="space-y-2">
                {data.history.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">No ITC adjustment logs recorded yet.</p>
                ) : (
                  data.history.map((h) => (
                    <div key={h._id} className="flex items-start justify-between rounded-lg border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-xs">
                      <div>
                        <span className="font-semibold text-slate-900">{h.action}</span> ·{' '}
                        <span className="text-slate-700">{h.summary}</span>
                        <div className="mt-0.5 text-[11px] text-slate-500">By {h.userEmail}</div>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500">
                        {new Date(h.createdAt).toLocaleString('en-IN')}
                      </span>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </>
      )}

      {/* ITC Decision Modal */}
      <ModalDialog
        open={Boolean(selectedItc)}
        onClose={() => !submitting && setSelectedItc(null)}
        title={`ITC Decision — ${selectedItc?.supplierBillNo || selectedItc?.billNumber || ''}`}
      >
        {selectedItc && (
          <form onSubmit={handleDecisionSubmit} className="space-y-4 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-900">{selectedItc.supplierName}</div>
              <div className="mt-0.5 text-[11px] text-slate-600">
                Total Invoice ITC: <span className="font-mono font-semibold">{formatINR(selectedItc.totalItc)}</span> · System Suggested: <strong>{selectedItc.systemSuggestedStatus}</strong>
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Action</label>
              <select
                value={decisionAction}
                onChange={(e) => setDecisionAction(e.target.value as typeof decisionAction)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                <option value="MARK_ELIGIBLE">Mark Eligible</option>
                <option value="MARK_INELIGIBLE">Mark Ineligible (Blocked)</option>
                <option value="MARK_PENDING">Hold / Pending Review</option>
                <option value="REVERSE_ITC">Reverse ITC (Sec 16/17/42)</option>
                <option value="REAVAIL_ITC">Re-avail Previously Reversed ITC</option>
              </select>
            </div>
            {(decisionAction === 'REVERSE_ITC' || decisionAction === 'REAVAIL_ITC') && (
              <div>
                <label className="mb-1 block font-medium text-slate-700">Amount (INR)</label>
                <input
                  type="number"
                  step="0.01"
                  min={0.01}
                  max={selectedItc.totalItc}
                  required
                  value={decisionAmount}
                  onChange={(e) => setDecisionAmount(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
                />
              </div>
            )}
            <div>
              <label className="mb-1 block font-medium text-slate-700">Compliance Reason / Notes</label>
              <textarea
                required
                rows={3}
                value={decisionReason}
                onChange={(e) => setDecisionReason(e.target.value)}
                placeholder="e.g. Verified in GSTR-2B or Rule 37 180-day payment reversal"
                className="w-full rounded-lg border border-slate-200 p-2.5"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white hover:bg-[#0947B0] disabled:opacity-60"
            >
              {submitting ? 'Saving...' : 'Confirm ITC Decision'}
            </button>
          </form>
        )}
      </ModalDialog>

      {/* ITC Rule Config Modal */}
      <ModalDialog open={rulesModal} onClose={() => setRulesModal(false)} title="Configure ITC Eligibility Rules">
        <form onSubmit={handleEvaluateRules} className="space-y-4 text-xs">
          <p className="text-slate-600">
            Rules update <strong>system-suggested eligibility</strong> and flags without overriding manually finalized retailer decisions.
          </p>
          <label className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
            <span>Require GSTR-2B Match before suggesting Eligible</span>
            <input type="checkbox" checked={req2b} onChange={(e) => setReq2b(e.target.checked)} className="h-4 w-4 accent-[#0D59D9]" />
          </label>
          <label className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
            <span>Require Valid Supplier GSTIN</span>
            <input type="checkbox" checked={reqGstin} onChange={(e) => setReqGstin(e.target.checked)} className="h-4 w-4 accent-[#0D59D9]" />
          </label>
          <div>
            <label className="mb-1 block font-medium text-slate-700">Sec 17(5) Blocked Credit HSN Prefixes (comma separated)</label>
            <input
              value={blockedHsn}
              onChange={(e) => setBlockedHsn(e.target.value)}
              placeholder="8703,2402"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
            />
          </div>
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white hover:bg-[#0947B0]">
            Run Rule Re-Evaluation
          </button>
        </form>
      </ModalDialog>

      {/* Item Audit Trail Modal */}
      <ModalDialog
        open={Boolean(historyItem)}
        onClose={() => setHistoryItem(null)}
        title={`ITC History — ${historyItem?.supplierBillNo || historyItem?.billNumber || ''}`}
      >
        {historyItem && (
          <div className="space-y-2.5 text-xs">
            {historyItem.history.map((h, i) => (
              <div key={i} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between font-semibold text-slate-800">
                  <span className="inline-flex items-center gap-1">
                    {h.newStatus === 'ELIGIBLE' ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> : <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />}
                    {h.action} ({h.previousStatus || 'NEW'} → {h.newStatus})
                  </span>
                  <span className="font-mono">{formatINR(h.amount)}</span>
                </div>
                <div className="mt-1 text-slate-600">{h.reason}</div>
                <div className="mt-1 text-[10px] text-slate-400">
                  {h.actorEmail} · {new Date(h.timestamp).toLocaleString('en-IN')}
                </div>
              </div>
            ))}
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
