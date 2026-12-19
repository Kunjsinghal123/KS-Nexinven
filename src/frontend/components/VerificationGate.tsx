import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileCheck2, LogOut, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';

interface VerificationState {
  panMasked: string;
  panStatus: string;
  aadhaarMasked: string;
  aadhaarStatus: string;
  overallStatus: string;
  providerName?: string;
  isMockProvider?: boolean;
  lastError?: string;
  auditHistory?: Array<{
    step: string;
    status: string;
    message: string;
    timestamp: string;
  }>;
}

export function VerificationGate() {
  const { user, logout, refreshSession } = useAuth();
  const [record, setRecord] = useState<VerificationState | null>(null);
  const [panInput, setPanInput] = useState('');
  const [aadhaarInput, setAadhaarInput] = useState('');
  const [selectedDoc, setSelectedDoc] = useState<'PAN' | 'AADHAAR'>('PAN');
  const [consent, setConsent] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [modeLabel, setModeLabel] = useState('Sandbox Mock Adapter (Dev/Test)');

  const loadStatus = async () => {
    try {
      const res = await apiRequest<{
        record: VerificationState;
        provider: { modeLabel: string };
      }>('/api/auth/verification/status');
      setRecord(res.record);
      if (res.record && !res.record.panMasked && res.record.aadhaarMasked) {
        setSelectedDoc('AADHAAR');
      }
      if (res.provider?.modeLabel) setModeLabel(res.provider.modeLabel);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const handleVerifyPan = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await apiRequest<{
        result: { status: string; message: string };
        record: VerificationState;
      }>('/api/auth/verification/pan', {
        method: 'POST',
        body: JSON.stringify({ pan: panInput }),
      });
      setRecord(res.record);
      if (res.result.status === 'VERIFIED') {
        setMessage(res.result.message);
      } else {
        setError(res.result.message);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyAadhaar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    setBusy(true);
    try {
      const res = await apiRequest<{
        result: { status: string; message: string };
        record: VerificationState;
      }>('/api/auth/verification/aadhaar', {
        method: 'POST',
        body: JSON.stringify({ aadhaar: aadhaarInput, consentAccepted: consent }),
      });
      setRecord(res.record);
      setAadhaarInput(''); // Never retain raw Aadhaar in UI state
      if (res.result.status === 'VERIFIED') {
        setMessage(res.result.message);
      } else {
        setError(res.result.message);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async () => {
    setError('');
    setMessage('');
    setBusy(true);
    try {
      await apiRequest('/api/auth/verification/activate', { method: 'POST' });
      await refreshSession();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const panVerified = record?.panStatus === 'VERIFIED';
  const aadhaarVerified = record?.aadhaarStatus === 'VERIFIED';
  const readyToActivate = panVerified || aadhaarVerified;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F4F7FC] p-6">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="flex items-center gap-4">
            <div className="rounded-xl border border-slate-200 bg-[#f7f7f7] px-2.5 py-1.5">
              <img
                src="/assets/aistudio/image_c5ff2639.png"
                alt="NEXINVEN"
                className="h-10 w-auto object-contain"
              />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-slate-900">
                Identity Verification
              </h1>
              <p className="text-xs text-slate-500">
                Welcome, {user?.name}. Verify either PAN Card or Aadhaar Card to unlock your workspace.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={logout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <div className="flex items-center gap-2 font-semibold">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>Provider Mode: {modeLabel}</span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-amber-800">
            This environment uses a clearly labeled sandbox adapter for testing. It does not perform live government UIDAI/NSDL verification. Full Aadhaar numbers and OTPs are never stored — only masked digits and encrypted references are retained. Configure <code className="font-mono">KYC_PROVIDER_API_URL</code> and <code className="font-mono">KYC_PROVIDER_API_KEY</code> for live verification.
          </p>
        </div>

        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
            <XCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {message && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-700">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{message}</span>
          </div>
        )}

        {/* Choose Document Dropdown */}
        <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <label htmlFor="verify-doc-select" className="block text-xs font-bold text-slate-900">
                Step 1 · Select Document to Verify
              </label>
              <p className="text-[11px] text-slate-500">
                Verify any one document (PAN Card or Aadhaar Card) — both are not required.
              </p>
            </div>
            <select
              id="verify-doc-select"
              value={selectedDoc}
              onChange={(e) => setSelectedDoc(e.target.value as 'PAN' | 'AADHAAR')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium outline-none focus:border-[#0D59D9]"
            >
              <option value="PAN">PAN Card {panVerified ? '✓ Verified' : ''}</option>
              <option value="AADHAAR">Aadhaar Card {aadhaarVerified ? '✓ Verified' : ''}</option>
            </select>
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
            <span className={`rounded px-2 py-0.5 font-semibold ${panVerified ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200/70 text-slate-600'}`}>
              PAN: {record?.panStatus || 'PENDING'} {record?.panMasked ? `(${record.panMasked})` : ''}
            </span>
            <span className={`rounded px-2 py-0.5 font-semibold ${aadhaarVerified ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200/70 text-slate-600'}`}>
              Aadhaar: {record?.aadhaarStatus || 'PENDING'} {record?.aadhaarMasked ? `(${record.aadhaarMasked})` : ''}
            </span>
          </div>
        </div>

        <div className="mt-4">
          {selectedDoc === 'PAN' ? (
            <div className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                  <FileCheck2 className="h-4 w-4 text-[#0D59D9]" />
                  <span>PAN Card Verification</span>
                </div>
                <span
                  className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                    panVerified
                      ? 'bg-emerald-100 text-emerald-700'
                      : record?.panStatus === 'FAILED'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {record?.panStatus || 'PENDING'}
                </span>
              </div>
              <p className="mt-1.5 font-mono text-[11px] text-slate-500">
                Registered: {record?.panMasked || user?.panMasked || 'Not provided'}
              </p>
              {!panVerified && (
                <form onSubmit={handleVerifyPan} className="mt-3 space-y-2.5">
                  <input
                    required
                    value={panInput}
                    onChange={(e) => setPanInput(e.target.value.toUpperCase())}
                    maxLength={10}
                    placeholder="Enter PAN (e.g. ABCDE1234F)"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs uppercase outline-none focus:border-[#0D59D9]"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full rounded-lg bg-[#0D59D9] py-2 text-xs font-semibold text-white hover:bg-[#0947B0] disabled:opacity-60"
                  >
                    Verify PAN
                  </button>
                </form>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-[#0F766E]" />
                  <span>Aadhaar Card Verification</span>
                </div>
                <span
                  className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                    aadhaarVerified
                      ? 'bg-emerald-100 text-emerald-700'
                      : record?.aadhaarStatus === 'FAILED'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {record?.aadhaarStatus || 'PENDING'}
                </span>
              </div>
              <p className="mt-1.5 font-mono text-[11px] text-slate-500">
                Registered: {record?.aadhaarMasked || user?.aadhaarMasked || 'Not provided'}
              </p>
              {!aadhaarVerified && (
                <form onSubmit={handleVerifyAadhaar} className="mt-3 space-y-2.5">
                  <input
                    required
                    value={aadhaarInput}
                    onChange={(e) => setAadhaarInput(e.target.value.replace(/\D/g, '').slice(0, 12))}
                    maxLength={12}
                    placeholder="Enter 12-digit Aadhaar"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-[#0F766E]"
                  />
                  <label className="flex items-center gap-2 text-[11px] text-slate-600">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#0F766E]"
                    />
                    <span>I consent to masked Aadhaar verification</span>
                  </label>
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full rounded-lg bg-[#0F766E] py-2 text-xs font-semibold text-white hover:bg-[#115E59] disabled:opacity-60"
                  >
                    Verify Aadhaar
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Step 2: Activate Account */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div>
            <div className="text-xs font-bold text-slate-900">Step 2 · Activate Workspace</div>
            <p className="text-[11px] text-slate-600">
              {readyToActivate
                ? `${panVerified && aadhaarVerified ? 'PAN & Aadhaar verified' : panVerified ? 'PAN verified' : 'Aadhaar verified'}. Activate your workspace to enter NEXINVEN.`
                : 'Verify either PAN Card or Aadhaar Card above to unlock activation.'}
            </p>
          </div>
          <button
            type="button"
            disabled={!readyToActivate || busy}
            onClick={handleActivate}
            className="rounded-lg bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Activate Account
          </button>
        </div>

        {record?.auditHistory && record.auditHistory.length > 0 && (
          <div className="mt-5 border-t border-slate-100 pt-4">
            <h2 className="mb-2 text-xs font-semibold text-slate-700">Verification Audit Trail</h2>
            <div className="max-h-32 space-y-1.5 overflow-y-auto text-[11px] text-slate-600">
              {record.auditHistory.map((h, i) => (
                <div key={i} className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5">
                  <span>
                    <span className="font-semibold text-slate-800">{h.step}</span> · {h.message}
                  </span>
                  <span className="ml-2 shrink-0 font-mono text-[10px] text-slate-500">{h.status}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
