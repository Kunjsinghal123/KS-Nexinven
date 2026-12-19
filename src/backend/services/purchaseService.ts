
import mongoose from 'mongoose';
import {
  Company,
  GSTActivityLog,
  ITCRecord,
  Payment,
  Product,
  ProductVariant,
  Purchase,
  PurchaseItem,
  Supplier,
  TaxRecord,
} from '../models';
import { calculateGstLine, fromPaise, toPaise } from '../../shared/decimal';
import { dec128ToPaise, paiseToDec128 } from '../utils/decimal';
import { addStockBatch, deductStockFefo } from './inventoryService';
import { JournalLineInput, postJournalEntry } from './accountingService';
import { SYSTEM_ACCOUNT_CODES } from '../../shared/constants';
import { validateGstin } from '../../shared/gstValidation';

export interface CreatePurchaseInput {
  companyId: string;
  branchId: string;
  warehouseId: string;
  supplierId: string;
  supplierBillNo?: string;
  isInterState?: boolean;
  paidAmount?: number;
  paymentMode?: 'CASH' | 'UPI' | 'BANK_TRANSFER';
  gstr2bStatus?: 'MATCHED' | 'MISSING_IN_2B' | 'VALUE_MISMATCH';
  gstr2bReportedAmount?: number | null;
  items: Array<{
    productId: string;
    variantId?: string | null;
    qty: number;
    unitCost: number;
    batchNumber?: string;
    expiryDate?: string | null;
  }>;
  idempotencyKey?: string;
  createdBy?: string;
}

export async function createPurchaseTransaction(
  input: CreatePurchaseInput,
  session: mongoose.ClientSession
) {
  if (!input.items || input.items.length === 0) {
    throw new Error('Purchase bill requires at least one item.');
  }

  if (input.idempotencyKey) {
    const existing = await Purchase.findOne({
      companyId: input.companyId,
      idempotencyKey: input.idempotencyKey,
    }).session(session);

    if (existing) return existing;
  }

  const company = await Company.findById(input.companyId).session(session);

  const supplier = await Supplier.findOne({
    _id: input.supplierId,
    companyId: input.companyId,
    isDeleted: false,
  }).session(session);

  if (!company || !supplier) {
    throw new Error('Company or Supplier not found');
  }

  const isInterState =
    input.isInterState ??
    Boolean(supplier.stateCode && supplier.stateCode !== company.stateCode);

  const count = await Purchase.countDocuments({
    companyId: input.companyId,
  }).session(session);

  const billNumber = `PUR-${new Date()
    .getFullYear()
    .toString()
    .slice(-2)}${String(count + 1).padStart(4, '0')}`;

  let taxableTotalPaise = 0;
  let cgstTotalPaise = 0;
  let sgstTotalPaise = 0;
  let igstTotalPaise = 0;
  let grandTotalPaise = 0;

  const preparedItems = [];

  for (const line of input.items) {
    const product = await Product.findOne({
      _id: line.productId,
      companyId: input.companyId,
      isDeleted: false,
    }).session(session);

    if (!product) {
      throw new Error('Product not found');
    }

    const unitCostPaise = toPaise(line.unitCost);

    const calc = calculateGstLine({
      qty: line.qty,
      unitPricePaise: unitCostPaise,
      gstRatePercent: product.gstRate,
      isInterState,
      isTaxInclusive: false,
    });

    taxableTotalPaise += calc.taxablePaise;
    cgstTotalPaise += calc.cgstPaise;
    sgstTotalPaise += calc.sgstPaise;
    igstTotalPaise += calc.igstPaise;
    grandTotalPaise += calc.lineTotalPaise;

    // Update latest purchase price
    product.purchasePrice = paiseToDec128(unitCostPaise);
    await product.save({ session });

    if (line.variantId) {
      await ProductVariant.updateOne(
        { _id: line.variantId, productId: product._id },
        { $set: { purchasePrice: paiseToDec128(unitCostPaise) } },
        { session }
      );
    }

    preparedItems.push({
      companyId: input.companyId,
      productId: product._id,
      variantId: line.variantId || null,
      productName: product.name,
      sku: product.sku,
      hsnCode: product.hsnCode,
      batchNumber: line.batchNumber || `B-${billNumber}`,
      expiryDate: line.expiryDate ? new Date(line.expiryDate) : null,
      qty: line.qty,
      unit: product.unit,
      unitCost: paiseToDec128(unitCostPaise),
      gstRate: product.gstRate,
      taxableValue: paiseToDec128(calc.taxablePaise),
      cgst: paiseToDec128(calc.cgstPaise),
      sgst: paiseToDec128(calc.sgstPaise),
      igst: paiseToDec128(calc.igstPaise),
      lineTotal: paiseToDec128(calc.lineTotalPaise),
      unitCostPaise,
    });
  }

  const paidPaise = Math.min(
    grandTotalPaise,
    toPaise(input.paidAmount || 0)
  );

  const balanceDuePaise = Math.max(
    0,
    grandTotalPaise - paidPaise
  );

  const paymentStatus =
    balanceDuePaise === 0
      ? 'PAID'
      : paidPaise > 0
        ? 'PARTIAL'
        : 'UNPAID';

  const [purchase] = await Purchase.create(
    [
      {
        companyId: input.companyId,
        branchId: input.branchId,
        warehouseId: input.warehouseId,
        billNumber,
        supplierBillNo: input.supplierBillNo || billNumber,
        supplierId: supplier._id,
        supplierName: supplier.name,
        supplierGstin: supplier.gstin || '',
        date: new Date(),
        isInterState,
        itemsCount: preparedItems.length,
        taxableTotal: paiseToDec128(taxableTotalPaise),
        cgstTotal: paiseToDec128(cgstTotalPaise),
        sgstTotal: paiseToDec128(sgstTotalPaise),
        igstTotal: paiseToDec128(igstTotalPaise),
        grandTotal: paiseToDec128(grandTotalPaise),
        paidAmount: paiseToDec128(paidPaise),
        balanceDue: paiseToDec128(balanceDuePaise),
        paymentStatus,
        gstr2bStatus: input.gstr2bStatus || 'MATCHED',
        gstr2bReportedAmount:
          input.gstr2bReportedAmount !== undefined &&
          input.gstr2bReportedAmount !== null
            ? paiseToDec128(toPaise(input.gstr2bReportedAmount))
            : paiseToDec128(grandTotalPaise),
        idempotencyKey: input.idempotencyKey,
        createdBy: input.createdBy || null,
      },
    ],
    { session }
  );

  // Create purchase items and update inventory
  for (const item of preparedItems) {
    await PurchaseItem.create(
      [{ ...item, purchaseId: purchase._id }],
      { session }
    );

    await addStockBatch(
      {
        companyId: input.companyId,
        branchId: input.branchId,
        warehouseId: input.warehouseId,
        productId: String(item.productId),
        variantId: item.variantId ? String(item.variantId) : null,
        batchNumber: item.batchNumber,
        expiryDate: item.expiryDate,
        qty: item.qty,
        unitCostPaise: item.unitCostPaise,
        movementType: 'PURCHASE_IN',
        referenceType: 'PURCHASE',
        referenceId: String(purchase._id),
        referenceNumber: billNumber,
        notes: `Purchased from ${supplier.name}`,
        createdBy: input.createdBy,
      },
      session
    );
  }

  // Update supplier outstanding balance
  if (balanceDuePaise > 0) {
    const currPayable = dec128ToPaise(supplier.outstandingBalance);

    supplier.outstandingBalance = paiseToDec128(
      currPayable + balanceDuePaise
    );

    await supplier.save({ session });
  }

  // Build purchase journal entries
  const journalLines: JournalLineInput[] = [
    {
      accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY,
      debitPaise: taxableTotalPaise,
      creditPaise: 0,
    },
    ...(cgstTotalPaise > 0
      ? [{
          accountCode: SYSTEM_ACCOUNT_CODES.INPUT_CGST,
          debitPaise: cgstTotalPaise,
          creditPaise: 0,
        }]
      : []),
    ...(sgstTotalPaise > 0
      ? [{
          accountCode: SYSTEM_ACCOUNT_CODES.INPUT_SGST,
          debitPaise: sgstTotalPaise,
          creditPaise: 0,
        }]
      : []),
    ...(igstTotalPaise > 0
      ? [{
          accountCode: SYSTEM_ACCOUNT_CODES.INPUT_IGST,
          debitPaise: igstTotalPaise,
          creditPaise: 0,
        }]
      : []),
  ];

  // Paid amount goes to Cash or Bank
  if (paidPaise > 0) {
    const modeCode =
      input.paymentMode === 'CASH'
        ? SYSTEM_ACCOUNT_CODES.CASH
        : SYSTEM_ACCOUNT_CODES.BANK;

    journalLines.push({
      accountCode: modeCode,
      debitPaise: 0,
      creditPaise: paidPaise,
    });
  }

  // Remaining amount goes to Supplier Payable
  if (balanceDuePaise > 0) {
    journalLines.push({
      accountCode: SYSTEM_ACCOUNT_CODES.PAYABLE,
      debitPaise: 0,
      creditPaise: balanceDuePaise,
      partyType: 'SUPPLIER' as const,
      partyId: String(supplier._id),
    } as never);
  }

  // Post purchase journal
  const journal = await postJournalEntry(
    {
      companyId: input.companyId,
      branchId: input.branchId,
      voucherType: 'PURCHASE',
      referenceType: 'PURCHASE',
      referenceId: String(purchase._id),
      referenceNumber: billNumber,
      narration: `Purchase bill ${billNumber} (${supplier.name})`,
      lines: journalLines,
      createdBy: input.createdBy,
    },
    session
  );

  purchase.journalEntryId = journal._id;
  await purchase.save({ session });

  // Create supplier payment record
  if (paidPaise > 0) {
    const payCount = await Payment.countDocuments({
      companyId: input.companyId,
    }).session(session);

    await Payment.create(
      [
        {
          companyId: input.companyId,
          branchId: input.branchId,
          voucherNumber: `PAY-${String(payCount + 1).padStart(5, '0')}`,
          direction: 'PAYMENT',
          partyType: 'SUPPLIER',
          partyId: supplier._id,
          partyName: supplier.name,
          referenceType: 'PURCHASE',
          referenceId: purchase._id,
          mode: input.paymentMode || 'BANK_TRANSFER',
          amount: paiseToDec128(paidPaise),
          journalEntryId: journal._id,
          createdBy: input.createdBy,
        },
      ],
      { session }
    );
  }

  // Create GST input tax record
  const purchasePeriod = new Date().toISOString().slice(0, 7);
  await TaxRecord.create(
    [
      {
        companyId: input.companyId,
        branchId: input.branchId,
        taxType: 'GST_INPUT',
        period: purchasePeriod,
        referenceType: 'PURCHASE',
        referenceId: purchase._id,
        referenceNumber: billNumber,
        partyName: supplier.name,
        partyGstin: supplier.gstin || '',
        hsnCode: preparedItems[0]?.hsnCode || '',
        gstRate: preparedItems[0]?.gstRate || 0,
        taxableValue: paiseToDec128(taxableTotalPaise),
        cgst: paiseToDec128(cgstTotalPaise),
        sgst: paiseToDec128(sgstTotalPaise),
        igst: paiseToDec128(igstTotalPaise),
        status: input.gstr2bStatus === 'MATCHED' ? 'CLAIMED' : 'HELD',
      },
    ],
    { session }
  );

  // Create Advanced ITC tracking record linked to Purchase (rule-based suggestion)
  const totalItcPaise = cgstTotalPaise + sgstTotalPaise + igstTotalPaise;
  const gstinCheck = validateGstin(supplier.gstin || '');
  const ruleFlags: string[] = [];
  if (!supplier.gstin || !gstinCheck.validFormat || !gstinCheck.validStateCode) {
    ruleFlags.push('INVALID_OR_MISSING_SUPPLIER_GSTIN');
  }
  if (totalItcPaise <= 0) {
    ruleFlags.push('ZERO_INPUT_TAX');
  }
  const gstr2bStat = input.gstr2bStatus || 'MATCHED';
  if (gstr2bStat === 'MISSING_IN_2B') {
    ruleFlags.push('MISSING_IN_GSTR2B');
  } else if (gstr2bStat === 'VALUE_MISMATCH') {
    ruleFlags.push('GSTR2B_VALUE_MISMATCH');
  }
  const systemSuggestedStatus: 'ELIGIBLE' | 'INELIGIBLE' | 'PENDING_REVIEW' =
    totalItcPaise <= 0 || !supplier.gstin || !gstinCheck.validFormat
      ? 'INELIGIBLE'
      : gstr2bStat === 'MATCHED'
        ? 'ELIGIBLE'
        : 'PENDING_REVIEW';

  await ITCRecord.updateOne(
    { companyId: input.companyId, purchaseId: purchase._id },
    {
      $setOnInsert: {
        companyId: input.companyId,
        branchId: input.branchId,
        purchaseId: purchase._id,
        supplierId: supplier._id,
        billNumber,
        supplierBillNo: input.supplierBillNo || billNumber,
        supplierName: supplier.name,
        supplierGstin: supplier.gstin || '',
        invoiceDate: purchase.date,
        period: purchasePeriod,
        taxableValue: paiseToDec128(taxableTotalPaise),
        cgst: paiseToDec128(cgstTotalPaise),
        sgst: paiseToDec128(sgstTotalPaise),
        igst: paiseToDec128(igstTotalPaise),
        totalItc: paiseToDec128(totalItcPaise),
        systemSuggestedStatus,
        eligibilityStatus: systemSuggestedStatus,
        ruleFlags,
        eligibilityReason:
          ruleFlags.length === 0
            ? 'Valid supplier GSTIN and GSTR-2B matched'
            : `Flagged by ITC rule engine: ${ruleFlags.join(', ')}`,
        gstr2bMatched: gstr2bStat === 'MATCHED',
        history: [
          {
            action: 'INITIAL_EVALUATION',
            previousStatus: '',
            newStatus: systemSuggestedStatus,
            amount: paiseToDec128(totalItcPaise),
            reason:
              ruleFlags.length === 0
                ? 'Initial rule check passed'
                : `System suggestion (${systemSuggestedStatus}): ${ruleFlags.join(', ')}`,
            actorId: input.createdBy || null,
            actorEmail: 'system',
            timestamp: new Date(),
          },
        ],
      },
    },
    { upsert: true, session }
  );

  return purchase;
}

export async function processPurchaseReturn(
  params: {
    companyId: string;
    branchId: string;
    warehouseId: string;
    purchaseId: string;
    reason?: string;
    createdBy?: string;
  },
  session: mongoose.ClientSession
) {
  const purchase = await Purchase.findOne({
    _id: params.purchaseId,
    companyId: params.companyId,
  }).session(session);

  if (!purchase) {
    throw new Error('Purchase bill not found');
  }

  if (purchase.returnStatus === 'RETURNED') {
    throw new Error('Purchase already returned');
  }

  const items = await PurchaseItem.find({
    purchaseId: purchase._id,
  }).session(session);

  for (const item of items) {
    await deductStockFefo(
      {
        companyId: params.companyId,
        branchId: params.branchId,
        warehouseId: params.warehouseId,
        productId: String(item.productId),
        variantId: item.variantId ? String(item.variantId) : null,
        qty: item.qty,
        movementType: 'PURCHASE_RETURN_OUT',
        referenceType: 'PURCHASE_RETURN',
        referenceId: String(purchase._id),
        referenceNumber: purchase.billNumber,
        notes: params.reason || 'Purchase return to supplier',
        createdBy: params.createdBy,
      },
      session
    );
  }

  const taxablePaise = dec128ToPaise(purchase.taxableTotal);
  const cgstPaise = dec128ToPaise(purchase.cgstTotal);
  const sgstPaise = dec128ToPaise(purchase.sgstTotal);
  const igstPaise = dec128ToPaise(purchase.igstTotal);
  const grandPaise = dec128ToPaise(purchase.grandTotal);

  await postJournalEntry(
    {
      companyId: params.companyId,
      branchId: params.branchId,
      voucherType: 'PURCHASE_RETURN',
      referenceType: 'PURCHASE',
      referenceId: String(purchase._id),
      referenceNumber: purchase.billNumber,
      narration: `Purchase Return against ${purchase.billNumber}`,
      lines: [
        {
          accountCode: SYSTEM_ACCOUNT_CODES.PAYABLE,
          debitPaise: grandPaise,
          creditPaise: 0,
          partyType: 'SUPPLIER',
          partyId: String(purchase.supplierId),
        },
        {
          accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY,
          debitPaise: 0,
          creditPaise: taxablePaise,
        },
        ...(cgstPaise > 0
          ? [{
              accountCode: SYSTEM_ACCOUNT_CODES.INPUT_CGST,
              debitPaise: 0,
              creditPaise: cgstPaise,
            }]
          : []),
        ...(sgstPaise > 0
          ? [{
              accountCode: SYSTEM_ACCOUNT_CODES.INPUT_SGST,
              debitPaise: 0,
              creditPaise: sgstPaise,
            }]
          : []),
        ...(igstPaise > 0
          ? [{
              accountCode: SYSTEM_ACCOUNT_CODES.INPUT_IGST,
              debitPaise: 0,
              creditPaise: igstPaise,
            }]
          : []),
      ],
      createdBy: params.createdBy,
    },
    session
  );

  const supplier = await Supplier.findById(
    purchase.supplierId
  ).session(session);

  if (supplier) {
    const prev = dec128ToPaise(supplier.outstandingBalance);

    supplier.outstandingBalance = paiseToDec128(
      Math.max(0, prev - grandPaise)
    );

    await supplier.save({ session });
  }

  purchase.returnStatus = 'RETURNED';
  await purchase.save({ session });

  const totalItcPaise = cgstPaise + sgstPaise + igstPaise;
  if (totalItcPaise > 0) {
    const itcDoc = await ITCRecord.findOne({
      companyId: params.companyId,
      purchaseId: purchase._id,
    }).session(session);
    if (itcDoc) {
      const prevStatus = itcDoc.eligibilityStatus;
      itcDoc.eligibilityStatus = 'REVERSED';
      itcDoc.reversedAmount = paiseToDec128(totalItcPaise);
      itcDoc.reversalReason = params.reason || 'Purchase return to supplier';
      itcDoc.history.push({
        action: 'ITC_REVERSAL_ON_PURCHASE_RETURN',
        previousStatus: prevStatus,
        newStatus: 'REVERSED',
        amount: paiseToDec128(totalItcPaise),
        reason: params.reason || 'Purchase return to supplier',
        actorId: params.createdBy ? new mongoose.Types.ObjectId(params.createdBy) : null,
        actorEmail: 'system',
        timestamp: new Date(),
      });
      await itcDoc.save({ session });
    }
    await TaxRecord.updateMany(
      { companyId: params.companyId, referenceType: 'PURCHASE', referenceId: purchase._id },
      { $set: { status: 'REVERSED', notes: params.reason || 'Purchase return to supplier' } },
      { session }
    );
    await GSTActivityLog.create(
      [
        {
          companyId: params.companyId,
          userId: params.createdBy || null,
          module: 'ITC',
          action: 'ITC_AUTO_REVERSED',
          entityType: 'PURCHASE',
          entityId: String(purchase._id),
          referenceNumber: purchase.billNumber,
          summary: `Reversed ITC of ₹${fromPaise(totalItcPaise).toFixed(2)} on purchase return ${purchase.billNumber}`,
        },
      ],
      { session }
    );
  }

  return {
    purchase,
    returnedAmount: fromPaise(grandPaise),
  };
}
