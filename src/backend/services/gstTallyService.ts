import mongoose from 'mongoose';
import { XMLBuilder, XMLParser } from 'fast-xml-parser';
import {
  Account,
  Branch,
  Category,
  Company,
  JournalEntry,
  Product,
  StockBatch,
  Warehouse,
  Purchase,
  PurchaseItem,
  Sale,
  SaleItem,
  TallySyncLog,
  TaxRecord,
} from '../models';
import { dec128ToNumber, dec128ToPaise } from '../utils/decimal';
import { fromPaise } from '../../shared/decimal';
import { recordAuditLog } from './accountingService';

const asAmount = (value: unknown): number => dec128ToNumber(value as never);
const money = (value: unknown): string => asAmount(value).toFixed(2);
const tallyDate = (value: Date | string): string => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid voucher date: ${String(value)}`);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
};
const safeName = (value: unknown, fallback: string): string => {
  const name = String(value ?? '').trim();
  return name || fallback;
};
const accountParent = (type: string): string => {
  switch (type) {
    case 'ASSET': return 'Current Assets';
    case 'LIABILITY': return 'Current Liabilities';
    case 'EQUITY': return 'Capital Account';
    case 'INCOME': return 'Sales Accounts';
    case 'EXPENSE': return 'Indirect Expenses';
    default: return 'Suspense Account';
  }
};
const voucherTypeForJournal = (type: string): string => {
  switch (type) {
    case 'SALES': return 'Sales';
    case 'PURCHASE': return 'Purchase';
    case 'RECEIPT': return 'Receipt';
    case 'PAYMENT': return 'Payment';
    case 'JOURNAL': return 'Journal';
    case 'SALES_RETURN': return 'Credit Note';
    case 'PURCHASE_RETURN': return 'Debit Note';
    case 'EXPENSE': return 'Payment';
    case 'OPENING': return 'Journal';
    default: return 'Journal';
  }
};
const ledgerEntry = (ledgerName: string, debit: number, credit: number) => ({
  LEDGERNAME: ledgerName,
  ISDEEMEDPOSITIVE: debit > 0 ? 'Yes' : 'No',
  AMOUNT: debit > 0 ? `-${debit.toFixed(2)}` : credit.toFixed(2),
});

export async function getGstComplianceSummary(companyId: string, period?: string) {
  const activePeriod = period || new Date().toISOString().slice(0, 7);

  const [sales, purchases, taxRecords] = await Promise.all([
    Sale.find({ companyId, status: { $in: ['COMPLETED', 'PARTIAL_RETURN'] } }).lean(),
    Purchase.find({ companyId, returnStatus: { $ne: 'RETURNED' } }).lean(),
    TaxRecord.find({ companyId }).sort({ date: -1 }).lean(),
  ]);

  let outputTaxablePaise = 0;
  let outputCgstPaise = 0;
  let outputSgstPaise = 0;
  let outputIgstPaise = 0;

  for (const s of sales) {
    outputTaxablePaise += dec128ToPaise(s.taxableTotal);
    outputCgstPaise += dec128ToPaise(s.cgstTotal);
    outputSgstPaise += dec128ToPaise(s.sgstTotal);
    outputIgstPaise += dec128ToPaise(s.igstTotal);
  }

  let matchedPaise = 0;
  let missingPaise = 0;
  let mismatchPaise = 0;
  let eligibleItcCgstPaise = 0;
  let eligibleItcSgstPaise = 0;
  let eligibleItcIgstPaise = 0;

  const mismatchedInvoices = [];

  for (const p of purchases) {
    const grandPaise = dec128ToPaise(p.grandTotal);
    const status = p.gstr2bStatus || 'MATCHED';
    if (status === 'MATCHED' || status === 'ACCEPTED') {
      matchedPaise += grandPaise;
      eligibleItcCgstPaise += dec128ToPaise(p.cgstTotal);
      eligibleItcSgstPaise += dec128ToPaise(p.sgstTotal);
      eligibleItcIgstPaise += dec128ToPaise(p.igstTotal);
    } else if (status === 'MISSING_IN_2B') {
      missingPaise += grandPaise;
      mismatchedInvoices.push({
        _id: String(p._id),
        billNumber: p.billNumber,
        supplierBillNo: p.supplierBillNo || p.billNumber,
        supplierName: p.supplierName,
        supplierGstin: p.supplierGstin,
        amount: fromPaise(grandPaise),
        reportedAmount: dec128ToNumber(p.gstr2bReportedAmount),
        issue: 'Not in 2B',
        gstr2bStatus: status,
        date: p.date,
      });
    } else {
      mismatchPaise += grandPaise;
      mismatchedInvoices.push({
        _id: String(p._id),
        billNumber: p.billNumber,
        supplierBillNo: p.supplierBillNo || p.billNumber,
        supplierName: p.supplierName,
        supplierGstin: p.supplierGstin,
        amount: fromPaise(grandPaise),
        reportedAmount: dec128ToNumber(p.gstr2bReportedAmount),
        issue: status === 'HOLD_ITC' ? 'ITC Held' : 'Amount Diff.',
        gstr2bStatus: status,
        date: p.date,
      });
    }
  }

  const totalPurchasePaise = Math.max(1, matchedPaise + missingPaise + mismatchPaise);
  const matchedPct = purchases.length === 0 ? 100 : Math.round((matchedPaise / totalPurchasePaise) * 100);
  const missingPct = purchases.length === 0 ? 0 : Math.round((missingPaise / totalPurchasePaise) * 100);
  const mismatchPct = purchases.length === 0 ? 0 : Math.max(0, 100 - matchedPct - missingPct);

  const totalOutputTaxPaise = outputCgstPaise + outputSgstPaise + outputIgstPaise;
  const totalEligibleItcPaise = eligibleItcCgstPaise + eligibleItcSgstPaise + eligibleItcIgstPaise;
  const netPayablePaise = Math.max(0, totalOutputTaxPaise - totalEligibleItcPaise);

  const tdsTotalPaise = taxRecords
    .filter((t) => t.taxType === 'TDS')
    .reduce((s, t) => s + dec128ToPaise(t.tdsOrTcsAmount), 0);
  const tcsTotalPaise = taxRecords
    .filter((t) => t.taxType === 'TCS')
    .reduce((s, t) => s + dec128ToPaise(t.tdsOrTcsAmount), 0);

  return {
    period: activePeriod,
    gstr1: {
      invoiceCount: sales.length,
      taxableValue: fromPaise(outputTaxablePaise),
      cgst: fromPaise(outputCgstPaise),
      sgst: fromPaise(outputSgstPaise),
      igst: fromPaise(outputIgstPaise),
      totalTax: fromPaise(totalOutputTaxPaise),
      b2bInvoices: sales.filter((s) => Boolean(s.customerGstin)).length,
      b2cInvoices: sales.filter((s) => !s.customerGstin).length,
    },
    gstr2b: {
      totalPurchasesCount: purchases.length,
      matchedPercent: matchedPct,
      missingPercent: missingPct,
      mismatchPercent: mismatchPct,
      matchedAmount: fromPaise(matchedPaise),
      missingAmount: fromPaise(missingPaise),
      mismatchAmount: fromPaise(mismatchPaise),
      mismatchedInvoices,
    },
    gstr3b: {
      outwardTaxable: fromPaise(outputTaxablePaise),
      outputTax: fromPaise(totalOutputTaxPaise),
      eligibleItc: fromPaise(totalEligibleItcPaise),
      netGstPayable: fromPaise(netPayablePaise),
      tdsTotal: fromPaise(tdsTotalPaise),
      tcsTotal: fromPaise(tcsTotalPaise),
    },
    taxRecords: taxRecords.slice(0, 50).map((t) => ({
      _id: String(t._id),
      taxType: t.taxType,
      period: t.period,
      referenceNumber: t.referenceNumber,
      partyName: t.partyName,
      partyGstin: t.partyGstin,
      hsnCode: t.hsnCode,
      gstRate: t.gstRate,
      taxableValue: dec128ToNumber(t.taxableValue),
      cgst: dec128ToNumber(t.cgst),
      sgst: dec128ToNumber(t.sgst),
      igst: dec128ToNumber(t.igst),
      tdsOrTcsAmount: dec128ToNumber(t.tdsOrTcsAmount),
      status: t.status,
      date: t.date,
    })),
  };
}

export async function generateTallyExportXml(params: {
  companyId: string;
  financialYear: string;
  includeVouchers: boolean;
  includeGstMasters: boolean;
  includeStockItems: boolean;
  userId?: string;
}) {
  const company = await Company.findById(params.companyId).lean();
  if (!company) throw new Error('Company not found');

  const startYear = Number(params.financialYear.slice(0, 4));
  if (!/^\d{4}-\d{2}$/.test(params.financialYear) || !Number.isFinite(startYear)) {
    throw new Error('Invalid financial year. Expected format YYYY-YY, e.g. 2026-27');
  }
  const fyStart = new Date(Date.UTC(startYear, 3, 1));
  const fyEnd = new Date(Date.UTC(startYear + 1, 3, 1));
  const messages: Record<string, unknown>[] = [];
  let recordsCount = 0;
  const add = (tag: string, value: Record<string, unknown>) => {
    messages.push({ TALLYMESSAGE: { '@_xmlns:UDF': 'TallyUDF', [tag]: value } });
    recordsCount += 1;
  };

  // Export ledger masters independently of voucher export: vouchers need these masters.
  const accounts = await Account.find({ companyId: params.companyId, isDeleted: false, isActive: { $ne: false } }).lean();
  const ledgerNames = new Set<string>();
  for (const acc of accounts) {
    ledgerNames.add(acc.name.toLowerCase());
    add('LEDGER', {
      '@_NAME': acc.name,
      '@_ACTION': 'Create',
      NAME: acc.name,
      PARENT: accountParent(acc.type),
      OPENINGBALANCE: money(acc.openingBalance),
    });
  }

  if (params.includeVouchers) {
    const [journals, sales, purchases] = await Promise.all([
      JournalEntry.find({ companyId: params.companyId, financialYear: params.financialYear }).sort({ date: 1 }).limit(5000).lean(),
      Sale.find({ companyId: params.companyId, date: { $gte: fyStart, $lt: fyEnd }, status: { $in: ['COMPLETED', 'PARTIAL_RETURN'] }, documentType: { $nin: ['QUOTATION', 'PROFORMA'] } }).sort({ date: 1 }).limit(5000).lean(),
      Purchase.find({ companyId: params.companyId, date: { $gte: fyStart, $lt: fyEnd }, returnStatus: { $ne: 'RETURNED' } }).sort({ date: 1 }).limit(5000).lean(),
    ]);

    const saleIds = sales.map((x) => x._id);
    const purchaseIds = purchases.map((x) => x._id);
    const [saleItems, purchaseItems] = await Promise.all([
      SaleItem.find({ companyId: params.companyId, saleId: { $in: saleIds } }).lean(),
      PurchaseItem.find({ companyId: params.companyId, purchaseId: { $in: purchaseIds } }).lean(),
    ]);
    const saleItemsById = new Map<string, typeof saleItems>();
    const purchaseItemsById = new Map<string, typeof purchaseItems>();
    for (const item of saleItems) {
      const key = String(item.saleId);
      saleItemsById.set(key, [...(saleItemsById.get(key) || []), item]);
    }
    for (const item of purchaseItems) {
      const key = String(item.purchaseId);
      purchaseItemsById.set(key, [...(purchaseItemsById.get(key) || []), item]);
    }

    // Party and standard trading ledgers are created as masters if missing.
    const partyNames = new Set<string>();
    for (const s of sales) partyNames.add(safeName(s.customerName, 'Walk-in Customer'));
    for (const p of purchases) partyNames.add(safeName(p.supplierName, 'Supplier'));
    for (const name of partyNames) {
      if (ledgerNames.has(name.toLowerCase())) continue;
      add('LEDGER', { '@_NAME': name, '@_ACTION': 'Create', NAME: name, PARENT: 'Sundry Debtors' });
      ledgerNames.add(name.toLowerCase());
    }
    for (const [name, parent] of [['NEXINVEN Sales', 'Sales Accounts'], ['NEXINVEN Purchase', 'Purchase Accounts'], ['NEXINVEN Output CGST', 'Duties & Taxes'], ['NEXINVEN Output SGST', 'Duties & Taxes'], ['NEXINVEN Output IGST', 'Duties & Taxes'], ['NEXINVEN Input CGST', 'Duties & Taxes'], ['NEXINVEN Input SGST', 'Duties & Taxes'], ['NEXINVEN Input IGST', 'Duties & Taxes']] as const) {
      if (!ledgerNames.has(name.toLowerCase())) {
        add('LEDGER', { '@_NAME': name, '@_ACTION': 'Create', NAME: name, PARENT: parent });
        ledgerNames.add(name.toLowerCase());
      }
    }

    for (const s of sales) {
      const party = safeName(s.customerName, 'Walk-in Customer');
      const entries: Record<string, unknown>[] = [ledgerEntry(party, asAmount(s.grandTotal), 0)];
      entries.push(ledgerEntry('NEXINVEN Sales', 0, asAmount(s.taxableTotal)));
      if (asAmount(s.cgstTotal)) entries.push(ledgerEntry('NEXINVEN Output CGST', 0, asAmount(s.cgstTotal)));
      if (asAmount(s.sgstTotal)) entries.push(ledgerEntry('NEXINVEN Output SGST', 0, asAmount(s.sgstTotal)));
      if (asAmount(s.igstTotal)) entries.push(ledgerEntry('NEXINVEN Output IGST', 0, asAmount(s.igstTotal)));
      const items = saleItemsById.get(String(s._id)) || [];
      const inventoryEntries = items.map((item) => ({
        STOCKITEMNAME: safeName(item.productName, 'Stock Item'),
        ISDEEMEDPOSITIVE: 'No',
        RATE: `${money(item.unitPrice)}/${item.unit || 'PCS'}`,
        ACTUALQTY: `${Math.max(0, Number(item.qty) - Number(item.returnedQty || 0))} ${item.unit || 'PCS'}`,
        BILLEDQTY: `${Math.max(0, Number(item.qty) - Number(item.returnedQty || 0))} ${item.unit || 'PCS'}`,
        AMOUNT: money(item.taxableValue),
      }));
      add('VOUCHER', {
        '@_VCHTYPE': 'Sales', '@_ACTION': 'Create', DATE: tallyDate(s.date),
        VOUCHERTYPENAME: 'Sales', VOUCHERNUMBER: s.invoiceNumber,
        PARTYLEDGERNAME: party, PERSISTEDVIEW: 'Invoice Voucher View',
        NARRATION: `NEXINVEN sales invoice ${s.invoiceNumber}`,
        'ALLLEDGERENTRIES.LIST': entries,
        ...(inventoryEntries.length ? { 'INVENTORYENTRIES.LIST': inventoryEntries } : {}),
      });
    }

    for (const p of purchases) {
      const party = safeName(p.supplierName, 'Supplier');
      const entries: Record<string, unknown>[] = [ledgerEntry(party, 0, asAmount(p.grandTotal))];
      entries.push(ledgerEntry('NEXINVEN Purchase', asAmount(p.taxableTotal), 0));
      if (asAmount(p.cgstTotal)) entries.push(ledgerEntry('NEXINVEN Input CGST', asAmount(p.cgstTotal), 0));
      if (asAmount(p.sgstTotal)) entries.push(ledgerEntry('NEXINVEN Input SGST', asAmount(p.sgstTotal), 0));
      if (asAmount(p.igstTotal)) entries.push(ledgerEntry('NEXINVEN Input IGST', asAmount(p.igstTotal), 0));
      const items = purchaseItemsById.get(String(p._id)) || [];
      const inventoryEntries = items.map((item) => ({
        STOCKITEMNAME: safeName(item.productName, 'Stock Item'),
        ISDEEMEDPOSITIVE: 'Yes',
        RATE: `${money(item.unitCost)}/${item.unit || 'PCS'}`,
        ACTUALQTY: `${Number(item.qty)} ${item.unit || 'PCS'}`,
        BILLEDQTY: `${Number(item.qty)} ${item.unit || 'PCS'}`,
        AMOUNT: `-${money(item.taxableValue)}`,
      }));
      add('VOUCHER', {
        '@_VCHTYPE': 'Purchase', '@_ACTION': 'Create', DATE: tallyDate(p.date),
        VOUCHERTYPENAME: 'Purchase', VOUCHERNUMBER: p.billNumber,
        PARTYLEDGERNAME: party, PERSISTEDVIEW: 'Invoice Voucher View',
        NARRATION: `NEXINVEN purchase bill ${p.billNumber}${p.supplierBillNo ? ` / Supplier bill ${p.supplierBillNo}` : ''}`,
        'ALLLEDGERENTRIES.LIST': entries,
        ...(inventoryEntries.length ? { 'INVENTORYENTRIES.LIST': inventoryEntries } : {}),
      });
    }

    for (const j of journals) {
      const entries = (j.lines || []).map((line: {
        accountName: string;
        debit: unknown;
        credit: unknown;
      }) => ledgerEntry(
        line.accountName,
        asAmount(line.debit),
        asAmount(line.credit),
      ));
    }
  }

  if (params.includeGstMasters) {
    for (const rate of [0, 5, 12, 18, 28]) {
      add('GSTCLASSIFICATION', {
        '@_NAME': `NEXINVEN GST ${rate}%`, NAME: `NEXINVEN GST ${rate}%`,
        CGSTRATE: (rate / 2).toFixed(2), SGSTRATE: (rate / 2).toFixed(2), IGSTRATE: rate.toFixed(2),
      });
    }
  }

  if (params.includeStockItems) {
    const products = await Product.find({ companyId: params.companyId, isDeleted: false, isActive: { $ne: false } }).sort({ name: 1 }).limit(10000).lean();
    for (const p of products) {
      add('STOCKITEM', {
        '@_NAME': p.name, '@_ACTION': 'Create', NAME: p.name,
        PARENT: safeName(p.categoryName, 'Primary'), BASEUNITS: safeName(p.unit, 'PCS'),
        HSNCODE: p.hsnCode || '', GSTAPPLICABLE: 'Applicable',
        OPENINGBALANCE: `${Number(p.totalStockQty || 0)} ${safeName(p.unit, 'PCS')}`,
        OPENINGRATE: `${money(p.purchasePrice)}/${safeName(p.unit, 'PCS')}`,
      });
    }
  }

  // fast-xml-parser emits repeated TALLYMESSAGE elements from this array.
  const envelope = {
    ENVELOPE: {
      HEADER: { TALLYREQUEST: 'Import Data' },
      BODY: {
        IMPORTDATA: {
          REQUESTDESC: {
            REPORTNAME: 'All Masters',
            STATICVARIABLES: { SVCURRENTCOMPANY: company.name },
          },
          REQUESTDATA: { TALLYMESSAGE: messages.map((m) => m.TALLYMESSAGE) },
        }
      },
    },
  };
  const builder = new XMLBuilder({ ignoreAttributes: false, format: true, suppressEmptyNode: true, processEntities: true });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n${builder.build(envelope)}`;

  await TallySyncLog.create({
    companyId: params.companyId, direction: 'EXPORT', financialYear: params.financialYear,
    includeVouchers: params.includeVouchers, includeGstMasters: params.includeGstMasters,
    includeStockItems: params.includeStockItems, recordsProcessed: recordsCount,
    duplicatesSkipped: 0, status: 'SUCCESS',
    summary: `Generated ${recordsCount} Tally XML master/voucher records for FY ${params.financialYear}`,
    createdBy: params.userId || null,
  });
  await recordAuditLog({
    companyId: params.companyId, userId: params.userId, action: 'TALLY_XML_EXPORT',
    module: 'GST_TALLY_BRIDGE', summary: `Generated TallyPrime XML (${recordsCount} records, FY ${params.financialYear})`,
  });
  return { xml, recordsCount };
}

export async function importTallyXml(params: {
  companyId: string;
  xmlContent: string;
  financialYear: string;
  userId?: string;
}) {
  type XmlRecord = Record<string, any>;
  const parser = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    trimValues: true,
    isArray: (name) => ['TALLYMESSAGE', 'ALLLEDGERENTRIES.LIST', 'INVENTORYENTRIES.LIST'].includes(name),
  });
  let parsed: XmlRecord;
  try { parsed = parser.parse(params.xmlContent) as XmlRecord; }
  catch { throw new Error('Invalid XML: Tally XML could not be parsed'); }

  const requestData = parsed?.ENVELOPE?.BODY?.IMPORTDATA?.REQUESTDATA
    ?? parsed?.ENVELOPE?.BODY?.DATA
    ?? parsed?.ENVELOPE?.BODY;
  if (!requestData) throw new Error('Invalid Tally XML: REQUESTDATA section not found');
  const rawMessages = requestData.TALLYMESSAGE ?? requestData;
  const messages: XmlRecord[] = (Array.isArray(rawMessages) ? rawMessages : [rawMessages])
    .filter((m: unknown): m is XmlRecord => Boolean(m && typeof m === 'object'));
  if (!messages.length) throw new Error('No TALLYMESSAGE records found in XML');

  const result = {
    imported: 0, duplicatesSkipped: 0, unsupported: 0, errors: [] as string[],
    importedLedgers: 0, importedProducts: 0, importedBatches: 0,
    importedGstClassifications: 0, unsupportedVouchers: 0,
  };
  const company = await Company.findById(params.companyId).lean();
  if (!company) throw new Error('Company not found');

  const getText = (value: unknown): string => String(value ?? '').trim();
  const parseNumber = (value: unknown): number => {
    const n = Number(String(value ?? '0').replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : 0;
  };
  const parseQty = (value: unknown): { qty: number; unit: string } => {
    const text = getText(value);
    const match = text.match(/^(-?\d+(?:\.\d+)?)\s*(.*)$/);
    return { qty: match ? Math.max(0, Number(match[1])) : 0, unit: (match?.[2] || 'PCS').trim().toUpperCase() };
  };
  const slug = (value: string): string => value.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'TALLY-ITEM';
  const parentToAccount = (parentValue: unknown) => {
    const parent = getText(parentValue).toLowerCase();
    let type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE' = 'ASSET';
    let subType: 'CASH' | 'BANK' | 'RECEIVABLE' | 'INVENTORY' | 'TAX_INPUT' | 'PAYABLE' | 'TAX_OUTPUT' | 'EQUITY' | 'REVENUE' | 'COGS' | 'OPERATING_EXPENSE' | 'OTHER' = 'OTHER';
    if (/debtor|receivable/.test(parent)) { type = 'ASSET'; subType = 'RECEIVABLE'; }
    else if (/cash/.test(parent)) { type = 'ASSET'; subType = 'CASH'; }
    else if (/bank/.test(parent)) { type = 'ASSET'; subType = 'BANK'; }
    else if (/stock|inventory|current asset|fixed asset/.test(parent)) { type = 'ASSET'; subType = 'INVENTORY'; }
    else if (/creditor|payable|liabilit|duties|tax/.test(parent)) { type = 'LIABILITY'; subType = /tax|duties/.test(parent) ? 'TAX_OUTPUT' : 'PAYABLE'; }
    else if (/capital|reserve|equity/.test(parent)) { type = 'EQUITY'; subType = 'EQUITY'; }
    else if (/sales|income|revenue/.test(parent)) { type = 'INCOME'; subType = 'REVENUE'; }
    else if (/purchase|expense|cost/.test(parent)) { type = 'EXPENSE'; subType = /purchase|cost/.test(parent) ? 'COGS' : 'OPERATING_EXPENSE'; }
    return { type, subType };
  };

  const branch = await Branch.findOne({ companyId: params.companyId, isDeleted: { $ne: true } })
    .sort({ isDefault: -1, createdAt: 1 }).lean();
  const warehouse = branch
    ? await Warehouse.findOne({ companyId: params.companyId, branchId: branch._id, isDeleted: { $ne: true } })
      .sort({ isDefault: -1, createdAt: 1 }).lean()
    : null;
  const stockMessages = messages.filter((m) => Boolean(m.STOCKITEM));
  if (stockMessages.length && (!branch || !warehouse)) {
    result.errors.push('Stock items were not imported: create an active Branch and Warehouse first.');
    result.unsupported += stockMessages.length;
  }

  // Ledger imports are isolated so one invalid ledger does not stop other records.
  const ledgerNames = new Set((await Account.find({ companyId: params.companyId }).select('name').lean())
    .map((a) => String(a.name).trim().toLocaleLowerCase()));
  let accountCodeCounter = await Account.countDocuments({ companyId: params.companyId });
  for (const msg of messages) {
    const ledger = msg.LEDGER as XmlRecord | undefined;
    if (!ledger) continue;
    const name = getText(ledger.NAME ?? ledger['@_NAME']);
    if (!name) { result.unsupported++; continue; }
    const key = name.toLocaleLowerCase();
    if (ledgerNames.has(key)) { result.duplicatesSkipped++; continue; }
    try {
      const { type, subType } = parentToAccount(ledger.PARENT);
      const opening = Math.abs(parseNumber(ledger.OPENINGBALANCE));
      await Account.create({
        companyId: params.companyId, code: `TLY-${String(++accountCodeCounter).padStart(5, '0')}`,
        name, type, subType,
        normalBalance: ['LIABILITY', 'EQUITY', 'INCOME'].includes(type) ? 'CREDIT' : 'DEBIT',
        openingBalance: opening, balance: opening, isActive: true, isDeleted: false,
      });
      ledgerNames.add(key);
      result.imported++; result.importedLedgers++;
    } catch (error) {
      result.errors.push(`Ledger "${name}": ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (branch && warehouse) {
    const categoryName = 'Tally Imported';
    let category = await Category.findOne({ companyId: params.companyId, name: categoryName, segment: 'GENERAL_RETAIL', isDeleted: { $ne: true } });
    if (!category) category = await Category.create({ companyId: params.companyId, name: categoryName, segment: 'GENERAL_RETAIL', defaultHsn: '', defaultGstRate: 0 });

    const existingProducts = await Product.find({ companyId: params.companyId, isDeleted: { $ne: true } }).select('name sku').lean();
    const productByName = new Map<string, any>();
    for (const p of existingProducts) {
      const k = String(p.name).trim().toLocaleLowerCase();
      if (!productByName.has(k)) productByName.set(k, p);
    }
    const existingSku = new Set(existingProducts.map((p) => String(p.sku).toUpperCase()));
    const existingBatchDocs = await StockBatch.find({ companyId: params.companyId, warehouseId: warehouse._id })
      .select('productId batchNumber').lean();
    const batchKeys = new Set(existingBatchDocs.map((b) => `${String(b.productId)}:${String(b.batchNumber).trim().toLowerCase()}`));
    const productCache = new Map<string, any>();
    const pendingBatches: Array<Record<string, any>> = [];

    for (const msg of stockMessages) {
      const item = msg.STOCKITEM as XmlRecord;
      const tallyName = getText(item.NAME ?? item['@_NAME']);
      if (!tallyName) { result.unsupported++; continue; }
      const qtyInfo = parseQty(item.OPENINGBALANCE);
      const rateText = getText(item.OPENINGRATE);
      const rateMatch = rateText.match(/(-?\d+(?:\.\d+)?)/);
      const unitCost = rateMatch ? Math.max(0, Number(rateMatch[1])) : 0;
      const batchMatch = tallyName.match(/\s+-\s+Batch\s+(.+)$/i);
      const baseName = (batchMatch ? tallyName.slice(0, batchMatch.index) : tallyName).trim() || tallyName;
      const batchNumber = batchMatch ? `TALLY-${batchMatch[1].trim()}` : 'TALLY-OPENING';
      const productKey = baseName.toLocaleLowerCase();
      if (qtyInfo.qty <= 0) { result.unsupported++; continue; }
      if (!Number.isFinite(unitCost) || unitCost < 0) {
        result.errors.push(`Stock Item "${tallyName}": invalid opening rate "${rateText}"`);
        continue;
      }

      try {
        let product = productCache.get(productKey) || productByName.get(productKey);
        if (!product) {
          const skuBase = `TLY-${slug(baseName)}`;
          let sku = skuBase; let suffix = 1;
          while (existingSku.has(sku)) sku = `${skuBase.slice(0, 26)}-${suffix++}`;
          existingSku.add(sku);
          product = await Product.create({
            companyId: params.companyId, segment: 'GENERAL_RETAIL', categoryId: category._id,
            categoryName, brand: '', sku, barcode: '', name: baseName,
            hsnCode: getText(item.HSNCODE) || '0000',
            unit: qtyInfo.unit || getText(item.BASEUNITS) || 'PCS',
            mrp: unitCost, purchasePrice: unitCost, sellingPrice: unitCost,
            gstRate: 0, isTaxInclusive: false, totalStockQty: 0, isActive: true, isDeleted: false,
          });
          productByName.set(productKey, product);
          result.importedProducts++;
          result.imported++;
        } else if (!productCache.has(productKey)) {
          result.duplicatesSkipped++;
        }
        productCache.set(productKey, product);

        const batchKey = `${String(product._id)}:${batchNumber.toLowerCase()}`;
        if (batchKeys.has(batchKey)) { result.duplicatesSkipped++; continue; }
        batchKeys.add(batchKey); // protects against duplicate names within this XML file
        pendingBatches.push({
          companyId: params.companyId, warehouseId: warehouse._id, productId: product._id,
          batchNumber, rackCode: 'R1', shelfCode: 'S1', receivedQty: qtyInfo.qty,
          availableQty: qtyInfo.qty, unitCost, mrp: unitCost, receivedAt: new Date(),
        });
      } catch (error) {
        result.errors.push(`Stock Item "${tallyName}": ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    // Insert in bounded chunks. If a chunk fails, retry its records individually;
    // this avoids abandoning all later chunks and identifies the exact bad record.
    const insertedProductIds = new Set<string>();
    const chunkSize = 250;
    for (let offset = 0; offset < pendingBatches.length; offset += chunkSize) {
      const chunk = pendingBatches.slice(offset, offset + chunkSize);
      try {
        const inserted = await StockBatch.insertMany(chunk, { ordered: true });
        for (const batch of inserted as any[]) insertedProductIds.add(String(batch.productId));
        result.imported += inserted.length;
        result.importedBatches += inserted.length;
      } catch (chunkError) {
        const chunkNo = Math.floor(offset / chunkSize) + 1;
        result.errors.push(`Stock batch chunk ${chunkNo} bulk insert failed; retrying records individually: ${chunkError instanceof Error ? chunkError.message : String(chunkError)}`);
        for (const doc of chunk) {
          try {
            const alreadyInserted = await StockBatch.findOne({
              companyId: params.companyId, warehouseId: warehouse._id,
              productId: doc.productId, batchNumber: doc.batchNumber,
            }).select('_id').lean();
            if (alreadyInserted) {
              result.duplicatesSkipped++;
              insertedProductIds.add(String(doc.productId));
              continue;
            }
            const created = await StockBatch.create(doc);
            insertedProductIds.add(String(created.productId));
            result.imported++;
            result.importedBatches++;
          } catch (itemError) {
            result.errors.push(`Stock batch "${String(doc.batchNumber)}" / product ${String(doc.productId)}: ${itemError instanceof Error ? itemError.message : String(itemError)}`);
          }
        }
      }
    }

    // Recalculate denormalized product quantities from persisted batches for every
    // affected product. This is safer than $inc after a partial bulk-write failure.
    if (insertedProductIds.size) {
      const ids = Array.from(insertedProductIds);
      const totals = await StockBatch.aggregate([
        { $match: { companyId: new mongoose.Types.ObjectId(params.companyId), productId: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } } },
        { $group: { _id: '$productId', qty: { $sum: '$availableQty' } } },
      ]);
      const totalByProduct = new Map(totals.map((t: any) => [String(t._id), Number(t.qty || 0)]));
      const updates = ids.map((id) => ({
        updateOne: {
          filter: { _id: id, companyId: params.companyId },
          update: { $set: { totalStockQty: totalByProduct.get(id) || 0 } },
        },
      }));
      try { await Product.bulkWrite(updates as any, { ordered: false }); }
      catch (error) { result.errors.push(`Product stock totals recalculation failed: ${error instanceof Error ? error.message : String(error)}`); }
    }
  }

  for (const msg of messages) {
    if (msg.GSTCLASSIFICATION) result.unsupported++;
    if (msg.VOUCHER) { result.unsupported++; result.unsupportedVouchers++; }
    if (!msg.LEDGER && !msg.STOCKITEM && !msg.GSTCLASSIFICATION && !msg.VOUCHER) result.unsupported++;
  }

  const status = result.errors.length
    ? (result.imported > 0 || result.duplicatesSkipped > 0 ? 'PARTIAL' : 'FAILED')
    : result.unsupported > 0 ? 'PARTIAL' : 'SUCCESS';
  const errorPreview = result.errors.slice(0, 5).join(' | ');
  const summary = [
    `Imported ${result.importedLedgers} ledgers, ${result.importedProducts} products and ${result.importedBatches} stock batches.`,
    `Skipped ${result.duplicatesSkipped} duplicates; ${result.unsupported} unsupported records; ${result.errors.length} errors.`,
    `${result.unsupportedVouchers} vouchers require separate accounting/party mapping and were not imported.`,
    errorPreview ? `Error details: ${errorPreview}` : '',
  ].filter(Boolean).join(' ');

  const log = await TallySyncLog.create({
    companyId: params.companyId, direction: 'IMPORT', financialYear: params.financialYear,
    recordsProcessed: result.imported, duplicatesSkipped: result.duplicatesSkipped,
    status, summary, createdBy: params.userId || undefined,
  });
  await recordAuditLog({
    companyId: params.companyId, userId: params.userId, action: 'TALLY_XML_IMPORT',
    module: 'GST_TALLY_BRIDGE', summary: `Tally XML import: ${summary}`,
  });
  return { ...result, status, summary, log };
}
