
import React, { useEffect, useRef, useState } from 'react';
import { CreditCard, Download, KeyRound, MessageSquare, RotateCcw, Upload } from 'lucide-react';
import { apiRequest, downloadProtectedFile, getAuthToken } from '../lib/api';
import { ModalDialog, PageFrame } from '../components/ui/MotionPrimitives';
import { useAuth } from '../contexts/AuthContext';
import {
  ALL_PERMISSIONS,
  ALL_USER_ROLES,
  BUSINESS_CATEGORIES,
  PERMISSION_LABELS,
  PermissionKey,
  ROLE_METADATA,
  UserRoleName,
  computeEffectivePermissions,
  getBasePermissionsForRoles,
} from '../../shared/constants';


type AdminMode =
  | 'MIGRATION'
  | 'USERS'
  | 'COMPANY'
  | 'PAYMENTS'
  | 'BACKUPS'
  | 'AUDIT';

export function MigrationAdminView({
  initialTab,
}: {
  initialTab: 'MIGRATION' | 'SETTINGS';
}) {
  const { company, branches, refreshSession } = useAuth();

  const [mode, setMode] = useState<AdminMode>(
    initialTab === 'MIGRATION' ? 'MIGRATION' : 'COMPANY'
  );

  // Migration state
  const [targetModule, setTargetModule] = useState<
    'PRODUCTS' | 'CUSTOMERS' | 'SUPPLIERS' | 'OPENING_BALANCES'
  >('PRODUCTS');

  const [preview, setPreview] = useState<{
    uploadId: string;
    filename: string;
    format: 'XLSX' | 'CSV' | 'XML' | 'JSON';
    columns: string[];
    totalRows: number;
    previewRows: Array<Record<string, unknown>>;
  } | null>(null);

  const [mapping, setMapping] = useState<Record<string, string>>({});

  const jobsRequestSequence = useRef(0);

  const [jobs, setJobs] = useState<
    Array<{
      _id: string;
      filename: string;
      format: string;
      targetModule: string;
      importedCount: number;
      skippedDuplicates: number;
      errorCount: number;
      status: string;
      totalRows: number;
      lastProcessedRow: number;
      createdAt: string;
    }>
  >([]);

  // Admin state
  const [users, setUsers] = useState<
    Array<{
      _id: string;
      name: string;
      email: string;
      roleName: UserRoleName;
      roleNames?: UserRoleName[];
      isActive: boolean;
      customPermissions?: string[];
      revokedPermissions?: string[];
      effectivePermissions?: string[];
    }>
  >([]);

  const [auditLogs, setAuditLogs] = useState<
    Array<{
      _id: string;
      userEmail: string;
      action: string;
      module: string;
      summary: string;
      createdAt: string;
    }>
  >([]);

  const [backups, setBackups] = useState<
    Array<{
      _id: string;
      filename: string;
      documentsCount: number;
      sizeBytes: number;
      checksum: string;
      status: string;
      createdAt: string;
    }>
  >([]);

  // Forms
  const [uName, setUName] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPass, setUPass] = useState('');

  const [uRoles, setURoles] = useState<UserRoleName[]>(['STAFF_MEMBER']);

  const [roleTarget, setRoleTarget] = useState<(typeof users)[number] | null>(null);
  const [roleDraft, setRoleDraft] = useState<UserRoleName[]>([]);
  const [roleSaving, setRoleSaving] = useState(false);

  const [permTarget, setPermTarget] = useState<(typeof users)[number] | null>(null);
  const [permDraft, setPermDraft] = useState<Set<PermissionKey>>(new Set());
  const [permSaving, setPermSaving] = useState(false);

  const [cName, setCName] = useState(company?.name || '');
  const [cGstin, setCGstin] = useState(company?.gstin || '');
  const [cUpi, setCUpi] = useState(company?.upiId || '');
  const [cCategories, setCCategories] = useState<string[]>(
    company?.businessCategories && company.businessCategories.length > 0
      ? company.businessCategories
      : [company?.businessCategory || 'General Retail']
  );
  const [cCustomCategory, setCCustomCategory] = useState('');

  // Independent Payment & WhatsApp Settings
  const [pUpi, setPUpi] = useState('');
  const [pBankName, setPBankName] = useState('');
  const [pBankAcc, setPBankAcc] = useState('');
  const [pBankIfsc, setPBankIfsc] = useState('');
  const [pInstructions, setPInstructions] = useState('');
  const [waEnabled, setWaEnabled] = useState(true);
  const [waConsentRequired, setWaConsentRequired] = useState(true);
  const [waCloudConfigured, setWaCloudConfigured] = useState(false);
  const [pSaving, setPSaving] = useState(false);

  const [bCode, setBCode] = useState('');
  const [bName, setBName] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    setMode(initialTab === 'MIGRATION' ? 'MIGRATION' : 'COMPANY');
  }, [initialTab]);

  const loadData = async () => {
    const requestSequence = ++jobsRequestSequence.current;

    try {
      const [jRes, sysRes] = await Promise.all([
        apiRequest<{ jobs: typeof jobs }>('/api/admin/migration/jobs').catch(
          () => ({ jobs: [] })
        ),
        apiRequest<{
          auditLogs: typeof auditLogs;
          backups: typeof backups;
        }>('/api/admin/system/overview'),
      ]);

      // Ignore an older response if a newer polling/load request has started.
      if (requestSequence === jobsRequestSequence.current) {
        setJobs(jRes.jobs || []);
      }
      setAuditLogs(sysRes.auditLogs);
      setBackups(sysRes.backups);

      const uRes = await apiRequest<{ users: typeof users }>(
        '/api/auth/users'
      ).catch(() => ({ users: [] }));

      setUsers(uRes.users);

      const payRes = await apiRequest<{
        settings: {
          upiId?: string;
          bankAccountName?: string;
          bankAccountNumber?: string;
          bankIfsc?: string;
          paymentInstructions?: string;
          whatsappEnabled?: boolean;
          whatsappConsentRequired?: boolean;
        } | null;
        whatsappCloudConfigured?: boolean;
      }>('/api/ecosystem/payment-settings').catch(() => ({ settings: null, whatsappCloudConfigured: false }));

      if (payRes.settings) {
        setPUpi(payRes.settings.upiId || '');
        setPBankName(payRes.settings.bankAccountName || '');
        setPBankAcc(payRes.settings.bankAccountNumber || '');
        setPBankIfsc(payRes.settings.bankIfsc || '');
        setPInstructions(payRes.settings.paymentInstructions || '');
        setWaEnabled(payRes.settings.whatsappEnabled !== false);
        setWaConsentRequired(payRes.settings.whatsappConsentRequired !== false);
        setWaCloudConfigured(Boolean(payRes.whatsappCloudConfigured));
      }
    } catch {
      // Ignore permission-limited tabs.
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  useEffect(() => {
    const timer = window.setInterval(async () => {
      const requestSequence = ++jobsRequestSequence.current;

      try {
        const result = await apiRequest<{ jobs: typeof jobs }>('/api/admin/migration/jobs');

        // Prevent a slower, older response from replacing newer job statuses.
        if (requestSequence === jobsRequestSequence.current) {
          setJobs(result.jobs || []);
        }
      } catch {
        // Permission may be unavailable on settings-only accounts.
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, []);

  const handleFileUpload = async (file: File) => {
    try {
      const fd = new FormData();
      fd.append('file', file);

      const token = getAuthToken();

      const res = await fetch('/api/admin/migration/preview', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: fd,
      });

      const data = await res.json();

      if (!res.ok) {
        setMessage(data.error || 'Preview failed');
        return;
      }

      setPreview(data);

      const autoMap: Record<string, string> = {};

      // Normalize common Excel headings without depending on exact casing/spaces.
      const normalizeHeader = (header: string) =>
        header.toLowerCase().replace(/[^a-z0-9]/g, '');

      const aliases: Record<string, string[]> = {
        name: ['name', 'productname', 'itemname', 'customername', 'suppliername'],
        sku: ['sku', 'itemcode', 'productcode', 'stockcode'],
        barcode: ['barcode', 'ean', 'upc', 'barcodevalue'],
        segment: ['segment', 'retailsegment', 'businesssegment', 'categorysegment'],
        categoryName: ['category', 'categoryname', 'productcategory'],
        brand: ['brand', 'brandname', 'manufacturer'],
        hsnCode: ['hsn', 'hsncode', 'hsnsac'],
        unit: ['unit', 'uom', 'unitofmeasure'],
        purchasePrice: ['purchaseprice', 'buyprice', 'costprice', 'purchasecost'],
        sellingPrice: ['sellingprice', 'saleprice', 'sellingrate', 'rate', 'price'],
        mrp: ['mrp', 'maximumretailprice', 'listprice'],
        gstRate: ['gstrate', 'gst', 'taxrate', 'taxpercentage'],
        totalStockQty: ['totalstockqty', 'stockqty', 'stockquantity', 'quantity', 'qty', 'openingstock'],
        phone: ['phone', 'mobile', 'mobileno', 'contactnumber'],
        email: ['email', 'emailid'],
        gstin: ['gstin', 'gstnumber'],
        address: ['address', 'billingaddress'],
        openingBalance: ['openingbalance', 'balance'],
      };

      const normalizedColumns = (data.columns as string[]).map((column) => ({
        column,
        normalized: normalizeHeader(column),
      }));

      for (const [field, fieldAliases] of Object.entries(aliases)) {
        const match = normalizedColumns.find(({ normalized }) =>
          fieldAliases.includes(normalized)
        );
        if (match) autoMap[field] = match.column;
      }

      setMapping(autoMap);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'File preview failed'
      );
    }
  };

  const handleExecuteImport = async () => {
    if (!preview) return;

    try {
      const res = await apiRequest<{ job: { _id: string } }>('/api/admin/migration/execute', {
        method: 'POST',
        body: JSON.stringify({
          uploadId: preview.uploadId,
          filename: preview.filename,
          format: preview.format,
          targetModule,
          mapping,
          totalRows: preview.totalRows,
        }),
      });

      setMessage(`Import job ${res.job._id} queued. You can monitor live progress below.`);
      setPreview(null);
      await loadData();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'Import failed'
      );
    }
  };

  const targetFields =
    targetModule === 'PRODUCTS'
      ? [
          'name',
          'sku',
          'barcode',
          'segment',
          'categoryName',
          'brand',
          'hsnCode',
          'unit',
          'purchasePrice',
          'sellingPrice',
          'mrp',
          'gstRate',
          'totalStockQty',
        ]
      : targetModule === 'OPENING_BALANCES'
        ? ['code', 'name', 'balance']
        : ['name', 'phone', 'email', 'gstin', 'openingBalance'];

  return (
    <PageFrame
      title={
        mode === 'MIGRATION'
          ? 'Data Migration Centre'
          : 'System Administration, RBAC & Backups'
      }
      subtitle={
        mode === 'MIGRATION'
          ? 'Stream large CSV/XLSX files in background batches with progress, duplicate checks, and rollback'
          : 'Manage staff roles, company GSTIN/UPI, branches, audit logs, and verified backups'
      }
    >
      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {message}
        </div>
      )}

      {/* Admin Navigation */}
      <div className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
        {(
          [
            ['MIGRATION', 'Data Migration'],
            ['COMPANY', 'Company & Branches'],
            ['PAYMENTS', 'Payments & WhatsApp'],
            ['USERS', 'Staff & RBAC'],
            ['BACKUPS', 'Backup & Restore'],
            ['AUDIT', 'Audit Trail'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setMessage('');
              setMode(key);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium ${
              mode === key
                ? 'bg-[#0D59D9] text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Data Migration */}
      {mode === 'MIGRATION' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200/80 bg-white p-6 text-xs">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label className="mb-1 block font-semibold text-slate-700">
                  Target Module
                </label>

                <select
                  value={targetModule}
                  onChange={(e) =>
                    setTargetModule(e.target.value as typeof targetModule)
                  }
                  className="w-full rounded-lg border border-slate-200 px-3 py-2"
                >
                  <option value="PRODUCTS">Product Catalog & Stock</option>
                  <option value="CUSTOMERS">
                    Customers & Opening Receivables
                  </option>
                  <option value="SUPPLIERS">
                    Suppliers & Opening Payables
                  </option>
                  <option value="OPENING_BALANCES">
                    Ledger Opening Balances
                  </option>
                </select>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-700">
                  Upload Source File (.xlsx, .csv, .xml, .json)
                </label>

                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-[#0D59D9] bg-blue-50/40 px-4 py-2 font-semibold text-[#0D59D9] hover:bg-blue-50">
                  <Upload className="h-4 w-4" />
                  <span>Select Large CSV / XLSX / XML / JSON File</span>

                  <input
                    type="file"
                    accept=".xlsx,.csv,.xml,.json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleFileUpload(file);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            {preview && (
              <div className="mt-6 space-y-4 border-t border-slate-100 pt-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="font-semibold text-slate-900">
                    Detected {preview.format} · {preview.totalRows.toLocaleString()} rows in{' '}
                    <span className="font-mono">{preview.filename}</span>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleExecuteImport()}
                    className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-700"
                  >
                    Queue Import ({preview.totalRows.toLocaleString()} rows)
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {targetFields.map((field) => (
                    <div key={field}>
                      <label className="mb-1 block font-medium text-slate-600">
                        Map "{field}"
                      </label>

                      <select
                        value={mapping[field] || ''}
                        onChange={(e) =>
                          setMapping({
                            ...mapping,
                            [field]: e.target.value,
                          })
                        }
                        className="w-full rounded border border-slate-200 px-2 py-1.5"
                      >
                        <option value="">-- Ignore --</option>
                        {preview.columns.map((column) => (
                          <option key={column} value={column}>
                            {column}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        {preview.columns.map((column) => (
                          <th key={column} className="px-3 py-2">
                            {column}
                          </th>
                        ))}
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-slate-100">
                      {preview.previewRows.slice(0, 5).map((row, index) => (
                        <tr key={index}>
                          {preview.columns.map((column) => (
                            <td key={column} className="px-3 py-1.5">
                              {String(row[column] ?? '')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-white p-5 text-xs">
            <h3 className="mb-3 font-display text-sm font-bold text-slate-900">
              Import History & Rollback
            </h3>

            {jobs.length === 0 ? (
              <p className="text-slate-500">
                No migration jobs executed yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[650px] text-left">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2">File</th>
                      <th className="py-2">Target</th>
                      <th className="py-2">Imported / Progress</th>
                      <th className="py-2">Status</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-100">
                    {jobs.map((job) => (
                      <tr key={job._id}>
                        <td className="py-2 font-mono">
                          {job.filename} ({job.format})
                        </td>
                        <td className="py-2">{job.targetModule}</td>
                        <td className="py-2 font-mono">
                          {job.importedCount.toLocaleString()} imported · {job.skippedDuplicates.toLocaleString()} skipped
                          {(() => {
                            // Backend row numbers include the header as row 1.
                            // totalRows represents data rows only, so subtract the header.
                            const scannedRows = Math.min(
                              job.totalRows || 0,
                              Math.max(0, (job.lastProcessedRow || 0) - 1)
                            );
                            const progress = job.totalRows > 0
                              ? Math.min(100, Math.round((scannedRows / job.totalRows) * 100))
                              : 0;

                            return (
                              <>
                                {job.totalRows > 0 && (
                                  <div className="mt-1 h-1.5 w-32 overflow-hidden rounded-full bg-slate-100">
                                    <div
                                      className="h-full rounded-full bg-blue-600"
                                      style={{ width: `${progress}%` }}
                                    />
                                  </div>
                                )}
                                <span className="text-[10px] text-slate-400">
                                  {scannedRows.toLocaleString()} / {(job.totalRows || 0).toLocaleString()} data rows scanned
                                </span>
                              </>
                            );
                          })()}
                        </td>
                        <td className="py-2 font-semibold">{job.status}{job.errorCount > 0 ? ` · ${job.errorCount} errors` : ''}</td>
                        <td className="py-2 text-right">
                          {['COMPLETED', 'PARTIAL', 'FAILED'].includes(job.status) && job.importedCount > 0 && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await apiRequest(
                                    `/api/admin/migration/jobs/${job._id}/rollback`,
                                    { method: 'POST' }
                                  );
                                  await loadData();
                                } catch (error) {
                                  setMessage(
                                    error instanceof Error
                                      ? error.message
                                      : 'Rollback failed'
                                  );
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded border border-red-200 px-2.5 py-1 text-red-700 hover:bg-red-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Rollback</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Company & Branches */}
      {mode === 'COMPANY' && (
        <div className="grid grid-cols-1 gap-6 text-xs md:grid-cols-2">
          <form
            onSubmit={async (e) => {
              e.preventDefault();

              try {
                await apiRequest('/api/admin/system/company', {
                  method: 'PUT',
                  body: JSON.stringify({
                    name: cName,
                    businessCategories: cCategories,
                    businessCategory: cCategories[0] || 'General Retail',
                    gstin: cGstin,
                    upiId: cUpi,
                  }),
                });

                await refreshSession();
                setMessage('Company settings and categories updated.');
              } catch (error) {
                setMessage(
                  error instanceof Error
                    ? error.message
                    : 'Company update failed'
                );
              }
            }}
            className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-5"
          >
            <h3 className="font-display text-sm font-bold text-slate-900">
              Business Identity, Categories &amp; UPI
            </h3>

            <input
              value={cName}
              onChange={(e) => setCName(e.target.value)}
              placeholder="Company Name"
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />

            <input
              value={cGstin}
              onChange={(e) => setCGstin(e.target.value)}
              placeholder="GSTIN"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono uppercase"
            />

            <input
              value={cUpi}
              onChange={(e) => setCUpi(e.target.value)}
              placeholder="Merchant UPI ID"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
            />

            <div className="space-y-2 pt-1">
              <label className="block font-semibold text-slate-700">
                Business Categories ({cCategories.length} selected)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {Array.from(new Set([...BUSINESS_CATEGORIES, ...cCategories])).map((cat) => {
                  const active = cCategories.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setCCategories((prev) =>
                          prev.includes(cat)
                            ? prev.length > 1
                              ? prev.filter((item) => item !== cat)
                              : prev
                            : [...prev, cat]
                        );
                      }}
                      className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                        active
                          ? 'border-[#0F766E] bg-teal-50 text-[#0F766E]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {active ? '✓ ' : ''}
                      {cat}
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-2">
                <input
                  value={cCustomCategory}
                  onChange={(e) => setCCustomCategory(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const clean = cCustomCategory.trim();
                      if (clean) {
                        setCCategories((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
                        setCCustomCategory('');
                      }
                    }
                  }}
                  placeholder="Add custom category"
                  className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5"
                />
                <button
                  type="button"
                  onClick={() => {
                    const clean = cCustomCategory.trim();
                    if (clean) {
                      setCCategories((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
                      setCCustomCategory('');
                    }
                  }}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  + Add
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="rounded-lg bg-[#0D59D9] px-4 py-2 font-semibold text-white"
            >
              Save Profile
            </button>
          </form>

          <div className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-5">
            <h3 className="font-display text-sm font-bold text-slate-900">
              Branches ({branches.length})
            </h3>

            <div className="space-y-2">
              {branches.map((branch) => (
                <div
                  key={branch._id}
                  className="flex justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2"
                >
                  <span className="font-semibold">{branch.name}</span>
                  <span className="font-mono text-slate-500">
                    {branch.code}
                  </span>
                </div>
              ))}
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();

                try {
                  await apiRequest('/api/admin/system/branches', {
                    method: 'POST',
                    body: JSON.stringify({
                      code: bCode,
                      name: bName,
                    }),
                  });

                  setBCode('');
                  setBName('');
                  await refreshSession();
                  setMessage('Branch created successfully.');
                } catch (error) {
                  setMessage(
                    error instanceof Error
                      ? error.message
                      : 'Branch creation failed'
                  );
                }
              }}
              className="flex gap-2 pt-2"
            >
              <input
                required
                value={bCode}
                onChange={(e) => setBCode(e.target.value)}
                placeholder="Code"
                className="w-24 rounded-lg border border-slate-200 px-2.5 py-2 font-mono uppercase"
              />

              <input
                required
                value={bName}
                onChange={(e) => setBName(e.target.value)}
                placeholder="New Branch Name"
                className="flex-1 rounded-lg border border-slate-200 px-2.5 py-2"
              />

              <button
                type="submit"
                className="rounded-lg bg-[#0D59D9] px-3 py-2 font-semibold text-white"
              >
                Add
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Independent Payment & WhatsApp Settings */}
      {mode === 'PAYMENTS' && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setPSaving(true);
            setMessage('');
            try {
              await apiRequest('/api/ecosystem/payment-settings', {
                method: 'PUT',
                body: JSON.stringify({
                  upiId: pUpi.trim(),
                  bankAccountName: pBankName.trim(),
                  bankAccountNumber: pBankAcc.trim(),
                  bankIfsc: pBankIfsc.trim().toUpperCase(),
                  paymentInstructions: pInstructions.trim(),
                  whatsappEnabled: waEnabled,
                  whatsappConsentRequired: waConsentRequired,
                }),
              });
              await refreshSession();
              setCUpi(pUpi.trim());
              setMessage('Independent payment & WhatsApp settings saved.');
            } catch (error) {
              setMessage(
                error instanceof Error
                  ? error.message
                  : 'Unable to save payment settings.'
              );
            } finally {
              setPSaving(false);
            }
          }}
          className="grid grid-cols-1 gap-6 text-xs md:grid-cols-2"
        >
          <div className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-5">
            <div className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-[#0D59D9]" />
              <h3 className="font-display text-sm font-bold text-slate-900">
                Business UPI & Bank Details
              </h3>
            </div>
            <p className="text-[11px] text-slate-500">
              Configured independently per business workspace. No default UPI ID is used—POS QR generation stays disabled until you add your own UPI ID here.
            </p>
            <div>
              <label className="mb-1 block font-semibold text-slate-700">Business UPI ID</label>
              <input
                value={pUpi}
                onChange={(e) => setPUpi(e.target.value)}
                placeholder="e.g. yourbusiness@okicici"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-700">Bank Account Holder Name</label>
              <input
                value={pBankName}
                onChange={(e) => setPBankName(e.target.value)}
                placeholder="Legal account name"
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Account Number</label>
                <input
                  value={pBankAcc}
                  onChange={(e) => setPBankAcc(e.target.value)}
                  placeholder="Account number"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-700">IFSC Code</label>
                <input
                  value={pBankIfsc}
                  onChange={(e) => setPBankIfsc(e.target.value)}
                  placeholder="e.g. HDFC0001234"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono uppercase"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-700">Invoice Payment Instructions</label>
              <textarea
                rows={3}
                value={pInstructions}
                onChange={(e) => setPInstructions(e.target.value)}
                placeholder="Shown on printed A4 invoices and quotations"
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </div>
          </div>

          <div className="flex flex-col justify-between space-y-4 rounded-xl border border-slate-200/80 bg-white p-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-emerald-600" />
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    WhatsApp Business Sharing
                  </h3>
                </div>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                  {waCloudConfigured ? 'Cloud API Configured' : 'Click-to-WhatsApp Mode'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                {waCloudConfigured
                  ? 'WhatsApp Business Cloud API credentials are active on the server.'
                  : 'Server Cloud API keys are not set. Sharing opens a pre-filled WhatsApp link and logs status as Initiated (never falsely marked Delivered).'}
              </p>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-100 bg-slate-50 p-3">
                <input
                  type="checkbox"
                  checked={waEnabled}
                  onChange={(e) => setWaEnabled(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300"
                />
                <span>
                  <span className="block font-semibold text-slate-800">Enable WhatsApp document sharing</span>
                  <span className="text-[11px] text-slate-500">Allow authorized staff to share invoices, quotations, and reminders via WhatsApp.</span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-100 bg-slate-50 p-3">
                <input
                  type="checkbox"
                  checked={waConsentRequired}
                  onChange={(e) => setWaConsentRequired(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300"
                />
                <span>
                  <span className="block font-semibold text-slate-800">Require explicit recipient consent</span>
                  <span className="text-[11px] text-slate-500">Enforce consent confirmation checkbox before sending or opening any WhatsApp message.</span>
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={pSaving}
              className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white hover:bg-[#0947B0] disabled:opacity-50"
            >
              {pSaving ? 'Saving Settings...' : 'Save Payment & WhatsApp Settings'}
            </button>
          </div>
        </form>
      )}

      {/* Staff & RBAC */}
      {mode === 'USERS' && (
        <div className="grid grid-cols-1 gap-6 text-xs md:grid-cols-2">
          <form
            onSubmit={async (e) => {
              e.preventDefault();

              try {
                await apiRequest('/api/auth/users', {
                  method: 'POST',
                  body: JSON.stringify({
                    name: uName,
                    email: uEmail,
                    password: uPass,
                    roleName: uRoles[0] || 'STAFF_MEMBER',
                    roleNames: uRoles,
                  }),
                });

                setUName('');
                setUEmail('');
                setUPass('');
                setURoles(['STAFF_MEMBER']);
                setMessage('Staff user created with assigned roles.');
                await loadData();
              } catch (error) {
                setMessage(
                  error instanceof Error
                    ? error.message
                    : 'User creation failed'
                );
              }
            }}
            className="space-y-3 rounded-xl border border-slate-200/80 bg-white p-5"
          >
            <h3 className="font-display text-sm font-bold text-slate-900">
              Provision Staff User
            </h3>

            <input
              required
              value={uName}
              onChange={(e) => setUName(e.target.value)}
              placeholder="Full Name"
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />

            <input
              required
              type="email"
              value={uEmail}
              onChange={(e) => setUEmail(e.target.value)}
              placeholder="Email"
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />

            <input
              required
              type="password"
              minLength={6}
              value={uPass}
              onChange={(e) => setUPass(e.target.value)}
              placeholder="Temporary Password"
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />

            <div className="space-y-1.5">
              <label className="block font-semibold text-slate-700">
                Assign Roles ({uRoles.length} selected — choose multiple if needed)
              </label>
              <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2">
                {ALL_USER_ROLES.map((role) => {
                  const active = uRoles.includes(role);
                  return (
                    <button
                      key={role}
                      type="button"
                      onClick={() => {
                        setURoles((prev) =>
                          prev.includes(role)
                            ? prev.length > 1
                              ? prev.filter((r) => r !== role)
                              : prev
                            : [...prev, role]
                        );
                      }}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                        active
                          ? 'border-[#0D59D9] bg-blue-50 text-[#0D59D9]'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {active ? '✓ ' : ''}
                      {ROLE_METADATA[role].label}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              className="rounded-lg bg-[#0D59D9] px-4 py-2 font-semibold text-white"
            >
              Create User
            </button>
          </form>

          <div className="rounded-xl border border-slate-200/80 bg-white p-5">
            <h3 className="mb-3 font-display text-sm font-bold text-slate-900">
              Active Operators &amp; Dynamic Permissions
            </h3>

            <div className="space-y-2">
              {users.map((user) => {
                const userRoles: UserRoleName[] =
                  user.roleNames && user.roleNames.length > 0 ? user.roleNames : [user.roleName];
                const overridesCount = (user.customPermissions?.length || 0) + (user.revokedPermissions?.length || 0);
                return (
                  <div
                    key={user._id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 p-2.5"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">
                        {user.name}
                      </div>
                      <div className="text-slate-500">
                        {user.email}
                        {overridesCount > 0 && (
                          <span className="ml-2 text-[10px] font-semibold text-[#0D59D9]">
                            {overridesCount} custom override{overridesCount > 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {userRoles.map((r) => (
                          <span
                            key={r}
                            className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0D59D9]"
                          >
                            {ROLE_METADATA[r]?.label || r}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRoleTarget(user);
                          setRoleDraft(userRoles);
                        }}
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Roles ({userRoles.length})
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const effective = computeEffectivePermissions(
                            userRoles,
                            user.customPermissions,
                            user.revokedPermissions
                          );
                          setPermTarget(user);
                          setPermDraft(new Set(effective));
                        }}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <KeyRound className="h-3 w-3" />
                        <span>Permissions</span>
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiRequest(
                              `/api/auth/users/${user._id}/toggle`,
                              { method: 'PATCH' }
                            );
                            await loadData();
                          } catch (error) {
                            setMessage(
                              error instanceof Error
                                ? error.message
                                : 'User status update failed'
                            );
                          }
                        }}
                        className={`rounded px-2.5 py-1 font-semibold ${
                          user.isActive
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-red-50 text-red-700'
                        }`}
                      >
                        {user.isActive ? 'Active' : 'Disabled'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Backup & Restore */}
      {mode === 'BACKUPS' && (
        <div className="space-y-4 rounded-xl border border-slate-200/80 bg-white p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900">
                MongoDB Snapshot Backup & Verification
              </h3>
              <p className="text-slate-500">
                Exports checksummed JSON snapshot of all accounts, ledgers,
                inventory, and parties
              </p>
            </div>

            <button
              type="button"
              onClick={async () => {
                try {
                  await downloadProtectedFile(
                    '/api/admin/system/backup/export',
                    'nexinven-backup.json'
                  );
                  await loadData();
                } catch (error) {
                  setMessage(
                    error instanceof Error
                      ? error.message
                      : 'Backup export failed'
                  );
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D59D9] px-4 py-2 font-semibold text-white"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download Full Backup</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2">Snapshot File</th>
                  <th className="py-2">Documents</th>
                  <th className="py-2">Checksum</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">Date</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {backups.map((backup) => (
                  <tr key={backup._id}>
                    <td className="py-2 font-mono">{backup.filename}</td>
                    <td className="py-2 font-mono">
                      {backup.documentsCount}
                    </td>
                    <td className="py-2 font-mono text-slate-500">
                      {backup.checksum || '-'}
                    </td>
                    <td className="py-2 font-semibold text-emerald-700">
                      {backup.status}
                    </td>
                    <td className="py-2 font-mono text-slate-500">
                      {new Date(backup.createdAt).toLocaleString('en-IN')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Audit Trail */}
      {mode === 'AUDIT' && (
        <div className="rounded-xl border border-slate-200/80 bg-white p-5 text-xs">
          <h3 className="mb-3 font-display text-sm font-bold text-slate-900">
            Immutable Security & Business Audit Trail
          </h3>

          <div className="space-y-1.5">
            {auditLogs.map((audit) => (
              <div
                key={audit._id}
                className="flex flex-wrap justify-between gap-2 border-b border-slate-100 py-2"
              >
                <div>
                  <span className="font-mono font-semibold text-[#0D59D9]">
                    {audit.action}
                  </span>{' '}
                  · {audit.summary}
                </div>

                <div className="font-mono text-slate-500">
                  {audit.userEmail} ·{' '}
                  {new Date(audit.createdAt).toLocaleString('en-IN')}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <ModalDialog
        open={Boolean(roleTarget)}
        onClose={() => setRoleTarget(null)}
        title={roleTarget ? `Assign Roles · ${roleTarget.name}` : 'Assign Roles'}
        subtitle="Select as many business or professional roles as this user needs. Permissions are combined automatically."
      >
        {roleTarget && (
          <div className="space-y-4 text-xs">
            <div className="flex max-h-[50vh] flex-wrap gap-1.5 overflow-y-auto pr-1">
              {ALL_USER_ROLES.map((role) => {
                const active = roleDraft.includes(role);
                return (
                  <button
                    key={role}
                    type="button"
                    onClick={() => {
                      setRoleDraft((prev) =>
                        prev.includes(role)
                          ? prev.length > 1
                            ? prev.filter((r) => r !== role)
                            : prev
                          : [...prev, role]
                      );
                    }}
                    className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                      active
                        ? 'border-[#0D59D9] bg-blue-50 text-[#0D59D9]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {active ? '✓ ' : ''}
                    {ROLE_METADATA[role].label} ({ROLE_METADATA[role].category})
                  </button>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setRoleTarget(null)}
                className="rounded-lg border border-slate-200 px-3 py-2 font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={roleSaving || roleDraft.length === 0}
                onClick={async () => {
                  setRoleSaving(true);
                  try {
                    await apiRequest(`/api/auth/users/${roleTarget._id}/role`, {
                      method: 'PATCH',
                      body: JSON.stringify({
                        roleName: roleDraft[0],
                        roleNames: roleDraft,
                      }),
                    });
                    setMessage(`Updated roles for ${roleTarget.name} (${roleDraft.length} assigned).`);
                    setRoleTarget(null);
                    await loadData();
                    await refreshSession();
                  } catch (error) {
                    setMessage(
                      error instanceof Error
                        ? error.message
                        : 'Failed to update roles.'
                    );
                  } finally {
                    setRoleSaving(false);
                  }
                }}
                className="rounded-lg bg-[#0D59D9] px-4 py-2 font-semibold text-white hover:bg-[#0947B0] disabled:opacity-50"
              >
                {roleSaving ? 'Saving...' : 'Save Roles'}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(permTarget)}
        onClose={() => setPermTarget(null)}
        title={permTarget ? `Permissions · ${permTarget.name}` : 'Permissions'}
        subtitle={
          permTarget
            ? `Assigned roles: ${(permTarget.roleNames && permTarget.roleNames.length > 0 ? permTarget.roleNames : [permTarget.roleName])
                .map((r) => ROLE_METADATA[r]?.label || r)
                .join(', ')}`
            : ''
        }
      >
        {permTarget && (
          <div className="space-y-4 text-xs">
            <div className="max-h-[55vh] space-y-1.5 overflow-y-auto pr-1">
              {(() => {
                const targetRoles =
                  permTarget.roleNames && permTarget.roleNames.length > 0
                    ? permTarget.roleNames
                    : [permTarget.roleName];
                const baseList = getBasePermissionsForRoles(targetRoles);
                return ALL_PERMISSIONS.map((perm) => {
                  const isBase = baseList.includes(perm);
                  const checked = permDraft.has(perm);
                  return (
                    <label
                      key={perm}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 hover:bg-slate-100"
                    >
                      <span className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const next = new Set(permDraft);
                            if (e.target.checked) next.add(perm);
                            else next.delete(perm);
                            setPermDraft(next);
                          }}
                          className="rounded border-slate-300"
                        />
                        <span className="font-medium text-slate-800">{PERMISSION_LABELS[perm]}</span>
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        {isBase ? 'Role default' : checked ? 'Granted' : '—'}
                      </span>
                    </label>
                  );
                });
              })()}
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setPermTarget(null)}
                className="rounded-lg border border-slate-200 px-3 py-2 font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={permSaving}
                onClick={async () => {
                  setPermSaving(true);
                  try {
                    const targetRoles =
                      permTarget.roleNames && permTarget.roleNames.length > 0
                        ? permTarget.roleNames
                        : [permTarget.roleName];
                    const baseSet = new Set<PermissionKey>(getBasePermissionsForRoles(targetRoles));
                    const customPermissions = Array.from(permDraft).filter((p) => !baseSet.has(p));
                    const revokedPermissions = Array.from(baseSet).filter((p) => !permDraft.has(p));
                    await apiRequest(`/api/auth/users/${permTarget._id}/permissions`, {
                      method: 'PATCH',
                      body: JSON.stringify({ customPermissions, revokedPermissions }),
                    });
                    setMessage(`Updated permissions for ${permTarget.name}.`);
                    setPermTarget(null);
                    await loadData();
                  } catch (error) {
                    setMessage(
                      error instanceof Error
                        ? error.message
                        : 'Failed to update permissions.'
                    );
                  } finally {
                    setPermSaving(false);
                  }
                }}
                className="rounded-lg bg-[#0D59D9] px-4 py-2 font-semibold text-white hover:bg-[#0947B0] disabled:opacity-50"
              >
                {permSaving ? 'Saving...' : 'Save Permissions'}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </PageFrame>
  );
}
