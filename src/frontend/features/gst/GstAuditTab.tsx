import React, { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Download, Play, ShieldCheck } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../lib/api';
import { ModalDialog } from '../../components/ui/MotionPrimitives';

interface AuditIssueItem {
  _id: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  category: string;
  entityType: string;
  entityId: string;
  referenceNumber: string;
  title: string;
  description: string;
  expectedValue: string;
  actualValue: string;
  status: 'OPEN' | 'RESOLVED' | 'IGNORED';
  resolutionNote: string;
}

interface AuditWorkspace {
  reports: Array<{
    _id: string;
    period: string;
    returnScope: string;
    totalChecksRun: number;
    criticalCount: number;
    warningCount: number;
    infoCount: number;
    resolvedCount: number;
    status: string;
    checklist: Array<{ key: string; label: string; passed: boolean; details: string }>;
    createdAt: string;
  }>;
  activeReport: {
    _id: string;
    period: string;
    returnScope: string;
    totalChecksRun: number;
    criticalCount: number;
    warningCount: number;
    infoCount: number;
    resolvedCount: number;
    status: string;
    checklist: Array<{ key: string; label: string; passed: boolean; details: string }>;
    createdAt: string;
  } | null;
  issues: AuditIssueItem[];
}

const SEV_BADGE: Record<string, string> = {
  CRITICAL: 'bg-red-50 text-red-700 border-red-200',
  WARNING: 'bg-amber-50 text-amber-800 border-amber-200',
  INFO: 'bg-blue-50 text-blue-700 border-blue-200',
};

export function GstAuditTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const [ws, setWs] = useState<AuditWorkspace | null>(null);
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [returnScope, setReturnScope] = useState<'ALL' | 'GSTR1' | 'GSTR3B' | 'PURCHASE_ITC'>('ALL');
  const [sevFilter, setSevFilter] = useState<'ALL' | 'CRITICAL' | 'WARNING' | 'INFO'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'RESOLVED' | 'IGNORED'>('ALL');
  const [running, setRunning] = useState(false);

  const [resolveTarget, setResolveTarget] = useState<AuditIssueItem | null>(null);
  const [resolveStatus, setResolveStatus] = useState<'RESOLVED' | 'IGNORED' | 'OPEN'>('RESOLVED');
  const [resolveNote, setResolveNote] = useState('');

  const load = async (reportId?: string) => {
    const qs = new URLSearchParams();
    if (reportId) qs.set('reportId', reportId);
    const res = await apiRequest<AuditWorkspace>(`/api/gst/audit/workspace?${qs.toString()}`);
    setWs(res);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleRunAudit = async () => {
    if (running) return;
    setRunning(true);
    try {
      const res = await apiRequest<AuditWorkspace>('/api/gst/audit/run', {
        method: 'POST',
        body: JSON.stringify({ period, returnScope }),
      });
      setWs(res);
      onNotify(
        `Pre-filing audit completed for ${period}: ${res.activeReport?.criticalCount || 0} critical, ${res.activeReport?.warningCount || 0} warnings.`
      );
    } finally {
      setRunning(false);
    }
  };

  const handleResolveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolveTarget) return;
    await apiRequest(`/api/gst/audit/issues/${resolveTarget._id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ status: resolveStatus, resolutionNote: resolveNote }),
    });
    setResolveTarget(null);
    setResolveNote('');
    onNotify(`Updated audit issue status to ${resolveStatus}.`);
    await load(ws?.activeReport?._id);
  };

  const active = ws?.activeReport;
  const filteredIssues = (ws?.issues || []).filter(
    (i) =>
      (sevFilter === 'ALL' || i.severity === sevFilter) &&
      (statusFilter === 'ALL' || i.status === statusFilter)
  );

  return (
    <div className="space-y-5">
      {/* Run Audit Bar */}
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-slate-200/80 bg-white p-5">
        <div>
          <h2 className="font-display text-base font-bold text-slate-900">
            GST Pre-Filing Audit & Error Detection
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Verifies GSTIN format/checksum, HSN/SAC, tax rate consistency, intra/inter-state split, duplicate bills, and GSTR-1/3B reconciliation without altering finalized invoices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="month"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            className="rounded-lg border border-slate-200 px-2.5 py-2"
          />
          <select
            value={returnScope}
            onChange={(e) => setReturnScope(e.target.value as typeof returnScope)}
            className="rounded-lg border border-slate-200 px-2.5 py-2"
          >
            <option value="ALL">Full Return Audit (GSTR-1 + 3B + ITC)</option>
            <option value="GSTR1">GSTR-1 Outward Supplies Only</option>
            <option value="GSTR3B">GSTR-3B Summary & ITC</option>
            <option value="PURCHASE_ITC">Purchase Register & ITC Only</option>
          </select>
          <button
            type="button"
            disabled={running}
            onClick={handleRunAudit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 font-semibold text-white hover:bg-[#0947B0] disabled:opacity-60"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{running ? 'Running Audit...' : 'Run GST Audit'}</span>
          </button>
          {active && (
            <>
              <button
                type="button"
                onClick={() => downloadProtectedFile(`/api/gst/audit/export?reportId=${active._id}&format=xlsx`, `nexinven-gst-audit-${active.period}.xlsx`)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" /> Excel
              </button>
              <button
                type="button"
                onClick={() => downloadProtectedFile(`/api/gst/audit/export?reportId=${active._id}&format=pdf`, `nexinven-gst-audit-${active.period}.pdf`)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" /> PDF
              </button>
            </>
          )}
        </div>
      </div>

      {active ? (
        <>
          {/* Severity Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-red-200 bg-red-50/60 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-red-800">
                <AlertCircle className="h-4 w-4" /> Critical Issues
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-red-700">{active.criticalCount}</div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                <AlertTriangle className="h-4 w-4" /> Warnings
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-amber-700">{active.warningCount}</div>
            </div>
            <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4">
              <div className="text-xs font-semibold text-blue-800">Info / Checksum Notices</div>
              <div className="mt-1 font-mono text-2xl font-bold text-blue-700">{active.infoCount}</div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                <CheckCircle2 className="h-4 w-4" /> Resolved / Ignored
              </div>
              <div className="mt-1 font-mono text-2xl font-bold text-emerald-700">
                {active.resolvedCount} / {ws?.issues.length || 0}
              </div>
            </div>
          </div>

          {/* Month-End Checklist */}
          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-900">
                Month-End Pre-Filing Checklist ({active.period} · {active.totalChecksRun} checks run)
              </h3>
              {ws && ws.reports.length > 1 && (
                <select
                  value={active._id}
                  onChange={(e) => load(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs"
                >
                  {ws.reports.map((r) => (
                    <option key={r._id} value={r._id}>
                      {r.period} ({r.returnScope}) · {new Date(r.createdAt).toLocaleString('en-IN')}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {active.checklist.map((c) => (
                <div
                  key={c.key}
                  className={`rounded-lg border p-3 text-xs ${
                    c.passed ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/50'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                    {c.passed ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                    )}
                    <span>{c.label}</span>
                  </div>
                  <div className="mt-1 pl-5 text-[11px] text-slate-600">{c.details}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Audit Issues Table */}
          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex gap-1.5">
                {(['ALL', 'CRITICAL', 'WARNING', 'INFO'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSevFilter(s)}
                    className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${
                      sevFilter === s ? 'bg-[#0D59D9] text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs"
              >
                <option value="ALL">All Statuses</option>
                <option value="OPEN">Open Only</option>
                <option value="RESOLVED">Resolved</option>
                <option value="IGNORED">Ignored</option>
              </select>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Severity</th>
                    <th className="px-3 py-2.5 font-medium">Record Reference</th>
                    <th className="px-3 py-2.5 font-medium">Issue & Explanation</th>
                    <th className="px-3 py-2.5 font-medium">Expected vs Actual</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-3 py-2.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredIssues.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-slate-500">
                        No audit issues match the selected filter.
                      </td>
                    </tr>
                  ) : (
                    filteredIssues.map((i) => (
                      <tr key={i._id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-3">
                          <span className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${SEV_BADGE[i.severity] || ''}`}>
                            {i.severity}
                          </span>
                          <div className="mt-1 text-[10px] text-slate-500">{i.category}</div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-mono font-semibold text-slate-900">{i.referenceNumber || '-'}</div>
                          <div className="text-[10px] text-slate-500">{i.entityType}</div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-semibold text-slate-900">{i.title}</div>
                          <div className="text-[11px] text-slate-600">{i.description}</div>
                        </td>
                        <td className="px-3 py-3 font-mono text-[11px]">
                          <div className="text-emerald-700">Exp: {i.expectedValue || '-'}</div>
                          <div className="text-red-700">Act: {i.actualValue || '-'}</div>
                        </td>
                        <td className="px-3 py-3">
                          <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                            {i.status}
                          </span>
                          {i.resolutionNote && (
                            <div className="mt-1 max-w-[160px] truncate text-[10px] text-slate-500" title={i.resolutionNote}>
                              {i.resolutionNote}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setResolveTarget(i);
                              setResolveStatus(i.status === 'OPEN' ? 'RESOLVED' : 'OPEN');
                              setResolveNote(i.resolutionNote || '');
                            }}
                            className="rounded border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            {i.status === 'OPEN' ? 'Resolve / Ignore' : 'Update'}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white py-12 text-center">
          <ShieldCheck className="h-10 w-10 text-slate-400" />
          <div className="mt-3 text-sm font-semibold text-slate-800">Run Your First Pre-Filing GST Audit</div>
          <p className="mt-1 max-w-md text-xs text-slate-500">
            Click &ldquo;Run GST Audit&rdquo; above to scan sales, purchases, GSTINs, HSN codes, and GSTR-2B reconciliation before filing returns.
          </p>
        </div>
      )}

      {/* Resolve Issue Modal */}
      <ModalDialog
        open={Boolean(resolveTarget)}
        onClose={() => setResolveTarget(null)}
        title={`Audit Issue — ${resolveTarget?.referenceNumber || ''}`}
      >
        {resolveTarget && (
          <form onSubmit={handleResolveSubmit} className="space-y-4 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-900">{resolveTarget.title}</div>
              <div className="mt-1 text-slate-600">{resolveTarget.description}</div>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Resolution Status</label>
              <select
                value={resolveStatus}
                onChange={(e) => setResolveStatus(e.target.value as typeof resolveStatus)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                <option value="RESOLVED">Resolved (Verified / Corrected)</option>
                <option value="IGNORED">Ignored (Accepted Exception)</option>
                <option value="OPEN">Reopen Issue</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Resolution Note</label>
              <textarea
                rows={3}
                value={resolveNote}
                onChange={(e) => setResolveNote(e.target.value)}
                placeholder="Document verification note for CA / audit trail..."
                className="w-full rounded-lg border border-slate-200 p-2.5"
              />
            </div>
            <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white hover:bg-[#0947B0]">
              Save Issue Resolution
            </button>
          </form>
        )}
      </ModalDialog>
    </div>
  );
}
