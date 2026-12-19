import React, { useEffect, useState } from 'react';
import { CheckCircle2, Plus, Truck, XCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { ModalDialog, PageFrame } from '../components/ui/MotionPrimitives';
import { useAuth } from '../contexts/AuthContext';

interface DeliveryItem {
  _id: string;
  invoiceNumber: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  itemsSummary: string;
  assignedToName: string;
  status: 'ASSIGNED' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'FAILED';
  recipientName: string;
  proofNote: string;
  deliveredAt?: string | null;
  createdAt: string;
}

interface StaffOption {
  _id: string;
  name: string;
  roleName: string;
  roleNames?: string[];
}

export function DeliveriesView() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('deliveries:write');
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [itemsSummary, setItemsSummary] = useState('');
  const [assignedToUserId, setAssignedToUserId] = useState('');

  const [updateTarget, setUpdateTarget] = useState<DeliveryItem | null>(null);
  const [nextStatus, setNextStatus] = useState<'OUT_FOR_DELIVERY' | 'DELIVERED' | 'FAILED'>('DELIVERED');
  const [recipientName, setRecipientName] = useState('');
  const [proofNote, setProofNote] = useState('');

  const load = async () => {
    try {
      const res = await apiRequest<{ deliveries: DeliveryItem[]; deliveryStaff: StaffOption[] }>('/api/ecosystem/deliveries');
      setDeliveries(res.deliveries || []);
      setStaff(res.deliveryStaff || []);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/ecosystem/deliveries', {
        method: 'POST',
        body: JSON.stringify({
          invoiceNumber,
          customerName,
          customerPhone,
          deliveryAddress,
          itemsSummary,
          assignedToUserId: assignedToUserId || null,
        }),
      });
      setCreateOpen(false);
      setInvoiceNumber('');
      setCustomerName('');
      setCustomerPhone('');
      setDeliveryAddress('');
      setItemsSummary('');
      setFeedback('Delivery order assigned.');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleStatusUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!updateTarget) return;
    setError('');
    try {
      await apiRequest(`/api/ecosystem/deliveries/${updateTarget._id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          recipientName,
          proofNote,
        }),
      });
      setUpdateTarget(null);
      setRecipientName('');
      setProofNote('');
      setFeedback(`Delivery marked ${nextStatus}.`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <PageFrame
      title="Deliveries & Dispatch"
      subtitle={canManage ? 'Assign orders and monitor proof of delivery' : 'Your assigned deliveries & completion status'}
      actions={
        canManage && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0947B0]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Assign Delivery</span>
          </button>
        )
      }
    >
      {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>}
      {feedback && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{feedback}</div>}

      <div className="space-y-3">
        {deliveries.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
            <Truck className="mx-auto mb-2 h-8 w-8 text-slate-300" />
            No delivery orders found.
          </div>
        ) : (
          deliveries.map((d) => (
            <div key={d._id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 text-xs">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-[#0D59D9]">{d.invoiceNumber || 'ORDER'}</span>
                  <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                    d.status === 'DELIVERED' ? 'bg-emerald-100 text-emerald-700' : d.status === 'FAILED' ? 'bg-red-100 text-red-700' : 'bg-sky-100 text-sky-800'
                  }`}>{d.status}</span>
                </div>
                <div className="mt-1 font-semibold text-slate-900">{d.customerName} {d.customerPhone && `· ${d.customerPhone}`}</div>
                <div className="text-[11px] text-slate-600">{d.deliveryAddress}</div>
                {d.itemsSummary && <div className="text-[11px] text-slate-500">Items: {d.itemsSummary}</div>}
                {d.assignedToName && <div className="mt-0.5 text-[11px] text-slate-500">Assigned to: {d.assignedToName}</div>}
                {d.proofNote && <div className="mt-0.5 text-[11px] text-emerald-700">Proof: {d.proofNote} {d.recipientName && `(Received by ${d.recipientName})`}</div>}
              </div>

              {d.status !== 'DELIVERED' && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setUpdateTarget(d);
                      setNextStatus('DELIVERED');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Mark Delivered</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUpdateTarget(d);
                      setNextStatus('FAILED');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 font-semibold text-red-700 hover:bg-red-100"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    <span>Update Status</span>
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <ModalDialog open={createOpen} onClose={() => setCreateOpen(false)} title="Assign New Delivery">
        <form onSubmit={handleCreate} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2.5">
            <input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} placeholder="Invoice No. (Optional)" className="rounded-lg border border-slate-200 px-3 py-2 font-mono" />
            <input required value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Customer Name" className="rounded-lg border border-slate-200 px-3 py-2" />
          </div>
          <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="Customer Phone" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <textarea required rows={2} value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} placeholder="Delivery Address" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <input value={itemsSummary} onChange={(e) => setItemsSummary(e.target.value)} placeholder="Items Summary (e.g., 3 cartons)" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <select value={assignedToUserId} onChange={(e) => setAssignedToUserId(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2">
            <option value="">Assign to Staff (Optional)</option>
            {staff.map((s) => (
              <option key={s._id} value={s._id}>
                {s.name} ({(s.roleNames && s.roleNames.length > 0 ? s.roleNames : [s.roleName]).join(', ')})
              </option>
            ))}
          </select>
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2 font-semibold text-white hover:bg-[#0947B0]">Create Delivery Order</button>
        </form>
      </ModalDialog>

      <ModalDialog open={Boolean(updateTarget)} onClose={() => setUpdateTarget(null)} title="Update Delivery Status">
        <form onSubmit={handleStatusUpdate} className="space-y-3 text-xs">
          <select value={nextStatus} onChange={(e) => setNextStatus(e.target.value as typeof nextStatus)} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2">
            <option value="OUT_FOR_DELIVERY">Out for Delivery</option>
            <option value="DELIVERED">Delivered</option>
            <option value="FAILED">Failed Attempt</option>
          </select>
          <input value={recipientName} onChange={(e) => setRecipientName(e.target.value)} placeholder="Received by (Name)" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <textarea rows={2} value={proofNote} onChange={(e) => setProofNote(e.target.value)} placeholder="Proof of delivery note / reason" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <button type="submit" className="w-full rounded-lg bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-700">Save Status</button>
        </form>
      </ModalDialog>
    </PageFrame>
  );
}
