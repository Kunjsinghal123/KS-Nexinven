import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeftRight,
  Bell,
  BookOpen,
  Briefcase,
  Building2,
  Calculator,
  Contact,
  FileCheck2,
  LayoutDashboard,
  LogOut,
  Network,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  ShoppingCart,
  Truck,
  UploadCloud,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import { ModalDialog } from './ui/MotionPrimitives';
import { formatINR } from '../../shared/decimal';
import { PermissionKey, ROLE_METADATA } from '../../shared/constants';

export type NavSection =
  | 'dashboard'
  | 'pos'
  | 'inventory'
  | 'purchases'
  | 'ecosystem'
  | 'deliveries'
  | 'professional'
  | 'finance'
  | 'gst_tally'
  | 'contacts'
  | 'licenses'
  | 'migration'
  | 'settings';

interface SearchResults {
  products: Array<{ _id: string; name: string; sku: string; sellingPrice: number }>;
  customers: Array<{ _id: string; name: string; phone: string }>;
  suppliers: Array<{ _id: string; name: string; gstin: string }>;
  sales: Array<{ _id: string; invoiceNumber: string; customerName: string; grandTotal: number }>;
}

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
  requiredAny?: PermissionKey[];
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, color: '#60A5FA', requiredAny: ['dashboard:view'] },
  { id: 'pos', label: 'POS & Billing', icon: ShoppingCart, color: '#34D399', requiredAny: ['pos:sell', 'sales:orders'] },
  { id: 'inventory', label: 'Inventory & Stock', icon: Package, color: '#FBBF24', requiredAny: ['inventory:read'] },
  { id: 'purchases', label: 'Purchases & Returns', icon: ArrowLeftRight, color: '#F472B6', requiredAny: ['inventory:write', 'finance:write'] },
  { id: 'ecosystem', label: 'Connected Trade', icon: Network, color: '#2DD4BF', requiredAny: ['ecosystem:read', 'ecosystem:write'] },
  { id: 'deliveries', label: 'Deliveries', icon: Truck, color: '#38BDF8', requiredAny: ['deliveries:read', 'deliveries:write', 'deliveries:assigned'] },
  { id: 'professional', label: 'Clients & Practice', icon: Briefcase, color: '#C084FC', requiredAny: ['professional:clients', 'professional:cases', 'professional:compliance'] },
  { id: 'finance', label: 'Finance & Ledgers', icon: Calculator, color: '#A78BFA', requiredAny: ['finance:read'] },
  { id: 'gst_tally', label: 'Tax & Compliance', icon: BookOpen, color: '#22D3EE', requiredAny: ['gst:read'] },
  { id: 'contacts', label: 'Contact Book', icon: Contact, color: '#FB923C', requiredAny: ['contacts:read'] },
  { id: 'licenses', label: 'Licenses & Vault', icon: FileCheck2, color: '#A3E635', requiredAny: ['licenses:read'] },
  { id: 'migration', label: 'Data Migration', icon: UploadCloud, color: '#F87171', requiredAny: ['migration:run'] },
  { id: 'settings', label: 'Admin & Payments', icon: Settings, color: '#CBD5E1', requiredAny: ['admin:users', 'admin:settings', 'payments:configure', 'admin:backup'] },
];

const SIDEBAR_KEY = 'nexinven.sidebarOpen';
const LOGO_SRC = '/assets/aistudio/image_c5ff2639.png';
const LOGO_HEIGHT_OPEN = 88;
const LOGO_SIZE_COLLAPSED = 56;
const EASE = [0.22, 1, 0.36, 1] as const;
const SIDEBAR_RAINBOW = 'linear-gradient(90deg, #60A5FA, #2DD4BF 40%, #F472B6 70%, #FBBF24)';
const HEADER_RAINBOW = 'linear-gradient(90deg, #0D59D9, #0D9488 45%, #DB2777 75%, #D97706)';

function DoubleLine({ background, className = '' }: { background: string; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <div aria-hidden className={`space-y-[2px] ${className}`}>
      {[0.15, 0.3].map((delay) => (
        <motion.span
          key={delay}
          className="block h-[2px] origin-left rounded-full"
          style={{ background }}
          initial={reduce ? false : { scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 0.9, delay, ease: EASE }}
        />
      ))}
    </div>
  );
}

/**
 * Removes the white square background of the logo PNG at runtime.
 * Flood-fills from the image edges, so only the OUTER white is made transparent
 * (white parts inside the logo itself stay). Falls back to the original image on error.
 */
function useTransparentLogo(src: string) {
  // mode: 'normal' = show as is, 'white' = dark logo turned into white silhouette,
  // 'invert' = fallback when background could not be removed (invert + screen blend hides the white bg)
  const [state, setState] = useState<{ url: string; mode: 'normal' | 'white' | 'invert' }>({
    url: src,
    mode: 'invert',
  });

  useEffect(() => {
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, w, h);
        const px = data.data;
        const THRESHOLD = 228;
        const isBg = (i: number) =>
          px[i + 3] < 10 || (px[i] >= THRESHOLD && px[i + 1] >= THRESHOLD && px[i + 2] >= THRESHOLD);

        const visited = new Uint8Array(w * h);
        const stack: number[] = [];
        const push = (x: number, y: number) => {
          if (x < 0 || y < 0 || x >= w || y >= h) return;
          const p = y * w + x;
          if (visited[p] || !isBg(p * 4)) return;
          visited[p] = 1;
          stack.push(p);
        };
        for (let x = 0; x < w; x++) {
          push(x, 0);
          push(x, h - 1);
        }
        for (let y = 0; y < h; y++) {
          push(0, y);
          push(w - 1, y);
        }
        while (stack.length) {
          const p = stack.pop() as number;
          px[p * 4 + 3] = 0;
          const x = p % w;
          const y = (p - x) / w;
          push(x + 1, y);
          push(x - 1, y);
          push(x, y + 1);
          push(x, y - 1);
        }
        ctx.putImageData(data, 0, 0);

        // measure how bright the remaining (visible) logo pixels are
        let lum = 0;
        let count = 0;
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] > 128) {
            lum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
            count++;
          }
        }
        const tooFew = count < w * h * 0.01; // almost everything got removed
        const avgLum = count ? lum / count : 0;

        // crop away the empty transparent padding around the logo (this was causing the big gap)
        let outUrl = canvas.toDataURL('image/png');
        if (!tooFew) {
          let minX = w;
          let minY = h;
          let maxX = -1;
          let maxY = -1;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              if (px[(y * w + x) * 4 + 3] > 10) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
            }
          }
          if (maxX >= minX && maxY >= minY) {
            const cw = maxX - minX + 1;
            const ch = maxY - minY + 1;
            const out = document.createElement('canvas');
            out.width = cw;
            out.height = ch;
            out.getContext('2d')?.drawImage(canvas, minX, minY, cw, ch, 0, 0, cw, ch);
            outUrl = out.toDataURL('image/png');
          }
        }

        if (!cancelled) {
          setState(
            tooFew
              ? { url: src, mode: 'invert' }
              : { url: outUrl, mode: avgLum < 140 ? 'white' : 'normal' },
          );
        }
      } catch {
        if (!cancelled) setState({ url: src, mode: 'invert' });
      }
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);

  return state;
}

function BrandLogo({ open }: { open: boolean }) {
  const { url, mode } = useTransparentLogo(LOGO_SRC);
  const modeClass =
    mode === 'white'
      ? 'brightness-0 invert'
      : mode === 'invert'
        ? 'invert mix-blend-screen'
        : 'drop-shadow-[0_1px_6px_rgba(255,255,255,0.25)]';
  return (
    <div className={`flex items-center justify-center ${open ? 'w-full' : ''}`}>
      <img
        src={url}
        alt="NEXINVEN"
        draggable={false}
        style={
          open
            ? { height: LOGO_HEIGHT_OPEN, maxWidth: '100%' }
            : { height: LOGO_SIZE_COLLAPSED, width: LOGO_SIZE_COLLAPSED }
        }
        className={`object-contain ${modeClass}`}
      />
    </div>
  );
}

export function ShellLayout({
  activeTab,
  onSelectTab,
  children,
}: {
  activeTab: NavSection;
  onSelectTab: (tab: NavSection) => void;
  children: React.ReactNode;
}) {
  const { user, company, branches, activeBranchId, switchBranch, logout, liveBanner, hasPermission } = useAuth();
  const reduce = useReducedMotion();
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) !== 'false';
    } catch {
      return true;
    }
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResults | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<
    Array<{ _id: string; title: string; message: string; severity: string; isRead: boolean; linkModule?: string }>
  >([]);

  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (!item.requiredAny || item.requiredAny.length === 0) return true;
    return item.requiredAny.some((p) => hasPermission(p));
  });

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, String(sidebarOpen));
    } catch {}
  }, [sidebarOpen]);

  const loadNotifications = async () => {
    try {
      const res = await apiRequest<{ notifications: typeof notifications }>('/api/admin/system/overview');
      setNotifications(res.notifications || []);
    } catch {}
  };

  useEffect(() => {
    loadNotifications();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key === '1') {
        e.preventDefault();
        onSelectTab('dashboard');
      } else if ((e.ctrlKey || e.metaKey) && e.key === '2' && hasPermission('pos:sell')) {
        e.preventDefault();
        onSelectTab('pos');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onSelectTab, hasPermission]);

  useEffect(() => {
    if (!searchOpen) return;
    const t = setTimeout(async () => {
      if (!searchQuery.trim()) {
        setSearchResults(null);
        return;
      }
      try {
        const res = await apiRequest<SearchResults>(`/api/admin/search?q=${encodeURIComponent(searchQuery)}`);
        setSearchResults(res);
      } catch {}
    }, 180);
    return () => clearTimeout(t);
  }, [searchQuery, searchOpen]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const markAllRead = async () => {
    await apiRequest('/api/admin/system/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  };

  const ToggleIcon = sidebarOpen ? PanelLeftClose : PanelLeftOpen;
  const activeItem = NAV_ITEMS.find((i) => i.id === activeTab);
  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!notifOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!notifRef.current?.contains(e.target as Node)) setNotifOpen(false);
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onEscape);
    };
  }, [notifOpen]);

  const assignedRoles = user?.roles && user.roles.length > 0 ? user.roles : user?.role ? [user.role] : [];
  const roleLabel = assignedRoles
    .map((r) => ROLE_METADATA[r]?.label || r.replace(/_/g, ' '))
    .join(' · ');

  return (
    <div className="flex min-h-screen bg-[#F4F7FC] text-slate-900">
      <motion.aside
        initial={false}
        animate={{ width: sidebarOpen ? 256 : 80 }}
        transition={{ duration: reduce ? 0 : 0.3, ease: EASE }}
        className="sticky top-0 flex h-screen shrink-0 flex-col overflow-y-auto overflow-x-hidden bg-gradient-to-b from-[#051F55] via-[#07368A] to-[#0A4BB8] text-white [scrollbar-color:rgba(255,255,255,0.3)_transparent] [scrollbar-width:thin]"
      >
        <div className={`flex shrink-0 flex-col gap-3 pb-4 pt-6 ${sidebarOpen ? 'px-4' : 'items-center px-2'}`}>
          <BrandLogo open={sidebarOpen} />
          {sidebarOpen && (
            <div className="px-1 text-center">
              <div className="break-words text-base font-bold leading-tight text-white">
                {company?.name || 'NEXINVEN Workspace'}
              </div>
              {company && (company.businessCategories?.length || company.businessCategory) && (
                <div
                  title={(company.businessCategories && company.businessCategories.length > 0
                    ? company.businessCategories
                    : [company.businessCategory || '']
                  ).filter(Boolean).join(', ')}
                  className="mt-1.5 break-words text-xs leading-relaxed text-blue-100/90"
                >
                  {(company.businessCategories && company.businessCategories.length > 0
                    ? company.businessCategories
                    : [company.businessCategory || '']
                  ).filter(Boolean).join(' · ')}
                </div>
              )}
            </div>
          )}
        </div>
        <DoubleLine background={SIDEBAR_RAINBOW} className="mx-3 shrink-0" />

        <nav className="flex-1 space-y-1 px-3 pb-6 pt-4">
          {visibleNavItems.map((item, index) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <motion.button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                title={sidebarOpen ? undefined : item.label}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                initial={reduce ? false : { opacity: 0, x: -24 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.35, delay: index * 0.03, ease: EASE }}
                className={`group relative flex h-10 w-full items-center gap-3 rounded-xl text-left text-sm whitespace-nowrap ${
                  sidebarOpen ? 'pl-3 pr-3' : 'justify-center'
                } ${active ? 'font-semibold text-white' : 'font-medium text-blue-100/85 hover:bg-white/10 hover:text-white'}`}
              >
                {active && (
                  <motion.span
                    aria-hidden
                    layoutId="nav-active"
                    className="absolute inset-0 rounded-xl border"
                    style={{
                      background: `linear-gradient(90deg, ${item.color}73, ${item.color}14)`,
                      borderColor: `${item.color}80`,
                      boxShadow: `0 6px 18px -6px ${item.color}99`,
                    }}
                    transition={{ duration: reduce ? 0 : 0.35, ease: EASE }}
                  />
                )}
                <span
                  aria-hidden
                  className={`absolute left-0 w-1 rounded-full transition-all duration-300 ${
                    active ? 'inset-y-2' : 'inset-y-4 group-hover:inset-y-2'
                  }`}
                  style={{ backgroundColor: item.color }}
                />
                <span
                  className="relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-transform duration-200 group-hover:scale-110"
                  style={{
                    backgroundColor: active ? item.color : `${item.color}24`,
                    color: active ? '#051F55' : item.color,
                  }}
                >
                  <Icon className="h-4 w-4" />
                </span>
                {sidebarOpen && <span className="relative truncate text-[13px]">{item.label}</span>}
              </motion.button>
            );
          })}
        </nav>
      </motion.aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-6 bg-white px-6">
          <DoubleLine background={HEADER_RAINBOW} className="pointer-events-none absolute inset-x-0 bottom-0" />
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              title={`${sidebarOpen ? 'Close' : 'Open'} sidebar (Ctrl+B)`}
              aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
              aria-expanded={sidebarOpen}
              className="shrink-0 rounded-lg border border-violet-200 bg-violet-50 p-2 text-violet-700 transition-colors hover:bg-violet-100"
            >
              <ToggleIcon className="h-4 w-4" />
            </button>

            <div className="hidden shrink-0 items-center gap-2 whitespace-nowrap md:flex">
              <span aria-hidden className="h-5 w-1 rounded-full" style={{ backgroundColor: activeItem?.color }} />
              <span className="font-display text-[15px] font-bold">{activeItem?.label}</span>
            </div>

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex w-full max-w-md items-center justify-between rounded-lg border border-blue-200 bg-gradient-to-r from-blue-50 via-teal-50 to-pink-50 px-3.5 py-2 text-xs text-slate-600 transition-colors hover:border-teal-300"
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="h-4 w-4 shrink-0 text-[#0D59D9]" />
                <span className="truncate">Search invoices, SKUs, parties...</span>
              </span>
              <kbd className="ml-2 shrink-0 rounded border border-violet-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-violet-700">
                Ctrl+K
              </kbd>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {liveBanner && (
              <div className="hidden items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 xl:flex">
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {liveBanner}
              </div>
            )}

            {branches.length > 0 && (
              <div className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5">
                <Building2 className="h-3.5 w-3.5 text-emerald-700" />
                <select
                  value={activeBranchId}
                  onChange={(e) => switchBranch(e.target.value)}
                  className="bg-transparent text-xs font-medium text-slate-700 outline-none"
                  aria-label="Active Branch"
                >
                  {branches.map((b) => (
                    <option key={b._id} value={b._id}>
                      {b.code} · {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  loadNotifications();
                }}
                className="relative rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-700 transition-colors hover:bg-amber-100"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 font-mono text-[10px] font-bold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
                  <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-semibold text-slate-900">Alerts &amp; Reminders</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="text-[11px] font-medium text-[#0D59D9] hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-64 space-y-2 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <p className="py-4 text-center text-xs text-slate-500">No active alerts</p>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n._id}
                          className={`rounded-lg p-2.5 text-xs ${
                            n.isRead ? 'bg-slate-50 text-slate-600' : 'bg-blue-50/70 text-slate-900'
                          }`}
                        >
                          <div className="font-semibold">{n.title}</div>
                          <div className="mt-0.5 text-[11px] text-slate-600">{n.message}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2.5 border-l border-slate-200 pl-3">
              <div className="text-right">
                <div className="whitespace-nowrap text-xs font-semibold text-slate-900">{user?.name}</div>
                <div className="whitespace-nowrap text-[11px] text-slate-500">{roleLabel}</div>
              </div>
              <button
                type="button"
                onClick={logout}
                title="Sign out"
                className="rounded-lg border border-pink-200 bg-pink-50 p-2 text-pink-700 transition-colors hover:bg-red-50 hover:text-red-600"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 p-6">{children}</main>
      </div>

      <ModalDialog
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        title="Global Workspace Search"
        subtitle="Search products, barcodes, invoices, customers, and suppliers"
      >
        <input
          autoFocus
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Type SKU, invoice number, customer name, or GSTIN..."
          className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#0D59D9]"
        />
        {searchResults && (
          <div className="mt-4 space-y-4 text-xs">
            {searchResults.products.length > 0 && (
              <div>
                <div className="mb-1.5 font-semibold text-slate-500">Products</div>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {searchResults.products.map((p) => (
                    <button
                      key={p._id}
                      type="button"
                      onClick={() => {
                        onSelectTab('inventory');
                        setSearchOpen(false);
                      }}
                      className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-slate-50"
                    >
                      <span className="font-medium text-slate-900">
                        {p.name} · <span className="font-mono text-slate-500">{p.sku}</span>
                      </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(p.sellingPrice)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {searchResults.sales.length > 0 && (
              <div>
                <div className="mb-1.5 font-semibold text-slate-500">Sales &amp; Invoices</div>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {searchResults.sales.map((s) => (
                    <button
                      key={s._id}
                      type="button"
                      onClick={() => {
                        onSelectTab('pos');
                        setSearchOpen(false);
                      }}
                      className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-slate-50"
                    >
                      <span className="font-medium text-slate-900">
                        <span className="font-mono">{s.invoiceNumber}</span> · {s.customerName}
                      </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatINR(s.grandTotal)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(searchResults.customers.length > 0 || searchResults.suppliers.length > 0) && (
              <div>
                <div className="mb-1.5 font-semibold text-slate-500">Parties</div>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {searchResults.customers.map((c) => (
                    <button
                      key={c._id}
                      type="button"
                      onClick={() => {
                        onSelectTab('contacts');
                        setSearchOpen(false);
                      }}
                      className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-slate-50"
                    >
                      <span>{c.name} (Customer)</span>
                      <span className="font-mono text-slate-500">{c.phone}</span>
                    </button>
                  ))}
                  {searchResults.suppliers.map((s) => (
                    <button
                      key={s._id}
                      type="button"
                      onClick={() => {
                        onSelectTab('purchases');
                        setSearchOpen(false);
                      }}
                      className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-slate-50"
                    >
                      <span>{s.name} (Supplier)</span>
                      <span className="font-mono text-slate-500">{s.gstin}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </ModalDialog>
    </div>
  );
}