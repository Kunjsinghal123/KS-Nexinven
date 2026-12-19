import React, { useEffect, useState } from 'react';
import { CheckCircle2, MessageSquare, Network, Plus, Send, Store, XCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { ModalDialog, PageFrame } from '../components/ui/MotionPrimitives';
import { formatINR } from '../../shared/decimal';
import { useAuth } from '../contexts/AuthContext';

interface SharedDoc {
  _id: string;
  senderCompanyName: string;
  senderGstin: string;
  receiverCompanyName: string;
  receiverEmailOrGstin: string;
  documentType: string;
  documentNumber: string;
  grandTotal: number;
  status: string;
  notes: string;
  createdAt: string;
  items: Array<{ productName: string; qty: number; unit: string; unitPrice: number; gstRate: number }>;
}

interface DirectoryBusiness {
  _id: string;
  name: string;
  accountCategory: string;
  businessCategory: string;
  businessCategories?: string[];
  stateName: string;
  city: string;
  gstin: string;
  email: string;
  phone: string;
}

interface WaLog {
  _id: string;
  channel: string;
  recipientPhone: string;
  recipientName: string;
  documentType: string;
  referenceNumber: string;
  status: string;
  previewText: string;
  createdAt: string;
}

export function ConnectedEcosystemView() {
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState<'INBOX' | 'SENT' | 'DIRECTORY' | 'WHATSAPP'>('INBOX');
  const [received, setReceived] = useState<SharedDoc[]>([]);
  const [sent, setSent] = useState<SharedDoc[]>([]);
  const [businesses, setBusinesses] = useState<DirectoryBusiness[]>([]);
  const [waLogs, setWaLogs] = useState<WaLog[]>([]);
  const [waMode, setWaMode] = useState('CLICK_TO_WHATSAPP');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const [shareOpen, setShareOpen] = useState(false);
  const [receiverEmailOrGstin, setReceiverEmailOrGstin] = useState('');
  const [documentType, setDocumentType] = useState('TAX_INVOICE');
  const [documentNumber, setDocumentNumber] = useState(`INV-${Date.now().toString().slice(-5)}`);
  const [itemName, setItemName] = useState('');
  const [itemQty, setItemQty] = useState(1);
  const [itemPrice, setItemPrice] = useState(100);
  const [itemGst, setItemGst] = useState(18);
  const [shareNotes, setShareNotes] = useState('');

  // WhatsApp composer
  const [waPhone, setWaPhone] = useState('');
  const [waName, setWaName] = useState('');
  const [waRef, setWaRef] = useState('');
  const [waText, setWaText] = useState('');
  const [waConsent, setWaConsent] = useState(false);
  const [waLinkReady, setWaLinkReady] = useState('');

  const load = async () => {
    try {
      const [docsRes, dirRes, waRes, waStatus] = await Promise.all([
        apiRequest<{ sent: SharedDoc[]; received: SharedDoc[] }>('/api/ecosystem/shared-documents'),
        apiRequest<{ businesses: DirectoryBusiness[] }>('/api/ecosystem/businesses'),
        apiRequest<{ logs: WaLog[] }>('/api/ecosystem/whatsapp/logs'),
        apiRequest<{ mode: string }>('/api/ecosystem/whatsapp/status'),
      ]);
      setReceived(docsRes.received || []);
      setSent(docsRes.sent || []);
      setBusinesses(dirRes.businesses || []);
      setWaLogs(waRes.logs || []);
      setWaMode(waStatus.mode || 'CLICK_TO_WHATSAPP');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleShare = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    try {
      const res = await apiRequest<{ matchedWorkspace: boolean }>('/api/ecosystem/shared-documents', {
        method: 'POST',
        body: JSON.stringify({
          receiverEmailOrGstin,
          documentType,
          documentNumber,
          notes: shareNotes,
          items: [
            {
              productName: itemName,
              qty: Number(itemQty),
              unit: 'PCS',
              unitPrice: Number(itemPrice),
              gstRate: Number(itemGst),
            },
          ],
        }),
      });
      setShareOpen(false);
      setFeedback(
        res.matchedWorkspace
          ? 'Document shared directly with the verified recipient workspace! It will NOT post to their inventory or ledger until they explicitly accept.'
          : 'Document saved and logged. No matching verified workspace found yet for that Email/GSTIN.'
      );
      setItemName('');
      setShareNotes('');
      setDocumentNumber(`INV-${Date.now().toString().slice(-5)}`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRespond = async (id: string, action: 'ACCEPT' | 'REJECT') => {
    setError('');
    setFeedback('');
    try {
      const res = await apiRequest<{ message: string }>(`/api/ecosystem/shared-documents/${id}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setFeedback(res.message);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleSendWa = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    setWaLinkReady('');
    try {
      const res = await apiRequest<{ clickToWaUrl?: string; statusNote: string }>('/api/ecosystem/whatsapp/send', {
        method: 'POST',
        body: JSON.stringify({
          recipientPhone: waPhone,
          recipientName: waName,
          documentType: 'INVOICE',
          referenceNumber: waRef,
          messageText: waText,
          consentConfirmed: waConsent,
        }),
      });
      setFeedback(res.statusNote);
      if (res.clickToWaUrl) setWaLinkReady(res.clickToWaUrl);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <PageFrame
      title="Connected Trade Ecosystem"
      subtitle="Share invoices, quotations & POs across verified businesses with explicit receiver confirmation and WhatsApp logs"
      actions={
        hasPermission('ecosystem:write') && (
          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#115E59]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Share Document</span>
          </button>
        )
      }
    >
      <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-2 text-xs">
        {[
          { id: 'INBOX', label: `Incoming (${received.length})` },
          { id: 'SENT', label: `Sent (${sent.length})` },
          { id: 'DIRECTORY', label: `Verified Directory (${businesses.length})` },
          { id: 'WHATSAPP', label: `WhatsApp Sharing (${waLogs.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`rounded-lg px-3.5 py-2 font-semibold transition ${
              tab === t.id ? 'bg-[#0F766E] text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>}
      {feedback && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{feedback}</div>}

      {tab === 'INBOX' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-display text-base font-bold text-slate-900">Incoming Supplier &amp; Partner Documents</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Nothing is auto-posted. Clicking <strong>Accept</strong> on a Tax Invoice or Bill of Supply atomically creates your Purchase entry, updates stock batches, and posts Accounts Payable.
          </p>
          <div className="mt-4 space-y-3">
            {received.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">No incoming shared documents yet.</p>
            ) : (
              received.map((d) => (
                <div key={d._id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 p-4 text-xs">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-[#0D59D9]">{d.documentNumber}</span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">{d.documentType}</span>
                      <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                        d.status === 'ACCEPTED' ? 'bg-emerald-100 text-emerald-700' : d.status === 'REJECTED' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'
                      }`}>{d.status}</span>
                    </div>
                    <div className="mt-1 font-semibold text-slate-900">From: {d.senderCompanyName}</div>
                    <div className="text-[11px] text-slate-500">
                      {d.items.length} line item(s) · Total <span className="font-mono font-semibold text-slate-800">{formatINR(d.grandTotal)}</span>
                    </div>
                  </div>
                  {d.status === 'SHARED' && hasPermission('ecosystem:write') && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleRespond(d._id, 'ACCEPT')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Accept &amp; Post</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRespond(d._id, 'REJECT')}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 font-semibold text-red-700 hover:bg-red-100"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'SENT' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-display text-base font-bold text-slate-900">Sent Connected Documents</h2>
          <div className="mt-4 space-y-2.5 text-xs">
            {sent.length === 0 ? (
              <p className="py-8 text-center text-slate-500">You have not shared any connected documents yet.</p>
            ) : (
              sent.map((d) => (
                <div key={d._id} className="flex flex-wrap items-center justify-between rounded-xl border border-slate-200 p-3.5">
                  <div>
                    <div className="font-semibold text-slate-900">
                      <span className="font-mono text-[#0D59D9]">{d.documentNumber}</span> → {d.receiverCompanyName}
                    </div>
                    <div className="text-[11px] text-slate-500">{d.documentType} · {new Date(d.createdAt).toLocaleString('en-IN')}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono font-bold text-slate-900">{formatINR(d.grandTotal)}</div>
                    <div className="text-[10px] font-semibold text-slate-600">Status: {d.status}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'DIRECTORY' && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-display text-base font-bold text-slate-900">Verified Business &amp; Professional Directory</h2>
          <p className="text-xs text-slate-500">Only public profile metadata is shown — private payment IDs and financial records are never exposed.</p>
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {businesses.length === 0 ? (
              <p className="col-span-full py-8 text-center text-xs text-slate-500">No other verified workspaces in this directory yet.</p>
            ) : (
              businesses.map((b) => (
                <div key={b._id} className="rounded-xl border border-slate-200 p-4 text-xs">
                  <div className="flex items-center gap-2 font-bold text-slate-900">
                    <Store className="h-4 w-4 text-[#0F766E]" />
                    <span>{b.name}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {(b.businessCategories && b.businessCategories.length > 0 ? b.businessCategories : [b.businessCategory]).join(', ')} · {b.city || b.stateName}
                  </div>
                  {b.gstin && <div className="mt-1 font-mono text-[11px] text-slate-600">GSTIN: {b.gstin}</div>}
                  <button
                    type="button"
                    onClick={() => {
                      setReceiverEmailOrGstin(b.gstin || b.email);
                      setShareOpen(true);
                    }}
                    className="mt-3 inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-[#0F766E] hover:bg-teal-100"
                  >
                    <Network className="h-3 w-3" />
                    <span>Send Document</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'WHATSAPP' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900">WhatsApp Document Share</h2>
              <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                {waMode === 'WHATSAPP_CLOUD_API' ? 'Cloud API Live' : 'Click-to-WhatsApp'}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-500">
              Requires explicit recipient consent. Click-to-WhatsApp logs <code className="font-mono">INITIATED_CLICK_TO_WA</code> and never claims delivered automatically.
            </p>
            <form onSubmit={handleSendWa} className="mt-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  required
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  placeholder="Mobile (e.g. 9876543210)"
                  className="rounded-lg border border-slate-200 px-3 py-2"
                />
                <input
                  value={waName}
                  onChange={(e) => setWaName(e.target.value)}
                  placeholder="Recipient Name"
                  className="rounded-lg border border-slate-200 px-3 py-2"
                />
              </div>
              <input
                value={waRef}
                onChange={(e) => setWaRef(e.target.value)}
                placeholder="Document Reference (e.g. INV-260001)"
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
              <textarea
                required
                rows={3}
                value={waText}
                onChange={(e) => setWaText(e.target.value)}
                placeholder="Message summary (amount, invoice number, payment note)..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
              <label className="flex items-center gap-2 text-[11px] text-slate-700">
                <input
                  type="checkbox"
                  checked={waConsent}
                  onChange={(e) => setWaConsent(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#0F766E]"
                />
                <span>Recipient has consented to receive business messages on WhatsApp</span>
              </label>
              <button
                type="submit"
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0F766E] py-2 font-semibold text-white hover:bg-[#115E59]"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{waMode === 'WHATSAPP_CLOUD_API' ? 'Send via Cloud API' : 'Prepare Click-to-WhatsApp Link'}</span>
              </button>
              {waLinkReady && (
                <a
                  href={waLinkReady}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block rounded-lg border border-emerald-200 bg-emerald-50 py-2 text-center font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  Open WhatsApp Link (External) →
                </a>
              )}
            </form>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-[#0F766E]" />
              <h2 className="font-display text-base font-bold text-slate-900">Message Status Log</h2>
            </div>
            <div className="mt-3 max-h-80 space-y-2 overflow-y-auto text-xs">
              {waLogs.length === 0 ? (
                <p className="py-6 text-center text-slate-500">No WhatsApp messages logged yet.</p>
              ) : (
                waLogs.map((l) => (
                  <div key={l._id} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                    <div className="flex items-center justify-between font-semibold text-slate-800">
                      <span>{l.recipientName || l.recipientPhone}</span>
                      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600">{l.status}</span>
                    </div>
                    <div className="mt-1 text-[11px] text-slate-600">{l.previewText}</div>
                    <div className="mt-1 text-[10px] text-slate-400">{l.channel} · {new Date(l.createdAt).toLocaleString('en-IN')}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <ModalDialog open={shareOpen} onClose={() => setShareOpen(false)} title="Share Connected Trade Document">
        <form onSubmit={handleShare} className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block font-medium text-slate-700">Recipient Email or GSTIN</label>
            <input
              required
              value={receiverEmailOrGstin}
              onChange={(e) => setReceiverEmailOrGstin(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
              placeholder="retailer@company.in or GSTIN"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={documentType}
              onChange={(e) => setDocumentType(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2"
            >
              <option value="TAX_INVOICE">Tax Invoice</option>
              <option value="BILL_OF_SUPPLY">Bill of Supply</option>
              <option value="PROFORMA">Proforma Invoice</option>
              <option value="QUOTATION">Quotation</option>
              <option value="PURCHASE_ORDER">Purchase Order</option>
              <option value="DELIVERY_CHALLAN">Delivery Challan</option>
            </select>
            <input
              required
              value={documentNumber}
              onChange={(e) => setDocumentNumber(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-2 font-mono"
            />
          </div>
          <input
            required
            value={itemName}
            onChange={(e) => setItemName(e.target.value)}
            placeholder="Item / Product Name"
            className="w-full rounded-lg border border-slate-200 px-3 py-2"
          />
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Qty</label>
              <input type="number" min={1} value={itemQty} onChange={(e) => setItemQty(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">Unit Price (₹)</label>
              <input type="number" min={0} value={itemPrice} onChange={(e) => setItemPrice(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-3 py-2" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-500">GST %</label>
              <input type="number" min={0} max={28} value={itemGst} onChange={(e) => setItemGst(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-3 py-2" />
            </div>
          </div>
          <textarea
            rows={2}
            value={shareNotes}
            onChange={(e) => setShareNotes(e.target.value)}
            placeholder="Optional notes for receiver..."
            className="w-full rounded-lg border border-slate-200 px-3 py-2"
          />
          <button type="submit" className="w-full rounded-lg bg-[#0F766E] py-2 font-semibold text-white hover:bg-[#115E59]">
            Share (Requires Explicit Receiver Acceptance)
          </button>
        </form>
      </ModalDialog>
    </PageFrame>
  );
}
