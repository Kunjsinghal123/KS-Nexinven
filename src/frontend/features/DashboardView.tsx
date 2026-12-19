import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Briefcase, Network, RefreshCw, Scale, ShoppingCart, Truck } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { MetricCard, PageFrame } from '../components/ui/MotionPrimitives';
import { formatINR } from '../../shared/decimal';
import { NavSection } from '../components/ShellLayout';
import { useAuth } from '../contexts/AuthContext';
import { ROLE_METADATA } from '../../shared/constants';

interface DashboardPayload {
  kpis: {
    totalSales: number;
    totalPurchases: number;
    totalExpenses: number;
    grossProfit: number;
    netProfit: number;
    cashFlowBalance: number;
    receivables: number;
    payables: number;
    inventoryValue: number;
    outputGst: number;
    inputGst: number;
    netGstPayable: number;
    expiringLicensesCount: number;
    totalProducts: number;
  };
  deliveryStats?: {
    pendingDeliveries: number;
    assignedToMeDeliveries: number;
  };
  connectedStats?: {
    incomingPendingCount: number;
  };
  professionalStats?: {
    clientsCount: number;
    complianceOpenCount: number;
    activeCasesCount: number;
  };
  lowStockProducts: Array<{
    _id: string;
    name: string;
    sku: string;
    segment: string;
    totalStockQty: number;
    minStockAlert: number;
    unit: string;
  }>;
  expiringBatches: Array<{
    _id: string;
    productName: string;
    sku: string;
    batchNumber: string;
    availableQty: number;
    expiryDate: string;
  }>;
  branchPerformance: Array<{
    branchId: string;
    code: string;
    name: string;
    salesCount: number;
    salesTotal: number;
    purchaseTotal: number;
  }>;
  segmentStockDistribution: Array<{ segment: string; value: number }>;
  recentTransactions: Array<{
    _id: string;
    type: string;
    number: string;
    party: string;
    amount: number;
    status: string;
    date: string;
  }>;
}

export function DashboardView({ onNavigate }: { onNavigate: (tab: NavSection) => void }) {
  const { user, company, hasPermission } = useAuth();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<DashboardPayload>('/api/dashboard');
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const refreshDashboard = () => {
      if (document.visibilityState === 'visible') {
        void load();
      }
    };
    const intervalId = window.setInterval(refreshDashboard, 8000);
    window.addEventListener('focus', refreshDashboard);
    document.addEventListener('visibilitychange', refreshDashboard);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshDashboard);
      document.removeEventListener('visibilitychange', refreshDashboard);
    };
  }, []);

  const role = user?.role || 'OWNER';
  const assignedRoles = user?.roles && user.roles.length > 0 ? user.roles : [role];
  const roleLabel = assignedRoles.map((r) => ROLE_METADATA[r]?.label || r).join(' · ');
  const isDeliveryOnly = assignedRoles.length === 1 && assignedRoles[0] === 'DELIVERY_STAFF';
  const isProfessional =
    user?.accountCategory === 'PROFESSIONAL' ||
    assignedRoles.every((r) => ROLE_METADATA[r]?.category === 'PROFESSIONAL');
  const canSeeFinance =
    hasPermission('finance:read') ||
    hasPermission('gst:read') ||
    assignedRoles.includes('OWNER') ||
    assignedRoles.includes('MANAGER');

  // Tailored Delivery Staff dashboard (no unauthorized financial figures)
  if (isDeliveryOnly) {
    return (
      <PageFrame
        title={`Welcome, ${user?.name}`}
        subtitle={`${roleLabel} · ${company?.name || 'NEXINVEN'} — Assigned Deliveries Overview`}
        actions={
          <button
            type="button"
            onClick={() => onNavigate('deliveries')}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0947B0]"
          >
            <Truck className="h-4 w-4" />
            <span>Open My Deliveries</span>
          </button>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <MetricCard
            label="Assigned Active Deliveries"
            value={String(data?.deliveryStats?.assignedToMeDeliveries ?? 0)}
            subtext="Orders currently awaiting dispatch or completion"
            tone="primary"
          />
          <MetricCard
            label="Workspace Total Active Deliveries"
            value={String(data?.deliveryStats?.pendingDeliveries ?? 0)}
            subtext="Only your assigned deliveries can be updated by your role"
          />
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-xs text-slate-600">
          Use the <strong className="text-slate-900">Deliveries</strong> screen to update delivery statuses, capture recipient names, and add proof-of-delivery notes. Financial ledgers and admin settings are restricted to authorized personnel.
        </div>
      </PageFrame>
    );
  }

  // Tailored Professional Practice dashboard (CA, Tax Practitioner, Advocate, CS, Compliance, Legal)
  if (isProfessional) {
    return (
      <PageFrame
        title={`${roleLabel} Workspace`}
        subtitle={`${company?.name || 'NEXINVEN'} · Client management, compliance deadlines & practice overview`}
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={load}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('professional')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#115E59]"
            >
              <Briefcase className="h-3.5 w-3.5" />
              <span>Open Clients &amp; Practice</span>
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Active Clients"
            value={String(data?.professionalStats?.clientsCount ?? 0)}
            subtext="Isolated client records for your practice"
            tone="primary"
          />
          <MetricCard
            label="Open Compliance Tasks"
            value={String(data?.professionalStats?.complianceOpenCount ?? 0)}
            subtext="GST, ITR, TDS, ROC/MCA deadlines"
            tone="warning"
          />
          <MetricCard
            label="Active Legal Cases"
            value={String(data?.professionalStats?.activeCasesCount ?? 0)}
            subtext="Matters & upcoming court hearings"
          />
          <MetricCard
            label="Expiring Licenses"
            value={String(data?.kpis?.expiringLicensesCount ?? 0)}
            subtext="Renewals due within 30 days"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {hasPermission('professional:clients') && (
            <button
              type="button"
              onClick={() => onNavigate('professional')}
              className="rounded-xl border border-slate-200 bg-white p-5 text-left transition hover:border-[#0F766E]"
            >
              <Briefcase className="h-5 w-5 text-[#0F766E]" />
              <div className="mt-2 font-display text-sm font-bold text-slate-900">Client Directory &amp; Requests</div>
              <p className="mt-1 text-xs text-slate-500">Manage client profiles, masked PAN/GSTIN, and document checklists.</p>
            </button>
          )}
          {hasPermission('gst:read') && (
            <button
              type="button"
              onClick={() => onNavigate('gst_tally')}
              className="rounded-xl border border-slate-200 bg-white p-5 text-left transition hover:border-[#0D59D9]"
            >
              <Network className="h-5 w-5 text-[#0D59D9]" />
              <div className="mt-2 font-display text-sm font-bold text-slate-900">Tax &amp; Compliance Suite</div>
              <p className="mt-1 text-xs text-slate-500">ITC management, GSTR-2B reconciliation, Pre-Filing Audit &amp; XML exchange.</p>
            </button>
          )}
          {hasPermission('professional:cases') && (
            <button
              type="button"
              onClick={() => onNavigate('professional')}
              className="rounded-xl border border-slate-200 bg-white p-5 text-left transition hover:border-violet-600"
            >
              <Scale className="h-5 w-5 text-violet-600" />
              <div className="mt-2 font-display text-sm font-bold text-slate-900">Legal Cases &amp; Hearings</div>
              <p className="mt-1 text-xs text-slate-500">Track court forums, case numbers, opposing parties, and hearing dates.</p>
            </button>
          )}
        </div>
      </PageFrame>
    );
  }

  return (
    <PageFrame
      title={canSeeFinance ? 'Executive Business Overview' : `${roleLabel} Dashboard`}
      subtitle={`${company?.name || 'NEXINVEN'} · Connected operations, stock, compliance & trade`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {hasPermission('ecosystem:read') && (
            <button
              type="button"
              onClick={() => onNavigate('ecosystem')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-[#0F766E] hover:bg-teal-100 whitespace-nowrap"
            >
              <Network className="h-3.5 w-3.5" />
              <span>Connected Trade ({data?.connectedStats?.incomingPendingCount ?? 0})</span>
            </button>
          )}
          {hasPermission('pos:sell') && (
            <button
              type="button"
              onClick={() => onNavigate('pos')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0947B0] whitespace-nowrap"
            >
              <ShoppingCart className="h-3.5 w-3.5" />
              <span>Open POS &amp; Billing</span>
            </button>
          )}
        </div>
      }
    >
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : data ? (
        <>
          {canSeeFinance ? (
            <>
              {/* Primary Financial KPI Row */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <MetricCard
                  label="Total Sales Revenue"
                  value={formatINR(data.kpis.totalSales)}
                  subtext={`Output GST · ${formatINR(data.kpis.outputGst)}`}
                  tone="primary"
                />
                <MetricCard
                  label="Total Purchases"
                  value={formatINR(data.kpis.totalPurchases)}
                  subtext={`Input ITC · ${formatINR(data.kpis.inputGst)}`}
                />
                <MetricCard
                  label="Net Profit (P&L)"
                  value={formatINR(data.kpis.netProfit)}
                  subtext={`Gross Profit · ${formatINR(data.kpis.grossProfit)}`}
                  tone={data.kpis.netProfit >= 0 ? 'positive' : 'danger'}
                />
                <MetricCard
                  label="Cash & Bank Liquidity"
                  value={formatINR(data.kpis.cashFlowBalance)}
                  subtext={`Expenses · ${formatINR(data.kpis.totalExpenses)}`}
                />
              </div>

              {/* Secondary Operational KPI Row */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <MetricCard
                  label="Inventory Valuation (FIFO/FEFO)"
                  value={formatINR(data.kpis.inventoryValue)}
                  subtext={`${data.kpis.totalProducts} active SKUs across segments`}
                />
                <MetricCard
                  label="Accounts Receivable"
                  value={formatINR(data.kpis.receivables)}
                  subtext="Pending customer collections"
                  tone={data.kpis.receivables > 0 ? 'warning' : 'neutral'}
                />
                <MetricCard
                  label="Accounts Payable"
                  value={formatINR(data.kpis.payables)}
                  subtext="Pending supplier bills"
                />
                <MetricCard
                  label="Connected Trade & Deliveries"
                  value={`${data.connectedStats?.incomingPendingCount ?? 0} docs · ${data.deliveryStats?.pendingDeliveries ?? 0} out`}
                  subtext={`Net GST Liability · ${formatINR(data.kpis.netGstPayable)}`}
                  tone={(data.connectedStats?.incomingPendingCount ?? 0) > 0 ? 'warning' : 'positive'}
                />
              </div>
            </>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <MetricCard
                label="Active Catalog SKUs"
                value={String(data.kpis.totalProducts)}
                subtext="Available for billing and order creation"
                tone="primary"
              />
              <MetricCard
                label="Incoming Connected Documents"
                value={String(data.connectedStats?.incomingPendingCount ?? 0)}
                subtext="Awaiting confirmation in Connected Trade"
              />
              <MetricCard
                label="Active Deliveries"
                value={String(data.deliveryStats?.pendingDeliveries ?? 0)}
                subtext="Track status in Deliveries module"
              />
            </div>
          )}

          {/* Charts & Branch Performance */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            {data.segmentStockDistribution.length > 0 && (
              <div className="rounded-xl border border-slate-200/80 bg-white p-5 xl:col-span-2">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Segment Stock Valuation
                    </h2>
                    <p className="text-xs text-slate-500">
                      Inventory selling value across active business segments
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('inventory')}
                    className="text-xs font-medium text-[#0D59D9] hover:underline"
                  >
                    View Catalog
                  </button>
                </div>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.segmentStockDistribution}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="segment" tick={{ fontSize: 12, fill: '#475569' }} />
                      <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                      <Tooltip
                        formatter={(v) => formatINR(Number(v))}
                        contentStyle={{ borderRadius: 10, borderColor: '#cbd5e1', fontSize: 12 }}
                      />
                      <Bar dataKey="value" fill="#0D9488" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {canSeeFinance && (
              <div className="rounded-xl border border-slate-200/80 bg-white p-5">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Branch Performance
                </h2>
                <p className="mb-4 text-xs text-slate-500">Sales &amp; procurement by location</p>
                <div className="space-y-3">
                  {data.branchPerformance.map((b) => (
                    <div
                      key={b.branchId}
                      className="rounded-lg border border-slate-200/70 bg-slate-50/70 p-3"
                    >
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-900">
                        <span>{b.name}</span>
                        <span className="font-mono text-slate-500">{b.code}</span>
                      </div>
                      <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
                        <span>Sales ({b.salesCount} bills)</span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {formatINR(b.salesTotal)}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between text-xs text-slate-600">
                        <span>Purchases</span>
                        <span className="font-mono tabular-nums">{formatINR(b.purchaseTotal)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Low Stock, Expiry Alerts & Recent Transactions */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            {hasPermission('inventory:read') && (
              <div className="rounded-xl border border-slate-200/80 bg-white p-5">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Inventory Alerts (Low Stock &amp; Expiry)
                </h2>
                <div className="mt-3 space-y-2 text-xs">
                  {data.lowStockProducts.length === 0 && data.expiringBatches.length === 0 ? (
                    <p className="py-4 text-center text-slate-500">All stock levels and batches are healthy.</p>
                  ) : (
                    <>
                      {data.lowStockProducts.map((p) => (
                        <div key={p._id} className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2">
                          <div>
                            <div className="font-semibold text-slate-900">{p.name}</div>
                            <div className="font-mono text-[11px] text-slate-500">{p.sku} · Alert below {p.minStockAlert} {p.unit}</div>
                          </div>
                          <span className="font-mono font-bold text-amber-800">{p.totalStockQty} {p.unit}</span>
                        </div>
                      ))}
                      {data.expiringBatches.map((b) => (
                        <div key={b._id} className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50/60 px-3 py-2">
                          <div>
                            <div className="font-semibold text-slate-900">{b.productName}</div>
                            <div className="text-[11px] text-red-700">Batch {b.batchNumber} · Exp {new Date(b.expiryDate).toLocaleDateString('en-IN')}</div>
                          </div>
                          <span className="font-mono font-bold text-red-700">{b.availableQty}</span>
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </div>
            )}

            {canSeeFinance && (
              <div className="rounded-xl border border-slate-200/80 bg-white p-5">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Recent Transactions
                </h2>
                <div className="mt-3 space-y-2 text-xs">
                  {data.recentTransactions.length === 0 ? (
                    <p className="py-4 text-center text-slate-500">No posted transactions yet.</p>
                  ) : (
                    data.recentTransactions.map((t) => (
                      <div key={t._id} className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2">
                        <div>
                          <div className="font-semibold text-slate-900">
                            <span className="font-mono text-[#0D59D9]">{t.number}</span> · {t.party}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {t.type} · {new Date(t.date).toLocaleDateString('en-IN')} · {t.status}
                          </div>
                        </div>
                        <span className="font-mono font-bold text-slate-900 tabular-nums">
                          {formatINR(t.amount)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      ) : null}
    </PageFrame>
  );
}
