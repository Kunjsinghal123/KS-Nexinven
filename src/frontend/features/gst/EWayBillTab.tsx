import React, { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Download, Plus, Send, Truck, XCircle } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../../lib/api';
import { ModalDialog } from '../../components/ui/MotionPrimitives';
import { formatINR } from '../../../shared/decimal';
import { useAuth } from '../../contexts/AuthContext';

interface EWayRecordItem {
  _id: string;
  transactionType: 'SALE' | 'PURCHASE';
  documentNumber: string;
  documentDate: string;
  partyName: string;
  partyGstin: string;
  documentValue: number;
  transporterName: string;
  transporterId: string;
  transportMode: 'ROAD' | 'RAIL' | 'AIR' | 'SHIP';
  vehicleNumber: string;
  vehicleType: 'REGULAR' | 'ODC';
  dispatchAddress: string;
  dispatchPincode: string;
  deliveryAddress: string;
  deliveryPincode: string;
  distanceKm: number;
  status: 'PREPARED' | 'SUBMITTED' | 'GENERATED' | 'FAILED' | 'CANCELLED' | 'EXPIRED';
  ewbNumber: string;
  ewbDate: string | null;
  validUpto: string | null;
  errorMessage: string;
}

interface EWayWorkspace {
  integrationStatus: {
    ewayConfigured: boolean;
    thresholdInr: number;
    message: string;
  };
  transactions: {
    sales: Array<{ _id: string; number: string; partyName: string; partyGstin: string; amount: number }>;
    purchases: Array<{ _id: string; number: string; partyName: string; partyGstin: string; amount: number }>;
  };
  expiringAlerts: Array<{
    _id: string;
    ewbNumber: string;
    documentNumber: string;
    partyName: string;
    validUpto: string;
    hoursRemaining: number;
  }>;
  records: EWayRecordItem[];
}

const EWB_BADGE: Record<string, string> = {
  PREPARED: 'bg-blue-50 text-blue-700 border-blue-200',
  SUBMITTED: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  GENERATED: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  FAILED: 'bg-red-50 text-red-700 border-red-200',
  EXPIRED: 'bg-amber-50 text-amber-800 border-amber-200',
  CANCELLED: 'bg-slate-100 text-slate-600 border-slate-300',
};

export function EWayBillTab({ onNotify }: { onNotify: (msg: string) => void }) {
  const { company } = useAuth();
  const [ws, setWs] = useState<EWayWorkspace | null>(null);
  const [prepModal, setPrepModal] = useState(false);

  // Prep form state
  const [txType, setTxType] = useState<'SALE' | 'PURCHASE'>('SALE');
  const [txId, setTxId] = useState('');
  const [transportMode, setTransportMode] = useState<'ROAD' | 'RAIL' | 'AIR' | 'SHIP'>('ROAD');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [vehicleType, setVehicleType] = useState<'REGULAR' | 'ODC'>('REGULAR');
  const [transporterName, setTransporterName] = useState('');
  const [transporterId, setTransporterId] = useState('');
  const [dispatchAddress, setDispatchAddress] = useState(company?.address || 'Main Store Warehouse');
  const [dispatchPincode, setDispatchPincode] = useState('400001');
  const [dispatchStateCode, setDispatchStateCode] = useState(company?.stateCode || '27');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryPincode, setDeliveryPincode] = useState('400002');
  const [deliveryStateCode, setDeliveryStateCode] = useState(company?.stateCode || '27');
  const [distanceKm, setDistanceKm] = useState(35);

  // Portal EWB record / submit modal
  const [ewbModal, setEwbModal] = useState<EWayRecordItem | null>(null);
  const [portalEwbNumber, setPortalEwbNumber] = useState('');
  const [validUptoInput, setValidUptoInput] = useState('');

  // Cancel modal
  const [cancelTarget, setCancelTarget] = useState<EWayRecordItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const load = async () => {
    const res = await apiRequest<EWayWorkspace>('/api/gst/eway/workspace');
    setWs(res);
    if (!txId && res.transactions.sales.length > 0) {
      setTxId(res.transactions.sales[0]._id);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handlePrepare = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/gst/eway/prepare', {
        method: 'POST',
        body: JSON.stringify({
          transactionType: txType,
          transactionId: txId,
          transporterName,
          transporterId,
          transportMode,
          vehicleNumber,
          vehicleType,
          dispatchAddress,
          dispatchPincode,
          dispatchStateCode,
          deliveryAddress,
          deliveryPincode,
          deliveryStateCode,
          distanceKm: Number(distanceKm),
        }),
      });
      setPrepModal(false);
      onNotify('Prepared and validated NIC E-Way Bill payload.');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'E-Way Bill validation failed.');
    }
  };

  const handleSubmitApi = async (record: EWayRecordItem) => {
    try {
      await apiRequest(`/api/gst/eway/${record._id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'SUBMIT_API' }),
      });
      onNotify(`Generated E-Way Bill via GSP API for ${record.documentNumber}.`);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'E-Way Bill API submission failed.');
      await load();
    }
  };

  const handleRecordPortalEwb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ewbModal) return;
    try {
      await apiRequest(`/api/gst/eway/${ewbModal._id}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          mode: 'RECORD_PORTAL_EWB',
          ewbNumber: portalEwbNumber.trim(),
          validUpto: validUptoInput || undefined,
        }),
      });
      setEwbModal(null);
      setPortalEwbNumber('');
      setValidUptoInput('');
      onNotify('Official NIC E-Way Bill number recorded and validity tracked.');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record E-Way Bill number.');
    }
  };

  const handleCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    await apiRequest(`/api/gst/eway/${cancelTarget._id}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason: cancelReason }),
    });
    setCancelTarget(null);
    setCancelReason('');
    onNotify(`E-Way Bill ${cancelTarget.ewbNumber || cancelTarget.documentNumber} cancelled.`);
    await load();
  };

  const txOptions = txType === 'SALE' ? ws?.transactions.sales || [] : ws?.transactions.purchases || [];

  return (
    <div className="space-y-5">
      {ws && (
        <>
          {/* Integration Readiness Banner */}
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              ws.integrationStatus.ewayConfigured
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {ws.integrationStatus.ewayConfigured ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              )}
              <div>
                <div className="font-semibold">
                  E-Way Bill GSP Status: {ws.integrationStatus.ewayConfigured ? 'Configured' : 'Preparation & Official Portal Tracking Mode'} (Threshold {formatINR(ws.integrationStatus.thresholdInr)})
                </div>
                <div className="mt-0.5 text-[11px] opacity-90">{ws.integrationStatus.message}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPrepModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0947B0]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Prepare E-Way Bill</span>
            </button>
          </div>

          {/* 24h Expiry Alerts */}
          {ws.expiringAlerts.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                <span>E-Way Bills Expiring Within 24 Hours ({ws.expiringAlerts.length})</span>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-3">
                {ws.expiringAlerts.map((a) => (
                  <span key={a._id} className="rounded border border-amber-300 bg-white px-2.5 py-1 font-mono text-[11px]">
                    EWB {a.ewbNumber || a.documentNumber} ({a.partyName}) · {a.hoursRemaining}h left
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Records Table */}
          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <h3 className="mb-3 font-display text-sm font-bold text-slate-900">
              E-Way Bill Register ({ws.records.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Type & Document</th>
                    <th className="px-3 py-2.5 font-medium">Party & Value</th>
                    <th className="px-3 py-2.5 font-medium">Transport & Vehicle</th>
                    <th className="px-3 py-2.5 font-medium">Route (PINs / KM)</th>
                    <th className="px-3 py-2.5 font-medium">Status & EWB #</th>
                    <th className="px-3 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ws.records.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-8 text-center text-slate-500">
                        No E-Way Bills prepared yet. Click &ldquo;Prepare E-Way Bill&rdquo; to build a validated transport payload.
                      </td>
                    </tr>
                  ) : (
                    ws.records.map((r) => (
                      <tr key={r._id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-3">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                            {r.transactionType}
                          </span>
                          <div className="mt-1 font-mono font-semibold text-slate-900">{r.documentNumber}</div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-slate-900">{r.partyName}</div>
                          <div className="font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
                            {formatINR(r.documentValue)}
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="inline-flex items-center gap-1 font-semibold text-slate-800">
                            <Truck className="h-3.5 w-3.5 text-slate-500" />
                            {r.transportMode} · {r.vehicleNumber || r.transporterId || '-'}
                          </div>
                          <div className="text-[11px] text-slate-500">{r.transporterName || 'Self / Direct'}</div>
                        </td>
                        <td className="px-3 py-3 font-mono text-[11px]">
                          <div>
                            {r.dispatchPincode} → {r.deliveryPincode}
                          </div>
                          <div className="text-slate-500">{r.distanceKm} KM</div>
                        </td>
                        <td className="px-3 py-3">
                          <span className={`inline-block rounded border px-2 py-0.5 text-[10px] font-semibold ${EWB_BADGE[r.status] || ''}`}>
                            {r.status}
                          </span>
                          {r.ewbNumber ? (
                            <div className="mt-1 font-mono text-[10px] text-emerald-700">
                              EWB: {r.ewbNumber}
                              {r.validUpto && (
                                <div className="text-slate-500">
                                  Valid: {new Date(r.validUpto).toLocaleString('en-IN')}
                                </div>
                              )}
                            </div>
                          ) : r.errorMessage ? (
                            <div className="mt-1 max-w-[180px] truncate text-[10px] text-red-600" title={r.errorMessage}>
                              {r.errorMessage}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1">
                            {r.status !== 'CANCELLED' && !r.ewbNumber && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleSubmitApi(r)}
                                  className="inline-flex items-center gap-1 rounded bg-[#0D59D9] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#0947B0]"
                                >
                                  <Send className="h-3 w-3" /> GSP API
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEwbModal(r)}
                                  className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100"
                                >
                                  Record EWB #
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => downloadProtectedFile(`/api/gst/eway/${r._id}/download?format=pdf`, `ewaybill-${r.documentNumber}.pdf`)}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              <Download className="h-3 w-3" /> PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadProtectedFile(`/api/gst/eway/${r._id}/download?format=json`, `ewaybill-${r.documentNumber}.json`)}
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

      {/* Prepare E-Way Bill Modal */}
      <ModalDialog open={prepModal} onClose={() => setPrepModal(false)} title="Prepare E-Way Bill Payload (NIC Rule 138)">
        <form onSubmit={handlePrepare} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Supply Direction</label>
              <select
                value={txType}
                onChange={(e) => {
                  const next = e.target.value as 'SALE' | 'PURCHASE';
                  setTxType(next);
                  const first = next === 'SALE' ? ws?.transactions.sales[0] : ws?.transactions.purchases[0];
                  setTxId(first?._id || '');
                }}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                <option value="SALE">Outward (Sales Invoice)</option>
                <option value="PURCHASE">Inward (Purchase Bill)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Transport Mode</label>
              <select
                value={transportMode}
                onChange={(e) => setTransportMode(e.target.value as typeof transportMode)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                <option value="ROAD">Road</option>
                <option value="RAIL">Rail</option>
                <option value="AIR">Air</option>
                <option value="SHIP">Ship</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-700">Transaction Document</label>
            <select
              required
              value={txId}
              onChange={(e) => setTxId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            >
              <option value="">Select document...</option>
              {txOptions.map((t) => (
                <option key={t._id} value={t._id}>
                  {t.number} · {t.partyName} · {formatINR(t.amount)}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Vehicle No</label>
              <input
                value={vehicleNumber}
                onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                placeholder="MH01AB1234"
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Vehicle Type</label>
              <select
                value={vehicleType}
                onChange={(e) => setVehicleType(e.target.value as 'REGULAR' | 'ODC')}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2"
              >
                <option value="REGULAR">Regular</option>
                <option value="ODC">ODC</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Distance (KM)</label>
              <input
                required
                type="number"
                min={1}
                value={distanceKm}
                onChange={(e) => setDistanceKm(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Transporter Name</label>
              <input
                value={transporterName}
                onChange={(e) => setTransporterName(e.target.value)}
                placeholder="Optional"
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Transporter GSTIN / ID</label>
              <input
                value={transporterId}
                onChange={(e) => setTransporterId(e.target.value.toUpperCase())}
                placeholder="Optional if Vehicle No given"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2">
            <div className="col-span-2">
              <label className="mb-1 block font-medium text-slate-700">Dispatch Address</label>
              <input
                required
                value={dispatchAddress}
                onChange={(e) => setDispatchAddress(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">PIN</label>
              <input
                required
                pattern="\d{6}"
                value={dispatchPincode}
                onChange={(e) => setDispatchPincode(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">State</label>
              <input
                required
                maxLength={2}
                value={dispatchStateCode}
                onChange={(e) => setDispatchStateCode(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2">
            <div className="col-span-2">
              <label className="mb-1 block font-medium text-slate-700">Delivery Address</label>
              <input
                required
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                placeholder="Customer / Destination address"
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">PIN</label>
              <input
                required
                pattern="\d{6}"
                value={deliveryPincode}
                onChange={(e) => setDeliveryPincode(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">State</label>
              <input
                required
                maxLength={2}
                value={deliveryStateCode}
                onChange={(e) => setDeliveryStateCode(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
          </div>

          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white hover:bg-[#0947B0]">
            Validate & Prepare E-Way Bill
          </button>
        </form>
      </ModalDialog>

      {/* Record Official Portal EWB Number Modal */}
      <ModalDialog
        open={Boolean(ewbModal)}
        onClose={() => setEwbModal(null)}
        title={`Record Official NIC E-Way Bill # — ${ewbModal?.documentNumber || ''}`}
      >
        <form onSubmit={handleRecordPortalEwb} className="space-y-4 text-xs">
          <p className="text-slate-600">
            Enter the genuine 12-digit E-Way Bill number generated on ewaybillgst.gov.in to track validity and expiry alerts.
          </p>
          <div>
            <label className="mb-1 block font-medium text-slate-700">12-Digit NIC E-Way Bill Number</label>
            <input
              required
              pattern="\d{12}"
              value={portalEwbNumber}
              onChange={(e) => setPortalEwbNumber(e.target.value)}
              placeholder="181000000001"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">Valid Upto (Optional — auto-computed per 200km/day rule if blank)</label>
            <input
              type="datetime-local"
              value={validUptoInput}
              onChange={(e) => setValidUptoInput(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />
          </div>
          <button type="submit" className="w-full rounded-lg bg-emerald-600 py-2.5 font-semibold text-white hover:bg-emerald-700">
            Save Official EWB Number
          </button>
        </form>
      </ModalDialog>

      {/* Cancel EWB Modal */}
      <ModalDialog open={Boolean(cancelTarget)} onClose={() => setCancelTarget(null)} title="Cancel E-Way Bill">
        <form onSubmit={handleCancel} className="space-y-4 text-xs">
          <textarea
            required
            rows={3}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Reason for cancellation (e.g. Consignment cancelled / Vehicle breakdown)"
            className="w-full rounded-lg border border-slate-200 p-2.5"
          />
          <button type="submit" className="w-full rounded-lg bg-red-600 py-2.5 font-semibold text-white hover:bg-red-700">
            Confirm E-Way Bill Cancellation
          </button>
        </form>
      </ModalDialog>
    </div>
  );
}
