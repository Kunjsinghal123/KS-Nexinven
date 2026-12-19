import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import {
  Company,
  GSTActivityLog,
  GSTR2BImport,
  GSTReconciliation,
  GSTReconciliationItem,
  ITCRecord,
  Purchase,
} from '../models';
import { dec128ToNumber, dec128ToPaise, paiseToDec128 } from '../utils/decimal';
import { fromPaise, toPaise } from '../../shared/decimal';
import { recordAuditLog } from './accountingService';

export interface Parsed2bEntry {
  supplierGstin: string;
  supplierName: string;
  invoiceNo: string;
  invoiceDate: Date | null;
  invoiceType: string;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalValue: number;
}

function normalizeInvoiceNo(inv: string): string {
  return String(inv || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function parseFlexibleDate(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) return val;
  const str = String(val).trim();
  if (!str) return null;
  // Support DD-MM-YYYY or DD/MM/YYYY from GST portal JSON/Excel
  const ddmmyyyy = str.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (ddmmyyyy) {
    const d = new Date(`${ddmmyyyy[3]}-${ddmmyyyy[2]}-${ddmmyyyy[1]}T00:00:00.000Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

function numVal(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = Number(String(v ?? '0').replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : 0;
}

/**
 * Parses GSTN GSTR-2B JSON (standard portal structure or flat array) into normalized invoice rows.
 */
export function parseGstr2bJson(rawText: string): { gstin: string; period: string; entries: Parsed2bEntry[] } {
  const json = JSON.parse(rawText);
  const root = json?.data ?? json;
  const gstin = String(root?.gstin || json?.gstin || '').toUpperCase().trim();
  const rawPeriod = String(root?.rtnprd || json?.period || '');
  let period = '';
  if (/^\d{6}$/.test(rawPeriod)) {
    // GSTN rtnprd is MMYYYY (e.g. 042026 -> 2026-04)
    period = `${rawPeriod.slice(2, 6)}-${rawPeriod.slice(0, 2)}`;
  } else if (/^\d{4}-\d{2}$/.test(rawPeriod)) {
    period = rawPeriod;
  }

  const entries: Parsed2bEntry[] = [];

  // Standard GSTN GSTR-2B structure: data.docdata.b2b[]
  const b2bList = root?.docdata?.b2b || root?.b2b;
  if (Array.isArray(b2bList)) {
    for (const supplierBlock of b2bList) {
      const ctin = String(supplierBlock?.ctin || supplierBlock?.supplierGstin || '').toUpperCase().trim();
      const trdnm = String(supplierBlock?.trdnm || supplierBlock?.supplierName || '').trim();
      const invs = Array.isArray(supplierBlock?.inv) ? supplierBlock.inv : [];
      for (const inv of invs) {
        const items = Array.isArray(inv?.items) ? inv.items : null;
        let txval = numVal(inv?.txval);
        let igst = numVal(inv?.igst);
        let cgst = numVal(inv?.cgst);
        let sgst = numVal(inv?.sgst);
        if (items && items.length > 0 && txval === 0) {
          for (const it of items) {
            txval += numVal(it?.txval);
            igst += numVal(it?.igst);
            cgst += numVal(it?.cgst);
            sgst += numVal(it?.sgst);
          }
        }
        entries.push({
          supplierGstin: ctin,
          supplierName: trdnm || ctin || 'Unknown Supplier',
          invoiceNo: String(inv?.inum || inv?.invoiceNo || '').trim(),
          invoiceDate: parseFlexibleDate(inv?.dt || inv?.invoiceDate),
          invoiceType: String(inv?.typ || inv?.invoiceType || 'B2B').toUpperCase(),
          taxableValue: txval,
          cgst,
          sgst,
          igst,
          totalValue: numVal(inv?.val) || txval + cgst + sgst + igst,
        });
      }
    }
  } else {
    // Flat array format (array of invoice objects or { invoices: [...] } / { rows: [...] })
    const rows = Array.isArray(root)
      ? root
      : Array.isArray(root?.invoices)
        ? root.invoices
        : Array.isArray(root?.rows)
          ? root.rows
          : [];
    for (const r of rows) {
      if (!r || typeof r !== 'object') continue;
      const taxableValue = numVal(r.taxableValue ?? r.taxable ?? r.txval ?? r['Taxable Value']);
      const cgst = numVal(r.cgst ?? r.CGST);
      const sgst = numVal(r.sgst ?? r.SGST);
      const igst = numVal(r.igst ?? r.IGST);
      entries.push({
        supplierGstin: String(r.supplierGstin ?? r.gstin ?? r.ctin ?? r['Supplier GSTIN'] ?? '').toUpperCase().trim(),
        supplierName: String(r.supplierName ?? r.trdnm ?? r['Supplier Name'] ?? '').trim() || 'Supplier',
        invoiceNo: String(r.invoiceNo ?? r.inum ?? r.supplierBillNo ?? r['Invoice Number'] ?? '').trim(),
        invoiceDate: parseFlexibleDate(r.invoiceDate ?? r.dt ?? r['Invoice Date']),
        invoiceType: String(r.invoiceType ?? r.typ ?? 'B2B').toUpperCase(),
        taxableValue,
        cgst,
        sgst,
        igst,
        totalValue: numVal(r.totalValue ?? r.val) || taxableValue + cgst + sgst + igst,
      });
    }
  }

  const validEntries = entries.filter((e) => e.invoiceNo || e.supplierGstin);
  return { gstin, period, entries: validEntries };
}

export async function parseGstr2bSpreadsheet(buffer: Buffer, format: 'XLSX' | 'CSV'): Promise<Parsed2bEntry[]> {
  const wb = new ExcelJS.Workbook();
  if (format === 'CSV') {
    const { Readable } = await import('stream');
    await wb.csv.read(Readable.from(buffer));
  } else {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  }
  const ws = wb.worksheets[0];
  if (!ws) return [];

  const headerRow = ws.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell((cell, colNumber) => {
    headers[colNumber] = String(cell.value ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  });

  const pick = (rowObj: Record<string, unknown>, candidates: string[]) => {
    for (const c of candidates) {
      if (rowObj[c] !== undefined && rowObj[c] !== '') return rowObj[c];
    }
    return '';
  };

  const entries: Parsed2bEntry[] = [];
  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const obj: Record<string, unknown> = {};
    row.eachCell((cell, colNumber) => {
      const key = headers[colNumber];
      if (key) obj[key] = cell.value;
    });
    const invoiceNo = String(pick(obj, ['invoiceno', 'invoicenumber', 'inum', 'billno', 'supplierbillno'])).trim();
    const supplierGstin = String(pick(obj, ['suppliergstin', 'gstin', 'ctin', 'gstinofsupplier'])).toUpperCase().trim();
    if (!invoiceNo && !supplierGstin) return;
    const taxableValue = numVal(pick(obj, ['taxablevalue', 'taxable', 'txval']));
    const cgst = numVal(pick(obj, ['cgst', 'cgstamount']));
    const sgst = numVal(pick(obj, ['sgst', 'sgstamount']));
    const igst = numVal(pick(obj, ['igst', 'igstamount']));
    entries.push({
      supplierGstin,
      supplierName: String(pick(obj, ['suppliername', 'tradename', 'trdnm', 'partyname']) || supplierGstin || 'Supplier').trim(),
      invoiceNo,
      invoiceDate: parseFlexibleDate(pick(obj, ['invoicedate', 'date', 'dt'])),
      invoiceType: String(pick(obj, ['invoicetype', 'type', 'typ']) || 'B2B').toUpperCase(),
      taxableValue,
      cgst,
      sgst,
      igst,
      totalValue: numVal(pick(obj, ['invoicevalue', 'totalvalue', 'val'])) || taxableValue + cgst + sgst + igst,
    });
  });
  return entries;
}

export async function importAndReconcileGstr2b(params: {
  companyId: string;
  period: string;
  filename: string;
  format: 'JSON' | 'XLSX' | 'CSV';
  buffer: Buffer;
  toleranceAmount?: number;
  userId: string;
  userEmail: string;
}) {
  const company = await Company.findById(params.companyId).lean();
  if (!company) throw new Error('Company not found');

  let parsedEntries: Parsed2bEntry[] = [];
  let portalGstin = company.gstin || '';
  let detectedPeriod = params.period;

  if (params.format === 'JSON') {
    const res = parseGstr2bJson(params.buffer.toString('utf8'));
    parsedEntries = res.entries;
    if (res.gstin) portalGstin = res.gstin;
    if (res.period && !params.period) detectedPeriod = res.period;
  } else {
    parsedEntries = await parseGstr2bSpreadsheet(params.buffer, params.format);
  }

  if (parsedEntries.length === 0) {
    const failed = await GSTR2BImport.create({
      companyId: params.companyId,
      period: detectedPeriod,
      filename: params.filename,
      format: params.format,
      gstin: portalGstin,
      totalRows: 0,
      status: 'FAILED',
      errorMessage: 'No valid GSTR-2B invoice rows found in uploaded file.',
      importedBy: params.userId,
    });
    throw new Error(`No valid GSTR-2B invoice rows found (Import ID ${failed._id}).`);
  }

  let totalTaxableP = 0;
  let totalCgstP = 0;
  let totalSgstP = 0;
  let totalIgstP = 0;
  for (const e of parsedEntries) {
    totalTaxableP += toPaise(e.taxableValue);
    totalCgstP += toPaise(e.cgst);
    totalSgstP += toPaise(e.sgst);
    totalIgstP += toPaise(e.igst);
  }

  const importDoc = await GSTR2BImport.create({
    companyId: params.companyId,
    period: detectedPeriod,
    filename: params.filename,
    format: params.format,
    gstin: portalGstin,
    totalRows: parsedEntries.length,
    totalTaxableValue: paiseToDec128(totalTaxableP),
    totalCgst: paiseToDec128(totalCgstP),
    totalSgst: paiseToDec128(totalSgstP),
    totalIgst: paiseToDec128(totalIgstP),
    entries: parsedEntries,
    status: 'IMPORTED',
    importedBy: params.userId,
  });

  const reconResult = await runGstr2bReconciliation({
    companyId: params.companyId,
    importId: String(importDoc._id),
    period: detectedPeriod,
    toleranceAmount: params.toleranceAmount ?? 1.0,
    userId: params.userId,
    userEmail: params.userEmail,
  });

  return { importDoc, ...reconResult };
}

export async function runGstr2bReconciliation(params: {
  companyId: string;
  importId: string;
  period: string;
  toleranceAmount: number;
  userId: string;
  userEmail: string;
}) {
  const importDoc = await GSTR2BImport.findOne({ _id: params.importId, companyId: params.companyId }).lean();
  if (!importDoc) throw new Error('GSTR-2B import record not found');

  const portalEntries = (importDoc.entries || []) as Parsed2bEntry[];
  const tolerancePaise = Math.max(0, toPaise(params.toleranceAmount));

  // Match against active purchases (prioritize period purchases, or all non-returned purchases if needed)
  const allPurchases = await Purchase.find({
    companyId: params.companyId,
    returnStatus: { $ne: 'RETURNED' },
  }).lean();

  const periodPurchases = allPurchases.filter((p) => {
    const pPeriod = new Date(p.date).toISOString().slice(0, 7);
    return pPeriod === params.period;
  });
  const bookPurchases = periodPurchases.length > 0 ? periodPurchases : allPurchases;

  // Duplicate detection in Books and in 2B
  const bookKeyCounts = new Map<string, number>();
  for (const p of bookPurchases) {
    const key = `${(p.supplierGstin || '').toUpperCase()}|${normalizeInvoiceNo(p.supplierBillNo || p.billNumber)}`;
    bookKeyCounts.set(key, (bookKeyCounts.get(key) || 0) + 1);
  }
  const portalKeyCounts = new Map<string, number>();
  for (const e of portalEntries) {
    const key = `${e.supplierGstin.toUpperCase()}|${normalizeInvoiceNo(e.invoiceNo)}`;
    portalKeyCounts.set(key, (portalKeyCounts.get(key) || 0) + 1);
  }

  const matchedPortalIndices = new Set<number>();
  const itemsToCreate: Array<Record<string, unknown>> = [];

  let matchedCount = 0;
  let missingIn2bCount = 0;
  let missingInBooksCount = 0;
  let mismatchedCount = 0;
  let duplicateCount = 0;
  let gstinDiffCount = 0;
  let invoiceNoDiffCount = 0;
  let taxableDiffCount = 0;
  let taxDiffCount = 0;

  for (const p of bookPurchases) {
    const bookInv = p.supplierBillNo || p.billNumber;
    const bookInvNorm = normalizeInvoiceNo(bookInv);
    const bookGstin = (p.supplierGstin || '').toUpperCase().trim();
    const bookKey = `${bookGstin}|${bookInvNorm}`;

    const bookTaxableP = dec128ToPaise(p.taxableTotal);
    const bookCgstP = dec128ToPaise(p.cgstTotal);
    const bookSgstP = dec128ToPaise(p.sgstTotal);
    const bookIgstP = dec128ToPaise(p.igstTotal);

    // Priority 1: Exact GSTIN + normalized invoice no
    let matchIdx = portalEntries.findIndex(
      (e, idx) =>
        !matchedPortalIndices.has(idx) &&
        e.supplierGstin.toUpperCase() === bookGstin &&
        normalizeInvoiceNo(e.invoiceNo) === bookInvNorm
    );

    // Priority 2: Invoice no exact/normalized match with GSTIN difference
    if (matchIdx === -1 && bookInvNorm) {
      matchIdx = portalEntries.findIndex(
        (e, idx) =>
          !matchedPortalIndices.has(idx) &&
          normalizeInvoiceNo(e.invoiceNo) === bookInvNorm
      );
    }

    // Priority 3: Same GSTIN + close taxable value (invoice number typo/prefix difference)
    if (matchIdx === -1 && bookGstin) {
      matchIdx = portalEntries.findIndex(
        (e, idx) =>
          !matchedPortalIndices.has(idx) &&
          e.supplierGstin.toUpperCase() === bookGstin &&
          Math.abs(toPaise(e.taxableValue) - bookTaxableP) <= Math.max(tolerancePaise, 1000)
      );
    }

    if (matchIdx === -1) {
      missingIn2bCount++;
      itemsToCreate.push({
        companyId: params.companyId,
        importId: importDoc._id,
        period: params.period,
        purchaseId: p._id,
        supplierId: p.supplierId,
        supplierName: p.supplierName,
        supplierGstinBook: bookGstin,
        supplierGstin2b: '',
        invoiceNoBook: bookInv,
        invoiceNo2b: '',
        invoiceDateBook: p.date,
        invoiceDate2b: null,
        invoiceType: 'B2B',
        taxableBook: p.taxableTotal,
        taxable2b: paiseToDec128(0),
        cgstBook: p.cgstTotal,
        cgst2b: paiseToDec128(0),
        sgstBook: p.sgstTotal,
        sgst2b: paiseToDec128(0),
        igstBook: p.igstTotal,
        igst2b: paiseToDec128(0),
        matchCategory: 'MISSING_IN_2B',
        mismatchReasons: ['MISSING_IN_GSTR2B'],
        reviewStatus: 'PENDING',
      });
      continue;
    }

    matchedPortalIndices.add(matchIdx);
    const e = portalEntries[matchIdx];
    const portalTaxableP = toPaise(e.taxableValue);
    const portalCgstP = toPaise(e.cgst);
    const portalSgstP = toPaise(e.sgst);
    const portalIgstP = toPaise(e.igst);

    const reasons: string[] = [];
    const isBookDup = (bookKeyCounts.get(bookKey) || 0) > 1;
    const isPortalDup = (portalKeyCounts.get(`${e.supplierGstin.toUpperCase()}|${normalizeInvoiceNo(e.invoiceNo)}`) || 0) > 1;
    if (isBookDup) reasons.push('DUPLICATE_IN_BOOKS');
    if (isPortalDup) reasons.push('DUPLICATE_IN_2B');
    if (bookGstin !== e.supplierGstin.toUpperCase()) {
      reasons.push('GSTIN_DIFF');
      gstinDiffCount++;
    }
    if (bookInv.trim().toUpperCase() !== e.invoiceNo.trim().toUpperCase()) {
      reasons.push('INVOICE_NO_DIFF');
      invoiceNoDiffCount++;
    }
    if (Math.abs(bookTaxableP - portalTaxableP) > tolerancePaise) {
      reasons.push('TAXABLE_VALUE_DIFF');
      taxableDiffCount++;
    }
    if (Math.abs(bookCgstP - portalCgstP) > tolerancePaise) {
      reasons.push('CGST_DIFF');
    }
    if (Math.abs(bookSgstP - portalSgstP) > tolerancePaise) {
      reasons.push('SGST_DIFF');
    }
    if (Math.abs(bookIgstP - portalIgstP) > tolerancePaise) {
      reasons.push('IGST_DIFF');
    }
    if (reasons.some((r) => ['CGST_DIFF', 'SGST_DIFF', 'IGST_DIFF'].includes(r))) {
      taxDiffCount++;
    }

    let matchCategory: 'MATCHED' | 'MISMATCHED' | 'DUPLICATE' = 'MATCHED';
    if (isBookDup || isPortalDup) {
      matchCategory = 'DUPLICATE';
      duplicateCount++;
    } else if (reasons.length > 0) {
      matchCategory = 'MISMATCHED';
      mismatchedCount++;
    } else {
      matchedCount++;
    }

    itemsToCreate.push({
      companyId: params.companyId,
      importId: importDoc._id,
      period: params.period,
      purchaseId: p._id,
      supplierId: p.supplierId,
      supplierName: p.supplierName || e.supplierName,
      supplierGstinBook: bookGstin,
      supplierGstin2b: e.supplierGstin,
      invoiceNoBook: bookInv,
      invoiceNo2b: e.invoiceNo,
      invoiceDateBook: p.date,
      invoiceDate2b: e.invoiceDate,
      invoiceType: e.invoiceType || 'B2B',
      taxableBook: p.taxableTotal,
      taxable2b: paiseToDec128(portalTaxableP),
      cgstBook: p.cgstTotal,
      cgst2b: paiseToDec128(portalCgstP),
      sgstBook: p.sgstTotal,
      sgst2b: paiseToDec128(portalSgstP),
      igstBook: p.igstTotal,
      igst2b: paiseToDec128(portalIgstP),
      matchCategory,
      mismatchReasons: reasons,
      reviewStatus: matchCategory === 'MATCHED' ? 'ACCEPTED' : 'PENDING',
    });
  }

  // Remaining portal entries are missing in Books
  portalEntries.forEach((e, idx) => {
    if (matchedPortalIndices.has(idx)) return;
    missingInBooksCount++;
    const isPortalDup =
      (portalKeyCounts.get(`${e.supplierGstin.toUpperCase()}|${normalizeInvoiceNo(e.invoiceNo)}`) || 0) > 1;
    itemsToCreate.push({
      companyId: params.companyId,
      importId: importDoc._id,
      period: params.period,
      purchaseId: null,
      supplierId: null,
      supplierName: e.supplierName,
      supplierGstinBook: '',
      supplierGstin2b: e.supplierGstin,
      invoiceNoBook: '',
      invoiceNo2b: e.invoiceNo,
      invoiceDateBook: null,
      invoiceDate2b: e.invoiceDate,
      invoiceType: e.invoiceType || 'B2B',
      taxableBook: paiseToDec128(0),
      taxable2b: paiseToDec128(toPaise(e.taxableValue)),
      cgstBook: paiseToDec128(0),
      cgst2b: paiseToDec128(toPaise(e.cgst)),
      sgstBook: paiseToDec128(0),
      sgst2b: paiseToDec128(toPaise(e.sgst)),
      igstBook: paiseToDec128(0),
      igst2b: paiseToDec128(toPaise(e.igst)),
      matchCategory: isPortalDup ? 'DUPLICATE' : 'MISSING_IN_BOOKS',
      mismatchReasons: isPortalDup ? ['DUPLICATE_IN_2B', 'MISSING_IN_BOOKS'] : ['MISSING_IN_BOOKS'],
      reviewStatus: 'PENDING',
    });
  });

  const session = await mongoose.startSession();
  try {
    let reconciliationDoc: any = null;
    await session.withTransaction(async () => {
      const [recon] = await GSTReconciliation.create(
        [
          {
            companyId: params.companyId,
            importId: importDoc._id,
            period: params.period,
            toleranceAmount: paiseToDec128(tolerancePaise),
            totalBookInvoices: bookPurchases.length,
            totalPortalInvoices: portalEntries.length,
            matchedCount,
            missingIn2bCount,
            missingInBooksCount,
            mismatchedCount,
            duplicateCount,
            gstinDiffCount,
            invoiceNoDiffCount,
            taxableDiffCount,
            taxDiffCount,
            status: 'COMPLETED',
            runBy: params.userId,
          },
        ],
        { session }
      );

      if (itemsToCreate.length > 0) {
        await GSTReconciliationItem.insertMany(
          itemsToCreate.map((it) => ({ ...it, reconciliationId: recon._id })),
          { session }
        );
      }

      await GSTR2BImport.updateOne(
        { _id: importDoc._id, companyId: params.companyId },
        { $set: { status: 'RECONCILED' } },
        { session }
      );

      // Note: Do NOT automatically claim ITC or modify filed returns!
      // Only update reconciliation metadata flags on ITCRecord if not manually finalized.
      for (const item of itemsToCreate) {
        if (!item.purchaseId) continue;
        await ITCRecord.updateOne(
          { companyId: params.companyId, purchaseId: item.purchaseId },
          { $set: { gstr2bMatched: item.matchCategory === 'MATCHED' } },
          { session }
        );
      }

      await GSTActivityLog.create(
        [
          {
            companyId: params.companyId,
            userId: params.userId,
            userEmail: params.userEmail,
            module: 'GSTR2B',
            action: 'GSTR2B_RECONCILIATION_RUN',
            entityType: 'GSTReconciliation',
            entityId: String(recon._id),
            referenceNumber: params.period,
            summary: `Reconciled ${bookPurchases.length} book bills vs ${portalEntries.length} GSTR-2B rows: ${matchedCount} matched, ${mismatchedCount} mismatched, ${missingIn2bCount} missing in 2B, ${missingInBooksCount} missing in books, ${duplicateCount} duplicates.`,
          },
        ],
        { session }
      );

      await recordAuditLog(
        {
          companyId: params.companyId,
          userId: params.userId,
          userEmail: params.userEmail,
          action: 'GSTR2B_RECONCILE',
          module: 'GST_COMPLIANCE',
          entityType: 'GSTReconciliation',
          entityId: String(recon._id),
          summary: `GSTR-2B reconciliation completed for ${params.period}`,
        },
        session
      );

      reconciliationDoc = recon;
    });

    const items = await GSTReconciliationItem.find({
      companyId: params.companyId,
      reconciliationId: reconciliationDoc._id,
    }).lean();

    return {
      reconciliation: {
        ...reconciliationDoc.toObject(),
        _id: String(reconciliationDoc._id),
        toleranceAmount: dec128ToNumber(reconciliationDoc.toleranceAmount),
      },
      items: items.map(formatReconItem),
    };
  } finally {
    await session.endSession();
  }
}

function formatReconItem(i: any) {
  return {
    _id: String(i._id),
    reconciliationId: String(i.reconciliationId),
    purchaseId: i.purchaseId ? String(i.purchaseId) : null,
    supplierName: i.supplierName,
    supplierGstinBook: i.supplierGstinBook,
    supplierGstin2b: i.supplierGstin2b,
    invoiceNoBook: i.invoiceNoBook,
    invoiceNo2b: i.invoiceNo2b,
    invoiceDateBook: i.invoiceDateBook,
    invoiceDate2b: i.invoiceDate2b,
    invoiceType: i.invoiceType,
    taxableBook: dec128ToNumber(i.taxableBook),
    taxable2b: dec128ToNumber(i.taxable2b),
    cgstBook: dec128ToNumber(i.cgstBook),
    cgst2b: dec128ToNumber(i.cgst2b),
    sgstBook: dec128ToNumber(i.sgstBook),
    sgst2b: dec128ToNumber(i.sgst2b),
    igstBook: dec128ToNumber(i.igstBook),
    igst2b: dec128ToNumber(i.igst2b),
    matchCategory: i.matchCategory,
    mismatchReasons: i.mismatchReasons || [],
    reviewStatus: i.reviewStatus,
    reviewNote: i.reviewNote || '',
    reviewedAt: i.reviewedAt,
  };
}

export async function getGstr2bWorkspace(params: { companyId: string; reconciliationId?: string }) {
  const [imports, reconciliations] = await Promise.all([
    GSTR2BImport.find({ companyId: params.companyId })
      .select('-entries')
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
    GSTReconciliation.find({ companyId: params.companyId }).sort({ createdAt: -1 }).limit(20).lean(),
  ]);

  const activeRecon = params.reconciliationId
    ? reconciliations.find((r) => String(r._id) === params.reconciliationId) || reconciliations[0]
    : reconciliations[0];

  const items = activeRecon
    ? await GSTReconciliationItem.find({
        companyId: params.companyId,
        reconciliationId: activeRecon._id,
      }).lean()
    : [];

  return {
    imports: imports.map((imp) => ({
      _id: String(imp._id),
      period: imp.period,
      filename: imp.filename,
      format: imp.format,
      gstin: imp.gstin,
      totalRows: imp.totalRows,
      totalTaxableValue: dec128ToNumber(imp.totalTaxableValue),
      totalCgst: dec128ToNumber(imp.totalCgst),
      totalSgst: dec128ToNumber(imp.totalSgst),
      totalIgst: dec128ToNumber(imp.totalIgst),
      status: imp.status,
      createdAt: imp.createdAt,
    })),
    reconciliations: reconciliations.map((r) => ({
      ...r,
      _id: String(r._id),
      importId: String(r.importId),
      toleranceAmount: dec128ToNumber(r.toleranceAmount),
    })),
    activeReconciliation: activeRecon
      ? {
          ...activeRecon,
          _id: String(activeRecon._id),
          importId: String(activeRecon.importId),
          toleranceAmount: dec128ToNumber(activeRecon.toleranceAmount),
        }
      : null,
    items: items.map(formatReconItem),
  };
}

export async function reviewGstr2bItem(params: {
  companyId: string;
  itemId: string;
  reviewStatus: 'ACCEPTED' | 'REJECTED' | 'PENDING';
  reviewNote?: string;
  userId: string;
  userEmail: string;
}) {
  const item = await GSTReconciliationItem.findOne({ _id: params.itemId, companyId: params.companyId });
  if (!item) throw new Error('Reconciliation item not found');

  const prev = item.reviewStatus;
  item.reviewStatus = params.reviewStatus;
  item.reviewNote = params.reviewNote || '';
  item.reviewedBy = new mongoose.Types.ObjectId(params.userId);
  item.reviewedAt = new Date();
  await item.save();

  // Internal NEXINVEN review status update (explicitly NOT a GST portal IMS action and does NOT auto-claim ITC)
  await GSTActivityLog.create({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    module: 'GSTR2B',
    action: `GSTR2B_ITEM_${params.reviewStatus}`,
    entityType: 'GSTReconciliationItem',
    entityId: String(item._id),
    referenceNumber: item.invoiceNoBook || item.invoiceNo2b,
    summary: `Internal NEXINVEN review for ${item.invoiceNoBook || item.invoiceNo2b} (${item.supplierName}): ${prev} -> ${params.reviewStatus}`,
  });

  return formatReconItem(item);
}
