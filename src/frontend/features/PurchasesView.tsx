import React, { useEffect, useState } from 'react';
import { Plus, RotateCcw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { ModalDialog, PageFrame } from '../components/ui/MotionPrimitives';
import { formatINR } from '../../shared/decimal';

interface PurchaseRecord {
  _id: string;
  billNumber: string;
  supplierBillNo: string;
  supplierName: string;
  date: string;
  grandTotal: number;
  paidAmount: number;
  balanceDue: number;
  paymentStatus: string;
  gstr2bStatus: string;
  returnStatus: string;
}

export function PurchasesView() {
  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [suppliers, setSuppliers] = useState<Array<{ _id: string; name: string }>>([]);
  const [products, setProducts] = useState<Array<{ _id: string; name: string; sku: string; purchasePrice: number }>>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [error, setError] = useState('');

  const [supplierId, setSupplierId] = useState('');
  const [supplierBillNo, setSupplierBillNo] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState(10);
  const [unitCost, setUnitCost] = useState(100);
  const [batchNumber, setBatchNumber] = useState('B-2026-01');
  const [paidAmount, setPaidAmount] = useState(0);

  const load = async () => {
    const [pRes, sRes, prRes] = await Promise.all([
      apiRequest<{ purchases: PurchaseRecord[] }>('/api/trade/purchases'),
      apiRequest<{ suppliers: typeof suppliers }>('/api/contacts/suppliers'),
      apiRequest<{ products: typeof products }>('/api/inventory/products'),
    ]);
    setPurchases(pRes.purchases);
    setSuppliers(sRes.suppliers);
    setProducts(prRes.products);
    if (sRes.suppliers[0] && !supplierId) setSupplierId(sRes.suppliers[0]._id);
    if (prRes.products[0] && !productId) {
      setProductId(prRes.products[0]._id);
      setUnitCost(prRes.products[0].purchasePrice);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/trade/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplierId,
          supplierBillNo,
          paidAmount: Number(paidAmount),
          items: [{ productId, qty: Number(qty), unitCost: Number(unitCost), batchNumber }],
        }),
      });
      setModalOpen(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handlePurchaseReturn = async (id: string) => {
    setError('');
    try {
      await apiRequest(`/api/trade/purchases/${id}/return`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Defective / Excess supplier stock return' }),
      });
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <PageFrame
      title="Purchases & Supplier Returns"
      subtitle="Purchase invoices update inventory batches, input GST ITC, and supplier ledgers atomically"
      actions={
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0947B0]"
        >
          <Plus className="h-4 w-4" />
          <span>New Purchase Bill</span>
        </button>
      }
    >
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>
      )}

      <div className="rounded-xl border border-slate-200/80 bg-white p-5">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2.5">Bill No.</th>
                <th className="py-2.5">Supplier</th>
                <th className="py-2.5">Date</th>
                <th className="py-2.5">GSTR-2B</th>
                <th className="py-2.5">Payment</th>
                <th className="py-2.5 text-right">Grand Total</th>
                <th className="py-2.5 text-right">Balance Due</th>
                <th className="py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {purchases.map((p) => (
                <tr key={p._id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 font-mono font-semibold text-slate-900">
                    {p.billNumber}
                    {p.supplierBillNo && p.supplierBillNo !== p.billNumber && (
                      <span className="ml-1 text-[11px] text-slate-400">({p.supplierBillNo})</span>
                    )}
                  </td>
                  <td className="py-2.5 font-medium text-slate-800">{p.supplierName}</td>
                  <td className="py-2.5 font-mono text-slate-500">{new Date(p.date).toLocaleDateString('en-IN')}</td>
                  <td className="py-2.5 text-slate-700">{p.gstr2bStatus}</td>
                  <td className="py-2.5 text-slate-700">{p.paymentStatus}</td>
                  <td className="py-2.5 text-right font-mono font-semibold tabular-nums">{formatINR(p.grandTotal)}</td>
                  <td className="py-2.5 text-right font-mono tabular-nums">{formatINR(p.balanceDue)}</td>
                  <td className="py-2.5 text-right">
                    {p.returnStatus !== 'RETURNED' ? (
                      <button
                        type="button"
                        onClick={() => handlePurchaseReturn(p._id)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Return</span>
                      </button>
                    ) : (
                      <span className="text-[11px] font-medium text-red-600">Returned</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ModalDialog open={modalOpen} onClose={() => setModalOpen(false)} title="Record Purchase Bill">
        <form onSubmit={handleCreatePurchase} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">Supplier</label>
              <select
                required
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                {suppliers.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Supplier Invoice No.</label>
              <input
                value={supplierBillNo}
                onChange={(e) => setSupplierBillNo(e.target.value)}
                placeholder="SUP-INV-001"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="mb-1 block font-medium">Product</label>
              <select
                value={productId}
                onChange={(e) => {
                  const id = e.target.value;
                  setProductId(id);
                  const found = products.find((p) => p._id === id);
                  if (found) setUnitCost(found.purchasePrice);
                }}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                {products.map((p) => (
                  <option key={p._id} value={p._id}>
                    {p.name} ({p.sku})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Batch No.</label>
              <input
                value={batchNumber}
                onChange={(e) => setBatchNumber(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block font-medium">Quantity</label>
              <input
                type="number"
                step="0.01"
                min={0.1}
                value={qty}
                onChange={(e) => setQty(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Unit Cost (INR)</label>
              <input
                type="number"
                step="0.01"
                min={0.01}
                value={unitCost}
                onChange={(e) => setUnitCost(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Paid Now (INR)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                value={paidAmount}
                onChange={(e) => setPaidAmount(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
          </div>

          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">
            Post Purchase, Update Stock & Journal
          </button>
        </form>
      </ModalDialog>
    </PageFrame>
  );
}
