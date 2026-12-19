import mongoose from 'mongoose';
import {
  GSTActivityLog,
  ITCRecord,
  Purchase,
  PurchaseItem,
  TaxRecord,
} from '../models';
import { dec128ToNumber, dec128ToPaise, paiseToDec128 } from '../utils/decimal';
import { fromPaise, toPaise } from '../../shared/decimal';
import { validateGstin } from '../../shared/gstValidation';
import { recordAuditLog } from './accountingService';

export interface ItcRuleConfig {
  requireGstr2bMatch: boolean;
  requireValidSupplierGstin: boolean;
  blockedHsnPrefixes: string[];
}

export const DEFAULT_ITC_RULE_CONFIG: ItcRuleConfig = {
  requireGstr2bMatch: true,
  requireValidSupplierGstin: true,
  blockedHsnPrefixes: ['8703', '2402'], // Example Sec 17(5) blocked credits (passenger vehicles / tobacco)
};

export function evaluateItcRules(params: {
  supplierGstin: string;
  gstr2bStatus: string;
  totalItcPaise: number;
  hsnCodes: string[];
  returnStatus: string;
  config?: ItcRuleConfig;
}) {
  const cfg = params.config || DEFAULT_ITC_RULE_CONFIG;
  const flags: string[] = [];

  const gstinResult = validateGstin(params.supplierGstin);
  if (cfg.requireValidSupplierGstin && (!params.supplierGstin || !gstinResult.validFormat || !gstinResult.validStateCode)) {
    flags.push('INVALID_OR_MISSING_GSTIN');
  }
  if (params.totalItcPaise <= 0) {
    flags.push('ZERO_GST_AMOUNT');
  }
  if (params.returnStatus === 'RETURNED') {
    flags.push('PURCHASE_RETURNED');
  }
  const hasBlockedHsn = params.hsnCodes.some((h) =>
    cfg.blockedHsnPrefixes.some((prefix) => String(h || '').startsWith(prefix))
  );
  if (hasBlockedHsn) {
    flags.push('SEC_17_5_BLOCKED_HSN');
  }
  if (params.gstr2bStatus === 'MISSING_IN_2B') {
    flags.push('MISSING_IN_GSTR2B');
  } else if (params.gstr2bStatus === 'VALUE_MISMATCH') {
    flags.push('GSTR2B_VALUE_MISMATCH');
  } else if (params.gstr2bStatus === 'HOLD_ITC') {
    flags.push('ITC_ON_HOLD');
  }

  let systemSuggestedStatus: 'ELIGIBLE' | 'INELIGIBLE' | 'PENDING_REVIEW' = 'ELIGIBLE';
  if (
    params.returnStatus === 'RETURNED' ||
    params.totalItcPaise <= 0 ||
    hasBlockedHsn ||
    (cfg.requireValidSupplierGstin && (!params.supplierGstin || !gstinResult.validFormat))
  ) {
    systemSuggestedStatus = 'INELIGIBLE';
  } else if (
    cfg.requireGstr2bMatch &&
    !['MATCHED', 'ACCEPTED'].includes(params.gstr2bStatus)
  ) {
    systemSuggestedStatus = 'PENDING_REVIEW';
  }

  const reason =
    flags.length === 0
      ? 'Rule check passed: Valid GSTIN & GSTR-2B matched'
      : `System flags: ${flags.join(', ')}`;

  return { systemSuggestedStatus, flags, reason, isBlockedCredit: hasBlockedHsn };
}

/**
 * Ensures every purchase in the company has a corresponding unique ITCRecord
 * without overwriting manual tax decisions made by authorized users.
 */
export async function syncItcRecordsFromPurchases(
  companyId: string,
  config?: ItcRuleConfig
): Promise<void> {
  const [purchases, existingItcs] = await Promise.all([
    Purchase.find({ companyId }).lean(),
    ITCRecord.find({ companyId }).select('purchaseId').lean(),
  ]);

  const existingSet = new Set(existingItcs.map((r) => String(r.purchaseId)));
  const missingPurchases = purchases.filter((p) => !existingSet.has(String(p._id)));
  if (missingPurchases.length === 0) return;

  const purchaseIds = missingPurchases.map((p) => p._id);
  const items = await PurchaseItem.find({ companyId, purchaseId: { $in: purchaseIds } }).lean();
  const hsnByPurchase = new Map<string, string[]>();
  for (const item of items) {
    const k = String(item.purchaseId);
    const list = hsnByPurchase.get(k) || [];
    if (item.hsnCode) list.push(item.hsnCode);
    hsnByPurchase.set(k, list);
  }

  for (const p of missingPurchases) {
    const cgstPaise = dec128ToPaise(p.cgstTotal);
    const sgstPaise = dec128ToPaise(p.sgstTotal);
    const igstPaise = dec128ToPaise(p.igstTotal);
    const totalItcPaise = cgstPaise + sgstPaise + igstPaise;
    const period = new Date(p.date || Date.now()).toISOString().slice(0, 7);

    const evalRes = evaluateItcRules({
      supplierGstin: p.supplierGstin || '',
      gstr2bStatus: p.gstr2bStatus || 'MATCHED',
      totalItcPaise,
      hsnCodes: hsnByPurchase.get(String(p._id)) || [],
      returnStatus: p.returnStatus || 'NONE',
      config,
    });

    const initialStatus =
      p.returnStatus === 'RETURNED'
        ? 'REVERSED'
        : p.gstr2bStatus === 'HOLD_ITC'
          ? 'PENDING_REVIEW'
          : evalRes.systemSuggestedStatus;

    await ITCRecord.updateOne(
      { companyId, purchaseId: p._id },
      {
        $setOnInsert: {
          companyId,
          branchId: p.branchId,
          purchaseId: p._id,
          supplierId: p.supplierId,
          billNumber: p.billNumber,
          supplierBillNo: p.supplierBillNo || p.billNumber,
          supplierName: p.supplierName,
          supplierGstin: p.supplierGstin || '',
          invoiceDate: p.date,
          period,
          taxableValue: p.taxableTotal,
          cgst: p.cgstTotal,
          sgst: p.sgstTotal,
          igst: p.igstTotal,
          totalItc: paiseToDec128(totalItcPaise),
          systemSuggestedStatus: evalRes.systemSuggestedStatus,
          eligibilityStatus: initialStatus,
          ruleFlags: evalRes.flags,
          eligibilityReason: evalRes.reason,
          isBlockedCredit: evalRes.isBlockedCredit,
          reversedAmount: p.returnStatus === 'RETURNED' ? paiseToDec128(totalItcPaise) : paiseToDec128(0),
          gstr2bMatched: ['MATCHED', 'ACCEPTED'].includes(p.gstr2bStatus || ''),
          history: [
            {
              action: 'INITIAL_EVALUATION',
              previousStatus: '',
              newStatus: initialStatus,
              amount: paiseToDec128(totalItcPaise),
              reason: evalRes.reason,
              actorEmail: 'system',
              timestamp: new Date(),
            },
          ],
        },
      },
      { upsert: true }
    );
  }
}

export async function getItcDashboardData(params: {
  companyId: string;
  period?: string;
  status?: string;
  supplierId?: string;
  search?: string;
}) {
  await syncItcRecordsFromPurchases(params.companyId);

  const filter: Record<string, unknown> = { companyId: params.companyId };
  if (params.period && params.period !== 'ALL') filter.period = params.period;
  if (params.status && params.status !== 'ALL') filter.eligibilityStatus = params.status;
  if (params.supplierId && params.supplierId !== 'ALL') filter.supplierId = params.supplierId;
  if (params.search && params.search.trim()) {
    const q = params.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = { $regex: q, $options: 'i' };
    filter.$or = [
      { billNumber: regex },
      { supplierBillNo: regex },
      { supplierName: regex },
      { supplierGstin: regex },
    ];
  }

  const allRecords = await ITCRecord.find({
    companyId: params.companyId,
    ...(params.period && params.period !== 'ALL' ? { period: params.period } : {}),
  })
    .sort({ invoiceDate: -1 })
    .lean();

  const filteredRecords = await ITCRecord.find(filter).sort({ invoiceDate: -1 }).limit(300).lean();

  let eligibleCgst = 0;
  let eligibleSgst = 0;
  let eligibleIgst = 0;
  let ineligibleTotal = 0;
  let pendingTotal = 0;
  let reversedTotal = 0;
  let reavailedTotal = 0;
  let missingCount = 0;
  let mismatchCount = 0;

  const supplierSummaryMap = new Map<
    string,
    {
      supplierId: string;
      supplierName: string;
      supplierGstin: string;
      invoiceCount: number;
      taxableValuePaise: number;
      eligibleItcPaise: number;
      ineligibleItcPaise: number;
      pendingItcPaise: number;
      reversedItcPaise: number;
      totalItcPaise: number;
    }
  >();

  for (const r of allRecords) {
    const cgstP = dec128ToPaise(r.cgst);
    const sgstP = dec128ToPaise(r.sgst);
    const igstP = dec128ToPaise(r.igst);
    const totalP = cgstP + sgstP + igstP;
    const revP = dec128ToPaise(r.reversedAmount);
    const reavP = dec128ToPaise(r.reavailedAmount);

    if (r.ruleFlags?.includes('MISSING_IN_GSTR2B')) missingCount++;
    if (r.ruleFlags?.includes('GSTR2B_VALUE_MISMATCH')) mismatchCount++;

    if (r.eligibilityStatus === 'ELIGIBLE' || r.eligibilityStatus === 'REAVAILED') {
      eligibleCgst += cgstP;
      eligibleSgst += sgstP;
      eligibleIgst += igstP;
    } else if (r.eligibilityStatus === 'INELIGIBLE') {
      ineligibleTotal += totalP;
    } else if (r.eligibilityStatus === 'PENDING_REVIEW') {
      pendingTotal += totalP;
    }
    reversedTotal += revP;
    reavailedTotal += reavP;

    const supKey = String(r.supplierId || r.supplierName);
    const cur = supplierSummaryMap.get(supKey) || {
      supplierId: r.supplierId ? String(r.supplierId) : '',
      supplierName: r.supplierName,
      supplierGstin: r.supplierGstin || '',
      invoiceCount: 0,
      taxableValuePaise: 0,
      eligibleItcPaise: 0,
      ineligibleItcPaise: 0,
      pendingItcPaise: 0,
      reversedItcPaise: 0,
      totalItcPaise: 0,
    };
    cur.invoiceCount += 1;
    cur.taxableValuePaise += dec128ToPaise(r.taxableValue);
    cur.totalItcPaise += totalP;
    if (r.eligibilityStatus === 'ELIGIBLE' || r.eligibilityStatus === 'REAVAILED') cur.eligibleItcPaise += totalP;
    else if (r.eligibilityStatus === 'INELIGIBLE') cur.ineligibleItcPaise += totalP;
    else if (r.eligibilityStatus === 'PENDING_REVIEW') cur.pendingItcPaise += totalP;
    cur.reversedItcPaise += revP;
    supplierSummaryMap.set(supKey, cur);
  }

  const eligibleTotal = eligibleCgst + eligibleSgst + eligibleIgst;

  const formatRecord = (r: any) => ({
    _id: String(r._id),
    purchaseId: String(r.purchaseId),
    supplierId: r.supplierId ? String(r.supplierId) : null,
    billNumber: r.billNumber,
    supplierBillNo: r.supplierBillNo,
    supplierName: r.supplierName,
    supplierGstin: r.supplierGstin,
    invoiceDate: r.invoiceDate,
    period: r.period,
    taxableValue: dec128ToNumber(r.taxableValue),
    cgst: dec128ToNumber(r.cgst),
    sgst: dec128ToNumber(r.sgst),
    igst: dec128ToNumber(r.igst),
    totalItc: dec128ToNumber(r.totalItc),
    systemSuggestedStatus: r.systemSuggestedStatus,
    eligibilityStatus: r.eligibilityStatus,
    ruleFlags: r.ruleFlags || [],
    eligibilityReason: r.eligibilityReason,
    reversedAmount: dec128ToNumber(r.reversedAmount),
    reavailedAmount: dec128ToNumber(r.reavailedAmount),
    reversalReason: r.reversalReason || '',
    reavailmentReason: r.reavailmentReason || '',
    isBlockedCredit: Boolean(r.isBlockedCredit),
    gstr2bMatched: Boolean(r.gstr2bMatched),
    reviewedAt: r.reviewedAt,
    history: (r.history || []).map((h: any) => ({
      ...h,
      amount: dec128ToNumber(h.amount),
    })),
  });

  const activityHistory = await GSTActivityLog.find({
    companyId: params.companyId,
    module: 'ITC',
  })
    .sort({ createdAt: -1 })
    .limit(40)
    .lean();

  return {
    summary: {
      totalRecords: allRecords.length,
      eligibleItc: fromPaise(eligibleTotal),
      eligibleCgst: fromPaise(eligibleCgst),
      eligibleSgst: fromPaise(eligibleSgst),
      eligibleIgst: fromPaise(eligibleIgst),
      ineligibleItc: fromPaise(ineligibleTotal),
      pendingReviewItc: fromPaise(pendingTotal),
      reversedItc: fromPaise(reversedTotal),
      reavailedItc: fromPaise(reavailedTotal),
      missingItcCount: missingCount,
      mismatchAlertCount: mismatchCount,
    },
    records: filteredRecords.map(formatRecord),
    supplierSummary: Array.from(supplierSummaryMap.values()).map((s) => ({
      supplierId: s.supplierId,
      supplierName: s.supplierName,
      supplierGstin: s.supplierGstin,
      invoiceCount: s.invoiceCount,
      taxableValue: fromPaise(s.taxableValuePaise),
      eligibleItc: fromPaise(s.eligibleItcPaise),
      ineligibleItc: fromPaise(s.ineligibleItcPaise),
      pendingItc: fromPaise(s.pendingItcPaise),
      reversedItc: fromPaise(s.reversedItcPaise),
      totalItc: fromPaise(s.totalItcPaise),
    })),
    history: activityHistory.map((a) => ({
      _id: String(a._id),
      action: a.action,
      referenceNumber: a.referenceNumber,
      summary: a.summary,
      userEmail: a.userEmail,
      createdAt: a.createdAt,
    })),
  };
}

export async function updateItcDecision(params: {
  companyId: string;
  itcId: string;
  action: 'MARK_ELIGIBLE' | 'MARK_INELIGIBLE' | 'MARK_PENDING' | 'REVERSE_ITC' | 'REAVAIL_ITC';
  amount?: number;
  reason: string;
  userId: string;
  userEmail: string;
}) {
  const session = await mongoose.startSession();
  try {
    let updatedDoc: any = null;
    await session.withTransaction(async () => {
      const itc = await ITCRecord.findOne({ _id: params.itcId, companyId: params.companyId }).session(session);
      if (!itc) throw new Error('ITC record not found');

      const previousStatus = itc.eligibilityStatus;
      const totalItcPaise = dec128ToPaise(itc.totalItc);
      const requestedPaise = params.amount !== undefined ? toPaise(params.amount) : totalItcPaise;
      if (requestedPaise < 0 || requestedPaise > totalItcPaise) {
        throw new Error('Adjustment amount must be between ₹0 and total invoice ITC.');
      }

      let nextStatus = previousStatus;
      let taxRecordStatus: 'CLAIMED' | 'HELD' | 'REVERSED' = 'HELD';
      let purchaseGstr2bStatus: 'ACCEPTED' | 'HOLD_ITC' | undefined;

      if (params.action === 'MARK_ELIGIBLE') {
        nextStatus = 'ELIGIBLE';
        taxRecordStatus = 'CLAIMED';
        purchaseGstr2bStatus = 'ACCEPTED';
      } else if (params.action === 'MARK_INELIGIBLE') {
        nextStatus = 'INELIGIBLE';
        taxRecordStatus = 'HELD';
        purchaseGstr2bStatus = 'HOLD_ITC';
      } else if (params.action === 'MARK_PENDING') {
        nextStatus = 'PENDING_REVIEW';
        taxRecordStatus = 'HELD';
      } else if (params.action === 'REVERSE_ITC') {
        if (requestedPaise <= 0) throw new Error('Reversal amount must be greater than zero.');
        nextStatus = 'REVERSED';
        itc.reversedAmount = paiseToDec128(requestedPaise);
        itc.reversalReason = params.reason;
        taxRecordStatus = 'REVERSED';
        purchaseGstr2bStatus = 'HOLD_ITC';
      } else if (params.action === 'REAVAIL_ITC') {
        if (previousStatus !== 'REVERSED' && previousStatus !== 'INELIGIBLE') {
          throw new Error('Only reversed or ineligible ITC records can be re-availed.');
        }
        if (requestedPaise <= 0) throw new Error('Re-availment amount must be greater than zero.');
        nextStatus = 'REAVAILED';
        itc.reavailedAmount = paiseToDec128(requestedPaise);
        itc.reavailmentReason = params.reason;
        taxRecordStatus = 'CLAIMED';
        purchaseGstr2bStatus = 'ACCEPTED';
      }

      itc.eligibilityStatus = nextStatus;
      itc.eligibilityReason = params.reason;
      itc.reviewedBy = new mongoose.Types.ObjectId(params.userId);
      itc.reviewedAt = new Date();
      itc.history.push({
        action: params.action,
        previousStatus,
        newStatus: nextStatus,
        amount: paiseToDec128(requestedPaise),
        reason: params.reason,
        actorId: new mongoose.Types.ObjectId(params.userId),
        actorEmail: params.userEmail,
        timestamp: new Date(),
      });
      await itc.save({ session });

      await TaxRecord.updateMany(
        { companyId: params.companyId, referenceType: 'PURCHASE', referenceId: itc.purchaseId },
        { $set: { status: taxRecordStatus, notes: params.reason } },
        { session }
      );

      if (purchaseGstr2bStatus) {
        await Purchase.updateOne(
          { _id: itc.purchaseId, companyId: params.companyId },
          { $set: { gstr2bStatus: purchaseGstr2bStatus } },
          { session }
        );
      }

      await GSTActivityLog.create(
        [
          {
            companyId: params.companyId,
            userId: params.userId,
            userEmail: params.userEmail,
            module: 'ITC',
            action: params.action,
            entityType: 'ITC_RECORD',
            entityId: String(itc._id),
            referenceNumber: itc.supplierBillNo || itc.billNumber,
            summary: `${params.action}: ${itc.supplierName} (${itc.supplierBillNo || itc.billNumber}) -> ${nextStatus} (${params.reason})`,
            metadata: { previousStatus, newStatus: nextStatus, amount: fromPaise(requestedPaise) },
          },
        ],
        { session }
      );

      await recordAuditLog(
        {
          companyId: params.companyId,
          userId: params.userId,
          userEmail: params.userEmail,
          action: `ITC_${params.action}`,
          module: 'GST_COMPLIANCE',
          entityType: 'ITCRecord',
          entityId: String(itc._id),
          summary: `Updated ITC for ${itc.supplierBillNo || itc.billNumber} from ${previousStatus} to ${nextStatus}`,
        },
        session
      );

      updatedDoc = itc;
    });
    return updatedDoc;
  } finally {
    await session.endSession();
  }
}

export async function runItcRuleReEvaluation(params: {
  companyId: string;
  config: ItcRuleConfig;
  userId: string;
  userEmail: string;
}) {
  await syncItcRecordsFromPurchases(params.companyId, params.config);
  const [itcDocs, purchases, purchaseItems] = await Promise.all([
    ITCRecord.find({ companyId: params.companyId }),
    Purchase.find({ companyId: params.companyId }).lean(),
    PurchaseItem.find({ companyId: params.companyId }).lean(),
  ]);

  const purchaseMap = new Map(purchases.map((p) => [String(p._id), p]));
  const hsnMap = new Map<string, string[]>();
  for (const item of purchaseItems) {
    const k = String(item.purchaseId);
    const list = hsnMap.get(k) || [];
    if (item.hsnCode) list.push(item.hsnCode);
    hsnMap.set(k, list);
  }

  let updatedCount = 0;
  for (const doc of itcDocs) {
    const p = purchaseMap.get(String(doc.purchaseId));
    if (!p) continue;
    const evalRes = evaluateItcRules({
      supplierGstin: p.supplierGstin || '',
      gstr2bStatus: p.gstr2bStatus || 'MATCHED',
      totalItcPaise: dec128ToPaise(doc.totalItc),
      hsnCodes: hsnMap.get(String(p._id)) || [],
      returnStatus: p.returnStatus || 'NONE',
      config: params.config,
    });
    doc.systemSuggestedStatus = evalRes.systemSuggestedStatus;
    doc.ruleFlags = evalRes.flags;
    doc.isBlockedCredit = evalRes.isBlockedCredit;
    // Never overwrite finalized manual decisions (REVERSED, REAVAILED, or reviewed ELIGIBLE/INELIGIBLE)
    if (!doc.reviewedAt) {
      doc.eligibilityStatus = evalRes.systemSuggestedStatus;
      doc.eligibilityReason = evalRes.reason;
    }
    await doc.save();
    updatedCount++;
  }

  await GSTActivityLog.create({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    module: 'ITC',
    action: 'ITC_RULE_CHECK',
    summary: `Re-evaluated ${updatedCount} ITC records with configurable rule checks`,
    metadata: params.config,
  });

  return { evaluatedCount: updatedCount };
}
