import React, { useEffect, useRef, useState } from 'react';
import { Check, Clock, Download, FileSpreadsheet, Info, Upload, X } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../lib/api';
import { formatINR } from '../../../shared/decimal';

interface ReconItem {
  _id: string;
  purchaseId: string | null;
  supplierName: string;
  supplierGstinBook: string;
  supplierGstin2b: string;
  invoiceNoBook: string;
  invoiceNo2b: string;
  taxableBook: number;
  taxable2b: number;
  cgstBook: number;
  cgst2b: number;
  sgstBook: number;
  sgst2b: number;
  igstBook: number;
  igst2b: number;
  matchCategory: 'MATCHED' | 'MISSING_IN_2B' | 'MISSING_IN_BOOKS' | 'MISMATCHED' | 'DUPLICATE';
  mismatchReasons: string[];
  reviewStatus: 'PENDING' | 'ACCEPTED' | 'REJECTED';
  reviewNote: string;
}

interface ReconWorkspace {
  imports: Array<{
    _id: string;
    period: string;
    filename: string;
    format: string;
    totalRows: number;
    totalTaxableValue: number;
    status: string;
    createdAt: string;
  }>;
  reconciliations: Array<{
    _id: string;
    period: string;
    toleranceAmount: number;
    totalBookInvoices: number;
    totalPortalInvoices: number;
    matchedCount: number;
    missingIn2bCount: number;
    missingInBooksCount: number;
    mismatchedCount: number;
    duplicateCount: number;
    gstinDiffCount: number;
    invoiceNoDiffCount: number;
    taxableDiffCount: number;
    taxDiffCount: number;
    createdAt: string;
  }>;
  activeReconciliation: {
    _id: string;
    period: string;
    toleranceAmount: number;
    totalBookInvoices: number;
    totalPortalInvoices: number;
    matchedCount: number;
    missingIn2bCount: number;
    missingInBooksCount: number;
    mismatchedCount: number;
    duplicateCount: number;
    gstinDiffCount: number;
    invoiceNoDiffCount: number;
    taxableDiffCount: number;
    taxDiffCount: number;
    createdAt: string;
  } | null;
  items: ReconItem[];
}

const CAT_BADGE: Record<string, string> = {
  MATCHED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  MISMATCHED: 'bg-red-50 text-red-700 border-red-200',
  MISSING_IN_2B: 'bg-amber-50 text-amber-800 border-amber-200',
  MISSING_IN_BOOKS: 'bg-blue-50 text-blue-800 border-blue-200',
  DUPLICATE: 'bg-purple-50 text-purple-800 border-purple-200',
};

export function Gstr2bReconTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const [workspace, setWorkspace] = useState<ReconWorkspace | null>(null);
  const [selectedReconId, setSelectedReconId] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [tolerance, setTolerance] = useState(1);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = async (reconId?: string) => {
    const qs = reconId ? `?reconciliationId=${encodeURIComponent(reconId)}` : '';
    const res = await apiRequest<ReconWorkspace>(`/api/gst/gstr2b/workspace${qs}`);
    setWorkspace(res);
    if (res.activeReconciliation) {
      setSelectedReconId(res.activeReconciliation._id);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleFileUpload = async (file: File) => {
    setUploading(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('period', period);
      form.append('toleranceAmount', String(tolerance));
      const res = await apiRequest<{ reconciliation: { _id: string } }>('/api/gst/gstr2b/import', {
        method: 'POST',
        body: form,
      });
      onNotify(`Imported and reconciled ${file.name} for ${period}. Review discrepancies below.`);
      await load(res.reconciliation?._id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import GSTR-2B file.');
    } finally {
      setUploading(false);
    }
  };

  const handleReview = async (itemId: string, reviewStatus: 'ACCEPTED' | 'REJECTED' | 'PENDING') => {
    await apiRequest(`/api/gst/gstr2b/items/${itemId}/review`, {
      method: 'POST',
      body: JSON.stringify({ reviewStatus }),
    });
    onNotify(`Marked internal NEXINVEN reconciliation status as ${reviewStatus}.`);
    await load(selectedReconId || undefined);
  };

  const handleExport = async (format: 'xlsx' | 'csv') => {
    const qs = new URLSearchParams({ format });
    if (selectedReconId) qs.set('reconciliationId', selectedReconId);
    await downloadProtectedFile(`/api/gst/gstr2b/export?${qs.toString()}`, `nexinven-gstr2b-recon.${format}`);
    onNotify(`Downloaded GSTR-2B reconciliation ${format.toUpperCase()}.`);
  };

  const active = workspace?.activeReconciliation;
  const filteredItems = (workspace?.items || []).filter(
    (it) => categoryFilter === 'ALL' || it.matchCategory === categoryFilter
  );

  return (
    <div className="space-y-5">
      {/* Import GSTR-2B Card */}
      <div className="rounded-xl border border-slate-200/80 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Import Official GSTR-2B Statement (JSON / Excel / CSV)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Automatically matches supplier invoices against NEXINVEN Purchases within tolerance. Never auto-claims ITC.
            </p>
          </div>
          {active && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleExport('xlsx')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export Excel</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('csv')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>CSV</span>
              </button>
            </div>
          )}
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Return Period</label>
            <input
              type="month"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-700">Rounding Tolerance (INR)</label>
            <input
              type="number"
              min={0}
              step="0.5"
              value={tolerance}
              onChange={(e) => setTolerance(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
            />
          </div>
          <div className="sm:col-span-2 flex items-end">
            <input
              ref={fileRef}
              type="file"
              accept=".json,.xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                if (file) void handleFileUpload(file);
                e.currentTarget.value = '';
              }}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0947B0] disabled:opacity-60"
            >
              <Upload className="h-4 w-4" />
              <span>{uploading ? 'Importing & Reconciling...' : 'Upload GSTR-2B (.json / .xlsx / .csv) & Reconcile'}</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
      </div>

      {/* Disclaimer */}
      <div className="flex items-start gap-2.5 rounded-xl border border-blue-200 bg-blue-50/80 px-4 py-3 text-xs text-blue-900">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0D59D9]" />
        <span>
          <strong>Internal NEXINVEN Review Workflow:</strong> Accept / Reject / Pending decisions below record your internal accounting verification only. They do not transmit IMS actions to the GST Portal or automatically claim ITC.
        </span>
      </div>

      {active ? (
        <>
          {/* Recon Stats */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5">
              <div className="font-mono text-2xl font-bold text-emerald-700">{active.matchedCount}</div>
              <div className="text-xs font-semibold text-emerald-900">Matched</div>
            </div>
            <div className="rounded-xl border border-red-200 bg-red-50/60 p-3.5">
              <div className="font-mono text-2xl font-bold text-red-700">{active.mismatchedCount}</div>
              <div className="text-xs font-semibold text-red-900">Mismatched</div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
              <div className="font-mono text-2xl font-bold text-amber-700">{active.missingIn2bCount}</div>
              <div className="text-xs font-semibold text-amber-900">Missing in 2B</div>
            </div>
            <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5">
              <div className="font-mono text-2xl font-bold text-blue-700">{active.missingInBooksCount}</div>
              <div className="text-xs font-semibold text-blue-900">Missing in Books</div>
            </div>
            <div className="rounded-xl border border-purple-200 bg-purple-50/60 p-3.5">
              <div className="font-mono text-2xl font-bold text-purple-700">{active.duplicateCount}</div>
              <div className="text-xs font-semibold text-purple-900">Duplicates</div>
            </div>
          </div>

          {/* Comparison Table */}
          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex flex-wrap gap-1.5">
                {(['ALL', 'MATCHED', 'MISMATCHED', 'MISSING_IN_2B', 'MISSING_IN_BOOKS', 'DUPLICATE'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${
                      categoryFilter === cat
                        ? 'bg-[#0D59D9] text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {cat.replace(/_/g, ' ')}
                  </button>
                ))}
              </div>

              {workspace && workspace.reconciliations.length > 1 && (
                <select
                  value={selectedReconId}
                  onChange={(e) => load(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
                >
                  {workspace.reconciliations.map((r) => (
                    <option key={r._id} value={r._id}>
                      {r.period} · {new Date(r.createdAt).toLocaleString('en-IN')} ({r.matchedCount}/{r.totalBookInvoices} matched)
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Category</th>
                    <th className="px-3 py-2.5 font-medium">Supplier / GSTIN</th>
                    <th className="px-3 py-2.5 font-medium">Invoice No (Books vs 2B)</th>
                    <th className="px-3 py-2.5 text-right font-medium">Taxable (Books vs 2B)</th>
                    <th className="px-3 py-2.5 text-right font-medium">Total Tax (Books vs 2B)</th>
                    <th className="px-3 py-2.5 font-medium">Discrepancy Flags</th>
                    <th className="px-3 py-2.5 text-right font-medium">Internal Review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((it) => {
                    const taxBook = it.cgstBook + it.sgstBook + it.igstBook;
                    const tax2b = it.cgst2b + it.sgst2b + it.igst2b;
                    return (
                      <tr key={it._id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-3">
                          <span className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${CAT_BADGE[it.matchCategory] || ''}`}>
                            {it.matchCategory.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-slate-900">{it.supplierName}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            B: {it.supplierGstinBook || '-'} | 2B: {it.supplierGstin2b || '-'}
                          </div>
                        </td>
                        <td className="px-3 py-3 font-mono text-[11px]">
                          <div>Books: {it.invoiceNoBook || '—'}</div>
                          <div className="text-slate-500">2B: {it.invoiceNo2b || '—'}</div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          <div>{formatINR(it.taxableBook)}</div>
                          <div className="text-slate-500">{formatINR(it.taxable2b)}</div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums">
                          <div className="font-semibold">{formatINR(taxBook)}</div>
                          <div className="text-slate-500">{formatINR(tax2b)}</div>
                        </td>
                        <td className="px-3 py-3">
                          {it.mismatchReasons.length === 0 ? (
                            <span className="text-[11px] text-emerald-700">Exact match</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {it.mismatchReasons.map((r) => (
                                <span key={r} className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-medium text-red-700">
                                  {r}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <div className="mb-1 text-[10px] font-semibold text-slate-600">
                            Status: {it.reviewStatus}
                          </div>
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              onClick={() => handleReview(it._id, 'ACCEPTED')}
                              title="Internal Accept"
                              className="inline-flex items-center gap-0.5 rounded bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-700"
                            >
                              <Check className="h-3 w-3" /> Accept
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReview(it._id, 'REJECTED')}
                              title="Internal Reject"
                              className="inline-flex items-center gap-0.5 rounded border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-100"
                            >
                              <X className="h-3 w-3" /> Reject
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReview(it._id, 'PENDING')}
                              title="Mark Pending"
                              className="inline-flex items-center gap-0.5 rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              <Clock className="h-3 w-3" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white py-12 text-center">
          <FileSpreadsheet className="h-10 w-10 text-slate-400" />
          <div className="mt-3 text-sm font-semibold text-slate-800">No GSTR-2B Imports Reconciled Yet</div>
          <p className="mt-1 max-w-md text-xs text-slate-500">
            Upload your monthly GST Portal GSTR-2B JSON, Excel, or CSV statement above to automatically detect matched, missing, mismatched, and duplicate bills.
          </p>
        </div>
      )}
    </div>
  );
}
