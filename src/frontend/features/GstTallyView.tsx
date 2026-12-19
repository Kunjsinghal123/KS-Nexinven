import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Calendar,
  Check,
  CreditCard,
  Download,
  FileCode2,
  PauseCircle,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { MetricCard, ModalDialog, PageFrame } from '../components/ui/MotionPrimitives';
import { formatINR } from '../../shared/decimal';
import { ItcManagementTab } from './gst/ItcManagementTab';
import { Gstr2bReconTab } from './gst/Gstr2bReconTab';
import { EInvoiceTab } from './gst/EInvoiceTab';
import { EWayBillTab } from './gst/EWayBillTab';
import { GstAuditTab } from './gst/GstAuditTab';

type GstTab = 'OVERVIEW' | 'ITC' | 'GSTR2B' | 'EINVOICE' | 'EWAYBILL' | 'AUDIT';

interface GstSummary {
  period: string;
  gstr1: {
    invoiceCount: number;
    taxableValue: number;
    cgst: number;
    sgst: number;
    igst: number;
    totalTax: number;
    b2bInvoices: number;
    b2cInvoices: number;
  };
  gstr2b: {
    totalPurchasesCount: number;
    matchedPercent: number;
    missingPercent: number;
    mismatchPercent: number;
    matchedAmount: number;
    missingAmount: number;
    mismatchAmount: number;
    mismatchedInvoices: Array<{
      _id: string;
      billNumber: string;
      supplierBillNo: string;
      supplierName: string;
      supplierGstin: string;
      amount: number;
      reportedAmount: number;
      issue: string;
      gstr2bStatus: string;
    }>;
  };
  gstr3b: {
    outwardTaxable: number;
    outputTax: number;
    eligibleItc: number;
    netGstPayable: number;
    tdsTotal: number;
    tcsTotal: number;
  };
  taxRecords: Array<{
    _id: string;
    taxType: string;
    period: string;
    referenceNumber: string;
    partyName: string;
    taxableValue: number;
    cgst: number;
    sgst: number;
    igst: number;
    tdsOrTcsAmount: number;
    status: string;
  }>;
  syncLogs: Array<{
    _id: string;
    direction: string;
    financialYear: string;
    recordsProcessed: number;
    summary: string;
    createdAt: string;
  }>;
}

interface AdvancedGstOverview {
  period: string;
  inputOutputSummary: {
    outputTaxable: number;
    outputCgst: number;
    outputSgst: number;
    outputIgst: number;
    outputTotal: number;
    inputTaxable: number;
    inputCgst: number;
    inputSgst: number;
    inputIgst: number;
    inputTotal: number;
    eligibleItcCgst: number;
    eligibleItcSgst: number;
    eligibleItcIgst: number;
    eligibleItcTotal: number;
    ineligibleItcTotal: number;
    pendingItcTotal: number;
    reversedItcTotal: number;
    paidGstTotal: number;
    netLiabilityBeforeChallan: number;
    netLiabilityRemaining: number;
    excessItcCredit: number;
  };
  reconciliationStats: {
    period: string;
    matchedCount: number;
    missingIn2bCount: number;
    missingInBooksCount: number;
    mismatchedCount: number;
    duplicateCount: number;
  } | null;
  eInvoiceStats: {
    total: number;
    prepared: number;
    generated: number;
    failed: number;
    cancelled: number;
  };
  eWayBillStats: {
    total: number;
    prepared: number;
    generated: number;
    expired: number;
    cancelled: number;
    expiringWithin24h: number;
  };
  auditStats: {
    period: string;
    criticalCount: number;
    warningCount: number;
    infoCount: number;
    resolvedCount: number;
    status: string;
  } | null;
  upcomingDueDates: Array<{
    code: string;
    title: string;
    period: string;
    dueDate: string;
    daysRemaining: number;
    status: string;
    description: string;
  }>;
  taxPayments: Array<{
    _id: string;
    taxType: string;
    period: string;
    referenceNumber: string;
    partyName: string;
    cgst: number;
    sgst: number;
    igst: number;
    totalAmount: number;
    status: string;
    date: string;
  }>;
  activityHistory: Array<{
    _id: string;
    module: string;
    action: string;
    referenceNumber: string;
    summary: string;
    userEmail: string;
    createdAt: string;
  }>;
}

const TAB_LABELS: Array<{ id: GstTab; label: string }> = [
  { id: 'OVERVIEW', label: 'Overview & XML Exchange' },
  { id: 'ITC', label: 'ITC Management' },
  { id: 'GSTR2B', label: 'GSTR-2B Reconciliation' },
  { id: 'EINVOICE', label: 'E-Invoice & IRN' },
  { id: 'EWAYBILL', label: 'E-Way Bills' },
  { id: 'AUDIT', label: 'Pre-Filing Audit' },
];

export function GstTallyView() {
  const [activeTab, setActiveTab] = useState<GstTab>('OVERVIEW');
  const [data, setData] = useState<GstSummary | null>(null);
  const [adv, setAdv] = useState<AdvancedGstOverview | null>(null);

  const [fy, setFy] = useState('2026-27');
  const [includeVouchers, setIncludeVouchers] = useState(true);
  const [includeGstMasters, setIncludeGstMasters] = useState(true);
  const [includeStockItems, setIncludeStockItems] = useState(true);
  const [importModal, setImportModal] = useState(false);
  const [importXml, setImportXml] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [importResult, setImportResult] = useState('');
  const [importError, setImportError] = useState('');
  const xmlFileInputRef = useRef<HTMLInputElement>(null);

  const [tdsModal, setTdsModal] = useState(false);
  const [tdsParty, setTdsParty] = useState('');
  const [tdsRef, setTdsRef] = useState('');
  const [tdsAmount, setTdsAmount] = useState(0);
  const [tdsType, setTdsType] = useState<'TDS' | 'TCS'>('TDS');

  // GST Challan Payment Modal
  const [gstPayModal, setGstPayModal] = useState(false);
  const [payPeriod, setPayPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [challanNo, setChallanNo] = useState('');
  const [payMode, setPayMode] = useState<'BANK_TRANSFER' | 'UPI' | 'CASH'>('BANK_TRANSFER');
  const [payCgst, setPayCgst] = useState(0);
  const [paySgst, setPaySgst] = useState(0);
  const [payIgst, setPayIgst] = useState(0);
  const [payNotes, setPayNotes] = useState('');

  const [feedback, setFeedback] = useState('');
  const [isExporting, setIsExporting] = useState(false);

  const load = async () => {
    const [summaryRes, advRes] = await Promise.all([
      apiRequest<GstSummary>('/api/gst/summary'),
      apiRequest<AdvancedGstOverview>('/api/gst/advanced/overview'),
    ]);
    setData(summaryRes);
    setAdv(advRes);
  };

  useEffect(() => {
    void load();
  }, []);

  const handle2bAction = async (purchaseId: string, action: 'ACCEPT' | 'HOLD_ITC') => {
    await apiRequest(`/api/gst/gstr2b/${purchaseId}/action`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
    setFeedback(`Invoice updated (${action === 'ACCEPT' ? 'ITC Accepted' : 'ITC Held'}).`);
    await load();
  };

  const handleDownloadTallyXml = async () => {
    if (isExporting) return;

    setIsExporting(true);
    setFeedback('Generating Accounting XML...');

    let objectUrl: string | null = null;

    try {
      const res = await apiRequest<{
        xml: string;
        filename: string;
        recordsCount: number;
      }>('/api/gst/tally/export-xml', {
        method: 'POST',
        body: JSON.stringify({
          financialYear: fy,
          includeVouchers,
          includeGstMasters,
          includeStockItems,
        }),
      });

      if (!res || typeof res.xml !== 'string' || res.xml.trim().length === 0) {
        throw new Error('The server did not return valid XML content.');
      }

      const blob = new Blob([res.xml], {
        type: 'application/xml;charset=utf-8',
      });
      objectUrl = URL.createObjectURL(blob);

      const link = document.createElement('a');
      const safeFilename =
        typeof res.filename === 'string' && res.filename.trim().length > 0
          ? res.filename.trim().replace(/[\\/:*?"<>|]/g, '-')
          : `nexinven-accounting-xml-${fy}.xml`;

      link.href = objectUrl;
      link.download = safeFilename.toLowerCase().endsWith('.xml')
        ? safeFilename
        : `${safeFilename}.xml`;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();

      window.setTimeout(() => {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      }, 10000);

      setFeedback(
        `XML download started: ${link.download} (${res.recordsCount} records). Check your browser Downloads.`
      );

      await load();
    } catch (error) {
      console.error('Accounting XML export/download failed:', error);
      setFeedback(
        error instanceof Error
          ? `Accounting XML download failed: ${error.message}`
          : 'Accounting XML download failed. Please try again.'
      );

      if (objectUrl) URL.revokeObjectURL(objectUrl);
    } finally {
      setIsExporting(false);
    }
  };

  const handleImportTallyXml = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isImporting) return;

    const xml = importXml.trim();
    if (!xml) {
      setImportError('Please choose an XML file or paste XML content first.');
      return;
    }
    if (!xml.includes('<ENVELOPE') || !xml.includes('</ENVELOPE>')) {
      setImportError('The selected file does not appear to contain a valid Accounting XML ENVELOPE.');
      return;
    }

    setIsImporting(true);
    setImportError('');
    try {
      const res = await apiRequest<{
        imported: number;
        duplicatesSkipped: number;
        unsupported?: number;
        errors?: string[];
        summary?: string;
        importedLedgers?: number;
        importedProducts?: number;
        importedBatches?: number;
        status?: string;
      }>('/api/gst/tally/import-xml', {
        method: 'POST',
        body: JSON.stringify({ xmlContent: xml, financialYear: fy }),
      });
      setImportResult(res.summary || `Import completed: ${res.imported} records imported.`);
      setFeedback(res.status === 'FAILED' ? 'Accounting XML import failed.' : 'Accounting XML import finished.');
      await load();
      if (res.status !== 'FAILED') {
        setImportModal(false);
        setImportXml('');
        setImportFileName('');
      }
    } catch (error) {
      console.error('Accounting XML import failed:', error);
      setImportError(
        error instanceof Error
          ? error.message
          : 'Accounting XML import failed. Please check the file and try again.'
      );
    } finally {
      setIsImporting(false);
    }
  };

  const handleRecordTds = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/gst/tax-records', {
      method: 'POST',
      body: JSON.stringify({
        taxType: tdsType,
        partyName: tdsParty,
        referenceNumber: tdsRef,
        taxableValue: tdsAmount * 10,
        tdsOrTcsAmount: Number(tdsAmount),
      }),
    });
    setTdsModal(false);
    setTdsParty('');
    setTdsAmount(0);
    setFeedback(`Recorded ${tdsType} statutory entry.`);
    await load();
  };

  const handleRecordGstPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/gst/payments', {
        method: 'POST',
        body: JSON.stringify({
          period: payPeriod,
          challanNumber: challanNo.trim(),
          paymentMode: payMode,
          cgstAmount: Number(payCgst),
          sgstAmount: Number(paySgst),
          igstAmount: Number(payIgst),
          notes: payNotes,
          postToLedger: true,
        }),
      });
      setGstPayModal(false);
      setChallanNo('');
      setPayCgst(0);
      setPaySgst(0);
      setPayIgst(0);
      setPayNotes('');
      setFeedback('Recorded GST challan payment and updated ledger & GST compliance balance.');
      await load();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to record GST payment.');
    }
  };

  return (
    <PageFrame
      title="Tax & GST Compliance"
      subtitle="ITC management, GSTR-2B reconciliation, E-Invoice, E-Way Bill, Pre-Filing Audit & Accounting XML exchange"
      actions={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setGstPayModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <CreditCard className="h-3.5 w-3.5" />
            <span>Record GST Payment</span>
          </button>
          <button
            type="button"
            onClick={() => setTdsModal(true)}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            + Record TDS / TCS
          </button>
          <button
            type="button"
            onClick={() => {
              setImportError('');
              setImportResult('');
              setImportModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Import Accounting XML</span>
          </button>
        </div>
      }
    >
      {/* Sub-navigation Tabs matching NEXINVEN style */}
      <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200/80 bg-white p-2">
        {TAB_LABELS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setActiveTab(tab.id);
              if (tab.id === 'OVERVIEW') void load();
            }}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === tab.id
                ? 'bg-[#0D59D9] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {feedback}
        </div>
      )}

      {activeTab === 'OVERVIEW' && data && (
        <>
          {/* GSTR-1 / 3B Summary Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              label="GSTR-1 Outward Supplies"
              value={formatINR(data.gstr1.taxableValue)}
              subtext={`${data.gstr1.invoiceCount} invoices · Output GST ${formatINR(data.gstr1.totalTax)}`}
              tone="primary"
            />
            <MetricCard
              label="Eligible Input Tax Credit (ITC)"
              value={formatINR(adv ? adv.inputOutputSummary.eligibleItcTotal : data.gstr3b.eligibleItc)}
              subtext={
                adv
                  ? `Ineligible ${formatINR(adv.inputOutputSummary.ineligibleItcTotal)} · Pending ${formatINR(adv.inputOutputSummary.pendingItcTotal)}`
                  : 'Verified from matched GSTR-2B bills'
              }
              tone="positive"
            />
            <MetricCard
              label="Net GST Liability Remaining"
              value={formatINR(adv ? adv.inputOutputSummary.netLiabilityRemaining : data.gstr3b.netGstPayable)}
              subtext={
                adv
                  ? `Paid ${formatINR(adv.inputOutputSummary.paidGstTotal)} · Excess ITC ${formatINR(adv.inputOutputSummary.excessItcCredit)}`
                  : `Period ${data.period} · Supporting summary`
              }
              tone={(adv ? adv.inputOutputSummary.netLiabilityRemaining : data.gstr3b.netGstPayable) > 0 ? 'warning' : 'positive'}
            />
            <MetricCard
              label="TDS / TCS Statutory"
              value={formatINR(data.gstr3b.tdsTotal + data.gstr3b.tcsTotal)}
              subtext={`TDS ${formatINR(data.gstr3b.tdsTotal)} · TCS ${formatINR(data.gstr3b.tcsTotal)}`}
            />
          </div>

          {/* Main 2-Column Split matching Reference Design */}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* Left: GSTR-2B Reconciliation */}
            <div className="space-y-5 rounded-xl border border-slate-200/80 bg-white p-6 xl:col-span-8">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    GSTR-2B vs. Purchase Register Reconciliation
                  </h2>
                  <p className="text-xs text-slate-500">
                    Period {data.period} · {data.gstr2b.totalPurchasesCount} purchase bills evaluated
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('GSTR2B')}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-[#0D59D9] hover:bg-slate-100"
                >
                  Open Full 2B Import & Recon →
                </button>
              </div>

              {/* 3 Summary Stat Boxes */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/70 p-4">
                  <div className="font-mono text-2xl font-bold text-emerald-700 tabular-nums">
                    {data.gstr2b.matchedPercent}%
                  </div>
                  <div className="text-xs font-semibold text-emerald-900">Matched</div>
                  <div className="mt-0.5 font-mono text-xs text-emerald-700 tabular-nums">
                    {formatINR(data.gstr2b.matchedAmount)}
                  </div>
                </div>
                <div className="rounded-xl border border-amber-200/70 bg-amber-50/70 p-4">
                  <div className="font-mono text-2xl font-bold text-amber-700 tabular-nums">
                    {data.gstr2b.missingPercent}%
                  </div>
                  <div className="text-xs font-semibold text-amber-900">Missing in 2B</div>
                  <div className="mt-0.5 font-mono text-xs text-amber-700 tabular-nums">
                    {formatINR(data.gstr2b.missingAmount)}
                  </div>
                </div>
                <div className="rounded-xl border border-red-200/70 bg-red-50/70 p-4">
                  <div className="font-mono text-2xl font-bold text-red-700 tabular-nums">
                    {data.gstr2b.mismatchPercent}%
                  </div>
                  <div className="text-xs font-semibold text-red-900">Value Mismatch</div>
                  <div className="mt-0.5 font-mono text-xs text-red-700 tabular-nums">
                    {formatINR(data.gstr2b.mismatchAmount)}
                  </div>
                </div>
              </div>

              {/* Stacked Progress Bar */}
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  style={{ width: `${data.gstr2b.matchedPercent}%` }}
                  className="bg-emerald-500 transition-all"
                />
                <div
                  style={{ width: `${data.gstr2b.missingPercent}%` }}
                  className="bg-amber-400 transition-all"
                />
                <div
                  style={{ width: `${data.gstr2b.mismatchPercent}%` }}
                  className="bg-red-500 transition-all"
                />
              </div>

              {/* Mismatched Invoices Table */}
              <div>
                <h3 className="mb-3 font-display text-sm font-bold text-slate-900">
                  Mismatched & Held Supplier Invoices ({data.gstr2b.mismatchedInvoices.length})
                </h3>
                {data.gstr2b.mismatchedInvoices.length === 0 ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                    All supplier purchase bills are reconciled with GSTR-2B.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2.5 font-medium">Supplier</th>
                          <th className="px-3 py-2.5 font-medium">Invoice No.</th>
                          <th className="px-3 py-2.5 text-right font-medium">Amount</th>
                          <th className="px-3 py-2.5 font-medium">Issue</th>
                          <th className="px-3 py-2.5 text-right font-medium">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.gstr2b.mismatchedInvoices.map((inv) => (
                          <tr key={inv._id} className="hover:bg-slate-50/70">
                            <td className="px-3 py-3 font-medium text-slate-900">{inv.supplierName}</td>
                            <td className="px-3 py-3 font-mono text-slate-700">{inv.supplierBillNo}</td>
                            <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums">
                              {formatINR(inv.amount)}
                            </td>
                            <td className="px-3 py-3 font-medium text-red-700">{inv.issue}</td>
                            <td className="px-3 py-3 text-right">
                              <div className="inline-flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handle2bAction(inv._id, 'ACCEPT')}
                                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                                >
                                  <Check className="h-3 w-3" />
                                  <span>Accept</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handle2bAction(inv._id, 'HOLD_ITC')}
                                  className="inline-flex items-center gap-1 rounded-md bg-[#0D59D9] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0947B0]"
                                >
                                  <PauseCircle className="h-3 w-3" />
                                  <span>Hold ITC</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Right: 1-Click Accounting XML Export */}
            <div className="space-y-4 rounded-xl border border-slate-200/80 bg-white p-6 xl:col-span-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#07368A] text-white">
                  <FileCode2 className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900">
                    1-Click Accounting XML Export
                  </h2>
                  <p className="text-xs text-slate-500">Standard XML Envelope generator</p>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <div>
                  <div className="font-semibold text-emerald-700">Ready to Export</div>
                  <div className="text-[11px] text-slate-500">
                    Last sync: {data.syncLogs[0] ? new Date(data.syncLogs[0].createdAt).toLocaleString('en-IN') : 'Never'}
                  </div>
                </div>
                <select
                  value={fy}
                  onChange={(e) => setFy(e.target.value)}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold"
                >
                  <option value="2026-27">FY 2026-27</option>
                  <option value="2025-26">FY 2025-26</option>
                </select>
              </div>

              <div className="space-y-2.5 text-xs">
                <label className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
                  <div>
                    <div className="font-semibold text-slate-900">Vouchers & Ledgers</div>
                    <div className="text-[11px] text-slate-500">Sales, Purchase, Payments</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={includeVouchers}
                    onChange={(e) => setIncludeVouchers(e.target.checked)}
                    className="h-4 w-4 accent-[#0D59D9]"
                  />
                </label>

                <label className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
                  <div>
                    <div className="font-semibold text-slate-900">GST Tax Masters</div>
                    <div className="text-[11px] text-slate-500">HSN, SAC, CGST/SGST/IGST rates</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={includeGstMasters}
                    onChange={(e) => setIncludeGstMasters(e.target.checked)}
                    className="h-4 w-4 accent-[#0D59D9]"
                  />
                </label>

                <label className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
                  <div>
                    <div className="font-semibold text-slate-900">Inventory Stock Items</div>
                    <div className="text-[11px] text-slate-500">Item-wise units, HSN & closing qty</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={includeStockItems}
                    onChange={(e) => setIncludeStockItems(e.target.checked)}
                    className="h-4 w-4 accent-[#0D59D9]"
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={handleDownloadTallyXml}
                disabled={isExporting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0D59D9] py-2.5 text-xs font-semibold text-white hover:bg-[#0947B0] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                <span>{isExporting ? 'Generating XML...' : 'Download Accounting XML'}</span>
              </button>

              <div className="border-t border-slate-100 pt-3">
                <div className="mb-2 text-xs font-semibold text-slate-700">Recent Sync History</div>
                <div className="max-h-40 space-y-1.5 overflow-y-auto text-[11px] text-slate-600">
                  {data.syncLogs.length === 0 ? (
                    <p>No Accounting XML sync logs yet.</p>
                  ) : (
                    data.syncLogs.map((l) => (
                      <div key={l._id} className="rounded border border-slate-100 bg-slate-50 px-2.5 py-1.5">
                        <span className="font-semibold text-slate-800">{l.direction}</span> · {l.summary}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* MODULE F: Advanced GST Dashboard Breakdown, Statuses, Due Dates & Payment/Activity History */}
          {adv && (
            <div className="space-y-6">
              {/* Quick Module Status Cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <button
                  type="button"
                  onClick={() => setActiveTab('GSTR2B')}
                  className="rounded-xl border border-slate-200/80 bg-white p-4 text-left transition hover:border-[#0D59D9]"
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    GSTR-2B Reconciliation
                  </div>
                  {adv.reconciliationStats ? (
                    <>
                      <div className="mt-1 font-mono text-lg font-bold text-slate-900">
                        {adv.reconciliationStats.matchedCount} Matched · {adv.reconciliationStats.mismatchedCount} Mismatched
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        {adv.reconciliationStats.missingIn2bCount} missing in 2B · {adv.reconciliationStats.missingInBooksCount} missing in books
                      </div>
                    </>
                  ) : (
                    <div className="mt-1 text-xs text-slate-500">No GSTR-2B statement imported yet →</div>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('EINVOICE')}
                  className="rounded-xl border border-slate-200/80 bg-white p-4 text-left transition hover:border-[#0D59D9]"
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    E-Invoice & IRN Status
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-900">
                    {adv.eInvoiceStats.generated} Generated · {adv.eInvoiceStats.prepared} Prepared
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {adv.eInvoiceStats.failed} failed · {adv.eInvoiceStats.cancelled} cancelled
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('EWAYBILL')}
                  className="rounded-xl border border-slate-200/80 bg-white p-4 text-left transition hover:border-[#0D59D9]"
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    E-Way Bill Status
                  </div>
                  <div className="mt-1 font-mono text-lg font-bold text-slate-900">
                    {adv.eWayBillStats.generated} Active · {adv.eWayBillStats.prepared} Prepared
                  </div>
                  <div className="mt-1 text-[11px] text-amber-700">
                    {adv.eWayBillStats.expiringWithin24h} expiring within 24h · {adv.eWayBillStats.expired} expired
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('AUDIT')}
                  className="rounded-xl border border-slate-200/80 bg-white p-4 text-left transition hover:border-[#0D59D9]"
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Pre-Filing Audit Issues
                  </div>
                  {adv.auditStats ? (
                    <>
                      <div className="mt-1 font-mono text-lg font-bold text-slate-900">
                        {adv.auditStats.criticalCount} Critical · {adv.auditStats.warningCount} Warnings
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        Period {adv.auditStats.period} · {adv.auditStats.resolvedCount} resolved
                      </div>
                    </>
                  ) : (
                    <div className="mt-1 text-xs text-slate-500">Run pre-filing GST audit →</div>
                  )}
                </button>
              </div>

              {/* Input vs Output Breakdown + Upcoming Due Dates */}
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
                <div className="rounded-xl border border-slate-200/80 bg-white p-5 xl:col-span-7">
                  <h3 className="mb-3 font-display text-sm font-bold text-slate-900">
                    Output GST vs Input Tax Credit (CGST / SGST / IGST Breakdown)
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2 font-medium">Tax Component</th>
                          <th className="px-3 py-2 text-right font-medium">CGST</th>
                          <th className="px-3 py-2 text-right font-medium">SGST</th>
                          <th className="px-3 py-2 text-right font-medium">IGST</th>
                          <th className="px-3 py-2 text-right font-medium">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                        <tr>
                          <td className="px-3 py-2.5 font-sans font-semibold text-slate-800">Output GST (Sales)</td>
                          <td className="px-3 py-2.5 text-right">{formatINR(adv.inputOutputSummary.outputCgst)}</td>
                          <td className="px-3 py-2.5 text-right">{formatINR(adv.inputOutputSummary.outputSgst)}</td>
                          <td className="px-3 py-2.5 text-right">{formatINR(adv.inputOutputSummary.outputIgst)}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-slate-900">{formatINR(adv.inputOutputSummary.outputTotal)}</td>
                        </tr>
                        <tr>
                          <td className="px-3 py-2.5 font-sans font-semibold text-slate-800">Gross Input GST (Purchases)</td>
                          <td className="px-3 py-2.5 text-right">{formatINR(adv.inputOutputSummary.inputCgst)}</td>
                          <td className="px-3 py-2.5 text-right">{formatINR(adv.inputOutputSummary.inputSgst)}</td>
                          <td className="px-3 py-2.5 text-right">{formatINR(adv.inputOutputSummary.inputIgst)}</td>
                          <td className="px-3 py-2.5 text-right font-semibold text-slate-700">{formatINR(adv.inputOutputSummary.inputTotal)}</td>
                        </tr>
                        <tr className="bg-emerald-50/40">
                          <td className="px-3 py-2.5 font-sans font-semibold text-emerald-800">Eligible ITC Available</td>
                          <td className="px-3 py-2.5 text-right text-emerald-700">{formatINR(adv.inputOutputSummary.eligibleItcCgst)}</td>
                          <td className="px-3 py-2.5 text-right text-emerald-700">{formatINR(adv.inputOutputSummary.eligibleItcSgst)}</td>
                          <td className="px-3 py-2.5 text-right text-emerald-700">{formatINR(adv.inputOutputSummary.eligibleItcIgst)}</td>
                          <td className="px-3 py-2.5 text-right font-bold text-emerald-700">{formatINR(adv.inputOutputSummary.eligibleItcTotal)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-slate-600">
                    <span>Ineligible ITC: <strong className="font-mono text-red-700">{formatINR(adv.inputOutputSummary.ineligibleItcTotal)}</strong></span>
                    <span>· Pending Review: <strong className="font-mono text-amber-700">{formatINR(adv.inputOutputSummary.pendingItcTotal)}</strong></span>
                    <span>· Reversed: <strong className="font-mono text-slate-800">{formatINR(adv.inputOutputSummary.reversedItcTotal)}</strong></span>
                    <span>· Challans Paid: <strong className="font-mono text-emerald-700">{formatINR(adv.inputOutputSummary.paidGstTotal)}</strong></span>
                  </div>
                </div>

                {/* Upcoming Due Dates */}
                <div className="rounded-xl border border-slate-200/80 bg-white p-5 xl:col-span-5">
                  <div className="mb-3 flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-[#0D59D9]" />
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      GST Return Due Dates ({adv.period})
                    </h3>
                  </div>
                  <div className="space-y-2.5">
                    {adv.upcomingDueDates.map((d) => (
                      <div key={d.code} className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5 text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">{d.title}</div>
                          <div className="text-[11px] text-slate-500">{d.description}</div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono font-semibold text-slate-800">
                            {new Date(d.dueDate).toLocaleDateString('en-IN')}
                          </div>
                          <span
                            className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              d.status === 'OVERDUE'
                                ? 'bg-red-100 text-red-700'
                                : d.status === 'DUE_SOON'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-blue-100 text-blue-700'
                            }`}
                          >
                            {d.daysRemaining < 0 ? `${Math.abs(d.daysRemaining)}d overdue` : `in ${d.daysRemaining}d`}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Tax Payments & Activity History */}
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <div className="rounded-xl border border-slate-200/80 bg-white p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      GST Challan & Statutory Tax Payments ({adv.taxPayments.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setGstPayModal(true)}
                      className="rounded-lg bg-[#0D59D9] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#0947B0]"
                    >
                      + Record Challan
                    </button>
                  </div>
                  {adv.taxPayments.length === 0 ? (
                    <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
                      No GST challan or paid statutory tax entries recorded yet.
                    </p>
                  ) : (
                    <div className="max-h-56 overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <tr>
                            <th className="px-2.5 py-2 font-medium">Challan / Ref</th>
                            <th className="px-2.5 py-2 font-medium">Period</th>
                            <th className="px-2.5 py-2 text-right font-medium">Amount</th>
                            <th className="px-2.5 py-2 font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {adv.taxPayments.map((p) => (
                            <tr key={p._id}>
                              <td className="px-2.5 py-2 font-mono font-semibold text-slate-800">{p.referenceNumber}</td>
                              <td className="px-2.5 py-2 text-slate-600">{p.period}</td>
                              <td className="px-2.5 py-2 text-right font-mono font-semibold tabular-nums">
                                {formatINR(p.totalAmount)}
                              </td>
                              <td className="px-2.5 py-2">
                                <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                                  {p.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-200/80 bg-white p-5">
                  <div className="mb-3 flex items-center gap-2">
                    <Activity className="h-4 w-4 text-[#0D59D9]" />
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      GST Activity History ({adv.activityHistory.length})
                    </h3>
                  </div>
                  {adv.activityHistory.length === 0 ? (
                    <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-500">
                      GST actions (ITC decisions, GSTR-2B imports, E-Invoice, E-Way Bill, Audits) appear here.
                    </p>
                  ) : (
                    <div className="max-h-56 space-y-2 overflow-y-auto text-xs">
                      {adv.activityHistory.map((log) => (
                        <div key={log._id} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                          <div className="flex items-center justify-between">
                            <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#0D59D9]">
                              {log.module}
                            </span>
                            <span className="font-mono text-[10px] text-slate-500">
                              {new Date(log.createdAt).toLocaleString('en-IN')}
                            </span>
                          </div>
                          <div className="mt-1 text-slate-800">{log.summary}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {activeTab === 'ITC' && <ItcManagementTab onNotify={setFeedback} />}
      {activeTab === 'GSTR2B' && <Gstr2bReconTab onNotify={setFeedback} />}
      {activeTab === 'EINVOICE' && <EInvoiceTab onNotify={setFeedback} />}
      {activeTab === 'EWAYBILL' && <EWayBillTab onNotify={setFeedback} />}
      {activeTab === 'AUDIT' && <GstAuditTab onNotify={setFeedback} />}

      {/* Import Accounting XML Modal */}
      <ModalDialog
        open={importModal}
        onClose={() => {
          if (!isImporting) setImportModal(false);
        }}
        title="Import Accounting XML Envelope"
      >
        <form onSubmit={handleImportTallyXml} className="space-y-4 text-xs">
          <p className="text-slate-600">
            Select a standard Accounting XML export or paste XML content. Ledgers, stock products and opening batches are imported with duplicate checks. Sales/Purchase vouchers need separate mapping.
          </p>
          {isImporting && (
            <div role="status" aria-live="polite" className="rounded-lg border border-blue-200 bg-blue-50 p-3">
              <div className="flex items-center justify-between text-xs font-semibold text-blue-900">
                <span>Importing XML records…</span>
                <span>Please keep this window open</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-blue-100">
                <div className="h-full w-1/3 animate-pulse rounded-full bg-[#0D59D9]" />
              </div>
              <p className="mt-2 text-[11px] text-blue-800">
                Large files may take a few minutes. The server processes stock batches in chunks.
              </p>
            </div>
          )}
          {importResult && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
              {importResult}
            </div>
          )}
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4">
            <input
              ref={xmlFileInputRef}
              id="accounting-xml-file"
              type="file"
              accept=".xml,text/xml,application/xml"
              className="hidden"
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                if (!file) return;

                if (!file.name.toLowerCase().endsWith('.xml')) {
                  setImportError('Please choose a valid .xml file.');
                  e.currentTarget.value = '';
                  return;
                }

                try {
                  const content = await file.text();
                  setImportFileName(file.name);
                  setImportXml(content);
                  setImportError('');
                } catch {
                  setImportError('Could not read this file. Please choose the XML file again.');
                }
              }}
            />
            <div className="flex flex-col items-center justify-center gap-3 rounded-lg px-4 py-5 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-100 text-[#0D59D9]">
                <Upload className="h-6 w-6" />
              </span>
              <div className="text-sm font-semibold text-slate-800">
                {importFileName || 'Upload Accounting XML file'}
              </div>
              <p className="text-[11px] text-slate-500">XML files only · Select a file from your device</p>
              <button
                type="button"
                onClick={() => xmlFileInputRef.current?.click()}
                className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#0D59D9] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0947B0] focus:outline-none focus:ring-2 focus:ring-blue-300"
              >
                <Upload className="h-4 w-4" />
                Choose XML File
              </button>
            </div>
          </div>
          <textarea
            required
            rows={8}
            value={importXml}
            onChange={(e) => setImportXml(e.target.value)}
            placeholder="<ENVELOPE>...</ENVELOPE>"
            className="w-full rounded-lg border border-slate-200 p-3 font-mono text-[11px]"
          />
          {importError && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {importError}
            </div>
          )}
          <button
            type="submit"
            disabled={isImporting || !importXml.trim()}
            className="w-full rounded-lg bg-[#0D59D9] py-3 font-semibold text-white transition hover:bg-[#0947B0] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isImporting ? 'Importing XML… Please wait' : 'Validate & Import XML'}
          </button>
        </form>
      </ModalDialog>

      {/* Record TDS/TCS Modal */}
      <ModalDialog open={tdsModal} onClose={() => setTdsModal(false)} title="Record TDS / TCS Statutory Tax">
        <form onSubmit={handleRecordTds} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">Tax Type</label>
              <select
                value={tdsType}
                onChange={(e) => setTdsType(e.target.value as 'TDS' | 'TCS')}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              >
                <option value="TDS">TDS Deducted</option>
                <option value="TCS">TCS Collected</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Challan / Section Ref</label>
              <input
                required
                value={tdsRef}
                onChange={(e) => setTdsRef(e.target.value)}
                placeholder="194C / CHN-2026"
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">Party Name</label>
            <input
              required
              value={tdsParty}
              onChange={(e) => setTdsParty(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium">Tax Amount (INR)</label>
            <input
              required
              type="number"
              min={1}
              value={tdsAmount}
              onChange={(e) => setTdsAmount(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
            />
          </div>
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white">
            Save Statutory Tax Record
          </button>
        </form>
      </ModalDialog>

      {/* Record GST Challan Payment Modal */}
      <ModalDialog open={gstPayModal} onClose={() => setGstPayModal(false)} title="Record GST Challan Payment (PMT-06)">
        <form onSubmit={handleRecordGstPayment} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium">Return Period</label>
              <input
                type="month"
                required
                value={payPeriod}
                onChange={(e) => setPayPeriod(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Challan / CPIN Number</label>
              <input
                required
                value={challanNo}
                onChange={(e) => setChallanNo(e.target.value)}
                placeholder="CPIN-2604000123"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">Payment Mode</label>
            <select
              value={payMode}
              onChange={(e) => setPayMode(e.target.value as typeof payMode)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            >
              <option value="BANK_TRANSFER">Bank Transfer / NEFT / NetBanking</option>
              <option value="UPI">UPI</option>
              <option value="CASH">Over-the-Counter Cash</option>
            </select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="mb-1 block font-medium">CGST Paid (INR)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={payCgst}
                onChange={(e) => setPayCgst(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">SGST Paid (INR)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={paySgst}
                onChange={(e) => setPaySgst(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">IGST Paid (INR)</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={payIgst}
                onChange={(e) => setPayIgst(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-2 font-mono"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium">Notes (Optional)</label>
            <input
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              placeholder="GSTR-3B tax settlement"
              className="w-full rounded-lg border border-slate-200 px-3 py-2"
            />
          </div>
          <button type="submit" className="w-full rounded-lg bg-[#0D59D9] py-2.5 font-semibold text-white hover:bg-[#0947B0]">
            Record GST Payment & Post Journal
          </button>
        </form>
      </ModalDialog>
    </PageFrame>
  );
}
