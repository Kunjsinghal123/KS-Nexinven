import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Briefcase,
  Building2,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  Store,
  User,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../lib/api';
import {
  AccountCategory,
  BUSINESS_CATEGORIES,
  BUSINESS_ONBOARDING_ROLES,
  INDIAN_STATES,
  PROFESSIONAL_ONBOARDING_ROLES,
  ROLE_METADATA,
  UserRoleName,
} from '../../shared/constants';
import { ModalDialog } from './ui/MotionPrimitives';

type AuthMode = 'LOGIN' | 'REGISTER';

type Entry = { dr: string; cr: string; note: string; amt: number };

const ENTRIES: Entry[] = [
  { dr: 'Cash A/c', cr: 'Sales A/c', note: 'Grocery order, GST invoice', amt: 1240 },
  { dr: 'Stock A/c', cr: 'Sundry Creditors', note: 'Wholesale purchase accepted', amt: 18600 },
  { dr: 'Bank A/c', cr: 'Sales A/c', note: 'Business UPI collection', amt: 4350 },
  { dr: 'Receivable A/c', cr: 'Fee Income', note: 'GST compliance retainer', amt: 7500 },
  { dr: 'Input GST A/c', cr: 'Sundry Creditors', note: 'Apparel lot, 18% GST', amt: 2916 },
  { dr: 'Cash A/c', cr: 'Sales A/c', note: 'Counter bill POS', amt: 864 },
];

const VISIBLE = 3;
const BASE_TOTAL = 312450;
const fmt = (n: number) => n.toLocaleString('en-IN');

const ROW_COLORS = ['#0D59D9', '#0D9488', '#D97706', '#DB2777', '#7C3AED', '#0891B2'];
const EASE = [0.22, 1, 0.36, 1] as const;

const FEATURES = {
  accounts: { line: '#0D59D9', text: '#0A47AD' },
  stock: { line: '#0D9488', text: '#0F766E' },
  gst: { line: '#D97706', text: '#B45309' },
  billing: { line: '#DB2777', text: '#BE185D' },
};

const RAINBOW = 'linear-gradient(90deg, #0D59D9, #0D9488 45%, #DB2777 78%, #D97706)';

function BrandHeader() {
  const reduce = useReducedMotion();

  const mark = (key: keyof typeof FEATURES, label: string, delay: number) => (
    <motion.span
      className="box-decoration-clone px-0.5 font-semibold"
      style={{
        color: FEATURES[key].text,
        backgroundImage: `linear-gradient(transparent 60%, ${FEATURES[key].line}33 60%)`,
        backgroundRepeat: 'no-repeat',
      }}
      initial={reduce ? false : { backgroundSize: '0% 100%' }}
      animate={{ backgroundSize: '100% 100%' }}
      transition={{ duration: 0.6, delay, ease: EASE }}
    >
      {label}
    </motion.span>
  );

  const doubleLine = (delay: number) => (
    <motion.span
      aria-hidden
      className="block h-[3px] origin-left rounded-full"
      style={{ background: RAINBOW }}
      initial={reduce ? false : { scaleX: 0 }}
      animate={{ scaleX: 1 }}
      transition={{ duration: 0.9, delay, ease: EASE }}
    />
  );

  return (
    <header>
      <h2 className="max-w-[520px] font-display text-[34px] xl:text-[38px] font-extrabold leading-[1.15] tracking-tight">
        <span className="block text-[#0B2A63]">
          One Connected Platform for
        </span>
        <span className="block bg-clip-text pb-1 text-transparent" style={{ backgroundImage: RAINBOW }}>
          Business, Finance &amp; Professional Management.
        </span>
      </h2>

      <div aria-hidden className="mt-3 w-40 space-y-[3px]">
        {doubleLine(0.2)}
        {doubleLine(0.35)}
      </div>

      <p className="mt-5 max-w-[500px] text-[15.5px] leading-[1.9] text-slate-600">
        {mark('accounts', 'Business ledgers', 0.5)}, {mark('stock', 'connected inventory', 0.7)},{' '}
        {mark('gst', 'Tax & Compliance', 0.9)} and {mark('billing', 'professional practice workflows', 1.1)} — unified in one verified ecosystem.
      </p>
    </header>
  );
}

function LedgerSheet() {
  const reduce = useReducedMotion();
  const [tick, setTick] = useState(VISIBLE);

  useEffect(() => {
    if (reduce) return;
    const id = window.setInterval(() => setTick((t) => t + 1), 2800);
    return () => window.clearInterval(id);
  }, [reduce]);

  const rows = useMemo(
    () =>
      Array.from({ length: VISIBLE }, (_, i) => {
        const idx = tick - VISIBLE + i;
        return { key: idx, ...ENTRIES[idx % ENTRIES.length] };
      }),
    [tick],
  );

  const total = useMemo(() => {
    let sum = BASE_TOTAL;
    for (let i = 0; i < tick; i++) sum += ENTRIES[i % ENTRIES.length].amt;
    return sum;
  }, [tick]);

  const cols = 'grid grid-cols-[1fr_100px_116px]';
  const amt = 'text-right tabular-nums text-[13.5px] font-medium';

  const rule = (color: string, delay: number) => (
    <motion.span
      aria-hidden
      className="absolute inset-x-0 bottom-0 h-[1.5px] origin-left"
      style={{ background: `linear-gradient(90deg, ${color}, ${color}66 60%, ${color}14)` }}
      initial={reduce ? false : { scaleX: 0 }}
      animate={{ scaleX: 1 }}
      transition={{ duration: 0.8, delay, ease: EASE }}
    />
  );

  return (
    <div role="img" aria-label="Sample double-entry business ledger where debit and credit totals stay balanced">
      <div className={`${cols} h-9 items-center border-b-2 border-[#0D9488]/40 text-[12.5px] font-semibold text-slate-500`}>
        <div className="pl-3">Particulars</div>
        <div className="text-right">Dr ₹</div>
        <div className="pr-3 text-right">Cr ₹</div>
      </div>

      <div className="relative overflow-hidden" style={{ height: VISIBLE * 96 }}>
        <AnimatePresence initial={false} mode="popLayout">
          {rows.map((r) => {
            const color = ROW_COLORS[r.key % ROW_COLORS.length];
            return (
              <motion.div
                key={r.key}
                layout={!reduce}
                initial={reduce ? false : { opacity: 0, y: 28 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0, y: -28 }}
                transition={{ duration: 0.5, ease: EASE }}
                className="relative h-[96px]"
              >
                <motion.span
                  aria-hidden
                  className="absolute inset-0"
                  style={{ background: `linear-gradient(90deg, ${color}1F, ${color}05 70%, transparent)` }}
                  initial={reduce ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.8, delay: 0.2 }}
                />
                <motion.span
                  aria-hidden
                  className="absolute left-0 top-1 bottom-1 w-1 origin-top rounded-full"
                  style={{ backgroundColor: color }}
                  initial={reduce ? false : { scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.45, delay: 0.15, ease: EASE }}
                />

                <div className={`relative ${cols} h-[34px] items-center text-[14px] text-slate-900`}>
                  <div className="pl-3 font-semibold">{r.dr}</div>
                  <div className={amt} style={{ color }}>{fmt(r.amt)}</div>
                  <div />
                  {rule(color, 0.2)}
                </div>
                <div className={`relative ${cols} h-[34px] items-center text-[14px]`}>
                  <div className="pl-10 text-slate-600">To {r.cr}</div>
                  <div />
                  <div className={`${amt} pr-3`} style={{ color }}>{fmt(r.amt)}</div>
                  {rule(color, 0.35)}
                </div>
                <div className={`relative ${cols} h-[28px] items-center text-[12px] italic text-slate-400`}>
                  <div className="truncate pl-10">({r.note})</div>
                  <div />
                  <div />
                  {rule(color, 0.5)}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      <div className={`relative ${cols} h-12 items-center rounded-b-lg bg-[#0D9488]/[0.08] text-[14px] font-semibold text-slate-900`}>
        <motion.span
          aria-hidden
          className="absolute inset-x-0 top-0 h-[3px]"
          style={{
            backgroundImage: `linear-gradient(90deg, ${[...ROW_COLORS, ROW_COLORS[0]].join(', ')})`,
            backgroundSize: '200% 100%',
          }}
          animate={reduce ? undefined : { backgroundPositionX: ['0%', '200%'] }}
          transition={{ duration: 6, repeat: Infinity, ease: 'linear' }}
        />
        <div className="flex items-center pl-3">
          <span>Total</span>
          <motion.span
            key={total}
            initial={reduce ? false : { opacity: 0, scale: 1.5, rotate: -10 }}
            animate={{ opacity: 1, scale: 1, rotate: -4 }}
            transition={{ duration: 0.28, ease: 'easeOut', delay: 0.35 }}
            className="ml-3 inline-block rounded-[3px] border-2 border-[#0F766E] px-1.5 py-px text-[10.5px] font-bold tracking-[0.14em] text-[#0F766E]"
          >
            BALANCED
          </motion.span>
        </div>
        <div className={amt}>{fmt(total)}</div>
        <div className={`${amt} pr-3`}>{fmt(total)}</div>
      </div>
    </div>
  );
}

export function AuthGate() {
  const { needsBootstrap, googleConfigured, login, registerBusiness } = useAuth();
  const [mode, setMode] = useState<AuthMode>(needsBootstrap ? 'REGISTER' : 'LOGIN');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Login fields
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);

  // Forgot password modal
  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetStep, setResetStep] = useState<'REQUEST' | 'CONFIRM'>('REQUEST');
  const [resetMessage, setResetMessage] = useState('');

  // Registration fields (NO UPI ID collected here!)
  const [accountCategory, setAccountCategory] = useState<AccountCategory>('BUSINESS');
  const [selectedRoles, setSelectedRoles] = useState<UserRoleName[]>(['OWNER']);
  const [showAllRoles, setShowAllRoles] = useState(false);
  const [companyName, setCompanyName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([BUSINESS_CATEGORIES[0]]);
  const [customCategoryInput, setCustomCategoryInput] = useState('');
  const [address, setAddress] = useState('');
  const [stateCode, setStateCode] = useState('27');
  const [city, setCity] = useState('');
  const [pinCode, setPinCode] = useState('');
  const [gstin, setGstin] = useState('');
  const [idDocType, setIdDocType] = useState<'PAN' | 'AADHAAR' | 'BOTH'>('PAN');
  const [pan, setPan] = useState('');
  const [aadhaar, setAadhaar] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);

  useEffect(() => {
    setMode(needsBootstrap ? 'REGISTER' : 'LOGIN');
  }, [needsBootstrap]);

  const roleOptions: UserRoleName[] = showAllRoles
    ? [...BUSINESS_ONBOARDING_ROLES, ...PROFESSIONAL_ONBOARDING_ROLES]
    : accountCategory === 'BUSINESS'
      ? BUSINESS_ONBOARDING_ROLES
      : PROFESSIONAL_ONBOARDING_ROLES;

  const toggleRole = (role: UserRoleName) => {
    setSelectedRoles((prev) => {
      if (prev.includes(role)) {
        return prev.length > 1 ? prev.filter((r) => r !== role) : prev;
      }
      return [...prev, role];
    });
  };

  const toggleCategory = (cat: string) => {
    setSelectedCategories((prev) => {
      if (prev.includes(cat)) {
        return prev.length > 1 ? prev.filter((c) => c !== cat) : prev;
      }
      return [...prev, cat];
    });
  };

  const addCustomCategory = () => {
    const clean = customCategoryInput.trim();
    if (!clean) return;
    setSelectedCategories((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setCustomCategoryInput('');
  };

  const handleCategoryChange = (next: AccountCategory) => {
    setAccountCategory(next);
    setSelectedRoles([next === 'BUSINESS' ? 'OWNER' : 'CHARTERED_ACCOUNTANT']);
    setSelectedCategories([
      next === 'BUSINESS' ? BUSINESS_CATEGORIES[0] : 'Accounting & Audit Practice',
    ]);
  };

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError('');
    setNotice('');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      await login(identifier, password, rememberMe);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleClick = async () => {
    setError('');
    setNotice('');
    try {
      const status = await apiRequest<{ configured: boolean; message: string }>('/api/auth/google/status');
      if (!status.configured) {
        setNotice(status.message);
      } else {
        setNotice(
          'Google OAuth credentials are configured on this server. Connect Google Identity Services button callback to exchange the live ID token at /api/auth/google.'
        );
      }
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (!consentAccepted) {
      setError('Please accept the identity verification consent checkbox to proceed.');
      return;
    }
    setSubmitting(true);
    try {
      const stateEntry = INDIAN_STATES.find((s) => s.code === stateCode);
      const finalCategories = selectedCategories.length > 0 ? selectedCategories : [BUSINESS_CATEGORIES[0]];
      const finalRoles = selectedRoles.length > 0 ? selectedRoles : ['OWNER' as UserRoleName];
      await registerBusiness({
        companyName,
        accountCategory,
        businessCategory: finalCategories[0],
        businessCategories: finalCategories,
        roleName: finalRoles[0],
        roleNames: finalRoles,
        gstin,
        pan: idDocType === 'AADHAAR' ? '' : pan.trim().toUpperCase(),
        aadhaar: idDocType === 'PAN' ? '' : aadhaar.replace(/\D/g, ''),
        phone,
        address,
        city,
        pinCode,
        stateCode,
        stateName: stateEntry?.name || 'Maharashtra',
        ownerName,
        email: regEmail,
        password: regPassword,
        consentAccepted,
        onboardingVersion: 2,
        seedSampleData: false,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetMessage('');
    try {
      if (resetStep === 'REQUEST') {
        const res = await apiRequest<{ message: string; devResetToken?: string }>(
          '/api/auth/forgot-password',
          {
            method: 'POST',
            body: JSON.stringify({ email: resetEmail }),
          }
        );
        setResetMessage(res.message);
        if (res.devResetToken) {
          setResetToken(res.devResetToken);
          setResetStep('CONFIRM');
        }
      } else {
        const res = await apiRequest<{ message: string }>('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ token: resetToken, newPassword }),
        });
        setResetMessage(res.message);
        setTimeout(() => {
          setForgotOpen(false);
          setResetStep('REQUEST');
        }, 1200);
      }
    } catch (err) {
      setResetMessage((err as Error).message);
    }
  };

  return (
    <div className="flex min-h-screen bg-[#F4F7FC]">
      {/* Left branding & live balanced ledger column */}
      <div className="hidden w-[520px] shrink-0 flex-col px-12 py-10 text-slate-900 lg:flex xl:w-[590px]">
        {/* Logo pinned to the top-left of the column */}
        <div className="inline-flex w-fit items-center rounded-2xl border border-slate-200 bg-[#f7f7f7] px-5 py-3 shadow-xs">
          <img
            src="/assets/aistudio/image_c5ff2639.png"
            alt="NEXINVEN — Learn more via nexinven.com"
            className="h-24 w-auto max-w-[320px] object-contain"
          />
        </div>

        {/* Headline + ledger centred in the remaining space */}
        <div className="flex flex-1 flex-col justify-center gap-8 pt-8">
          <BrandHeader />
          <LedgerSheet />
        </div>
      </div>

      {/* Right login / create account column */}
      <div className="flex flex-1 items-center justify-center p-5 sm:p-8">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22 }}
          className={`w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7 ${
            mode === 'REGISTER' ? 'max-w-2xl' : 'max-w-md'
          }`}
        >
          {/* Mobile logo */}
          <div className="mb-4 flex justify-center lg:hidden">
            <div className="rounded-xl border border-slate-200 bg-[#f7f7f7] px-4 py-2">
              <img
                src="/assets/aistudio/image_c5ff2639.png"
                alt="NEXINVEN"
                className="h-16 w-auto object-contain"
              />
            </div>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => switchMode('LOGIN')}
              className={`rounded-lg px-3 py-2 transition-colors ${
                mode === 'LOGIN' ? 'bg-[#0D59D9] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchMode('REGISTER')}
              className={`rounded-lg px-3 py-2 transition-colors ${
                mode === 'REGISTER' ? 'bg-[#0D59D9] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create Account
            </button>
          </div>

          <div className="mb-4">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#0F766E]">
              <ShieldCheck className="h-4 w-4" />
              <span>
                {mode === 'REGISTER'
                  ? 'Verified Business & Professional Onboarding'
                  : 'NEXINVEN Secure Sign-In'}
              </span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-bold text-slate-900">
              {mode === 'REGISTER' ? 'Create Account' : 'Welcome Back'}
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              {mode === 'REGISTER'
                ? 'Choose Business or Professional, select your role, and complete PAN & Aadhaar verification next.'
                : 'Sign in using your registered Email or Mobile Number.'}
            </p>
          </div>

          {error && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          {notice && (
            <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
              {notice}
            </div>
          )}

          {mode === 'REGISTER' ? (
            <form onSubmit={handleRegister} className="space-y-3.5 text-xs">
              {/* Account Category Toggle */}
              <div>
                <label className="mb-1.5 block font-semibold text-slate-700">
                  Account Category <span className="text-red-500">*</span>
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleCategoryChange('BUSINESS')}
                    className={`flex items-center gap-2 rounded-xl border p-2.5 text-left transition ${
                      accountCategory === 'BUSINESS'
                        ? 'border-[#0D59D9] bg-blue-50 text-[#0D59D9]'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Store className="h-4 w-4 shrink-0" />
                    <div>
                      <div className="font-semibold">Business Account</div>
                      <div className="text-[11px] opacity-80">Owner, Manager, Staff, Sales, Delivery</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCategoryChange('PROFESSIONAL')}
                    className={`flex items-center gap-2 rounded-xl border p-2.5 text-left transition ${
                      accountCategory === 'PROFESSIONAL'
                        ? 'border-[#0F766E] bg-teal-50 text-[#0F766E]'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Briefcase className="h-4 w-4 shrink-0" />
                    <div>
                      <div className="font-semibold">Professional Account</div>
                      <div className="text-[11px] opacity-80">CA, Tax, Advocate, CS, Compliance, Legal</div>
                    </div>
                  </button>
                </div>
              </div>

              {/* Multi-Select Roles / Subcategories */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-medium text-slate-700">
                    Roles / Subcategories <span className="text-red-500">*</span>{' '}
                    <span className="font-normal text-slate-500">({selectedRoles.length} selected — choose as many as needed)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowAllRoles((v) => !v)}
                    className="text-[11px] font-semibold text-[#0D59D9] hover:underline"
                  >
                    {showAllRoles ? 'Show category roles only' : 'Show all business & professional roles'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {roleOptions.map((r) => {
                    const active = selectedRoles.includes(r);
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() => toggleRole(r)}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                          active
                            ? 'border-[#0D59D9] bg-blue-50 text-[#0D59D9]'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {active ? '✓ ' : ''}
                        {ROLE_METADATA[r].label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Multi-Select Business Categories / Practice Areas */}
              <div className="space-y-2">
                <label className="block font-medium text-slate-700">
                  {accountCategory === 'BUSINESS' ? 'Business Categories' : 'Practice Areas'}{' '}
                  <span className="text-red-500">*</span>{' '}
                  <span className="font-normal text-slate-500">
                    ({selectedCategories.length} selected — e.g. Grocery, Manufacturing, Wholesale)
                  </span>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {Array.from(new Set([...BUSINESS_CATEGORIES, ...selectedCategories])).map((c) => {
                    const active = selectedCategories.includes(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => toggleCategory(c)}
                        className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                          active
                            ? 'border-[#0F766E] bg-teal-50 text-[#0F766E]'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {active ? '✓ ' : ''}
                        {c}
                      </button>
                    );
                  })}
                </div>
                <div className="flex gap-2">
                  <input
                    value={customCategoryInput}
                    onChange={(e) => setCustomCategoryInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addCustomCategory();
                      }
                    }}
                    placeholder="Add custom category (optional)"
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs outline-none focus:border-[#0F766E]"
                  />
                  <button
                    type="button"
                    onClick={addCustomCategory}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    + Add
                  </button>
                </div>
              </div>

              {/* Business / Owner Name */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    {accountCategory === 'BUSINESS' ? 'Business / Store Name' : 'Firm / Practice Name'}{' '}
                    <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <Store className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      required
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-xs outline-none focus:border-[#0D59D9]"
                      placeholder="Legal or Trading Name"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    Owner / Authorized Person Name <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <User className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      required
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-xs outline-none focus:border-[#0D59D9]"
                      placeholder="Full Name as on PAN"
                    />
                  </div>
                </div>
              </div>

              {/* Contact Details */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    Mobile Number <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <Phone className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-xs outline-none focus:border-[#0D59D9]"
                      placeholder="+91 98765 43210"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    Email Address <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      required
                      type="email"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-xs outline-none focus:border-[#0D59D9]"
                      placeholder="name@company.in"
                    />
                  </div>
                </div>
              </div>

              {/* Address / State / City / PIN */}
              <div>
                <label className="mb-1 block font-medium text-slate-700">Address</label>
                <div className="relative">
                  <MapPin className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-xs outline-none focus:border-[#0D59D9]"
                    placeholder="Street, Building / Shop No."
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">State</label>
                  <select
                    value={stateCode}
                    onChange={(e) => setStateCode(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs outline-none focus:border-[#0D59D9]"
                  >
                    {INDIAN_STATES.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">City</label>
                  <input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-[#0D59D9]"
                    placeholder="Mumbai"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">PIN Code</label>
                  <input
                    value={pinCode}
                    onChange={(e) => setPinCode(e.target.value)}
                    maxLength={6}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-[#0D59D9]"
                    placeholder="400001"
                  />
                </div>
              </div>

              {/* Tax & Identity Document Dropdown (PAN OR Aadhaar — either one is sufficient) */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">GSTIN (Optional)</label>
                  <input
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    maxLength={15}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs uppercase outline-none focus:border-[#0D59D9]"
                    placeholder="Optional"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    Identity Document <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={idDocType}
                    onChange={(e) => setIdDocType(e.target.value as 'PAN' | 'AADHAAR' | 'BOTH')}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-[#0D59D9]"
                  >
                    <option value="PAN">PAN Card</option>
                    <option value="AADHAAR">Aadhaar Card</option>
                    <option value="BOTH">Both (PAN &amp; Aadhaar - Optional)</option>
                  </select>
                </div>
              </div>

              <div className={`grid grid-cols-1 gap-3 ${idDocType === 'BOTH' ? 'sm:grid-cols-2' : ''}`}>
                {(idDocType === 'PAN' || idDocType === 'BOTH') && (
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">
                      PAN Number <span className="text-red-500">*</span>
                    </label>
                    <input
                      required
                      value={pan}
                      onChange={(e) => setPan(e.target.value.toUpperCase())}
                      maxLength={10}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs uppercase outline-none focus:border-[#0D59D9]"
                      placeholder="ABCDE1234F"
                    />
                  </div>
                )}
                {(idDocType === 'AADHAAR' || idDocType === 'BOTH') && (
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">
                      Aadhaar Number <span className="text-red-500">*</span>
                    </label>
                    <input
                      required
                      value={aadhaar}
                      onChange={(e) => setAadhaar(e.target.value.replace(/\D/g, '').slice(0, 12))}
                      maxLength={12}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs outline-none focus:border-[#0D59D9]"
                      placeholder="12-digit number"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Password (min 6 characters) <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    required
                    type="password"
                    minLength={6}
                    value={regPassword}
                    onChange={(e) => setRegPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-xs outline-none focus:border-[#0D59D9]"
                    placeholder="Create a strong password"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 rounded-lg border border-teal-200 bg-teal-50/60 p-3 text-[11px] text-slate-700">
                <input
                  type="checkbox"
                  checked={consentAccepted}
                  onChange={(e) => setConsentAccepted(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-[#0F766E]"
                />
                <span>
                  I consent to identity verification using my selected document (PAN or Aadhaar) before activating my NEXINVEN account. Full Aadhaar numbers are never stored — only masked digits and encrypted references are retained. You can configure your own UPI ID later inside Business Payment Settings.
                </span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0D59D9] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0947B0] disabled:opacity-60"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{submitting ? 'Creating Account...' : 'Create Account & Continue to Verification'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Email / Mobile Number
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    required
                    type="text"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm outline-none focus:border-[#0D59D9]"
                    placeholder="name@company.in or 9876543210"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Password</label>
                <div className="relative">
                  <Lock className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    required
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm outline-none focus:border-[#0D59D9]"
                    placeholder="Enter your password"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between text-xs">
                <label className="flex items-center gap-2 text-slate-600">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#0D59D9]"
                  />
                  <span>Remember Me</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setForgotOpen(true);
                    setResetMessage('');
                    setResetStep('REQUEST');
                  }}
                  className="font-semibold text-[#0D59D9] hover:underline"
                >
                  Forgot Password?
                </button>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0D59D9] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#0947B0] disabled:opacity-60"
              >
                <Building2 className="h-4 w-4" />
                <span>{submitting ? 'Signing In...' : 'Sign In'}</span>
              </button>

              <div className="relative flex items-center py-1">
                <div className="flex-1 border-t border-slate-200" />
                <span className="px-3 text-[11px] text-slate-400">or</span>
                <div className="flex-1 border-t border-slate-200" />
              </div>

              <button
                type="button"
                onClick={handleGoogleClick}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden>
                  <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.09A12 12 0 0 0 12 24Z" />
                  <path fill="#FBBC05" d="M5.28 14.29A7.18 7.18 0 0 1 4.9 12c0-.8.14-1.57.38-2.29V6.62H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.99-3.09Z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.99 3.09C6.23 6.86 8.88 4.75 12 4.75Z" />
                </svg>
                <span>Continue with Google</span>
                {!googleConfigured && (
                  <span className="ml-1 text-[10px] font-normal text-slate-400">(Setup needed)</span>
                )}
              </button>

              <p className="text-center text-xs text-slate-500">
                New to NEXINVEN?{' '}
                <button
                  type="button"
                  onClick={() => switchMode('REGISTER')}
                  className="font-semibold text-[#0D59D9] hover:underline"
                >
                  Create Account
                </button>
              </p>
            </form>
          )}
        </motion.div>
      </div>

      {/* Forgot Password Modal */}
      <ModalDialog
        open={forgotOpen}
        onClose={() => setForgotOpen(false)}
        title="Reset Your Password"
        subtitle="Generate a time-limited one-time reset token"
      >
        <form onSubmit={handleForgotPassword} className="space-y-3 text-xs">
          {resetStep === 'REQUEST' ? (
            <div>
              <label className="mb-1 block font-medium text-slate-700">Registered Email</label>
              <input
                required
                type="email"
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                placeholder="name@company.in"
              />
            </div>
          ) : (
            <>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Reset Token</label>
                <input
                  required
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">New Password</label>
                <input
                  required
                  type="password"
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  placeholder="At least 6 characters"
                />
              </div>
            </>
          )}
          {resetMessage && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-2.5 text-blue-800">
              {resetMessage}
            </div>
          )}
          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0D59D9] py-2 font-semibold text-white hover:bg-[#0947B0]"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>{resetStep === 'REQUEST' ? 'Request Reset Token' : 'Update Password'}</span>
          </button>
        </form>
      </ModalDialog>
    </div>
  );
}