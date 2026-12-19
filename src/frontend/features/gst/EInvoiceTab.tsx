import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileCode2, QrCode, Send, Settings2, Upload, XCircle } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../lib/api';
import { ModalDialog } from '../../components/ui/MotionPrimitives';
import { formatINR } from '../../../shared/decimal';

interface EInvoiceRecordItem {
  _id: string;
  saleId: string;
  invoiceNumber: string;
  documentType: string;
  customerName: string;
  customerGstin: string;
  invoiceDate: string;
  taxableValue: number;
  taxTotal: number;
  grandTotal: number;
  eligibilityStatus: 'ELIGIBLE' | 'EXEMPT_B2C' | 'EXEMPT_BELOW_THRESHOLD' | 'INVALID_DATA';
  validationErrors: string[];
  status: 'PREPARED' | 'SUBMITTED' | 'GENERATED' | 'FAILED' | 'CANCELLED';
  source: string;
  irn: string;
  ackNumber: string;
  ackDate: string | null;
  signedQrCode: string;
  errorMessage: string;
  irpPayload: Record<string, unknown>;
}

interface EInvoiceWorkspace {
  integrationStatus: {
    irpConfigured: boolean;
    turnoverThresholdCr: number;
    companyTurnoverCr: number;
    eInvoiceApplicable: boolean;
    message: string;
  };
  eligibleCandidates: Array<{
    _id: string;
    invoiceNumber: string;
    documentType: string;
    customerName: string;
    customerGstin: string;
    date: string;
    grandTotal: number;
    isB2B: boolean;
  }>;
  records: EInvoiceRecordItem[];
  history: Array<{
    _id: string;
    action: string;
    referenceNumber: string;
    summary: string;
    userEmail: string;
    createdAt: string;
  }>;
}

const EINV_STATUS_BADGE: Record<string, string> = {
  PREPARED: 'bg-blue-50 text-blue-700 border-blue-200',
  SUBMITTED: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  GENERATED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  FAILED: 'bg-red-50 text-red-700 border-red-200',
  CANCELLED: 'bg-slate-100 text-slate-600 border-slate-300',
};

export function EInvoiceTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const [ws, setWs] = useState<EInvoiceWorkspace | null>(null);
  const [selectedSaleId, setSelectedSaleId] = useState('');
  const [importModal, setImportModal] = useState(false);
  const [importSaleId, setImportSaleId] = useState('');
  const [importJson, setImportJson] = useState('');
  const [configModal, setConfigModal] = useState(false);
  const [turnoverCr, setTurnoverCr] = useState(0);
  const [eInvApplicable, setEInvApplicable] = useState(false);
  const [inspectRecord, setInspectRecord] = useState<EInvoiceRecordItem | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<EInvoiceRecordItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const jsonFileRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    const res = await apiRequest<EInvoiceWorkspace>('/api/gst/einvoice/workspace');
    setWs(res);
    setTurnoverCr(res.integrationStatus.companyTurnoverCr);
    setEInvApplicable(res.integrationStatus.eInvoiceApplicable);
    if (!selectedSaleId && res.eligibleCandidates.length > 0) {
      setSelectedSaleId(res.eligibleCandidates[0]._id);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handlePrepare = async () => {
    if (!selectedSaleId) return;
    try {
      await apiRequest('/api/gst/einvoice/prepare', {
        method: 'POST',
        body: JSON.stringify({ saleId: selectedSaleId }),
      });
      onNotify('Prepared and validated NIC E-Invoice v1.1 payload.');
      setSelectedSaleId('');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to prepare E-Invoice.');
    }
  };

  const handleSubmitIrp = async (record: EInvoiceRecordItem) => {
    try {
      await apiRequest(`/api/gst/einvoice/${record._id}/submit`, { method: 'POST' });
      onNotify(`IRN generated from IRP for ${record.invoiceNumber}.`);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'IRP submission failed.');
      await load();
    }
  };

  const handleImportJson = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/gst/einvoice/import-json', {
        method: 'POST',
        body: JSON.stringify({ saleId: importSaleId || undefined, jsonContent: importJson }),
      });
      setImportModal(false);
      setImportJson('');
      onNotify('Official IRP E-Invoice JSON imported and linked.');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to import E-Invoice JSON.');
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/gst/einvoice/config', {
      method: 'PUT',
      body: JSON.stringify({ annualTurnoverCr: Number(turnoverCr), eInvoiceApplicable: eInvApplicable }),
    });
    setConfigModal(false);
    onNotify('Updated E-Invoice applicability settings.');
    await load();
  };

  const openInspect = async (record: EInvoiceRecordItem) => {
    setInspectRecord(record);
    setQrDataUrl(null);
    if (record.signedQrCode) {
      const qr = await apiRequest<{ qrDataUrl: string | null }>(`/api/gst/einvoice/${record._id}/qr`);
      setQrDataUrl(qr.qrDataUrl);
    }
  };

  const handleCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    await apiRequest(`/api/gst/einvoice/${cancelTarget._id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: cancelReason }),
    });
    setCancelTarget(null);
    setCancelReason('');
    onNotify(`E-Invoice ${cancelTarget.invoiceNumber} cancelled.`);
    await load();
  };

  return (
    <div className="space-y-5">
      {ws && (
        <>
          {/* IRP Readiness Banner */}
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              ws.integrationStatus.irpConfigured
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {ws.integrationStatus.irpConfigured ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              )}
              <div>
                <div className="font-semibold">
                  IRP Integration Status: {ws.integrationStatus.irpConfigured ? 'Configured' : 'Credentials Not Configured (Preparation & Official JSON Import Mode)'}
                </div>
                <div className="mt-0.5 text-[11px] opacity-90">{ws.integrationStatus.message}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setConfigModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>Turnover: ₹{ws.integrationStatus.companyTurnoverCr} Cr</span>
            </button>
          </div>

          {/* Prepare & Import Bar */}
          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-[260px] flex-1">
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Prepare E-Invoice Payload from Sales Invoice
                </label>
                <select
                  value={selectedSaleId}
                  onChange={(e) => setSelectedSaleId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                >
                  <option value="">Select sales invoice...</option>
                  {ws.eligibleCandidates.map((c) => (
                    <option key={c._id} value={c._id}>
                      {c.invoiceNumber} · {c.customerName} ({c.customerGstin || 'B2C'}) · {formatINR(c.grandTotal)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!selectedSaleId}
                  onClick={handlePrepare}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0947B0] disabled:opacity-50"
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  <span>Prepare & Validate Payload</span>
                </button>
                <button
                  type="button"
                  onClick={() => setImportModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Import Official IRP JSON</span>
                </button>
              </div>
            </div>
          </div>

          {/* Records Table */}
          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <h3 className="mb-3 font-display text-sm font-bold text-slate-900">
              E-Invoice & IRN Register ({ws.records.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Invoice</th>
                    <th className="px-3 py-2.5 font-medium">Buyer & GSTIN</th>
                    <th className="px-3 py-2.5 text-right font-medium">Value</th>
                    <th className="px-3 py-2.5 font-medium">Eligibility</th>
                    <th className="px-3 py-2.5 font-medium">Status & IRN</th>
                    <th className="px-3 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ws.records.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-slate-500">
                        No E-Invoices prepared or imported yet. Select a sales invoice above to prepare a NIC v1.1 payload.
                      </td>
                    </tr>
                  ) : (
                    ws.records.map((r) => (
                      <tr key={r._id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-3">
                          <div className="font-mono font-semibold text-slate-900">{r.invoiceNumber}</div>
                          <div className="text-[11px] text-slate-500">
                            {new Date(r.invoiceDate).toLocaleDateString('en-IN')}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-slate-900">{r.customerName}</div>
                          <div className="font-mono text-[11px] text-slate-500">{r.customerGstin || 'B2C (URP)'}</div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums">
                          {formatINR(r.grandTotal)}
                        </td>
                        <td className="px-3 py-3">
                          <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                            {r.eligibilityStatus}
                          </span>
                          {r.validationErrors.length > 0 && (
                            <div className="mt-1 max-w-[200px] text-[10px] text-amber-700">
                              {r.validationErrors[0]}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <span className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${EINV_STATUS_BADGE[r.status] || ''}`}>
                            {r.status}
                          </span>
                          {r.irn ? (
                            <div className="mt-1 max-w-[180px] truncate font-mono text-[10px] text-emerald-700" title={r.irn}>
                              IRN: {r.irn}
                            </div>
                          ) : r.errorMessage ? (
                            <div className="mt-1 max-w-[200px] truncate text-[10px] text-red-600" title={r.errorMessage}>
                              {r.errorMessage}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1">
                            {r.status !== 'GENERATED' && r.status !== 'CANCELLED' && r.eligibilityStatus !== 'EXEMPT_B2C' && r.validationErrors.length === 0 && (
                              <button
                                type="button"
                                onClick={() => handleSubmitIrp(r)}
                                className="inline-flex items-center gap-1 rounded bg-[#0D59D9] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#0947B0]"
                              >
                                <Send className="h-3 w-3" /> Submit IRP
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openInspect(r)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              <QrCode className="h-3 w-3" /> View
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadProtectedFile(`/api/gst/einvoice/${r._id}/download?format=pdf`, `einvoice-${r.invoiceNumber}.pdf`)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              <Download className="h-3 w-3" /> PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadProtectedFile(`/api/gst/einvoice/${r._id}/download?format=json`, `einvoice-${r.invoiceNumber}.json`)}
                              className="rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              JSON
                            </button>
                            {r.status !== 'CANCELLED' && (
                              <button
                                type="button"
                                onClick={() => setCancelTarget(r)}
                                className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-100"
                              >
                                <XCircle className="h-3 w-3" /> Cancel
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Import Official IRP JSON Modal */}
      <ModalDialog open={importModal} onClose={() => setImportModal(false)} title="Import Official IRP E-Invoice JSON">
        <form onSubmit={handleImportJson} className="space-y-4 text-xs">
          <p className="text-slate-600">
            Import official signed JSON returned from the NIC E-Invoice portal containing genuine IRN, AckNo, and SignedQRCode.
          </p>
          <div>
            <label className="mb-1 block font-medium text-slate-700">Link to Sales Invoice (Optional if DocDtls.No matches)</label>
            <select
              value={importSaleId}
              onChange={(e) => setImportSaleId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            >
              <option value="">Auto-match by DocDtls.No</option>
              {ws?.eligibleCandidates.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.invoiceNumber} · {c.customerName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <input
              ref={jsonFileRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                if (file) setImportJson(await file.text());
              }}
            />
            <button
              type="button"
              onClick={() => jsonFileRef.current?.click()}
              className="mb-2 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
            >
              <Upload className="h-3.5 w-3.5" /> Choose JSON File
            </button>
            <textarea
              required
              rows={7}
              value={importJson}
              onChange={(e) => setImportJson(e.target.value)}
              placeholder='{"Irn":"...", "AckNo":"...", "SignedQRCode":"..."}'
              className="w-full rounded-lg border border-slate-200 p-2.5 font-mono text-[11px]"
            />
          </div>
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white hover:bg-[#0947B0]">
            Validate & Import IRN JSON
          </button>
        </form>
      </ModalDialog>

      {/* Turnover Config Modal */}
      <ModalDialog open={configModal} onClose={() => setConfigModal(false)} title="E-Invoice Applicability Settings">
        <form onSubmit={handleSaveConfig} className="space-y-4 text-xs">
          <div>
            <label className="mb-1 block font-medium text-slate-700">Annual Aggregate Turnover (INR Crores)</label>
            <input
              type="number"
              step="0.1"
              min={0}
              value={turnoverCr}
              onChange={(e) => setTurnoverCr(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
            />
          </div>
          <label className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
            <span>E-Invoicing Mandatory for this Company</span>
            <input type="checkbox" checked={eInvApplicable} onChange={(e) => setEInvApplicable(e.target.checked)} className="h-4 w-4 accent-[#0D59D9]" />
          </label>
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">
            Save E-Invoice Config
          </button>
        </form>
      </ModalDialog>

      {/* Inspect IRN / QR / Payload Modal */}
      <ModalDialog
        open={Boolean(inspectRecord)}
        onClose={() => setInspectRecord(null)}
        title={`E-Invoice Details — ${inspectRecord?.invoiceNumber || ''}`}
      >
        {inspectRecord && (
          <div className="space-y-3 text-xs">
            {inspectRecord.irn ? (
              <div className="flex items-center justify-between gap-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                <div className="space-y-1 break-all">
                  <div className="font-semibold text-emerald-900">Official IRN: {inspectRecord.irn}</div>
                  <div className="text-[11px] text-emerald-800">Ack No: {inspectRecord.ackNumber || '-'}</div>
                </div>
                {qrDataUrl && <img src={qrDataUrl} alt="Signed E-Invoice QR" className="h-24 w-24 shrink-0 rounded bg-white p-1" />}
              </div>
            ) : (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
                No official IRN generated yet. Below is the prepared NIC v1.1 JSON payload.
              </div>
            )}
            <pre className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-slate-900 p-3 font-mono text-[10px] text-slate-100">
              {JSON.stringify(inspectRecord.irpPayload, null, 2)}
            </pre>
          </div>
        )}
      </ModalDialog>

      {/* Cancel Modal */}
      <ModalDialog open={Boolean(cancelTarget)} onClose={() => setCancelTarget(null)} title="Cancel E-Invoice Record">
        <form onSubmit={handleCancel} className="space-y-4 text-xs">
          <p className="text-slate-600">
            Cancel E-Invoice preparation/tracking for <strong>{cancelTarget?.invoiceNumber}</strong>. If an IRN was registered on IRP, also cancel it on the NIC portal within 24 hours.
          </p>
          <textarea
            required
            rows={3}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Reason for cancellation (e.g. Data entry error / Order cancelled)"
            className="w-full rounded-lg border border-slate-200 p-2.5"
          />
          <button type="submit" className="w-full rounded-lg bg-red-600 py-2.5 font-semibold text-white hover:bg-red-700">
            Confirm E-Invoice Cancellation
          </button>
        </form>
      </ModalDialog>
    </div>
  );
}
