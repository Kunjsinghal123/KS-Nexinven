import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, CheckCircle, Download, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../lib/api';
import { ModalDialog, PageFrame } from '../components/ui/MotionPrimitives';
import { formatINR } from '../../shared/decimal';
import { RetailSegment } from '../../shared/constants';
import { useAuth } from '../contexts/AuthContext';

type InvTab = 'CATALOG' | 'WAREHOUSES' | 'BATCHES' | 'MOVEMENTS' | 'JOB_ORDERS';

interface ProductRow {
  _id: string;
  segment: RetailSegment;
  categoryName: string;
  brand: string;
  sku: string;
  barcode: string;
  name: string;
  hsnCode: string;
  unit: string;
  isLooseWeight: boolean;
  paperSize?: string;
  paperGsm?: number;
  articleNumber?: string;
  designStyle?: string;
  seasonCollection?: string;
  mrp: number;
  purchasePrice: number;
  sellingPrice: number;
  gstRate: number;
  totalStockQty: number;
  minStockAlert: number;
  variants: Array<{ _id: string; variantSku: string; size: string; color: string; stockQty: number; sellingPrice: number }>;
}

export function InventoryView() {
  const { hasPermission } = useAuth();
  const [tab, setTab] = useState<InvTab>('CATALOG');
  const [segmentFilter, setSegmentFilter] = useState<'ALL' | RetailSegment>('ALL');
  const [search, setSearch] = useState('');
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [warehouses, setWarehouses] = useState<Array<{ _id: string; code: string; name: string; racks: Array<{ code: string; shelves: string[] }> }>>([]);
  const [batches, setBatches] = useState<Array<{ _id: string; batchNumber: string; availableQty: number; expiryDate: string | null; rackCode: string; shelfCode: string; productId: { name: string; sku: string; unit: string }; warehouseId: { name: string } }>>([]);
  const [movements, setMovements] = useState<Array<{ _id: string; movementType: string; qtyChange: number; balanceAfter: number; notes: string; createdAt: string; productId: { name: string; sku: string }; warehouseId: { name: string } }>>([]);
  const [jobOrders, setJobOrders] = useState<Array<{ _id: string; jobNumber: string; customerName: string; title: string; bindingType: string; paperSize: string; paperGsm: number; targetQty: number; status: string; totalJobPrice: number }>>([]);

  const [productModal, setProductModal] = useState(false);
  const [transferModal, setTransferModal] = useState(false);
  const [adjustModal, setAdjustModal] = useState(false);
  const [damagedModal, setDamagedModal] = useState(false);
  const [jobModal, setJobModal] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dmgProd, setDmgProd] = useState('');
  const [dmgWh, setDmgWh] = useState('');
  const [dmgQty, setDmgQty] = useState(1);
  const [dmgReason, setDmgReason] = useState('');
  const [dmgSaving, setDmgSaving] = useState(false);

  // New Product Form
  const [pSegment, setPSegment] = useState<RetailSegment>('GROCERY');
  const [pName, setPName] = useState('');
  const [pSku, setPSku] = useState('');
  const [pUnit, setPUnit] = useState('PCS');
  const [pMrp, setPMrp] = useState(100);
  const [pCost, setPCost] = useState(75);
  const [pSell, setPSell] = useState(95);
  const [pGst, setPGst] = useState(5);
  const [pQty, setPQty] = useState(20);
  const [pLoose, setPLoose] = useState(false);
  const [pPaperSize, setPPaperSize] = useState('A4');
  const [pPaperGsm, setPPaperGsm] = useState(80);
  const [pArticle, setPArticle] = useState('');
  const [pSizes, setPSizes] = useState('UK 7, UK 8, UK 9');
  const [pColor, setPColor] = useState('Black');

  // Transfer / Adjust / Job state
  const [trFrom, setTrFrom] = useState('');
  const [trTo, setTrTo] = useState('');
  const [trProd, setTrProd] = useState('');
  const [trQty, setTrQty] = useState(5);
  const [adjDir, setAdjDir] = useState<'IN' | 'OUT'>('IN');
  const [adjNotes, setAdjNotes] = useState('Cycle count reconciliation');

  const [jCustomer, setJCustomer] = useState('');
  const [jTitle, setJTitle] = useState('');
  const [jQty, setJQty] = useState(100);
  const [jLabor, setJLabor] = useState(1200);
  const [jRawMatId, setJRawMatId] = useState('');
  const [jRawQty, setJRawQty] = useState(5);

  const load = async () => {
    try {
      const [prodRes, whRes, jobRes] = await Promise.all([
        apiRequest<{ products: ProductRow[] }>(`/api/inventory/products?segment=${segmentFilter}&search=${encodeURIComponent(search)}`),
        apiRequest<{ warehouses: typeof warehouses; batches: typeof batches; movements: typeof movements }>('/api/inventory/warehouses'),
        apiRequest<{ jobOrders: typeof jobOrders }>('/api/inventory/job-orders'),
      ]);
      setProducts(prodRes.products);
      setWarehouses(whRes.warehouses);
      setBatches(whRes.batches);
      setMovements(whRes.movements);
      setJobOrders(jobRes.jobOrders);
      if (whRes.warehouses[0] && !trFrom) setTrFrom(whRes.warehouses[0]._id);
      if (whRes.warehouses[0] && !dmgWh) setDmgWh(whRes.warehouses[0]._id);
      if (whRes.warehouses[1] && !trTo) setTrTo(whRes.warehouses[1]._id);
      if (prodRes.products[0] && !trProd) {
        setTrProd(prodRes.products[0]._id);
        setJRawMatId(prodRes.products[0]._id);
      }
      if (prodRes.products[0] && !dmgProd) {
        setDmgProd(prodRes.products[0]._id);
      }
    } catch (err) {
      setError((err as Error).message);
    }
  };

  useEffect(() => {
    load();
  }, [segmentFilter, search]);

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const hasVar = pSegment === 'FOOTWEAR' || pSegment === 'GARMENTS';
      const variants = hasVar
        ? pSizes
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .map((size) => ({ size, color: pColor, stockQty: Math.max(1, Math.floor(pQty / 3)) }))
        : undefined;

      await apiRequest('/api/inventory/products', {
        method: 'POST',
        body: JSON.stringify({
          segment: pSegment,
          name: pName,
          sku: pSku,
          unit: pUnit,
          isLooseWeight: pLoose,
          paperSize: pSegment === 'STATIONERY' ? pPaperSize : '',
          paperGsm: pSegment === 'STATIONERY' ? Number(pPaperGsm) : 0,
          articleNumber: pSegment === 'FOOTWEAR' ? pArticle : '',
          mrp: Number(pMrp),
          purchasePrice: Number(pCost),
          sellingPrice: Number(pSell),
          gstRate: Number(pGst),
          openingQty: Number(pQty),
          variants,
        }),
      });
      setProductModal(false);
      setPName('');
      setPSku('');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/inventory/transfer', {
        method: 'POST',
        body: JSON.stringify({
          fromWarehouseId: trFrom,
          toWarehouseId: trTo,
          productId: trProd,
          qty: Number(trQty),
        }),
      });
      setTransferModal(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/inventory/adjust', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: trFrom,
          productId: trProd,
          direction: adjDir,
          qty: Number(trQty),
          notes: adjNotes,
        }),
      });
      setAdjustModal(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/inventory/job-orders', {
        method: 'POST',
        body: JSON.stringify({
          customerName: jCustomer,
          title: jTitle,
          bindingType: 'SPIRAL',
          paperSize: 'A4',
          paperGsm: 80,
          targetQty: Number(jQty),
          laborCharge: Number(jLabor),
          materials: jRawMatId ? [{ productId: jRawMatId, qty: Number(jRawQty) }] : [],
        }),
      });
      setJobModal(false);
      setJCustomer('');
      setJTitle('');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleCompleteJob = async (id: string) => {
    setError('');
    try {
      await apiRequest(`/api/inventory/job-orders/${id}/complete`, { method: 'POST' });
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDeleteProduct = async (product: ProductRow) => {
    const confirmed = window.confirm(
      `Are you sure you want to remove "${product.name}" (${product.sku}) from Inventory Management?\\n\\nThe product will be archived. Existing stock, sales, purchase and movement history will be preserved.`
    );

    if (!confirmed) return;

    setError('');
    try {
      await apiRequest(`/api/inventory/products/${product._id}`, {
        method: 'DELETE',
      });

      setProducts((current) => current.filter((item) => item._id !== product._id));
      await load();
    } catch (err) {
      setError((err as Error).message || 'Unable to delete product.');
    }
  };

  return (
    <PageFrame
      title="Inventory, Warehouses & 4 Retail Segments"
      subtitle="Grocery weight-based & FEFO batches, Book Binding & Stationery jobs, Footwear & Garment variant matrices"
      actions={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => downloadProtectedFile('/api/admin/exports/products?format=xlsx', 'nexinven-products.xlsx')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export Excel</span>
          </button>
          <button
            type="button"
            onClick={() => setAdjustModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Stock Adjust</span>
          </button>
          <button
            type="button"
            onClick={() => setTransferModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            <span>Transfer</span>
          </button>
          {hasPermission('inventory:damaged') && (
            <button
              type="button"
              onClick={() => { setError(''); setDamagedModal(true); }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>Record Damaged Stock</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setProductModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0947B0]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Product / Variant</span>
          </button>
        </div>
      }
    >
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800">{notice}</div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
          {(
            [
              ['CATALOG', 'Product Catalog'],
              ['WAREHOUSES', 'Warehouses & Racks'],
              ['BATCHES', 'FEFO Batches & Expiry'],
              ['MOVEMENTS', 'Stock Ledger'],
              ['JOB_ORDERS', 'Binding Job Orders'],
            ] as Array<[InvTab, string]>
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`rounded-lg px-3.5 py-2 text-xs font-medium ${
                tab === k ? 'bg-[#0D59D9] text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {tab === 'CATALOG' && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={segmentFilter}
              onChange={(e) => setSegmentFilter(e.target.value as typeof segmentFilter)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium"
            >
              <option value="ALL">All 4 Retail Segments</option>
              <option value="GROCERY">Grocery / Kirana</option>
              <option value="STATIONERY">Book Binding & Stationery</option>
              <option value="FOOTWEAR">Footwear</option>
              <option value="GARMENTS">Garments / Fashion</option>
            </select>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter SKU / name..."
              className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
            />
          </div>
        )}
      </div>

      {tab === 'CATALOG' && (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2.5">SKU / Barcode</th>
                  <th className="py-2.5">Product & Attributes</th>
                  <th className="py-2.5">Segment</th>
                  <th className="py-2.5 text-right">MRP</th>
                  <th className="py-2.5 text-right">Selling</th>
                  <th className="py-2.5 text-right">GST</th>
                  <th className="py-2.5 text-right">Stock</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((p) => (
                  <tr key={p._id} className="hover:bg-slate-50/70">
                    <td className="py-3 font-mono text-slate-700">
                      <div className="font-semibold text-slate-900">{p.sku}</div>
                      <div className="text-[11px] text-slate-400">{p.barcode}</div>
                    </td>
                    <td className="py-3">
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {p.brand || p.categoryName}
                        {p.paperSize ? ` · ${p.paperSize} ${p.paperGsm} GSM` : ''}
                        {p.articleNumber ? ` · ${p.articleNumber}` : ''}
                        {p.designStyle ? ` · ${p.designStyle}` : ''}
                        {p.variants.length > 0 ? ` · ${p.variants.map((v) => `${v.size}:${v.stockQty}`).join(', ')}` : ''}
                      </div>
                    </td>
                    <td className="py-3 text-slate-600">{p.segment}</td>
                    <td className="py-3 text-right font-mono tabular-nums">{formatINR(p.mrp)}</td>
                    <td className="py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {formatINR(p.sellingPrice)}
                    </td>
                    <td className="py-3 text-right font-mono tabular-nums">{p.gstRate}%</td>
                    <td className={`py-3 text-right font-mono font-bold tabular-nums ${p.totalStockQty <= p.minStockAlert ? 'text-red-600' : 'text-emerald-700'}`}>
                      {p.totalStockQty} {p.unit}
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteProduct(p)}
                        title={`Delete ${p.name}`}
                        aria-label={`Delete ${p.name}`}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-red-600 transition hover:border-red-300 hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-red-200"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'WAREHOUSES' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {warehouses.map((w) => (
            <div key={w._id} className="rounded-xl border border-slate-200/80 bg-white p-5">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-bold text-slate-900">{w.name}</h3>
                <span className="font-mono text-xs font-semibold text-[#0D59D9]">{w.code}</span>
              </div>
              <div className="mt-3 space-y-2 text-xs text-slate-600">
                {w.racks.map((r) => (
                  <div key={r.code} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                    Rack <span className="font-mono font-semibold">{r.code}</span> · Shelves: {r.shelves.join(', ')}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'BATCHES' && (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2">Product</th>
                <th className="py-2">Warehouse / Rack</th>
                <th className="py-2">Batch</th>
                <th className="py-2">Expiry</th>
                <th className="py-2 text-right">Available Qty</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {batches.map((b) => (
                <tr key={b._id}>
                  <td className="py-2.5 font-medium">{b.productId?.name}</td>
                  <td className="py-2.5 text-slate-600">{b.warehouseId?.name} · {b.rackCode}/{b.shelfCode}</td>
                  <td className="py-2.5 font-mono">{b.batchNumber}</td>
                  <td className="py-2.5 font-mono">{b.expiryDate ? new Date(b.expiryDate).toLocaleDateString('en-IN') : 'No Expiry'}</td>
                  <td className="py-2.5 text-right font-mono font-bold tabular-nums">{b.availableQty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'MOVEMENTS' && (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2">Date</th>
                <th className="py-2">Product</th>
                <th className="py-2">Movement</th>
                <th className="py-2 text-right">Qty Delta</th>
                <th className="py-2 text-right">Balance After</th>
                <th className="py-2">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {movements.map((m) => (
                <tr key={m._id}>
                  <td className="py-2 font-mono text-slate-500">{new Date(m.createdAt).toLocaleDateString('en-IN')}</td>
                  <td className="py-2 font-medium">{m.productId?.name}</td>
                  <td className="py-2 font-mono">{m.movementType}</td>
                  <td className={`py-2 text-right font-mono font-bold ${m.qtyChange >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                    {m.qtyChange >= 0 ? `+${m.qtyChange}` : m.qtyChange}
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums">{m.balanceAfter}</td>
                  <td className="py-2 text-slate-600">{m.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'JOB_ORDERS' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setJobModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Binding Job Order</span>
            </button>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {jobOrders.map((j) => (
              <div key={j._id} className="rounded-xl border border-slate-200/80 bg-white p-5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-[#0D59D9]">{j.jobNumber}</span>
                  <span className="font-semibold text-slate-700">{j.status}</span>
                </div>
                <div className="mt-1 font-display text-sm font-bold text-slate-900">{j.title}</div>
                <div className="mt-1 text-slate-600">
                  {j.customerName} · {j.bindingType} · {j.paperSize} {j.paperGsm} GSM · Qty {j.targetQty}
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
                  <span className="font-mono font-bold text-slate-900">{formatINR(j.totalJobPrice)}</span>
                  {j.status !== 'COMPLETED' && (
                    <button
                      type="button"
                      onClick={() => handleCompleteJob(j._id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
                    >
                      <CheckCircle className="h-3.5 w-3.5" />
                      <span>Consume Material & Complete</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add Product Modal */}
      <ModalDialog open={productModal} onClose={() => setProductModal(false)} title="Create Product / Retail Variant">
        <form onSubmit={handleCreateProduct} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">Retail Segment</label>
              <select
                value={pSegment}
                onChange={(e) => setPSegment(e.target.value as RetailSegment)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                <option value="GROCERY">Grocery / Kirana</option>
                <option value="STATIONERY">Book Binding & Stationery</option>
                <option value="FOOTWEAR">Footwear (Size/Colour Matrix)</option>
                <option value="GARMENTS">Garments / Fashion (Size/Colour)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">SKU Code</label>
              <input
                required
                value={pSku}
                onChange={(e) => setPSku(e.target.value)}
                placeholder="SKU-001"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono uppercase"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="mb-1 block font-medium">Product Name</label>
              <input
                required
                value={pName}
                onChange={(e) => setPName(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Unit</label>
              <select value={pUnit} onChange={(e) => setPUnit(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2">
                <option value="PCS">PCS</option>
                <option value="KG">KG (Loose)</option>
                <option value="LTR">LTR</option>
                <option value="REAM">REAM</option>
                <option value="PAIR">PAIR</option>
                <option value="BOX">BOX</option>
              </select>
            </div>
          </div>

          {pSegment === 'GROCERY' && (
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              <input type="checkbox" checked={pLoose} onChange={(e) => setPLoose(e.target.checked)} />
              <span>Enable loose weight billing (kg / grams in POS)</span>
            </label>
          )}

          {pSegment === 'STATIONERY' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium">Paper Size</label>
                <input value={pPaperSize} onChange={(e) => setPPaperSize(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2" />
              </div>
              <div>
                <label className="mb-1 block font-medium">Paper GSM</label>
                <input type="number" value={pPaperGsm} onChange={(e) => setPPaperGsm(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono" />
              </div>
            </div>
          )}

          {(pSegment === 'FOOTWEAR' || pSegment === 'GARMENTS') && (
            <div className="grid grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div>
                <label className="mb-1 block font-medium">Article / Style</label>
                <input value={pArticle} onChange={(e) => setPArticle(e.target.value)} placeholder="ART-101" className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5" />
              </div>
              <div>
                <label className="mb-1 block font-medium">Sizes (comma)</label>
                <input value={pSizes} onChange={(e) => setPSizes(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5" />
              </div>
              <div>
                <label className="mb-1 block font-medium">Colour</label>
                <input value={pColor} onChange={(e) => setPColor(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5" />
              </div>
            </div>
          )}

          <div className="grid grid-cols-5 gap-2">
            <div>
              <label className="mb-1 block font-medium">MRP</label>
              <input type="number" value={pMrp} onChange={(e) => setPMrp(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-2 py-2 font-mono" />
            </div>
            <div>
              <label className="mb-1 block font-medium">Cost</label>
              <input type="number" value={pCost} onChange={(e) => setPCost(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-2 py-2 font-mono" />
            </div>
            <div>
              <label className="mb-1 block font-medium">Sell Price</label>
              <input type="number" value={pSell} onChange={(e) => setPSell(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-2 py-2 font-mono" />
            </div>
            <div>
              <label className="mb-1 block font-medium">GST %</label>
              <select value={pGst} onChange={(e) => setPGst(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-2 py-2 font-mono">
                {[0, 5, 12, 18, 28].map((r) => (
                  <option key={r} value={r}>{r}%</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Opening Qty</label>
              <input type="number" value={pQty} onChange={(e) => setPQty(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-2 py-2 font-mono" />
            </div>
          </div>

          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">
            Save Product & Opening Stock
          </button>
        </form>
      </ModalDialog>

      {/* Stock Transfer Modal */}
      <ModalDialog open={transferModal} onClose={() => setTransferModal(false)} title="Inter-Warehouse Stock Transfer">
        <form onSubmit={handleTransfer} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">From Warehouse</label>
              <select value={trFrom} onChange={(e) => setTrFrom(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2">
                {warehouses.map((w) => <option key={w._id} value={w._id}>{w.name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">To Warehouse</label>
              <select value={trTo} onChange={(e) => setTrTo(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2">
                {warehouses.map((w) => <option key={w._id} value={w._id}>{w.name}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="mb-1 block font-medium">Product</label>
              <select value={trProd} onChange={(e) => setTrProd(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2">
                {products.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.totalStockQty})</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Qty</label>
              <input type="number" min={1} value={trQty} onChange={(e) => setTrQty(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono" />
            </div>
          </div>
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">Execute Transfer</button>
        </form>
      </ModalDialog>

      {/* Stock Adjust Modal */}
      <ModalDialog open={adjustModal} onClose={() => setAdjustModal(false)} title="Stock Adjustment">
        <form onSubmit={handleAdjust} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">Warehouse</label>
              <select value={trFrom} onChange={(e) => setTrFrom(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2">
                {warehouses.map((w) => <option key={w._id} value={w._id}>{w.name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Direction</label>
              <select value={adjDir} onChange={(e) => setAdjDir(e.target.value as 'IN' | 'OUT')} className="w-full rounded-lg border border-slate-200 px-3 py-2">
                <option value="IN">Increase Stock (+)</option>
                <option value="OUT">Write-off / Damage (-)</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="mb-1 block font-medium">Product</label>
              <select value={trProd} onChange={(e) => setTrProd(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2">
                {products.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Qty</label>
              <input type="number" min={0.1} step="0.1" value={trQty} onChange={(e) => setTrQty(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono" />
            </div>
          </div>
          <input value={adjNotes} onChange={(e) => setAdjNotes(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2" placeholder="Reason" />
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">Apply Adjustment</button>
        </form>
      </ModalDialog>

      {/* Binding Job Order Modal */}
      <ModalDialog open={jobModal} onClose={() => setJobModal(false)} title="Create Stationery & Binding Job Order">
        <form onSubmit={handleCreateJob} className="space-y-4 text-xs">
          <input required value={jCustomer} onChange={(e) => setJCustomer(e.target.value)} placeholder="Customer / School Name" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <input required value={jTitle} onChange={(e) => setJTitle(e.target.value)} placeholder="Job Title (e.g. 200 Spiral Lab Books)" className="w-full rounded-lg border border-slate-200 px-3 py-2" />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">Target Units</label>
              <input type="number" min={1} value={jQty} onChange={(e) => setJQty(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono" />
            </div>
            <div>
              <label className="mb-1 block font-medium">Binding Labor Charge (INR)</label>
              <input type="number" min={0} value={jLabor} onChange={(e) => setJLabor(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="mb-1 block font-medium">Raw Material Consumed</label>
              <select value={jRawMatId} onChange={(e) => setJRawMatId(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2">
                {products.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Material Qty</label>
              <input type="number" min={1} value={jRawQty} onChange={(e) => setJRawQty(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono" />
            </div>
          </div>
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">Create Job Order</button>
        </form>
      </ModalDialog>

      {/* Record Damaged Stock Modal */}
      <ModalDialog open={damagedModal} onClose={() => setDamagedModal(false)} title="Record Damaged Stock Write-Off">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setError('');
            setNotice('');
            setDmgSaving(true);
            try {
              await apiRequest('/api/inventory/damaged', {
                method: 'POST',
                body: JSON.stringify({
                  warehouseId: dmgWh || undefined,
                  productId: dmgProd,
                  qty: Number(dmgQty),
                  reason: dmgReason.trim(),
                }),
              });
              setDamagedModal(false);
              setDmgQty(1);
              setDmgReason('');
              setNotice('Damaged stock recorded and deducted from FEFO batches (DAMAGED_OUT).');
              await load();
            } catch (err) {
              setError((err as Error).message || 'Failed to record damaged stock.');
            } finally {
              setDmgSaving(false);
            }
          }}
          className="space-y-4 text-xs"
        >
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
            Deducts affected units from available stock and records an auditable <span className="font-mono font-bold">DAMAGED_OUT</span> movement in the stock ledger.
          </p>
          <div>
            <label className="mb-1 block font-medium">Warehouse</label>
            <select value={dmgWh} onChange={(e) => setDmgWh(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2">
              {warehouses.map((w) => <option key={w._id} value={w._id}>{w.name}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="mb-1 block font-medium">Product</label>
              <select required value={dmgProd} onChange={(e) => setDmgProd(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2">
                {products.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.totalStockQty} {p.unit})</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Damaged Qty</label>
              <input type="number" required min={0.01} step="0.01" value={dmgQty} onChange={(e) => setDmgQty(Number(e.target.value))} className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono" />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">Damage Reason</label>
            <input
              required
              minLength={2}
              value={dmgReason}
              onChange={(e) => setDmgReason(e.target.value)}
              placeholder="e.g. Expired batch, torn packaging, transit breakage"
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />
          </div>
          <button
            type="submit"
            disabled={dmgSaving}
            className="w-full rounded-lg bg-amber-600 py-2.5 font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
          >
            {dmgSaving ? 'Recording...' : 'Record Damaged Stock'}
          </button>
        </form>
      </ModalDialog>
    </PageFrame>
  );
}
