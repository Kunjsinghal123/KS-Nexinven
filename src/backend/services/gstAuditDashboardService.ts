import mongoose from 'mongoose';
import {
  Company,
  Customer,
  EInvoiceRecord,
  EWayBillRecord,
  GSTActivityLog,
  GSTAuditIssue,
  GSTAuditReport,
  GSTReconciliation,
  GSTReconciliationItem,
  ITCRecord,
  Notification,
  Payment,
  Product,
  Purchase,
  PurchaseItem,
  Sale,
  SaleItem,
  Supplier,
  TaxRecord,
} from '../models';
import { dec128ToNumber, dec128ToPaise, paiseToDec128 } from '../utils/decimal';
import { fromPaise, toPaise } from '../../shared/decimal';
import { SYSTEM_ACCOUNT_CODES } from '../../shared/constants';
import { validateGstin, validateHsnSac } from '../../shared/gstValidation';
import {
  generateVoucherNumber,
  postJournalEntry,
  recordAuditLog,
} from './accountingService';
import { syncItcRecordsFromPurchases } from './gstItcService';

export type GstAuditScope = 'ALL' | 'GSTR1' | 'GSTR3B' | 'PURCHASE_ITC';

interface CandidateIssue {
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  category:
    | 'GSTIN_VALIDATION'
    | 'HSN_SAC'
    | 'TAX_RATE'
    | 'DUPLICATE_INVOICE'
    | 'MISSING_INVOICE'
    | 'SALES_VERIFICATION'
    | 'PURCHASE_VERIFICATION'
    | 'GSTR1_VALIDATION'
    | 'GSTR3B_VALIDATION'
    | 'ITC_DIFFERENCE'
    | 'TAXABLE_DIFF'
    | 'CREDIT_DEBIT_NOTE';
  entityType: 'SALE' | 'PURCHASE' | 'CUSTOMER' | 'SUPPLIER' | 'PRODUCT' | 'ITC' | 'TAX_RECORD';
  entityId: string;
  referenceNumber: string;
  title: string;
  description: string;
  expectedValue: string;
  actualValue: string;
}

function getPeriodDateRange(period: string): { start: Date; end: Date } | null {
  if (!/^\d{4}-\d{2}$/.test(period)) return null;
  const [y, m] = period.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(y, m, 1, 0, 0, 0, 0));
  return { start, end };
}

export async function runGstPreFilingAudit(params: {
  companyId: string;
  period: string;
  returnScope?: GstAuditScope;
  userId: string;
  userEmail: string;
}) {
  const activePeriod = params.period || new Date().toISOString().slice(0, 7);
  const scope: GstAuditScope = params.returnScope || 'ALL';
  const range = getPeriodDateRange(activePeriod);

  await syncItcRecordsFromPurchases(params.companyId);

  const dateFilter = range ? { date: { $gte: range.start, $lt: range.end } } : {};

  const [
    company,
    customers,
    suppliers,
    products,
    sales,
    purchases,
    itcRecords,
    reconDocs,
    taxRecords,
  ] = await Promise.all([
    Company.findById(params.companyId).lean(),
    Customer.find({ companyId: params.companyId, isDeleted: { $ne: true } }).lean(),
    Supplier.find({ companyId: params.companyId, isDeleted: { $ne: true } }).lean(),
    Product.find({ companyId: params.companyId, isDeleted: { $ne: true }, isActive: { $ne: false } }).lean(),
    Sale.find({
      companyId: params.companyId,
      status: { $in: ['COMPLETED', 'PARTIAL_RETURN'] },
      documentType: { $nin: ['QUOTATION', 'PROFORMA'] },
      ...dateFilter,
    }).lean(),
    Purchase.find({
      companyId: params.companyId,
      ...dateFilter,
    }).lean(),
    ITCRecord.find({
      companyId: params.companyId,
      ...(range ? { period: activePeriod } : {}),
    }).lean(),
    GSTReconciliation.find({
      companyId: params.companyId,
      ...(range ? { period: activePeriod } : {}),
    })
      .sort({ createdAt: -1 })
      .limit(1)
      .lean(),
    TaxRecord.find({
      companyId: params.companyId,
      ...(range ? { period: activePeriod } : {}),
    }).lean(),
  ]);

  if (!company) throw new Error('Company not found');

  const saleIds = sales.map((s) => s._id);
  const purchaseIds = purchases.map((p) => p._id);

  const [saleItems, purchaseItems] = await Promise.all([
    saleIds.length ? SaleItem.find({ companyId: params.companyId, saleId: { $in: saleIds } }).lean() : Promise.resolve([]),
    purchaseIds.length
      ? PurchaseItem.find({ companyId: params.companyId, purchaseId: { $in: purchaseIds } }).lean()
      : Promise.resolve([]),
  ]);

  const productMap = new Map(products.map((p) => [String(p._id), p]));
  const saleItemsBySale = new Map<string, typeof saleItems>();
  for (const item of saleItems) {
    const k = String(item.saleId);
    saleItemsBySale.set(k, [...(saleItemsBySale.get(k) || []), item]);
  }
  const purchaseItemsByPurchase = new Map<string, typeof purchaseItems>();
  for (const item of purchaseItems) {
    const k = String(item.purchaseId);
    purchaseItemsByPurchase.set(k, [...(purchaseItemsByPurchase.get(k) || []), item]);
  }

  const issues: CandidateIssue[] = [];
  let totalChecksRun = 0;

  // 1. Company GSTIN Check
  totalChecksRun++;
  const compGstinRes = validateGstin(company.gstin || '');
  if (!company.gstin) {
    issues.push({
      severity: 'CRITICAL',
      category: 'GSTIN_VALIDATION',
      entityType: 'TAX_RECORD',
      entityId: String(company._id),
      referenceNumber: company.name,
      title: 'Company GSTIN is missing',
      description: 'Your company GSTIN must be configured before filing GSTR-1 or GSTR-3B returns.',
      expectedValue: 'Valid 15-character GSTIN',
      actualValue: 'Empty',
    });
  } else if (!compGstinRes.validFormat || !compGstinRes.validStateCode) {
    issues.push({
      severity: 'CRITICAL',
      category: 'GSTIN_VALIDATION',
      entityType: 'TAX_RECORD',
      entityId: String(company._id),
      referenceNumber: company.gstin,
      title: 'Company GSTIN format or state code is invalid',
      description: compGstinRes.error || 'Invalid company GSTIN structure.',
      expectedValue: '15-char valid GSTIN',
      actualValue: company.gstin,
    });
  } else if (!compGstinRes.validChecksum) {
    issues.push({
      severity: 'INFO',
      category: 'GSTIN_VALIDATION',
      entityType: 'TAX_RECORD',
      entityId: String(company._id),
      referenceNumber: company.gstin,
      title: 'Company GSTIN check-digit mismatch',
      description: 'Format is valid, but the 15th check digit does not match mod-36 checksum verification.',
      expectedValue: 'Valid mod-36 check digit',
      actualValue: company.gstin,
    });
  }

  // 2. Customer & Supplier Master GSTIN Checks
  for (const c of customers) {
    if (!c.gstin || !c.gstin.trim()) continue;
    totalChecksRun++;
    const res = validateGstin(c.gstin);
    if (!res.validFormat || !res.validStateCode) {
      issues.push({
        severity: 'CRITICAL',
        category: 'GSTIN_VALIDATION',
        entityType: 'CUSTOMER',
        entityId: String(c._id),
        referenceNumber: c.name,
        title: `Invalid Customer GSTIN: ${c.name}`,
        description: res.error || 'Customer GSTIN failed format/state validation.',
        expectedValue: 'Valid 15-char GSTIN',
        actualValue: c.gstin,
      });
    } else if (!res.validChecksum) {
      issues.push({
        severity: 'INFO',
        category: 'GSTIN_VALIDATION',
        entityType: 'CUSTOMER',
        entityId: String(c._id),
        referenceNumber: c.name,
        title: `Customer GSTIN checksum warning: ${c.name}`,
        description: 'Customer GSTIN format is valid, but check digit could not be verified.',
        expectedValue: 'Valid mod-36 checksum',
        actualValue: c.gstin,
      });
    }
  }

  for (const s of suppliers) {
    if (!s.gstin || !s.gstin.trim()) {
      totalChecksRun++;
      issues.push({
        severity: 'WARNING',
        category: 'GSTIN_VALIDATION',
        entityType: 'SUPPLIER',
        entityId: String(s._id),
        referenceNumber: s.name,
        title: `Supplier missing GSTIN: ${s.name}`,
        description: 'Purchases from unregistered suppliers are not eligible for Input Tax Credit.',
        expectedValue: 'Supplier GSTIN if registered',
        actualValue: 'Empty',
      });
      continue;
    }
    totalChecksRun++;
    const res = validateGstin(s.gstin);
    if (!res.validFormat || !res.validStateCode) {
      issues.push({
        severity: 'CRITICAL',
        category: 'GSTIN_VALIDATION',
        entityType: 'SUPPLIER',
        entityId: String(s._id),
        referenceNumber: s.name,
        title: `Invalid Supplier GSTIN: ${s.name}`,
        description: res.error || 'Supplier GSTIN failed format/state validation.',
        expectedValue: 'Valid 15-char GSTIN',
        actualValue: s.gstin,
      });
    } else if (!res.validChecksum) {
      issues.push({
        severity: 'INFO',
        category: 'GSTIN_VALIDATION',
        entityType: 'SUPPLIER',
        entityId: String(s._id),
        referenceNumber: s.name,
        title: `Supplier GSTIN checksum warning: ${s.name}`,
        description: 'Supplier GSTIN format is valid, but check digit could not be verified.',
        expectedValue: 'Valid mod-36 checksum',
        actualValue: s.gstin,
      });
    }
  }

  // 3. Product HSN/SAC Checks
  let invalidHsnProductCount = 0;
  for (const p of products) {
    totalChecksRun++;
    const hsn = validateHsnSac(p.hsnCode || '');
    if (!hsn.valid && p.gstRate > 0) {
      invalidHsnProductCount++;
      issues.push({
        severity: 'WARNING',
        category: 'HSN_SAC',
        entityType: 'PRODUCT',
        entityId: String(p._id),
        referenceNumber: p.sku,
        title: `Missing or invalid HSN/SAC on product "${p.name}"`,
        description: hsn.reason || 'HSN summary in GSTR-1 requires 4/6/8-digit HSN codes.',
        expectedValue: '4/6/8-digit numeric HSN/SAC',
        actualValue: p.hsnCode || 'Empty',
      });
    }
  }

  // 4. Sales Checks (GSTR-1 & Outward Supplies)
  let duplicateInvoiceCount = 0;
  let taxSplitErrorCount = 0;
  if (scope === 'ALL' || scope === 'GSTR1' || scope === 'GSTR3B') {
    const saleInvCounts = new Map<string, number>();
    for (const s of sales) {
      const key = String(s.invoiceNumber || '').trim().toUpperCase();
      saleInvCounts.set(key, (saleInvCounts.get(key) || 0) + 1);
    }

    for (const s of sales) {
      totalChecksRun++;
      const invKey = String(s.invoiceNumber || '').trim().toUpperCase();
      if ((saleInvCounts.get(invKey) || 0) > 1) {
        duplicateInvoiceCount++;
        issues.push({
          severity: 'CRITICAL',
          category: 'DUPLICATE_INVOICE',
          entityType: 'SALE',
          entityId: String(s._id),
          referenceNumber: s.invoiceNumber,
          title: `Duplicate sales invoice number ${s.invoiceNumber}`,
          description: 'Duplicate invoice numbers cause GSTR-1 upload rejection.',
          expectedValue: 'Unique invoice number',
          actualValue: s.invoiceNumber,
        });
      }

      if (s.customerGstin && s.customerGstin.trim()) {
        const gRes = validateGstin(s.customerGstin);
        if (!gRes.validFormat || !gRes.validStateCode) {
          issues.push({
            severity: 'CRITICAL',
            category: 'GSTR1_VALIDATION',
            entityType: 'SALE',
            entityId: String(s._id),
            referenceNumber: s.invoiceNumber,
            title: `B2B Invoice ${s.invoiceNumber} has invalid Buyer GSTIN`,
            description: gRes.error || 'B2B GSTR-1 record requires a valid buyer GSTIN.',
            expectedValue: 'Valid 15-char GSTIN',
            actualValue: s.customerGstin,
          });
        }
      }

      const cgstP = dec128ToPaise(s.cgstTotal);
      const sgstP = dec128ToPaise(s.sgstTotal);
      const igstP = dec128ToPaise(s.igstTotal);
      const taxableP = dec128ToPaise(s.taxableTotal);

      if (!s.isInterState && igstP > 0) {
        taxSplitErrorCount++;
        issues.push({
          severity: 'CRITICAL',
          category: 'SALES_VERIFICATION',
          entityType: 'SALE',
          entityId: String(s._id),
          referenceNumber: s.invoiceNumber,
          title: `Intra-state sale ${s.invoiceNumber} carries IGST`,
          description: 'Intra-state supply should split tax into CGST + SGST rather than IGST.',
          expectedValue: 'IGST = 0.00',
          actualValue: `IGST = ${fromPaise(igstP)}`,
        });
      } else if (s.isInterState && (cgstP > 0 || sgstP > 0)) {
        taxSplitErrorCount++;
        issues.push({
          severity: 'CRITICAL',
          category: 'SALES_VERIFICATION',
          entityType: 'SALE',
          entityId: String(s._id),
          referenceNumber: s.invoiceNumber,
          title: `Inter-state sale ${s.invoiceNumber} carries CGST/SGST`,
          description: 'Inter-state supply must charge IGST only.',
          expectedValue: 'CGST = 0, SGST = 0',
          actualValue: `CGST ${fromPaise(cgstP)} / SGST ${fromPaise(sgstP)}`,
        });
      } else if (!s.isInterState && Math.abs(cgstP - sgstP) > 2) {
        taxSplitErrorCount++;
        issues.push({
          severity: 'WARNING',
          category: 'SALES_VERIFICATION',
          entityType: 'SALE',
          entityId: String(s._id),
          referenceNumber: s.invoiceNumber,
          title: `CGST/SGST asymmetry on ${s.invoiceNumber}`,
          description: 'CGST and SGST amounts should be equal on intra-state supplies.',
          expectedValue: `CGST == SGST (${fromPaise(cgstP)})`,
          actualValue: `CGST ${fromPaise(cgstP)} vs SGST ${fromPaise(sgstP)}`,
        });
      }

      const items = saleItemsBySale.get(String(s._id)) || [];
      if (items.length > 0) {
        const itemsTaxableP = items.reduce((sum, it) => sum + dec128ToPaise(it.taxableValue), 0);
        if (Math.abs(taxableP - itemsTaxableP) > 100) {
          issues.push({
            severity: 'CRITICAL',
            category: 'TAXABLE_DIFF',
            entityType: 'SALE',
            entityId: String(s._id),
            referenceNumber: s.invoiceNumber,
            title: `Taxable value mismatch on ${s.invoiceNumber}`,
            description: 'Invoice taxable total differs from sum of line item taxable values.',
            expectedValue: fromPaise(itemsTaxableP).toFixed(2),
            actualValue: fromPaise(taxableP).toFixed(2),
          });
        }

        for (const it of items) {
          const hsn = validateHsnSac(it.hsnCode || '');
          if (!hsn.valid && it.gstRate > 0) {
            issues.push({
              severity: s.customerGstin ? 'CRITICAL' : 'WARNING',
              category: 'HSN_SAC',
              entityType: 'SALE',
              entityId: String(s._id),
              referenceNumber: s.invoiceNumber,
              title: `Missing/Invalid HSN on sale item "${it.productName}" (${s.invoiceNumber})`,
              description: hsn.reason || 'HSN code missing on taxable sale line item.',
              expectedValue: 'Valid 4/6/8-digit HSN',
              actualValue: it.hsnCode || 'Empty',
            });
          }
          const prod = productMap.get(String(it.productId));
          if (prod && Number(prod.gstRate) !== Number(it.gstRate)) {
            issues.push({
              severity: 'WARNING',
              category: 'TAX_RATE',
              entityType: 'SALE',
              entityId: String(s._id),
              referenceNumber: s.invoiceNumber,
              title: `Tax rate variance on ${s.invoiceNumber} (${it.productName})`,
              description: 'Billed GST rate differs from Product Master GST slab.',
              expectedValue: `${prod.gstRate}%`,
              actualValue: `${it.gstRate}%`,
            });
          }
        }
      }

      if ((cgstP + sgstP + igstP) > 0) {
        const hasTaxRec = taxRecords.some(
          (t) => t.taxType === 'GST_OUTPUT' && String(t.referenceId || '') === String(s._id)
        );
        if (!hasTaxRec) {
          issues.push({
            severity: 'INFO',
            category: 'MISSING_INVOICE',
            entityType: 'SALE',
            entityId: String(s._id),
            referenceNumber: s.invoiceNumber,
            title: `Missing Output TaxRecord entry for ${s.invoiceNumber}`,
            description: 'Sale exists in Sales Register without a corresponding GST_OUTPUT record in TaxRegister.',
            expectedValue: 'Linked GST_OUTPUT record',
            actualValue: 'Missing',
          });
        }
      }

      if (s.documentType === 'CREDIT_NOTE' || s.documentType === 'DEBIT_NOTE') {
        if (!s.customerGstin && dec128ToNumber(s.grandTotal) >= 250000) {
          issues.push({
            severity: 'WARNING',
            category: 'CREDIT_DEBIT_NOTE',
            entityType: 'SALE',
            entityId: String(s._id),
            referenceNumber: s.invoiceNumber,
            title: `Large B2C Credit/Debit Note ${s.invoiceNumber}`,
            description: 'Verify GSTR-1 Table 9B/9C reporting requirements for high-value Credit/Debit Notes.',
            expectedValue: 'Verify buyer GSTIN / POS',
            actualValue: `INR ${dec128ToNumber(s.grandTotal).toFixed(2)}`,
          });
        }
      }
    }
  }

  // 5. Purchase & ITC Checks
  let unreversedReturnCount = 0;
  if (scope === 'ALL' || scope === 'PURCHASE_ITC' || scope === 'GSTR3B') {
    const purchaseKeyCounts = new Map<string, number>();
    for (const p of purchases) {
      const billKey = `${(p.supplierGstin || p.supplierName || '').toUpperCase().trim()}|${String(p.supplierBillNo || p.billNumber).toUpperCase().trim()}`;
      purchaseKeyCounts.set(billKey, (purchaseKeyCounts.get(billKey) || 0) + 1);
    }

    const itcByPurchase = new Map(itcRecords.map((r) => [String(r.purchaseId), r]));

    for (const p of purchases) {
      totalChecksRun++;
      const refNo = p.supplierBillNo || p.billNumber;
      const billKey = `${(p.supplierGstin || p.supplierName || '').toUpperCase().trim()}|${String(refNo).toUpperCase().trim()}`;
      if ((purchaseKeyCounts.get(billKey) || 0) > 1) {
        duplicateInvoiceCount++;
        issues.push({
          severity: 'CRITICAL',
          category: 'DUPLICATE_INVOICE',
          entityType: 'PURCHASE',
          entityId: String(p._id),
          referenceNumber: refNo,
          title: `Duplicate supplier purchase bill ${refNo} (${p.supplierName})`,
          description: 'Duplicate supplier invoice numbers lead to double ITC claim risk.',
          expectedValue: 'Unique supplier bill number',
          actualValue: refNo,
        });
      }

      if (!p.supplierBillNo || !p.supplierBillNo.trim()) {
        issues.push({
          severity: 'WARNING',
          category: 'MISSING_INVOICE',
          entityType: 'PURCHASE',
          entityId: String(p._id),
          referenceNumber: p.billNumber,
          title: `Missing supplier invoice reference on ${p.billNumber}`,
          description: 'GSTR-2B reconciliation requires the supplier original invoice number.',
          expectedValue: 'Supplier Bill No',
          actualValue: 'Empty',
        });
      }

      const cgstP = dec128ToPaise(p.cgstTotal);
      const sgstP = dec128ToPaise(p.sgstTotal);
      const igstP = dec128ToPaise(p.igstTotal);
      const taxableP = dec128ToPaise(p.taxableTotal);

      if (!p.isInterState && igstP > 0) {
        taxSplitErrorCount++;
        issues.push({
          severity: 'CRITICAL',
          category: 'PURCHASE_VERIFICATION',
          entityType: 'PURCHASE',
          entityId: String(p._id),
          referenceNumber: refNo,
          title: `Intra-state purchase ${refNo} has IGST`,
          description: 'Intra-state purchase should record CGST + SGST.',
          expectedValue: 'IGST = 0.00',
          actualValue: `IGST = ${fromPaise(igstP)}`,
        });
      } else if (p.isInterState && (cgstP > 0 || sgstP > 0)) {
        taxSplitErrorCount++;
        issues.push({
          severity: 'CRITICAL',
          category: 'PURCHASE_VERIFICATION',
          entityType: 'PURCHASE',
          entityId: String(p._id),
          referenceNumber: refNo,
          title: `Inter-state purchase ${refNo} has CGST/SGST`,
          description: 'Inter-state purchase should record IGST only.',
          expectedValue: 'CGST = 0, SGST = 0',
          actualValue: `CGST ${fromPaise(cgstP)} / SGST ${fromPaise(sgstP)}`,
        });
      }

      const pItems = purchaseItemsByPurchase.get(String(p._id)) || [];
      if (pItems.length > 0) {
        const itemsTaxableP = pItems.reduce((sum, it) => sum + dec128ToPaise(it.taxableValue), 0);
        if (Math.abs(taxableP - itemsTaxableP) > 100) {
          issues.push({
            severity: 'CRITICAL',
            category: 'TAXABLE_DIFF',
            entityType: 'PURCHASE',
            entityId: String(p._id),
            referenceNumber: refNo,
            title: `Purchase taxable value diff on ${refNo}`,
            description: 'Purchase taxable total differs from line-item taxable sum.',
            expectedValue: fromPaise(itemsTaxableP).toFixed(2),
            actualValue: fromPaise(taxableP).toFixed(2),
          });
        }
      }

      const linkedItc = itcByPurchase.get(String(p._id));
      if (p.returnStatus === 'RETURNED' && linkedItc && linkedItc.eligibilityStatus !== 'REVERSED') {
        unreversedReturnCount++;
        issues.push({
          severity: 'CRITICAL',
          category: 'CREDIT_DEBIT_NOTE',
          entityType: 'ITC',
          entityId: String(linkedItc._id),
          referenceNumber: refNo,
          title: `ITC not reversed for returned purchase ${refNo}`,
          description: 'Purchase was marked RETURNED, but ITC record is still active.',
          expectedValue: 'REVERSED',
          actualValue: linkedItc.eligibilityStatus,
        });
      }
    }
  }

  // 6. GSTR-3B & ITC vs GSTR-2B Reconciliation Variance
  let pendingItcCount = 0;
  for (const itc of itcRecords) {
    totalChecksRun++;
    if (itc.eligibilityStatus === 'PENDING_REVIEW') {
      pendingItcCount++;
      issues.push({
        severity: 'WARNING',
        category: 'ITC_DIFFERENCE',
        entityType: 'ITC',
        entityId: String(itc._id),
        referenceNumber: itc.supplierBillNo || itc.billNumber,
        title: `Pending ITC review: ${itc.supplierBillNo || itc.billNumber} (${itc.supplierName})`,
        description: itc.eligibilityReason || 'ITC record requires retailer review before GSTR-3B claim.',
        expectedValue: 'ELIGIBLE or INELIGIBLE decision',
        actualValue: 'PENDING_REVIEW',
      });
    }
    if (itc.ruleFlags?.includes('MISSING_IN_GSTR2B') && itc.eligibilityStatus === 'ELIGIBLE') {
      issues.push({
        severity: 'WARNING',
        category: 'GSTR3B_VALIDATION',
        entityType: 'ITC',
        entityId: String(itc._id),
        referenceNumber: itc.supplierBillNo || itc.billNumber,
        title: `Eligible ITC claimed on bill missing in GSTR-2B (${itc.supplierBillNo || itc.billNumber})`,
        description: 'Claiming ITC on invoices absent from GSTR-2B triggers Rule 36(4) / Sec 16(2)(aa) notices.',
        expectedValue: 'Matched in GSTR-2B or Held/Pending',
        actualValue: 'ELIGIBLE (Missing in 2B)',
      });
    }
  }

  const latestRecon = reconDocs[0];
  if (latestRecon) {
    totalChecksRun++;
    const reconItems = await GSTReconciliationItem.find({
      companyId: params.companyId,
      reconciliationId: latestRecon._id,
      matchCategory: { $in: ['MISMATCHED', 'MISSING_IN_BOOKS', 'DUPLICATE'] },
    }).lean();
    for (const ri of reconItems) {
      if (ri.reviewStatus === 'ACCEPTED') continue;
      issues.push({
        severity: ri.matchCategory === 'DUPLICATE' ? 'CRITICAL' : 'WARNING',
        category: 'GSTR3B_VALIDATION',
        entityType: 'PURCHASE',
        entityId: ri.purchaseId ? String(ri.purchaseId) : String(ri._id),
        referenceNumber: ri.invoiceNoBook || ri.invoiceNo2b,
        title: `GSTR-2B ${ri.matchCategory.replace(/_/g, ' ')}: ${ri.invoiceNoBook || ri.invoiceNo2b}`,
        description: `Reasons: ${(ri.mismatchReasons || []).join(', ') || ri.matchCategory} (${ri.supplierName})`,
        expectedValue: 'Reconciled & Reviewed',
        actualValue: `${ri.matchCategory} (${ri.reviewStatus})`,
      });
    }
  }

  // Build Month-End Checklist
  const checklist = [
    {
      key: 'company_gstin',
      label: 'Company GSTIN & State Configuration Verified',
      passed: Boolean(company.gstin && compGstinRes.validFormat && compGstinRes.validStateCode),
      details: company.gstin ? `Configured: ${company.gstin}` : 'Missing company GSTIN',
    },
    {
      key: 'hsn_verified',
      label: 'Product & Invoice HSN/SAC Codes Validated',
      passed: invalidHsnProductCount === 0,
      details: invalidHsnProductCount === 0 ? 'All taxable products carry valid HSN/SAC' : `${invalidHsnProductCount} product(s) missing valid HSN`,
    },
    {
      key: 'tax_split_verified',
      label: 'Intra-state (CGST+SGST) vs Inter-state (IGST) Tax Split',
      passed: taxSplitErrorCount === 0,
      details: taxSplitErrorCount === 0 ? 'All audited vouchers match state tax rules' : `${taxSplitErrorCount} voucher(s) have tax split errors`,
    },
    {
      key: 'no_duplicate_bills',
      label: 'Duplicate Invoice & Supplier Bill Check',
      passed: duplicateInvoiceCount === 0,
      details: duplicateInvoiceCount === 0 ? 'No duplicate invoice numbers found' : `${duplicateInvoiceCount} duplicate invoice/bill found`,
    },
    {
      key: 'gstr2b_reconciled',
      label: 'GSTR-2B Statement Imported & Reconciled',
      passed: Boolean(latestRecon),
      details: latestRecon
        ? `Matched ${latestRecon.matchedCount}/${latestRecon.totalBookInvoices} bills`
        : `No GSTR-2B import reconciled for ${activePeriod}`,
    },
    {
      key: 'itc_reviewed',
      label: 'All Pending ITC Records Reviewed',
      passed: pendingItcCount === 0,
      details: pendingItcCount === 0 ? 'Zero pending ITC review items' : `${pendingItcCount} ITC record(s) still pending review`,
    },
    {
      key: 'returns_itc_reversed',
      label: 'Purchase Returns ITC Reversed',
      passed: unreversedReturnCount === 0,
      details: unreversedReturnCount === 0 ? 'All returned purchases have reversed ITC' : `${unreversedReturnCount} returned purchase(s) missing reversal`,
    },
  ];

  const criticalCount = issues.filter((i) => i.severity === 'CRITICAL').length;
  const warningCount = issues.filter((i) => i.severity === 'WARNING').length;
  const infoCount = issues.filter((i) => i.severity === 'INFO').length;

  const report = await GSTAuditReport.create({
    companyId: params.companyId,
    period: activePeriod,
    returnScope: scope,
    totalChecksRun,
    criticalCount,
    warningCount,
    infoCount,
    resolvedCount: 0,
    checklist,
    status: issues.length === 0 ? 'CLEAN' : 'ISSUES_FOUND',
    runBy: params.userId,
  });

  if (issues.length > 0) {
    await GSTAuditIssue.insertMany(
      issues.map((issue) => ({
        companyId: params.companyId,
        reportId: report._id,
        period: activePeriod,
        ...issue,
        status: 'OPEN',
      }))
    );
  }

  if (criticalCount > 0) {
    await Notification.create({
      companyId: params.companyId,
      type: 'GST',
      severity: 'CRITICAL',
      title: `GST Pre-Filing Audit (${activePeriod}): ${criticalCount} Critical Issue(s)`,
      message: `Found ${criticalCount} critical and ${warningCount} warning issues before GST filing.`,
      linkModule: 'gst_tally',
    });
  }

  await GSTActivityLog.create({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    module: 'GST_AUDIT',
    action: 'GST_AUDIT_RUN',
    entityType: 'GSTAuditReport',
    entityId: String(report._id),
    referenceNumber: activePeriod,
    summary: `Pre-filing GST audit (${scope}) for ${activePeriod}: ${criticalCount} critical, ${warningCount} warnings, ${infoCount} info.`,
  });

  await recordAuditLog({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    action: 'GST_PREFILING_AUDIT',
    module: 'GST_COMPLIANCE',
    entityType: 'GSTAuditReport',
    entityId: String(report._id),
    summary: `Ran GST Pre-Filing Audit for ${activePeriod} (${issues.length} issues detected)`,
  });

  return getGstAuditWorkspace({ companyId: params.companyId, reportId: String(report._id) });
}

export async function getGstAuditWorkspace(params: {
  companyId: string;
  period?: string;
  reportId?: string;
}) {
  const reports = await GSTAuditReport.find({
    companyId: params.companyId,
    ...(params.period && params.period !== 'ALL' ? { period: params.period } : {}),
  })
    .sort({ createdAt: -1 })
    .limit(15)
    .lean();

  const activeReport = params.reportId
    ? reports.find((r) => String(r._id) === params.reportId) || reports[0]
    : reports[0];

  const issues = activeReport
    ? await GSTAuditIssue.find({ companyId: params.companyId, reportId: activeReport._id })
        .sort({ severity: 1, status: 1, createdAt: 1 })
        .lean()
    : [];

  return {
    reports: reports.map((r) => ({ ...r, _id: String(r._id) })),
    activeReport: activeReport ? { ...activeReport, _id: String(activeReport._id) } : null,
    issues: issues.map((i) => ({ ...i, _id: String(i._id), reportId: String(i.reportId) })),
  };
}

export async function resolveGstAuditIssue(params: {
  companyId: string;
  issueId: string;
  status: 'RESOLVED' | 'IGNORED' | 'OPEN';
  resolutionNote: string;
  userId: string;
  userEmail: string;
}) {
  const issue = await GSTAuditIssue.findOne({ _id: params.issueId, companyId: params.companyId });
  if (!issue) throw new Error('Audit issue not found');

  issue.status = params.status;
  issue.resolutionNote = params.resolutionNote;
  issue.resolvedBy = params.status === 'OPEN' ? null : new mongoose.Types.ObjectId(params.userId);
  issue.resolvedAt = params.status === 'OPEN' ? null : new Date();
  await issue.save();

  const resolvedCount = await GSTAuditIssue.countDocuments({
    companyId: params.companyId,
    reportId: issue.reportId,
    status: { $in: ['RESOLVED', 'IGNORED'] },
  });
  await GSTAuditReport.updateOne(
    { _id: issue.reportId, companyId: params.companyId },
    { $set: { resolvedCount } }
  );

  await GSTActivityLog.create({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    module: 'GST_AUDIT',
    action: `AUDIT_ISSUE_${params.status}`,
    entityType: 'GSTAuditIssue',
    entityId: String(issue._id),
    referenceNumber: issue.referenceNumber,
    summary: `Marked audit issue "${issue.title}" as ${params.status}${params.resolutionNote ? `: ${params.resolutionNote}` : ''}`,
  });

  return { ...issue.toObject(), _id: String(issue._id), reportId: String(issue.reportId) };
}

function computeUpcomingDueDates(activePeriod: string) {
  const [yr, mo] = activePeriod.split('-').map(Number);
  const nextMonthYear = mo === 12 ? yr + 1 : yr;
  const nextMonthIndex = mo === 12 ? 0 : mo; // 0-indexed next month (mo is 1-12 so mo == next month 0-indexed)
  const now = new Date();

  const makeDue = (code: string, title: string, day: number, description: string) => {
    const dueDate = new Date(Date.UTC(nextMonthYear, nextMonthIndex, day, 23, 59, 59));
    const diffDays = Math.ceil((dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    const status = diffDays < 0 ? 'OVERDUE' : diffDays <= 7 ? 'DUE_SOON' : 'UPCOMING';
    return {
      code,
      title,
      period: activePeriod,
      dueDate: dueDate.toISOString(),
      daysRemaining: diffDays,
      status,
      description,
    };
  };

  return [
    makeDue('GSTR-1', 'GSTR-1 Outward Supplies Return', 11, 'Monthly B2B/B2C & HSN outward supplies summary'),
    makeDue('IFF', 'QRMP IFF (Invoice Furnishing Facility)', 13, 'Optional B2B invoice upload for QRMP taxpayers'),
    makeDue('GSTR-2B', 'GSTR-2B Auto-Drafted ITC Statement', 14, 'Monthly auto-generated ITC statement release date'),
    makeDue('GSTR-3B', 'GSTR-3B Summary Return & GST Payment', 20, 'Monthly summary filing & net tax challan settlement'),
  ];
}

export async function getAdvancedGstDashboard(params: { companyId: string; period?: string }) {
  const activePeriod = params.period || new Date().toISOString().slice(0, 7);
  await syncItcRecordsFromPurchases(params.companyId);

  const [
    sales,
    purchases,
    itcRecords,
    latestRecon,
    eInvoices,
    eWayBills,
    latestAudit,
    taxPayments,
    activityLogs,
  ] = await Promise.all([
    Sale.find({
      companyId: params.companyId,
      status: { $in: ['COMPLETED', 'PARTIAL_RETURN'] },
      documentType: { $nin: ['QUOTATION', 'PROFORMA'] },
    }).lean(),
    Purchase.find({ companyId: params.companyId, returnStatus: { $ne: 'RETURNED' } }).lean(),
    ITCRecord.find({ companyId: params.companyId }).lean(),
    GSTReconciliation.findOne({ companyId: params.companyId }).sort({ createdAt: -1 }).lean(),
    EInvoiceRecord.find({ companyId: params.companyId }).lean(),
    EWayBillRecord.find({ companyId: params.companyId }).lean(),
    GSTAuditReport.findOne({ companyId: params.companyId }).sort({ createdAt: -1 }).lean(),
    TaxRecord.find({
      companyId: params.companyId,
      $or: [{ taxType: 'GST_PAYMENT' }, { status: 'PAID' }],
    })
      .sort({ date: -1 })
      .limit(30)
      .lean(),
    GSTActivityLog.find({ companyId: params.companyId }).sort({ createdAt: -1 }).limit(35).lean(),
  ]);

  let outputTaxableP = 0;
  let outputCgstP = 0;
  let outputSgstP = 0;
  let outputIgstP = 0;
  for (const s of sales) {
    outputTaxableP += dec128ToPaise(s.taxableTotal);
    outputCgstP += dec128ToPaise(s.cgstTotal);
    outputSgstP += dec128ToPaise(s.sgstTotal);
    outputIgstP += dec128ToPaise(s.igstTotal);
  }

  let inputTaxableP = 0;
  let inputCgstP = 0;
  let inputSgstP = 0;
  let inputIgstP = 0;
  for (const p of purchases) {
    inputTaxableP += dec128ToPaise(p.taxableTotal);
    inputCgstP += dec128ToPaise(p.cgstTotal);
    inputSgstP += dec128ToPaise(p.sgstTotal);
    inputIgstP += dec128ToPaise(p.igstTotal);
  }

  let eligibleItcCgstP = 0;
  let eligibleItcSgstP = 0;
  let eligibleItcIgstP = 0;
  let ineligibleItcP = 0;
  let pendingItcP = 0;
  let reversedItcP = 0;

  for (const itc of itcRecords) {
    const cg = dec128ToPaise(itc.cgst);
    const sg = dec128ToPaise(itc.sgst);
    const ig = dec128ToPaise(itc.igst);
    const tot = cg + sg + ig;
    if (itc.eligibilityStatus === 'ELIGIBLE' || itc.eligibilityStatus === 'REAVAILED') {
      eligibleItcCgstP += cg;
      eligibleItcSgstP += sg;
      eligibleItcIgstP += ig;
    } else if (itc.eligibilityStatus === 'INELIGIBLE') {
      ineligibleItcP += tot;
    } else if (itc.eligibilityStatus === 'PENDING_REVIEW') {
      pendingItcP += tot;
    }
    reversedItcP += dec128ToPaise(itc.reversedAmount);
  }

  const outputTotalP = outputCgstP + outputSgstP + outputIgstP;
  const inputTotalP = inputCgstP + inputSgstP + inputIgstP;
  const eligibleItcTotalP = eligibleItcCgstP + eligibleItcSgstP + eligibleItcIgstP;
  const paidGstP = taxPayments
    .filter((t) => t.taxType === 'GST_PAYMENT' && t.status === 'PAID')
    .reduce((sum, t) => sum + dec128ToPaise(t.cgst) + dec128ToPaise(t.sgst) + dec128ToPaise(t.igst), 0);

  const netLiabilityBeforeChallanP = Math.max(0, outputTotalP - eligibleItcTotalP);
  const netLiabilityRemainingP = Math.max(0, netLiabilityBeforeChallanP - paidGstP);
  const excessItcCreditP = Math.max(0, eligibleItcTotalP - outputTotalP);

  const now = new Date();
  const in24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  return {
    period: activePeriod,
    inputOutputSummary: {
      outputTaxable: fromPaise(outputTaxableP),
      outputCgst: fromPaise(outputCgstP),
      outputSgst: fromPaise(outputSgstP),
      outputIgst: fromPaise(outputIgstP),
      outputTotal: fromPaise(outputTotalP),
      inputTaxable: fromPaise(inputTaxableP),
      inputCgst: fromPaise(inputCgstP),
      inputSgst: fromPaise(inputSgstP),
      inputIgst: fromPaise(inputIgstP),
      inputTotal: fromPaise(inputTotalP),
      eligibleItcCgst: fromPaise(eligibleItcCgstP),
      eligibleItcSgst: fromPaise(eligibleItcSgstP),
      eligibleItcIgst: fromPaise(eligibleItcIgstP),
      eligibleItcTotal: fromPaise(eligibleItcTotalP),
      ineligibleItcTotal: fromPaise(ineligibleItcP),
      pendingItcTotal: fromPaise(pendingItcP),
      reversedItcTotal: fromPaise(reversedItcP),
      paidGstTotal: fromPaise(paidGstP),
      netLiabilityBeforeChallan: fromPaise(netLiabilityBeforeChallanP),
      netLiabilityRemaining: fromPaise(netLiabilityRemainingP),
      excessItcCredit: fromPaise(excessItcCreditP),
    },
    reconciliationStats: latestRecon
      ? {
          _id: String(latestRecon._id),
          period: latestRecon.period,
          totalBookInvoices: latestRecon.totalBookInvoices,
          totalPortalInvoices: latestRecon.totalPortalInvoices,
          matchedCount: latestRecon.matchedCount,
          missingIn2bCount: latestRecon.missingIn2bCount,
          missingInBooksCount: latestRecon.missingInBooksCount,
          mismatchedCount: latestRecon.mismatchedCount,
          duplicateCount: latestRecon.duplicateCount,
          createdAt: latestRecon.createdAt,
        }
      : null,
    eInvoiceStats: {
      total: eInvoices.length,
      prepared: eInvoices.filter((e) => e.status === 'PREPARED').length,
      generated: eInvoices.filter((e) => e.status === 'GENERATED').length,
      failed: eInvoices.filter((e) => e.status === 'FAILED').length,
      cancelled: eInvoices.filter((e) => e.status === 'CANCELLED').length,
    },
    eWayBillStats: {
      total: eWayBills.length,
      prepared: eWayBills.filter((e) => e.status === 'PREPARED').length,
      generated: eWayBills.filter((e) => e.status === 'GENERATED').length,
      expired: eWayBills.filter((e) => e.status === 'EXPIRED' || (e.status === 'GENERATED' && e.validUpto && new Date(e.validUpto) < now)).length,
      cancelled: eWayBills.filter((e) => e.status === 'CANCELLED').length,
      expiringWithin24h: eWayBills.filter(
        (e) => e.status === 'GENERATED' && e.validUpto && new Date(e.validUpto) >= now && new Date(e.validUpto) <= in24h
      ).length,
    },
    auditStats: latestAudit
      ? {
          _id: String(latestAudit._id),
          period: latestAudit.period,
          criticalCount: latestAudit.criticalCount,
          warningCount: latestAudit.warningCount,
          infoCount: latestAudit.infoCount,
          resolvedCount: latestAudit.resolvedCount,
          status: latestAudit.status,
          createdAt: latestAudit.createdAt,
        }
      : null,
    upcomingDueDates: computeUpcomingDueDates(activePeriod),
    taxPayments: taxPayments.map((t) => ({
      _id: String(t._id),
      taxType: t.taxType,
      period: t.period,
      referenceNumber: t.referenceNumber,
      partyName: t.partyName,
      cgst: dec128ToNumber(t.cgst),
      sgst: dec128ToNumber(t.sgst),
      igst: dec128ToNumber(t.igst),
      totalAmount:
        t.taxType === 'GST_PAYMENT'
          ? dec128ToNumber(t.cgst) + dec128ToNumber(t.sgst) + dec128ToNumber(t.igst)
          : dec128ToNumber(t.tdsOrTcsAmount),
      status: t.status,
      notes: t.notes || '',
      date: t.date,
    })),
    activityHistory: activityLogs.map((l) => ({
      _id: String(l._id),
      module: l.module,
      action: l.action,
      referenceNumber: l.referenceNumber,
      summary: l.summary,
      userEmail: l.userEmail,
      createdAt: l.createdAt,
    })),
  };
}

export async function recordGstTaxPayment(params: {
  companyId: string;
  branchId: string;
  period: string;
  challanNumber: string;
  paymentMode: 'BANK_TRANSFER' | 'UPI' | 'CASH';
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  notes?: string;
  postToLedger?: boolean;
  userId: string;
  userEmail: string;
}) {
  const cgstP = toPaise(params.cgstAmount);
  const sgstP = toPaise(params.sgstAmount);
  const igstP = toPaise(params.igstAmount);
  const totalP = cgstP + sgstP + igstP;
  if (totalP <= 0) throw new Error('Total GST challan payment amount must be greater than zero.');

  const session = await mongoose.startSession();
  try {
    let createdRecord: any = null;
    await session.withTransaction(async () => {
      let journalEntryId: mongoose.Types.ObjectId | null = null;
      if (params.postToLedger !== false) {
        const creditCode = params.paymentMode === 'CASH' ? SYSTEM_ACCOUNT_CODES.CASH : SYSTEM_ACCOUNT_CODES.BANK;
        const lines = [];
        if (cgstP > 0) lines.push({ accountCode: SYSTEM_ACCOUNT_CODES.OUTPUT_CGST, debitPaise: cgstP, creditPaise: 0, narration: `GST PMT-06 Challan ${params.challanNumber}` });
        if (sgstP > 0) lines.push({ accountCode: SYSTEM_ACCOUNT_CODES.OUTPUT_SGST, debitPaise: sgstP, creditPaise: 0, narration: `GST PMT-06 Challan ${params.challanNumber}` });
        if (igstP > 0) lines.push({ accountCode: SYSTEM_ACCOUNT_CODES.OUTPUT_IGST, debitPaise: igstP, creditPaise: 0, narration: `GST PMT-06 Challan ${params.challanNumber}` });
        lines.push({ accountCode: creditCode, debitPaise: 0, creditPaise: totalP, narration: `GST Tax Payment ${params.challanNumber}` });

        const journal = await postJournalEntry(
          {
            companyId: params.companyId,
            branchId: params.branchId,
            voucherType: 'PAYMENT',
            referenceType: 'GST_CHALLAN',
            referenceNumber: params.challanNumber,
            narration: `GST PMT-06 Challan Payment (${params.period}) - ${params.challanNumber}`,
            lines,
            createdBy: params.userId,
          },
          session
        );
        journalEntryId = journal._id;

        const voucherNumber = await generateVoucherNumber(params.companyId, 'TAX', session);
        await Payment.create(
          [
            {
              companyId: params.companyId,
              branchId: params.branchId,
              voucherNumber,
              direction: 'PAYMENT',
              partyType: 'OTHER',
              partyName: 'GST Statutory Portal (CBIC)',
              referenceType: 'TAX',
              mode: params.paymentMode,
              amount: paiseToDec128(totalP),
              transactionRef: params.challanNumber,
              notes: params.notes || `GST payment for ${params.period}`,
              journalEntryId,
              createdBy: params.userId,
            },
          ],
          { session }
        );
      }

      const [taxRec] = await TaxRecord.create(
        [
          {
            companyId: params.companyId,
            branchId: params.branchId,
            taxType: 'GST_PAYMENT',
            period: params.period,
            referenceType: 'GST_CHALLAN',
            referenceId: journalEntryId,
            referenceNumber: params.challanNumber,
            partyName: 'GST Portal (PMT-06 Challan)',
            taxableValue: paiseToDec128(0),
            cgst: paiseToDec128(cgstP),
            sgst: paiseToDec128(sgstP),
            igst: paiseToDec128(igstP),
            tdsOrTcsAmount: paiseToDec128(totalP),
            status: 'PAID',
            notes: params.notes || '',
            date: new Date(),
          },
        ],
        { session }
      );

      await GSTActivityLog.create(
        [
          {
            companyId: params.companyId,
            userId: params.userId,
            userEmail: params.userEmail,
            module: 'GST_PAYMENT',
            action: 'GST_CHALLAN_RECORDED',
            entityType: 'TaxRecord',
            entityId: String(taxRec._id),
            referenceNumber: params.challanNumber,
            summary: `Recorded GST payment ${params.challanNumber} for ${params.period}: INR ${fromPaise(totalP).toFixed(2)}`,
          },
        ],
        { session }
      );

      await recordAuditLog(
        {
          companyId: params.companyId,
          userId: params.userId,
          userEmail: params.userEmail,
          action: 'GST_PAYMENT_RECORDED',
          module: 'GST_COMPLIANCE',
          entityType: 'TaxRecord',
          entityId: String(taxRec._id),
          summary: `Recorded GST PMT-06 payment ${params.challanNumber} (INR ${fromPaise(totalP).toFixed(2)})`,
        },
        session
      );

      createdRecord = taxRec;
    });

    return createdRecord;
  } finally {
    await session.endSession();
  }
}
