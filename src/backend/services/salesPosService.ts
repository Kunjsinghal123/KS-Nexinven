import mongoose from 'mongoose';
import {
  Company,
  Customer,
  Invoice,
  Payment,
  Product,
  ProductVariant,
  Sale,
  SaleItem,
  TaxRecord,
} from '../models';
import { calculateGstLine, fromPaise, toPaise } from '../../shared/decimal';
import { dec128ToPaise, paiseToDec128 } from '../utils/decimal';
import { deductStockFefo, addStockBatch } from './inventoryService';
import { JournalLineInput, postJournalEntry } from './accountingService';
import { SYSTEM_ACCOUNT_CODES } from '../../shared/constants';

export interface SaleLineInput {
  productId: string;
  variantId?: string | null;
  qty: number;
  unitPrice?: number;
  discountPercent?: number;
}

export interface PaymentSplitInput {
  mode: 'CASH' | 'UPI' | 'CARD' | 'CREDIT' | 'BANK_TRANSFER';
  amount: number;
  reference?: string;
}

export interface CreateSaleInput {
  companyId: string;
  branchId: string;
  warehouseId: string;
  documentType?:
    | 'POS_BILL'
    | 'TAX_INVOICE'
    | 'BILL_OF_SUPPLY'
    | 'QUOTATION'
    | 'PROFORMA'
    | 'SALES_ORDER'
    | 'DELIVERY_CHALLAN';
  status?: 'COMPLETED' | 'HELD' | 'QUOTATION' | 'DRAFT' | 'ORDER_CONFIRMED' | 'DISPATCHED';
  customerId?: string | null;
  customerName?: string;
  customerPhone?: string;
  customerGstin?: string;
  isInterState?: boolean;
  items: SaleLineInput[];
  payments?: PaymentSplitInput[];
  idempotencyKey?: string;
  resumedFromSaleId?: string;
  createdBy?: string;
}

export async function createSaleTransaction(
  input: CreateSaleInput,
  session: mongoose.ClientSession
) {
  if (!input.items || input.items.length === 0) {
    throw new Error('At least one line item is required.');
  }

  if (input.idempotencyKey) {
    const existing = await Sale.findOne({
      companyId: input.companyId,
      idempotencyKey: input.idempotencyKey,
    }).session(session);
    if (existing) {
      const items = await SaleItem.find({ saleId: existing._id }).session(session);
      return { sale: existing, items };
    }
  }

  const company = await Company.findById(input.companyId).session(session);
  if (!company) throw new Error('Company not found');

  let customer = null;
  if (input.customerId) {
    customer = await Customer.findOne({
      _id: input.customerId,
      companyId: input.companyId,
      isDeleted: false,
    }).session(session);
  }

  const isInterState =
    input.isInterState ??
    Boolean(customer?.stateCode && customer.stateCode !== company.stateCode);

  const docType = input.documentType || 'POS_BILL';
  const nonPostingTypes = ['QUOTATION', 'PROFORMA', 'SALES_ORDER', 'DELIVERY_CHALLAN'];
  const targetStatus =
    docType === 'QUOTATION' || docType === 'PROFORMA'
      ? 'QUOTATION'
      : docType === 'SALES_ORDER'
        ? 'ORDER_CONFIRMED'
        : docType === 'DELIVERY_CHALLAN'
          ? 'DISPATCHED'
          : input.status || 'COMPLETED';

  const count = await Sale.countDocuments({ companyId: input.companyId }).session(session);
  const prefixMap: Record<string, string> = {
    QUOTATION: 'QTN',
    PROFORMA: 'PRO',
    SALES_ORDER: 'SO',
    DELIVERY_CHALLAN: 'DC',
    BILL_OF_SUPPLY: 'BOS',
    TAX_INVOICE: 'INV',
    POS_BILL: 'INV',
  };
  const prefix = prefixMap[docType] || 'INV';
  const shouldPostFinancials = targetStatus === 'COMPLETED' && !nonPostingTypes.includes(docType);
  void shouldPostFinancials;
  const invoiceNumber = `${prefix}-${new Date().getFullYear().toString().slice(-2)}${String(count + 1).padStart(4, '0')}`;

  let taxableTotalPaise = 0;
  let discountTotalPaise = 0;
  let cgstTotalPaise = 0;
  let sgstTotalPaise = 0;
  let igstTotalPaise = 0;
  let grandTotalPaise = 0;
  let totalCogsPaise = 0;

  const preparedItems = [];

  for (const line of input.items) {
    const product = await Product.findOne({
      _id: line.productId,
      companyId: input.companyId,
      isDeleted: false,
    }).session(session);
    if (!product) throw new Error(`Product not found: ${line.productId}`);

    let variant = null;
    if (line.variantId) {
      variant = await ProductVariant.findOne({
        _id: line.variantId,
        productId: product._id,
        isDeleted: false,
      }).session(session);
    }

    const unitPricePaise =
      line.unitPrice !== undefined
        ? toPaise(line.unitPrice)
        : variant && dec128ToPaise(variant.sellingPrice) > 0
          ? dec128ToPaise(variant.sellingPrice)
          : dec128ToPaise(product.sellingPrice);

    const calc = calculateGstLine({
      qty: line.qty,
      unitPricePaise,
      discountPercent: line.discountPercent || 0,
      gstRatePercent: product.gstRate,
      isInterState,
      isTaxInclusive: product.isTaxInclusive,
    });

    let lineCogsPaise = 0;
    if (targetStatus === 'COMPLETED') {
      if (product.isBundle && product.bundleItems?.length) {
        for (const bi of product.bundleItems) {
          const ded = await deductStockFefo(
            {
              companyId: input.companyId,
              branchId: input.branchId,
              warehouseId: input.warehouseId,
              productId: String(bi.productId),
              qty: (bi.qty || 1) * line.qty,
              movementType: 'SALE_OUT',
              referenceType: 'SALE',
              referenceNumber: invoiceNumber,
              notes: `Bundle ${product.name}`,
              createdBy: input.createdBy,
            },
            session
          );
          lineCogsPaise += ded.totalCostPaise;
        }
      } else {
        const ded = await deductStockFefo(
          {
            companyId: input.companyId,
            branchId: input.branchId,
            warehouseId: input.warehouseId,
            productId: String(product._id),
            variantId: line.variantId || null,
            qty: line.qty,
            movementType: 'SALE_OUT',
            referenceType: 'SALE',
            referenceNumber: invoiceNumber,
            notes: `Sold via ${docType}`,
            createdBy: input.createdBy,
          },
          session
        );
        lineCogsPaise = ded.totalCostPaise;
      }
    }

    taxableTotalPaise += calc.taxablePaise;
    discountTotalPaise += calc.discountPaise;
    cgstTotalPaise += calc.cgstPaise;
    sgstTotalPaise += calc.sgstPaise;
    igstTotalPaise += calc.igstPaise;
    grandTotalPaise += calc.lineTotalPaise;
    totalCogsPaise += lineCogsPaise;

    preparedItems.push({
      companyId: input.companyId,
      productId: product._id,
      variantId: variant?._id || null,
      productName: variant
        ? `${product.name} (${[variant.size, variant.color].filter(Boolean).join(' / ')})`
        : product.name,
      sku: variant ? variant.variantSku : product.sku,
      hsnCode: product.hsnCode,
      qty: line.qty,
      unit: product.unit,
      unitPrice: paiseToDec128(unitPricePaise),
      discount: paiseToDec128(calc.discountPaise),
      gstRate: product.gstRate,
      taxableValue: paiseToDec128(calc.taxablePaise),
      cgst: paiseToDec128(calc.cgstPaise),
      sgst: paiseToDec128(calc.sgstPaise),
      igst: paiseToDec128(calc.igstPaise),
      lineTotal: paiseToDec128(calc.lineTotalPaise),
      costOfGoods: paiseToDec128(lineCogsPaise),
    });
  }

  // Compute payment splits
  const splits = input.payments && input.payments.length > 0
    ? input.payments
    : targetStatus === 'COMPLETED'
      ? [{ mode: 'CASH' as const, amount: fromPaise(grandTotalPaise) }]
      : [];

  let paidAmountPaise = 0;
  let cashPaise = 0;
  let bankUpiCardPaise = 0;
  const breakdownDocs = [];

  for (const p of splits) {
    const amtPaise = toPaise(p.amount);
    if (amtPaise <= 0) continue;
    breakdownDocs.push({
      mode: p.mode,
      amount: paiseToDec128(amtPaise),
      reference: p.reference || '',
    });
    if (p.mode !== 'CREDIT') {
      paidAmountPaise += amtPaise;
      if (p.mode === 'CASH') cashPaise += amtPaise;
      else bankUpiCardPaise += amtPaise;
    }
  }

  if (paidAmountPaise > grandTotalPaise) {
    paidAmountPaise = grandTotalPaise;
    if (cashPaise > grandTotalPaise) {
      cashPaise = grandTotalPaise;
      bankUpiCardPaise = 0;
    } else {
      bankUpiCardPaise = grandTotalPaise - cashPaise;
    }
  }

  const balanceDuePaise = Math.max(0, grandTotalPaise - paidAmountPaise);
  const paymentStatus =
    balanceDuePaise === 0 ? 'PAID' : paidAmountPaise > 0 ? 'PARTIAL' : 'UNPAID';

  if (input.resumedFromSaleId) {
    await Sale.deleteOne({ _id: input.resumedFromSaleId, status: 'HELD' }).session(session);
    await SaleItem.deleteMany({ saleId: input.resumedFromSaleId }).session(session);
  }

  const [sale] = await Sale.create(
    [
      {
        companyId: input.companyId,
        branchId: input.branchId,
        warehouseId: input.warehouseId,
        invoiceNumber,
        documentType: docType,
        status: targetStatus,
        customerId: customer?._id || null,
        customerName: customer?.name || input.customerName || 'Walk-in Customer',
        customerPhone: customer?.phone || input.customerPhone || '',
        customerGstin: customer?.gstin || input.customerGstin || '',
        date: new Date(),
        isInterState,
        itemsCount: preparedItems.length,
        taxableTotal: paiseToDec128(taxableTotalPaise),
        discountTotal: paiseToDec128(discountTotalPaise),
        cgstTotal: paiseToDec128(cgstTotalPaise),
        sgstTotal: paiseToDec128(sgstTotalPaise),
        igstTotal: paiseToDec128(igstTotalPaise),
        grandTotal: paiseToDec128(grandTotalPaise),
        paidAmount: paiseToDec128(paidAmountPaise),
        balanceDue: paiseToDec128(balanceDuePaise),
        paymentBreakdown: breakdownDocs,
        paymentStatus,
        idempotencyKey: input.idempotencyKey,
        createdBy: input.createdBy || null,
      },
    ],
    { session }
  );

  const insertedItems = await SaleItem.insertMany(
    preparedItems.map((pi) => ({ ...pi, saleId: sale._id })),
    { session }
  );

  if (targetStatus === 'COMPLETED') {
    await Invoice.create(
      [
        {
          companyId: input.companyId,
          saleId: sale._id,
          invoiceNumber,
          qrPayload: company.upiId
            ? `upi://pay?pa=${encodeURIComponent(company.upiId)}&pn=${encodeURIComponent(company.name)}&am=${fromPaise(grandTotalPaise).toFixed(2)}&cu=INR&tn=${encodeURIComponent(invoiceNumber)}`
            : '',
        },
      ],
      { session }
    );

    if (customer && balanceDuePaise > 0) {
      const currBal = dec128ToPaise(customer.outstandingBalance);
      customer.outstandingBalance = paiseToDec128(currBal + balanceDuePaise);
      await customer.save({ session });
    } else if (customer) {
      customer.loyaltyPoints += Math.floor(fromPaise(grandTotalPaise) / 100);
      await customer.save({ session });
    }

    // Create balanced Double-Entry Accounting Journal
    const journalLines = [];
    if (cashPaise > 0) {
      journalLines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.CASH,
        debitPaise: cashPaise,
        creditPaise: 0,
      });
    }
    if (bankUpiCardPaise > 0) {
      journalLines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.BANK,
        debitPaise: bankUpiCardPaise,
        creditPaise: 0,
      });
    }
    if (balanceDuePaise > 0) {
      journalLines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.RECEIVABLE,
        debitPaise: balanceDuePaise,
        creditPaise: 0,
        partyType: customer ? ('CUSTOMER' as const) : ('NONE' as const),
        partyId: customer ? String(customer._id) : null,
      });
    }

    journalLines.push({
      accountCode: SYSTEM_ACCOUNT_CODES.SALES,
      debitPaise: 0,
      creditPaise: taxableTotalPaise,
    });

    if (cgstTotalPaise > 0) {
      journalLines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.OUTPUT_CGST,
        debitPaise: 0,
        creditPaise: cgstTotalPaise,
      });
    }
    if (sgstTotalPaise > 0) {
      journalLines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.OUTPUT_SGST,
        debitPaise: 0,
        creditPaise: sgstTotalPaise,
      });
    }
    if (igstTotalPaise > 0) {
      journalLines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.OUTPUT_IGST,
        debitPaise: 0,
        creditPaise: igstTotalPaise,
      });
    }

    if (totalCogsPaise > 0) {
      journalLines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.COGS,
        debitPaise: totalCogsPaise,
        creditPaise: 0,
      });
      journalLines.push({
        accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY,
        debitPaise: 0,
        creditPaise: totalCogsPaise,
      });
    }

    const journal = await postJournalEntry(
      {
        companyId: input.companyId,
        branchId: input.branchId,
        voucherType: 'SALES',
        referenceType: 'SALE',
        referenceId: String(sale._id),
        referenceNumber: invoiceNumber,
        narration: `Sales invoice ${invoiceNumber} - ${sale.customerName}`,
        lines: journalLines,
        createdBy: input.createdBy,
      },
      session
    );

    sale.journalEntryId = journal._id;
    await sale.save({ session });

    // Record Payment Receipt records for paid portions
    for (const s of breakdownDocs) {
      const amtPaise = dec128ToPaise(s.amount);
      if (s.mode === 'CREDIT' || amtPaise <= 0) continue;
      const payCount = await Payment.countDocuments({ companyId: input.companyId }).session(session);
      await Payment.create(
        [
          {
            companyId: input.companyId,
            branchId: input.branchId,
            voucherNumber: `RCP-${String(payCount + 1).padStart(5, '0')}`,
            direction: 'RECEIPT',
            partyType: 'CUSTOMER',
            partyId: customer?._id || null,
            partyName: sale.customerName,
            referenceType: 'SALE',
            referenceId: sale._id,
            mode: s.mode,
            amount: s.amount,
            transactionRef: s.reference || '',
            journalEntryId: journal._id,
            createdBy: input.createdBy,
          },
        ],
        { session }
      );
    }

    // Record Output GST in TaxRecord register
    const period = new Date().toISOString().slice(0, 7);
    await TaxRecord.create(
      [
        {
          companyId: input.companyId,
          branchId: input.branchId,
          taxType: 'GST_OUTPUT',
          period,
          referenceType: 'SALE',
          referenceId: sale._id,
          referenceNumber: invoiceNumber,
          partyName: sale.customerName,
          partyGstin: sale.customerGstin || '',
          hsnCode: preparedItems[0]?.hsnCode || '',
          gstRate: preparedItems[0]?.gstRate || 0,
          taxableValue: paiseToDec128(taxableTotalPaise),
          cgst: paiseToDec128(cgstTotalPaise),
          sgst: paiseToDec128(sgstTotalPaise),
          igst: paiseToDec128(igstTotalPaise),
          status: 'RECORDED',
        },
      ],
      { session }
    );
  }

  return { sale, items: insertedItems };
}

export async function processSalesReturn(
  params: {
    companyId: string;
    branchId: string;
    warehouseId: string;
    saleId: string;
    items: Array<{ saleItemId: string; returnQty: number }>;
    refundMode: 'CASH' | 'UPI' | 'CREDIT_NOTE';
    reason?: string;
    createdBy?: string;
  },
  session: mongoose.ClientSession
) {
  const sale = await Sale.findOne({ _id: params.saleId, companyId: params.companyId }).session(session);
  if (!sale) throw new Error('Sale invoice not found');

  let refundTaxablePaise = 0;
  let refundCgstPaise = 0;
  let refundSgstPaise = 0;
  let refundIgstPaise = 0;
  let refundTotalPaise = 0;
  let restoredCostPaise = 0;

  for (const reqItem of params.items) {
    if (reqItem.returnQty <= 0) continue;
    const saleItem = await SaleItem.findOne({ _id: reqItem.saleItemId, saleId: sale._id }).session(session);
    if (!saleItem) throw new Error('Sale item not found');

    const maxReturnable = saleItem.qty - saleItem.returnedQty;
    if (reqItem.returnQty > maxReturnable) {
      throw new Error(`Cannot return ${reqItem.returnQty} of ${saleItem.productName}; only ${maxReturnable} remaining.`);
    }

    const ratio = reqItem.returnQty / saleItem.qty;
    const itemTaxable = Math.round(dec128ToPaise(saleItem.taxableValue) * ratio);
    const itemCgst = Math.round(dec128ToPaise(saleItem.cgst) * ratio);
    const itemSgst = Math.round(dec128ToPaise(saleItem.sgst) * ratio);
    const itemIgst = Math.round(dec128ToPaise(saleItem.igst) * ratio);
    const itemCost = Math.round(dec128ToPaise(saleItem.costOfGoods) * ratio);

    refundTaxablePaise += itemTaxable;
    refundCgstPaise += itemCgst;
    refundSgstPaise += itemSgst;
    refundIgstPaise += itemIgst;
    refundTotalPaise += itemTaxable + itemCgst + itemSgst + itemIgst;
    restoredCostPaise += itemCost;

    saleItem.returnedQty += reqItem.returnQty;
    await saleItem.save({ session });

    await addStockBatch(
      {
        companyId: params.companyId,
        branchId: params.branchId,
        warehouseId: params.warehouseId,
        productId: String(saleItem.productId),
        variantId: saleItem.variantId ? String(saleItem.variantId) : null,
        batchNumber: `RET-${sale.invoiceNumber}`,
        qty: reqItem.returnQty,
        unitCostPaise: Math.round(itemCost / reqItem.returnQty),
        movementType: 'SALES_RETURN_IN',
        referenceType: 'SALES_RETURN',
        referenceId: String(sale._id),
        referenceNumber: sale.invoiceNumber,
        notes: params.reason || 'Customer return',
        createdBy: params.createdBy,
      },
      session
    );
  }

  if (refundTotalPaise <= 0) {
    throw new Error('No valid return items provided.');
  }

  const allItems = await SaleItem.find({ saleId: sale._id }).session(session);
  const allReturned = allItems.every((i) => i.returnedQty >= i.qty);
  sale.status = allReturned ? 'RETURNED' : 'PARTIAL_RETURN';
  await sale.save({ session });

  const creditAccountCode =
    params.refundMode === 'CASH'
      ? SYSTEM_ACCOUNT_CODES.CASH
      : params.refundMode === 'UPI'
        ? SYSTEM_ACCOUNT_CODES.BANK
        : SYSTEM_ACCOUNT_CODES.RECEIVABLE;

  const lines: JournalLineInput[] = [
    { accountCode: SYSTEM_ACCOUNT_CODES.SALES, debitPaise: refundTaxablePaise, creditPaise: 0 },
    ...(refundCgstPaise > 0 ? [{ accountCode: SYSTEM_ACCOUNT_CODES.OUTPUT_CGST, debitPaise: refundCgstPaise, creditPaise: 0 }] : []),
    ...(refundSgstPaise > 0 ? [{ accountCode: SYSTEM_ACCOUNT_CODES.OUTPUT_SGST, debitPaise: refundSgstPaise, creditPaise: 0 }] : []),
    ...(refundIgstPaise > 0 ? [{ accountCode: SYSTEM_ACCOUNT_CODES.OUTPUT_IGST, debitPaise: refundIgstPaise, creditPaise: 0 }] : []),
    {
      accountCode: creditAccountCode,
      debitPaise: 0,
      creditPaise: refundTotalPaise,
      partyType: sale.customerId ? ('CUSTOMER' as const) : ('NONE' as const),
      partyId: sale.customerId ? String(sale.customerId) : null,
    },
  ];

  if (restoredCostPaise > 0) {
    lines.push({ accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY, debitPaise: restoredCostPaise, creditPaise: 0 });
    lines.push({ accountCode: SYSTEM_ACCOUNT_CODES.COGS, debitPaise: 0, creditPaise: restoredCostPaise });
  }

  await postJournalEntry(
    {
      companyId: params.companyId,
      branchId: params.branchId,
      voucherType: 'SALES_RETURN',
      referenceType: 'SALE',
      referenceId: String(sale._id),
      referenceNumber: sale.invoiceNumber,
      narration: `Sales Return against ${sale.invoiceNumber}${params.reason ? ` (${params.reason})` : ''}`,
      lines,
      createdBy: params.createdBy,
    },
    session
  );

  if (sale.customerId && params.refundMode === 'CREDIT_NOTE') {
    const cust = await Customer.findById(sale.customerId).session(session);
    if (cust) {
      const prev = dec128ToPaise(cust.outstandingBalance);
      cust.outstandingBalance = paiseToDec128(Math.max(0, prev - refundTotalPaise));
      await cust.save({ session });
    }
  }

  return { sale, refundedAmount: fromPaise(refundTotalPaise) };
}
