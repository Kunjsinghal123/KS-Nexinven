import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Barcode,
  CheckCircle2,
  Download,
  Keyboard,
  Mic,
  Pause,
  Printer,
  QrCode,
  RotateCcw,
  Share2,
  Trash2,
} from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../lib/api';
import { ModalDialog, PageFrame } from '../components/ui/MotionPrimitives';
import { calculateGstLine, formatINR, fromPaise, toPaise } from '../../shared/decimal';
import { useAuth } from '../contexts/AuthContext';

interface PosProduct {
  _id: string;
  name: string;
  sku: string;
  barcode: string;
  segment: string;
  unit: string;
  isLooseWeight: boolean;
  sellingPrice: number;
  mrp: number;
  gstRate: number;
  isTaxInclusive: boolean;
  totalStockQty: number;
  variants: Array<{
    _id: string;
    variantSku: string;
    barcode: string;
    size: string;
    color: string;
    sellingPrice: number;
    stockQty: number;
  }>;
}

interface CartItem {
  key: string;
  productId: string;
  variantId?: string | null;
  name: string;
  sku: string;
  unit: string;
  isLooseWeight: boolean;
  qty: number;
  unitPrice: number;
  gstRate: number;
  isTaxInclusive: boolean;
  discountPercent: number;
}

interface CompletedSale {
  _id: string;
  invoiceNumber: string;
  customerName: string;
  customerPhone: string;
  grandTotal: number;
  taxableTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  paidAmount: number;
  paymentStatus: string;
  /** Must be set by the backend only after a verified payment-provider/bank confirmation. */
  paymentVerified?: boolean;
  date: string;
  items: Array<{ productName: string; qty: number; unit: string; unitPrice: number; lineTotal: number }>;
}

export function KiranaPosView() {
  const { company } = useAuth();
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [customers, setCustomers] = useState<Array<{ _id: string; name: string; phone: string }>>([]);
  const [salesHistory, setSalesHistory] = useState<CompletedSale[]>([]);
  const [heldBills, setHeldBills] = useState<Array<{ _id: string; invoiceNumber: string; customerName: string; grandTotal: number; items: Array<{ productId: string; variantId?: string | null; productName: string; sku: string; unit: string; qty: number; unitPrice: number; gstRate: number }> }>>([]);

  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [addCustomerOpen, setAddCustomerOpen] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [customerForm, setCustomerForm] = useState({ name: '', phone: '', email: '', gstin: '', address: '' });
  const [docType, setDocType] = useState<'POS_BILL' | 'TAX_INVOICE' | 'BILL_OF_SUPPLY' | 'QUOTATION' | 'PROFORMA' | 'SALES_ORDER' | 'DELIVERY_CHALLAN'>('POS_BILL');
  const [resumedSaleId, setResumedSaleId] = useState<string | undefined>(undefined);

  // Split payment controls
  const [payMode, setPayMode] = useState<'CASH' | 'UPI' | 'CARD' | 'SPLIT'>('UPI');
  const [splitCash, setSplitCash] = useState(0);
  const [splitUpi, setSplitUpi] = useState(0);
  const [splitCard, setSplitCard] = useState(0);

  // Voice & Barcode helpers
  const [listening, setListening] = useState(false);
  const [barcodeInput, setBarcodeInput] = useState('');
  const [manualModal, setManualModal] = useState(false);
  const [variantModalProduct, setVariantModalProduct] = useState<PosProduct | null>(null);
  const [historyModal, setHistoryModal] = useState(false);
  const [heldModal, setHeldModal] = useState(false);
  const [returnTarget, setReturnTarget] = useState<CompletedSale | null>(null);
  const [printMode, setPrintMode] = useState<'THERMAL' | 'A4'>('THERMAL');

  const [successReceipt, setSuccessReceipt] = useState<{
    sale: CompletedSale;
    items: Array<{ productName: string; qty: number; unit: string; unitPrice: number; lineTotal: number }>;
    upiQrDataUrl: string | null;
  } | null>(null);
  const [error, setError] = useState('');
  const [checkoutNotice, setCheckoutNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const barcodeRef = useRef<HTMLInputElement>(null);
  const productGridRef = useRef<HTMLDivElement>(null);
  const [productScrollTop, setProductScrollTop] = useState(0);
  const [productColumns, setProductColumns] = useState(1);
  const PRODUCT_VIEWPORT_HEIGHT = 560;
  const PRODUCT_ROW_HEIGHT = 160;

  useEffect(() => {
    const updateColumns = () => {
      setProductColumns(window.innerWidth >= 1024 ? 3 : window.innerWidth >= 640 ? 2 : 1);
    };
    updateColumns();
    window.addEventListener('resize', updateColumns);
    return () => window.removeEventListener('resize', updateColumns);
  }, []);

  useEffect(() => {
    if (productGridRef.current) productGridRef.current.scrollTop = 0;
    setProductScrollTop(0);
  }, [search]);

  const loadData = async () => {
    const [pRes, cRes, sRes, hRes] = await Promise.all([
      apiRequest<{ products: PosProduct[] }>('/api/inventory/products'),
      apiRequest<{ customers: typeof customers }>('/api/contacts/customers'),
      apiRequest<{ sales: CompletedSale[] }>('/api/trade/sales?status=COMPLETED'),
      apiRequest<{ sales: typeof heldBills }>('/api/trade/sales?status=HELD'),
    ]);
    setProducts(pRes.products);
    setCustomers(cRes.customers);
    setSalesHistory(sRes.sales);
    setHeldBills(hRes.sales);
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleAddCustomer = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = customerForm.name.trim();
    if (name.length < 2) {
      setError('Customer name must be at least 2 characters.');
      return;
    }

    setSavingCustomer(true);
    setError('');
    try {
      const result = await apiRequest<{
        customer: { _id: string; name: string; phone?: string };
      }>('/api/contacts/customers', {
        method: 'POST',
        body: JSON.stringify({
          name,
          phone: customerForm.phone.trim(),
          email: customerForm.email.trim(),
          gstin: customerForm.gstin.trim().toUpperCase(),
          address: customerForm.address.trim(),
          stateCode: '27',
          creditLimit: 0,
        }),
      });

      const newCustomer = {
        _id: String(result.customer._id),
        name: result.customer.name,
        phone: result.customer.phone || customerForm.phone.trim(),
      };
      setCustomers((current) => [newCustomer, ...current.filter((c) => c._id !== newCustomer._id)]);
      setSelectedCustomerId(newCustomer._id);
      setCustomerForm({ name: '', phone: '', email: '', gstin: '', address: '' });
      setAddCustomerOpen(false);
    } catch (err) {
      setError((err as Error).message || 'Unable to add customer. Please try again.');
    } finally {
      setSavingCustomer(false);
    }
  };

  const addProductToCart = (p: PosProduct, variant?: PosProduct['variants'][number]) => {
    if (!variant && p.variants && p.variants.length > 0) {
      setVariantModalProduct(p);
      return;
    }
    const key = variant ? `${p._id}:${variant._id}` : p._id;
    const price = variant ? variant.sellingPrice : p.sellingPrice;
    const name = variant ? `${p.name} (${variant.size} / ${variant.color})` : p.name;

    setCart((prev) => {
      const idx = prev.findIndex((i) => i.key === key);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], qty: Number((next[idx].qty + (p.isLooseWeight ? 0.5 : 1)).toFixed(3)) };
        return next;
      }
      return [
        ...prev,
        {
          key,
          productId: p._id,
          variantId: variant?._id || null,
          name,
          sku: variant ? variant.variantSku : p.sku,
          unit: p.unit,
          isLooseWeight: p.isLooseWeight,
          qty: p.isLooseWeight ? 0.5 : 1,
          unitPrice: price,
          gstRate: p.gstRate,
          isTaxInclusive: p.isTaxInclusive,
          discountPercent: 0,
        },
      ];
    });
  };

  const handleBarcodeScan = (code: string) => {
    const clean = code.trim().toLowerCase();
    if (!clean) return;
    for (const p of products) {
      if (p.barcode.toLowerCase() === clean || p.sku.toLowerCase() === clean) {
        addProductToCart(p);
        setBarcodeInput('');
        return;
      }
      const matchedVar = p.variants.find(
        (v) => v.barcode.toLowerCase() === clean || v.variantSku.toLowerCase() === clean
      );
      if (matchedVar) {
        addProductToCart(p, matchedVar);
        setBarcodeInput('');
        return;
      }
    }
    setError(`No product found for barcode/SKU "${code}"`);
  };

  const handleVoiceAdd = () => {
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setError('Voice recognition is not supported in this browser; please use Search or Scan.');
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    setListening(true);
    rec.onresult = (event) => {
      const spoken = String(event.results[0]?.[0]?.transcript || '').toLowerCase();
      setSearch(spoken);
      const match = products.find((p) => p.name.toLowerCase().includes(spoken.split(' ')[0] || ''));
      if (match) addProductToCart(match);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  };

  const totals = useMemo(() => {
    let taxable = 0;
    let tax = 0;
    let grand = 0;
    for (const item of cart) {
      const c = calculateGstLine({
        qty: item.qty,
        unitPricePaise: toPaise(item.unitPrice),
        discountPercent: item.discountPercent,
        gstRatePercent: item.gstRate,
        isInterState: false,
        isTaxInclusive: item.isTaxInclusive,
      });
      taxable += c.taxablePaise;
      tax += c.totalTaxPaise;
      grand += c.lineTotalPaise;
    }
    return {
      taxable: fromPaise(taxable),
      tax: fromPaise(tax),
      grand: fromPaise(grand),
    };
  }, [cart]);

  const handleCheckout = async (status: 'COMPLETED' | 'HELD' | 'QUOTATION' = 'COMPLETED') => {
    if (cart.length === 0) return;
    setError('');
    setCheckoutNotice('');
    setSubmitting(true);
    try {
      const isNonPosting = docType === 'QUOTATION' || docType === 'PROFORMA' || docType === 'SALES_ORDER' || docType === 'DELIVERY_CHALLAN';
      const targetDocType = status === 'QUOTATION' ? 'QUOTATION' : docType;
      const targetStatus =
        targetDocType === 'QUOTATION' || targetDocType === 'PROFORMA'
          ? 'QUOTATION'
          : targetDocType === 'SALES_ORDER'
            ? 'ORDER_CONFIRMED'
            : targetDocType === 'DELIVERY_CHALLAN'
              ? 'DISPATCHED'
              : status;

      const payments =
        targetStatus !== 'COMPLETED'
          ? []
          : payMode === 'SPLIT'
            ? [
                { mode: 'CASH', amount: Number(splitCash) },
                { mode: 'UPI', amount: Number(splitUpi) },
                { mode: 'CARD', amount: Number(splitCard) },
              ].filter((p) => p.amount > 0)
            : [{ mode: payMode, amount: totals.grand }];

      const res = await apiRequest<{
        sale: CompletedSale;
        items: CompletedSale['items'];
        upiQrDataUrl: string | null;
      }>('/api/trade/sales', {
        method: 'POST',
        body: JSON.stringify({
          documentType: targetDocType,
          status: targetStatus,
          customerId: selectedCustomerId || null,
          resumedFromSaleId: resumedSaleId,
          items: cart.map((c) => ({
            productId: c.productId,
            variantId: c.variantId,
            qty: c.qty,
            unitPrice: c.unitPrice,
            discountPercent: c.discountPercent,
          })),
          payments,
        }),
      });

      setCart([]);
      setResumedSaleId(undefined);

      if (targetStatus === 'COMPLETED' && !isNonPosting) {
        // A QR code being generated or a sale being saved is NOT proof that UPI
        // money has reached the merchant. For any checkout containing UPI,
        // show the success receipt only when the backend explicitly confirms
        // paymentVerified=true after provider/bank verification.
        const containsUpiPayment = payments.some((payment) => payment.mode === 'UPI');
        const paymentIsVerified = res.sale.paymentVerified === true;

        if (!containsUpiPayment || paymentIsVerified) {
          setSuccessReceipt({
            sale: res.sale,
            items: res.items,
            // Do not show a pay-to-merchant QR inside the success receipt.
            // The receipt is shown only after payment confirmation.
            upiQrDataUrl: null,
          });
        } else {
          setSuccessReceipt(null);
          setCheckoutNotice(
            `Invoice ${res.sale.invoiceNumber} has been saved. UPI payment is awaiting verified confirmation; no payment-success receipt has been generated yet.`
          );
        }
      } else if (isNonPosting) {
        setSuccessReceipt(null);
        setCheckoutNotice(
          `${targetDocType.replace(/_/g, ' ')} ${res.sale.invoiceNumber} saved without posting stock or accounting entries.`
        );
      }
      await loadData();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReturnSale = async (sale: CompletedSale) => {
    const firstItem = sale.items[0] as unknown as { _id?: string; qty: number } | undefined;
    if (!firstItem?._id) return;
    try {
      await apiRequest(`/api/trade/sales/${sale._id}/return`, {
        method: 'POST',
        body: JSON.stringify({
          items: [{ saleItemId: firstItem._id, returnQty: 1 }],
          refundMode: 'CASH',
          reason: 'POS Counter Exchange / Return',
        }),
      });
      setReturnTarget(null);
      await loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const filteredProducts = products.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      p.barcode.toLowerCase().includes(q)
    );
  });

  // Render only visible product rows. This keeps the POS responsive even with
  // 10,000+ products instead of mounting thousands of buttons at once.
  const totalProductRows = Math.ceil(filteredProducts.length / productColumns);
  const visibleProductRows = Math.ceil(PRODUCT_VIEWPORT_HEIGHT / PRODUCT_ROW_HEIGHT) + 4;
  const firstProductRow = Math.max(
    0,
    Math.floor(productScrollTop / PRODUCT_ROW_HEIGHT) - 2,
  );
  const lastProductRow = Math.min(
    totalProductRows,
    firstProductRow + visibleProductRows,
  );
  const visibleProducts = filteredProducts.slice(
    firstProductRow * productColumns,
    lastProductRow * productColumns,
  );
  const productTopSpacer = firstProductRow * PRODUCT_ROW_HEIGHT;
  const productBottomSpacer = Math.max(
    0,
    (totalProductRows - lastProductRow) * PRODUCT_ROW_HEIGHT,
  );

  return (
    <PageFrame
      title="Kirana Lite POS — Smart Billing"
      subtitle="Voice, barcode, weight-based loose billing, variant matrix, UPI QR & thermal/A4 receipts"
      actions={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setHeldModal(true)}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Held Bills ({heldBills.length})
          </button>
          <button
            type="button"
            onClick={() => setHistoryModal(true)}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Invoices & Returns ({salesHistory.length})
          </button>
        </div>
      }
    >
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
          {error}
        </div>
      )}
      {checkoutNotice && (
        <div
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800"
        >
          {checkoutNotice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: Quick Add Controls & Product Grid (7 cols) */}
        <div className="space-y-4 xl:col-span-7">
          {/* Quick Add 3-Button Row matching Kirana Lite Reference */}
          <div className="grid grid-cols-3 gap-3">
            <button
              type="button"
              onClick={handleVoiceAdd}
              className={`flex flex-col items-center justify-center rounded-xl px-4 py-3 text-white shadow-xs transition-transform active:scale-[0.98] ${
                listening ? 'bg-red-600' : 'bg-[#0D59D9] hover:bg-[#0947B0]'
              }`}
            >
              <Mic className="h-5 w-5" />
              <span className="mt-1 text-xs font-bold">{listening ? 'Listening...' : 'Speak'}</span>
              <span className="text-[11px] text-blue-100">Add by Voice</span>
            </button>

            <button
              type="button"
              onClick={() => barcodeRef.current?.focus()}
              className="flex flex-col items-center justify-center rounded-xl bg-emerald-600 px-4 py-3 text-white shadow-xs transition-transform hover:bg-emerald-700 active:scale-[0.98]"
            >
              <Barcode className="h-5 w-5" />
              <span className="mt-1 text-xs font-bold">Scan</span>
              <span className="text-[11px] text-emerald-100">Scan Barcode</span>
            </button>

            <button
              type="button"
              onClick={() => setManualModal(true)}
              className="flex flex-col items-center justify-center rounded-xl bg-amber-500 px-4 py-3 text-white shadow-xs transition-transform hover:bg-amber-600 active:scale-[0.98]"
            >
              <Keyboard className="h-5 w-5" />
              <span className="mt-1 text-xs font-bold">Type</span>
              <span className="text-[11px] text-amber-50">Barcode / Manual</span>
            </button>
          </div>

          {/* Search & Barcode Input Strip */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search product by name or SKU..."
              className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none focus:border-[#0D59D9]"
            />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleBarcodeScan(barcodeInput);
              }}
            >
              <input
                ref={barcodeRef}
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                placeholder="Scan or type barcode & press Enter..."
                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 font-mono text-xs outline-none focus:border-emerald-600"
              />
            </form>
          </div>

          {/* Virtualized Product Grid: scrolls smoothly with large catalogues */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50/60">
            <div className="flex items-center justify-between border-b border-slate-200 bg-white px-3.5 py-2.5">
              <div className="text-xs font-bold text-slate-800">Products</div>
              <div className="text-[11px] tabular-nums text-slate-500">
                {filteredProducts.length.toLocaleString('en-IN')} products
              </div>
            </div>
            <div
              ref={productGridRef}
              onScroll={(e) => setProductScrollTop(e.currentTarget.scrollTop)}
              className="h-[560px] max-h-[70vh] overflow-y-auto overscroll-contain p-3"
              style={{ scrollbarGutter: 'stable' }}
            >
              {filteredProducts.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-slate-500">
                  No products found. Try another name, SKU or barcode.
                </div>
              ) : (
                <div
                  className="grid gap-3"
                  style={{ gridTemplateColumns: `repeat(${productColumns}, minmax(0, 1fr))` }}
                >
                  {productTopSpacer > 0 && (
                    <div aria-hidden="true" style={{ height: Math.max(0, productTopSpacer - 12), gridColumn: '1 / -1' }} />
                  )}
                  {visibleProducts.map((p) => (
                    <motion.button
                      key={p._id}
                      type="button"
                      whileTap={{ scale: 0.98 }}
                      onClick={() => addProductToCart(p)}
                      className="flex h-[148px] min-w-0 flex-col justify-between overflow-hidden rounded-xl border border-slate-200/90 bg-white p-3.5 text-left transition-colors hover:border-[#0D59D9] hover:bg-blue-50/30"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span className="truncate">{p.segment}</span>
                          <span className="shrink-0 font-mono">{p.totalStockQty} {p.unit}</span>
                        </div>
                        <div className="mt-1 line-clamp-2 text-sm font-semibold text-slate-900">
                          {p.name}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                          {p.sku} · GST {p.gstRate}%
                        </div>
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                        <span className="truncate font-mono text-sm font-bold text-[#0D59D9] tabular-nums">
                          {formatINR(p.sellingPrice)}/{p.unit}
                        </span>
                        {p.variants.length > 0 && (
                          <span className="shrink-0 text-[11px] font-medium text-slate-500">
                            {p.variants.length} variants
                          </span>
                        )}
                      </div>
                    </motion.button>
                  ))}
                  {productBottomSpacer > 0 && (
                    <div aria-hidden="true" style={{ height: Math.max(0, productBottomSpacer - 12), gridColumn: '1 / -1' }} />
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right: Live Bill & Payment Checkout (5 cols) */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-5 shadow-xs xl:sticky xl:top-4 xl:col-span-5 xl:h-[calc(100vh-2rem)] xl:min-h-0">
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Current Bill ({cart.length} Items)
                </h2>
                <p className="text-[11px] text-slate-500">
                  {company?.name} · {docType.replace('_', ' ')}
                </p>
              </div>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:underline"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear All</span>
                </button>
              )}
            </div>

            {/* Customer & Doc Type */}
            <div className="mt-3 grid shrink-0 grid-cols-2 gap-2.5">
              <div className="flex min-w-0 gap-1.5">
                <select
                  value={selectedCustomerId}
                  onChange={(e) => setSelectedCustomerId(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                >
                  <option value="">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c._id} value={c._id}>
                      {c.name}{c.phone ? ` (${c.phone})` : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => { setError(''); setAddCustomerOpen(true); }}
                  className="shrink-0 rounded-lg bg-[#0D59D9] px-2.5 py-2 text-[11px] font-bold text-white transition-colors hover:bg-[#0947B0]"
                >
                  + Add
                </button>
              </div>
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value as typeof docType)}
                className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
              >
                <option value="POS_BILL">POS Retail Bill</option>
                <option value="TAX_INVOICE">GST Tax Invoice</option>
                <option value="BILL_OF_SUPPLY">Bill of Supply</option>
                <option value="QUOTATION">Quotation</option>
                <option value="PROFORMA">Proforma Invoice</option>
                <option value="SALES_ORDER">Sales Order</option>
                <option value="DELIVERY_CHALLAN">Delivery Challan</option>
              </select>
            </div>
            {docType === 'PROFORMA' && (
              <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-bold tracking-wide text-amber-900">
                PROFORMA INVOICE — NOT A TAX INVOICE
              </div>
            )}

            {/* Always-visible bill amount: kept above the long, scrollable item list */}
            <div className="sticky top-0 z-10 mt-3 shrink-0 rounded-xl border border-blue-100 bg-blue-50/95 p-3 shadow-sm backdrop-blur">
            <div className="space-y-1 text-xs text-slate-600">
              <div className="flex justify-between">
                <span>Taxable Value</span>
                <span className="font-mono tabular-nums">{formatINR(totals.taxable)}</span>
              </div>
              <div className="flex justify-between">
                <span>GST (CGST + SGST)</span>
                <span className="font-mono tabular-nums">{formatINR(totals.tax)}</span>
              </div>
              <div className="flex justify-between pt-1 text-base font-bold text-slate-900">
                <span>Total Amount</span>
                <span className="font-mono text-xl text-[#0D59D9] tabular-nums">
                  {formatINR(totals.grand)}
                </span>
              </div>
            </div>
            </div>

            {/* Cart Rows */}
            <div className="mt-3 flex shrink-0 items-center justify-between text-[11px] text-slate-500">
              <span>Bill items</span>
              {cart.length > 3 && (
                <span>Scroll to view all {cart.length.toLocaleString('en-IN')} items</span>
              )}
            </div>
            <div
              className={`mt-1 min-h-0 space-y-2.5 pr-1 ${
                cart.length > 3
                  ? 'flex-1 overflow-y-auto overscroll-contain'
                  : 'flex-none overflow-visible'
              }`}
              style={cart.length > 3 ? { scrollbarGutter: 'stable' } : undefined}
            >
              {cart.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-500">
                  Tap a product or scan a barcode to start billing
                </div>
              ) : (
                cart.map((item, idx) => (
                  <div
                    key={item.key}
                    className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3"
                    style={{ contentVisibility: 'auto', containIntrinsicSize: '112px' }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="break-words text-xs font-semibold text-slate-900">{item.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {formatINR(item.unitPrice)} / {item.unit} · GST {item.gstRate}%
                        </div>
                      </div>
                      <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                        {formatINR(item.qty * item.unitPrice * (1 - item.discountPercent / 100))}
                      </div>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const next = [...cart];
                            const step = item.isLooseWeight ? 0.25 : 1;
                            const newQty = Number((item.qty - step).toFixed(3));
                            if (newQty <= 0) next.splice(idx, 1);
                            else next[idx].qty = newQty;
                            setCart(next);
                          }}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0D59D9] text-sm font-bold text-white"
                        >
                          -
                        </button>
                        <input
                          type="number"
                          step={item.isLooseWeight ? '0.05' : '1'}
                          min={0.01}
                          value={item.qty}
                          onChange={(e) => {
                            const next = [...cart];
                            next[idx].qty = Math.max(0.01, Number(e.target.value));
                            setCart(next);
                          }}
                          className="w-16 rounded border border-slate-200 bg-white py-1 text-center font-mono text-xs font-semibold"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = [...cart];
                            const step = item.isLooseWeight ? 0.25 : 1;
                            next[idx].qty = Number((item.qty + step).toFixed(3));
                            setCart(next);
                          }}
                          className="flex h-7 w-7 items-center justify-center rounded-full bg-[#0D59D9] text-sm font-bold text-white"
                        >
                          +
                        </button>
                        {item.isLooseWeight && (
                          <div className="ml-1 flex gap-1">
                            {[0.25, 0.5, 1].map((w) => (
                              <button
                                key={w}
                                type="button"
                                onClick={() => {
                                  const next = [...cart];
                                  next[idx].qty = w;
                                  setCart(next);
                                }}
                                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                              >
                                {w < 1 ? `${w * 1000}g` : '1kg'}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1 text-[11px] text-slate-500">
                        <span>Disc%</span>
                        <input
                          type="number"
                          min={0}
                          max={50}
                          value={item.discountPercent}
                          onChange={(e) => {
                            const next = [...cart];
                            next[idx].discountPercent = Math.min(50, Math.max(0, Number(e.target.value)));
                            setCart(next);
                          }}
                          className="w-12 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-center font-mono"
                        />
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Totals & Payment Modes */}
          <div className="sticky bottom-0 z-20 mt-3 shrink-0 border-t border-slate-200 bg-white pt-3">


            <div className="mt-3 grid grid-cols-4 gap-1.5 text-xs">
              {(['UPI', 'CASH', 'CARD', 'SPLIT'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setPayMode(m);
                    if (m === 'SPLIT') {
                      setSplitCash(Math.floor(totals.grand / 2));
                      setSplitUpi(Number((totals.grand - Math.floor(totals.grand / 2)).toFixed(2)));
                      setSplitCard(0);
                    }
                  }}
                  className={`rounded-lg border py-2 font-semibold transition-colors ${
                    payMode === m
                      ? 'border-[#0D59D9] bg-blue-50 text-[#0D59D9]'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            {payMode === 'SPLIT' && (
              <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-[11px]">
                <div>
                  <label className="block text-slate-500">Cash</label>
                  <input
                    type="number"
                    value={splitCash}
                    onChange={(e) => setSplitCash(Number(e.target.value))}
                    className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-500">UPI</label>
                  <input
                    type="number"
                    value={splitUpi}
                    onChange={(e) => setSplitUpi(Number(e.target.value))}
                    className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-500">Card</label>
                  <input
                    type="number"
                    value={splitCard}
                    onChange={(e) => setSplitCard(Number(e.target.value))}
                    className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono"
                  />
                </div>
              </div>
            )}

            <div className="mt-4 grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={cart.length === 0 || submitting}
                onClick={() => handleCheckout('HELD')}
                className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Pause className="h-3.5 w-3.5" />
                <span>Hold Bill</span>
              </button>
              <button
                type="button"
                disabled={cart.length === 0 || submitting}
                onClick={() => handleCheckout('COMPLETED')}
                className="col-span-2 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50"
              >
                <QrCode className="h-4 w-4" />
                <span>
                  {submitting
                    ? 'Posting...'
                    : ['QUOTATION', 'PROFORMA', 'SALES_ORDER', 'DELIVERY_CHALLAN'].includes(docType)
                      ? `Save ${docType.replace(/_/g, ' ')}`
                      : `Collect ${formatINR(totals.grand)}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Add New Customer Modal */}
      {addCustomerOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-customer-title"
            className="my-auto w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
          >
            <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <h2 id="add-customer-title" className="text-base font-bold text-slate-900">Add New Customer</h2>
                <p className="mt-1 text-xs text-slate-500">Customer details will be saved to your business contacts.</p>
              </div>
              <button
                type="button"
                onClick={() => setAddCustomerOpen(false)}
                disabled={savingCustomer}
                aria-label="Close"
                className="rounded-lg px-2 py-1 text-xl leading-none text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
              >
                ×
              </button>
            </div>
            <form onSubmit={handleAddCustomer} className="space-y-3 p-5">
              <div>
                <label htmlFor="pos-customer-name" className="mb-1 block text-xs font-semibold text-slate-700">Customer Name <span className="text-red-500">*</span></label>
                <input
                  id="pos-customer-name"
                  autoFocus
                  required
                  minLength={2}
                  value={customerForm.name}
                  onChange={(e) => setCustomerForm((v) => ({ ...v, name: e.target.value }))}
                  placeholder="Enter customer name"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-[#0D59D9] focus:ring-2 focus:ring-blue-100"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="pos-customer-phone" className="mb-1 block text-xs font-semibold text-slate-700">Mobile Number</label>
                  <input
                    id="pos-customer-phone"
                    type="tel"
                    value={customerForm.phone}
                    onChange={(e) => setCustomerForm((v) => ({ ...v, phone: e.target.value }))}
                    placeholder="Enter mobile number"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#0D59D9] focus:ring-2 focus:ring-blue-100"
                  />
                </div>
                <div>
                  <label htmlFor="pos-customer-email" className="mb-1 block text-xs font-semibold text-slate-700">Email</label>
                  <input
                    id="pos-customer-email"
                    type="email"
                    value={customerForm.email}
                    onChange={(e) => setCustomerForm((v) => ({ ...v, email: e.target.value }))}
                    placeholder="customer@example.com"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#0D59D9] focus:ring-2 focus:ring-blue-100"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="pos-customer-gstin" className="mb-1 block text-xs font-semibold text-slate-700">GSTIN <span className="font-normal text-slate-400">(Optional)</span></label>
                <input
                  id="pos-customer-gstin"
                  value={customerForm.gstin}
                  onChange={(e) => setCustomerForm((v) => ({ ...v, gstin: e.target.value.toUpperCase() }))}
                  placeholder="Enter GSTIN"
                  maxLength={15}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm uppercase outline-none focus:border-[#0D59D9] focus:ring-2 focus:ring-blue-100"
                />
              </div>
              <div>
                <label htmlFor="pos-customer-address" className="mb-1 block text-xs font-semibold text-slate-700">Address</label>
                <textarea
                  id="pos-customer-address"
                  rows={2}
                  value={customerForm.address}
                  onChange={(e) => setCustomerForm((v) => ({ ...v, address: e.target.value }))}
                  placeholder="Enter billing address"
                  className="w-full resize-y rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#0D59D9] focus:ring-2 focus:ring-blue-100"
                />
              </div>
              <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setAddCustomerOpen(false)}
                  disabled={savingCustomer}
                  className="rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCustomer || customerForm.name.trim().length < 2}
                  className="rounded-lg bg-[#0D59D9] px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#0947B0] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {savingCustomer ? 'Saving Customer...' : 'Save Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Variant Picker Modal for Footwear & Garments */}
      <ModalDialog
        open={Boolean(variantModalProduct)}
        onClose={() => setVariantModalProduct(null)}
        title={variantModalProduct?.name || 'Select Size & Colour'}
        subtitle="Select a size/colour matrix SKU to add to the current bill"
      >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {variantModalProduct?.variants.map((v) => (
            <button
              key={v._id}
              type="button"
              onClick={() => {
                addProductToCart(variantModalProduct, v);
                setVariantModalProduct(null);
              }}
              className="flex items-center justify-between rounded-xl border border-slate-200 p-3 text-left hover:border-[#0D59D9] hover:bg-blue-50/40"
            >
              <div>
                <div className="text-xs font-bold text-slate-900">
                  {v.size} · {v.color}
                </div>
                <div className="font-mono text-[11px] text-slate-500">
                  {v.variantSku} · Stock {v.stockQty}
                </div>
              </div>
              <div className="font-mono text-sm font-bold text-[#0D59D9]">
                {formatINR(v.sellingPrice)}
              </div>
            </button>
          ))}
        </div>
      </ModalDialog>

      {/* Manual SKU/Barcode Modal */}
      <ModalDialog open={manualModal} onClose={() => setManualModal(false)} title="Manual Barcode / SKU Lookup">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleBarcodeScan(barcodeInput);
            setManualModal(false);
          }}
          className="space-y-4 text-xs"
        >
          <input
            autoFocus
            value={barcodeInput}
            onChange={(e) => setBarcodeInput(e.target.value)}
            placeholder="Enter SKU (e.g., KIR-SALT-1KG) or EAN barcode..."
            className="w-full rounded-lg border border-slate-200 px-3 py-2.5 font-mono"
          />
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">
            Add Item to Bill
          </button>
        </form>
      </ModalDialog>

      {/* Held Bills Modal */}
      <ModalDialog open={heldModal} onClose={() => setHeldModal(false)} title="Held Bills">
        <div className="space-y-2 text-xs">
          {heldBills.length === 0 ? (
            <p className="py-6 text-center text-slate-500">No held bills right now.</p>
          ) : (
            heldBills.map((b) => (
              <div key={b._id} className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
                <div>
                  <div className="font-mono font-semibold">{b.invoiceNumber}</div>
                  <div className="text-slate-500">{b.customerName} · {formatINR(b.grandTotal)}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCart(
                      b.items.map((it) => ({
                        key: it.variantId ? `${it.productId}:${it.variantId}` : it.productId,
                        productId: it.productId,
                        variantId: it.variantId,
                        name: it.productName,
                        sku: it.sku,
                        unit: it.unit,
                        isLooseWeight: it.unit === 'KG',
                        qty: it.qty,
                        unitPrice: it.unitPrice,
                        gstRate: it.gstRate,
                        isTaxInclusive: true,
                        discountPercent: 0,
                      }))
                    );
                    setResumedSaleId(b._id);
                    setHeldModal(false);
                  }}
                  className="rounded-lg bg-[#0D59D9] px-3 py-1.5 font-semibold text-white"
                >
                  Resume
                </button>
              </div>
            ))
          )}
        </div>
      </ModalDialog>

      {/* Sales History & Returns Modal */}
      <ModalDialog open={historyModal} onClose={() => setHistoryModal(false)} title="Completed Invoices & Returns" maxWidth="max-w-3xl">
        <div className="space-y-2 text-xs">
          {salesHistory.map((s) => (
            <div key={s._id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3">
              <div>
                <div className="font-mono font-bold text-slate-900">
                  {s.invoiceNumber} · {s.customerName}
                </div>
                <div className="text-slate-500">
                  {new Date(s.date).toLocaleString('en-IN')} · {s.paymentStatus} · {formatINR(s.grandTotal)}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => downloadProtectedFile(`/api/trade/sales/${s._id}/pdf`, `${s.invoiceNumber}.pdf`)}
                  className="rounded border border-slate-200 px-2.5 py-1 font-medium hover:bg-slate-50"
                >
                  PDF
                </button>
                <button
                  type="button"
                  onClick={() => setReturnTarget(s)}
                  className="inline-flex items-center gap-1 rounded border border-red-200 px-2.5 py-1 font-medium text-red-700 hover:bg-red-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Return 1 Unit</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </ModalDialog>

      {/* Confirm Return Dialog */}
      <ModalDialog open={Boolean(returnTarget)} onClose={() => setReturnTarget(null)} title="Confirm Sales Return">
        <div className="space-y-4 text-xs">
          <p className="text-slate-700">
            Process return for 1 unit on invoice <strong className="font-mono">{returnTarget?.invoiceNumber}</strong>? Stock will be restored and a balanced Sales Return journal will be posted.
          </p>
          <button
            type="button"
            onClick={() => returnTarget && handleReturnSale(returnTarget)}
            className="w-full rounded-lg bg-red-600 py-2.5 font-semibold text-white"
          >
            Confirm Return & Refund
          </button>
        </div>
      </ModalDialog>

      {/* Payment Successful Celebration & Receipt Modal (modeled on Kirana Lite Reference) */}
      <ModalDialog
        open={Boolean(successReceipt)}
        onClose={() => setSuccessReceipt(null)}
        title="Payment Confirmed & Receipt"
        subtitle={successReceipt ? `Verified payment for invoice ${successReceipt.sale.invoiceNumber}` : ''}
      >
        {successReceipt && (
          <div className="space-y-5 text-center">
            <motion.div
              initial={{ scale: 0.7, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 260, damping: 18 }}
              className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-600"
            >
              <CheckCircle2 className="h-10 w-10" />
            </motion.div>

            <div>
              <div className="font-mono text-3xl font-extrabold text-[#0D59D9] tabular-nums">
                {formatINR(successReceipt.sale.grandTotal)}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                UPI ID: <span className="font-mono">{company?.upiId || 'Not configured (set in Admin & Payments)'}</span> · {successReceipt.sale.customerName}
              </div>
            </div>

            {/* Printable Area (80mm Thermal / A4) */}
            <div
              id="nexinven-print-area"
              className={`mx-auto rounded-xl border border-slate-200 bg-slate-50 p-4 text-left text-xs ${
                printMode === 'THERMAL' ? 'max-w-[320px]' : 'w-full'
              }`}
            >
              <div className="text-center font-bold text-slate-900">{company?.name}</div>
              <div className="text-center font-mono text-[10px] text-slate-500">
                GSTIN: {company?.gstin} · {successReceipt.sale.invoiceNumber}
              </div>
              <div className="my-2 border-t border-dashed border-slate-300" />
              {successReceipt.items.map((it, i) => (
                <div key={i} className="flex justify-between py-0.5 font-mono text-[11px]">
                  <span className="truncate pr-2">
                    {it.productName} x{it.qty}
                  </span>
                  <span className="tabular-nums">{formatINR(it.lineTotal)}</span>
                </div>
              ))}
              <div className="my-2 border-t border-dashed border-slate-300" />
              <div className="flex justify-between font-mono font-bold">
                <span>TOTAL</span>
                <span>{formatINR(successReceipt.sale.grandTotal)}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
              <button
                type="button"
                onClick={() => {
                  setPrintMode('THERMAL');
                  setTimeout(() => window.print(), 60);
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 py-2 font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Thermal 80mm</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPrintMode('A4');
                  setTimeout(() => window.print(), 60);
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 py-2 font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Print A4</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadProtectedFile(
                    `/api/trade/sales/${successReceipt.sale._id}/pdf`,
                    `${successReceipt.sale.invoiceNumber}.pdf`
                  )
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 py-2 font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>PDF Receipt</span>
              </button>
              <a
                href={`https://wa.me/${(successReceipt.sale.customerPhone || '').replace(/\D/g, '')}?text=${encodeURIComponent(
                  `Bill ${successReceipt.sale.invoiceNumber} from ${company?.name}: Total ${formatINR(successReceipt.sale.grandTotal)}. Thank you!`
                )}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-2 font-semibold text-white hover:bg-emerald-700"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>WhatsApp</span>
              </a>
            </div>
          </div>
        )}
      </ModalDialog>
    </PageFrame>
  );
}
