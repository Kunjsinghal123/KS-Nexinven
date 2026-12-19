import mongoose from 'mongoose';
import {
  JobOrder,
  Product,
  ProductVariant,
  StockBatch,
  StockMovement,
  Warehouse,
} from '../models';
import { dec128ToPaise, paiseToDec128 } from '../utils/decimal';
import { createSystemNotification, postJournalEntry } from './accountingService';
import { SYSTEM_ACCOUNT_CODES } from '../../shared/constants';

export async function addStockBatch(
  params: {
    companyId: string;
    branchId: string;
    warehouseId: string;
    productId: string;
    variantId?: string | null;
    batchNumber: string;
    rackCode?: string;
    shelfCode?: string;
    mfgDate?: Date | null;
    expiryDate?: Date | null;
    qty: number;
    unitCostPaise: number;
    mrpPaise?: number;
    movementType:
      | 'OPENING'
      | 'PURCHASE_IN'
      | 'SALES_RETURN_IN'
      | 'ADJUSTMENT_IN'
      | 'TRANSFER_IN'
      | 'JOB_OUTPUT';
    referenceType?: string;
    referenceId?: string | null;
    referenceNumber?: string;
    notes?: string;
    createdBy?: string;
  },
  session: mongoose.ClientSession
) {
  if (params.qty <= 0) {
    throw new Error('Stock inflow quantity must be greater than zero.');
  }

  const product = await Product.findOne({
    _id: params.productId,
    companyId: params.companyId,
    isDeleted: false,
  }).session(session);
  if (!product) throw new Error('Product not found');

  let variant = null;
  if (params.variantId) {
    variant = await ProductVariant.findOne({
      _id: params.variantId,
      productId: product._id,
      isDeleted: false,
    }).session(session);
    if (!variant) throw new Error('Product variant not found');
  }

  const existingBatch = await StockBatch.findOne({
    companyId: params.companyId,
    warehouseId: params.warehouseId,
    productId: product._id,
    variantId: params.variantId || null,
    batchNumber: params.batchNumber || 'DEFAULT',
  }).session(session);

  let batch;
  if (existingBatch) {
    existingBatch.receivedQty += params.qty;
    existingBatch.availableQty += params.qty;
    existingBatch.unitCost = paiseToDec128(params.unitCostPaise);
    if (params.expiryDate) existingBatch.expiryDate = params.expiryDate;
    await existingBatch.save({ session });
    batch = existingBatch;
  } else {
    const [created] = await StockBatch.create(
      [
        {
          companyId: params.companyId,
          warehouseId: params.warehouseId,
          productId: product._id,
          variantId: params.variantId || null,
          batchNumber: params.batchNumber || 'DEFAULT',
          rackCode: params.rackCode || 'R1',
          shelfCode: params.shelfCode || 'S1',
          mfgDate: params.mfgDate || null,
          expiryDate: params.expiryDate || null,
          receivedQty: params.qty,
          availableQty: params.qty,
          unitCost: paiseToDec128(params.unitCostPaise),
          mrp: paiseToDec128(params.mrpPaise ?? dec128ToPaise(product.mrp)),
        },
      ],
      { session }
    );
    batch = created;
  }

  product.totalStockQty = Number((product.totalStockQty + params.qty).toFixed(3));
  await product.save({ session });

  if (variant) {
    variant.stockQty = Number((variant.stockQty + params.qty).toFixed(3));
    await variant.save({ session });
  }

  await StockMovement.create(
    [
      {
        companyId: params.companyId,
        branchId: params.branchId,
        warehouseId: params.warehouseId,
        productId: product._id,
        variantId: params.variantId || null,
        batchId: batch._id,
        movementType: params.movementType,
        qtyChange: params.qty,
        balanceAfter: product.totalStockQty,
        unitCost: paiseToDec128(params.unitCostPaise),
        referenceType: params.referenceType || '',
        referenceId: params.referenceId || null,
        referenceNumber: params.referenceNumber || '',
        notes: params.notes || '',
        createdBy: params.createdBy || null,
      },
    ],
    { session }
  );

  return { batch, newTotalStock: product.totalStockQty };
}

export async function deductStockFefo(
  params: {
    companyId: string;
    branchId: string;
    warehouseId: string;
    productId: string;
    variantId?: string | null;
    qty: number;
    movementType:
      | 'SALE_OUT'
      | 'PURCHASE_RETURN_OUT'
      | 'ADJUSTMENT_OUT'
      | 'DAMAGED_OUT'
      | 'TRANSFER_OUT'
      | 'JOB_CONSUMPTION';
    referenceType?: string;
    referenceId?: string | null;
    referenceNumber?: string;
    notes?: string;
    createdBy?: string;
  },
  session: mongoose.ClientSession
): Promise<{ totalCostPaise: number; consumedBatches: Array<{ batchId: string; batchNumber: string; qty: number; unitCostPaise: number }> }> {
  if (params.qty <= 0) {
    throw new Error('Deduction quantity must be greater than zero.');
  }

  const product = await Product.findOne({
    _id: params.productId,
    companyId: params.companyId,
    isDeleted: false,
  }).session(session);
  if (!product) throw new Error('Product not found');

  let variant = null;
  if (params.variantId) {
    variant = await ProductVariant.findOne({
      _id: params.variantId,
      productId: product._id,
      isDeleted: false,
    }).session(session);
    if (!variant) throw new Error('Product variant not found');
  }

  // Sort by FEFO (earliest non-null expiryDate first) or FIFO (receivedAt ascending)
  const sortOrder: Record<string, 1 | -1> =
    product.valuationMethod === 'FEFO'
      ? { expiryDate: 1, receivedAt: 1 }
      : { receivedAt: 1 };

  const batches = await StockBatch.find({
    companyId: params.companyId,
    warehouseId: params.warehouseId,
    productId: product._id,
    variantId: params.variantId || null,
    availableQty: { $gt: 0 },
  })
    .sort(sortOrder)
    .session(session);

  // Move batches without expiryDate to the end in FEFO mode
  if (product.valuationMethod === 'FEFO') {
    batches.sort((a, b) => {
      if (a.expiryDate && !b.expiryDate) return -1;
      if (!a.expiryDate && b.expiryDate) return 1;
      if (a.expiryDate && b.expiryDate) {
        return a.expiryDate.getTime() - b.expiryDate.getTime();
      }
      return a.receivedAt.getTime() - b.receivedAt.getTime();
    });
  }

  const totalAvailable = batches.reduce((s, b) => s + b.availableQty, 0);
  if (totalAvailable + 0.0001 < params.qty) {
    throw new Error(
      `Insufficient stock in selected warehouse for ${product.name} (requested ${params.qty}, available ${totalAvailable})`
    );
  }

  let remaining = params.qty;
  let totalCostPaise = 0;
  const consumedBatches: Array<{ batchId: string; batchNumber: string; qty: number; unitCostPaise: number }> = [];

  for (const batch of batches) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, batch.availableQty);
    const unitCostPaise = dec128ToPaise(batch.unitCost);
    totalCostPaise += Math.round(take * unitCostPaise);
    batch.availableQty = Number((batch.availableQty - take).toFixed(3));
    await batch.save({ session });

    consumedBatches.push({
      batchId: String(batch._id),
      batchNumber: batch.batchNumber,
      qty: take,
      unitCostPaise,
    });
    remaining = Number((remaining - take).toFixed(3));
  }

  product.totalStockQty = Math.max(0, Number((product.totalStockQty - params.qty).toFixed(3)));
  await product.save({ session });

  if (variant) {
    variant.stockQty = Math.max(0, Number((variant.stockQty - params.qty).toFixed(3)));
    await variant.save({ session });
  }

  await StockMovement.create(
    [
      {
        companyId: params.companyId,
        branchId: params.branchId,
        warehouseId: params.warehouseId,
        productId: product._id,
        variantId: params.variantId || null,
        batchId: consumedBatches[0]?.batchId || null,
        movementType: params.movementType,
        qtyChange: -params.qty,
        balanceAfter: product.totalStockQty,
        unitCost: paiseToDec128(Math.round(totalCostPaise / params.qty)),
        referenceType: params.referenceType || '',
        referenceId: params.referenceId || null,
        referenceNumber: params.referenceNumber || '',
        notes: params.notes || '',
        createdBy: params.createdBy || null,
      },
    ],
    { session }
  );

  if (product.totalStockQty <= product.minStockAlert) {
    await createSystemNotification(
      {
        companyId: params.companyId,
        branchId: params.branchId,
        type: 'LOW_STOCK',
        severity: product.totalStockQty === 0 ? 'CRITICAL' : 'WARNING',
        title: `Low Stock: ${product.name}`,
        message: `${product.name} (${product.sku}) has ${product.totalStockQty} ${product.unit} remaining (threshold: ${product.minStockAlert}).`,
        linkModule: 'inventory',
      },
      session
    );
  }

  return { totalCostPaise, consumedBatches };
}

export async function transferWarehouseStock(
  params: {
    companyId: string;
    branchId: string;
    fromWarehouseId: string;
    toWarehouseId: string;
    productId: string;
    variantId?: string | null;
    qty: number;
    notes?: string;
    createdBy?: string;
  },
  session: mongoose.ClientSession
) {
  if (params.fromWarehouseId === params.toWarehouseId) {
    throw new Error('Source and destination warehouses must be different.');
  }

  const [fromWh, toWh] = await Promise.all([
    Warehouse.findOne({ _id: params.fromWarehouseId, companyId: params.companyId, isDeleted: false }).session(session),
    Warehouse.findOne({ _id: params.toWarehouseId, companyId: params.companyId, isDeleted: false }).session(session),
  ]);
  if (!fromWh || !toWh) throw new Error('Warehouse not found');

  const deduction = await deductStockFefo(
    {
      companyId: params.companyId,
      branchId: params.branchId,
      warehouseId: params.fromWarehouseId,
      productId: params.productId,
      variantId: params.variantId,
      qty: params.qty,
      movementType: 'TRANSFER_OUT',
      referenceType: 'TRANSFER',
      notes: `Transfer to ${toWh.name}${params.notes ? `: ${params.notes}` : ''}`,
      createdBy: params.createdBy,
    },
    session
  );

  for (const b of deduction.consumedBatches) {
    await addStockBatch(
      {
        companyId: params.companyId,
        branchId: params.branchId,
        warehouseId: params.toWarehouseId,
        productId: params.productId,
        variantId: params.variantId,
        batchNumber: b.batchNumber,
        qty: b.qty,
        unitCostPaise: b.unitCostPaise,
        movementType: 'TRANSFER_IN',
        referenceType: 'TRANSFER',
        notes: `Transfer from ${fromWh.name}${params.notes ? `: ${params.notes}` : ''}`,
        createdBy: params.createdBy,
      },
      session
    );
  }

  return { transferredQty: params.qty, batches: deduction.consumedBatches.length };
}

export async function completeBindingJobOrder(
  params: {
    companyId: string;
    branchId: string;
    warehouseId: string;
    jobOrderId: string;
    createdBy?: string;
  },
  session: mongoose.ClientSession
) {
  const job = await JobOrder.findOne({
    _id: params.jobOrderId,
    companyId: params.companyId,
  }).session(session);
  if (!job) throw new Error('Job order not found');
  if (job.status === 'COMPLETED' || job.status === 'DELIVERED') {
    throw new Error('Job order is already completed');
  }

  let totalMaterialCostPaise = 0;
  for (const mat of job.materialsConsumed) {
    const res = await deductStockFefo(
      {
        companyId: params.companyId,
        branchId: params.branchId,
        warehouseId: params.warehouseId,
        productId: String(mat.productId),
        qty: mat.qty,
        movementType: 'JOB_CONSUMPTION',
        referenceType: 'JOB_ORDER',
        referenceId: String(job._id),
        referenceNumber: job.jobNumber,
        notes: `Material consumed for ${job.jobNumber}`,
        createdBy: params.createdBy,
      },
      session
    );
    totalMaterialCostPaise += res.totalCostPaise;
  }

  if (job.finishedProductId) {
    const unitCostPaise = Math.round(totalMaterialCostPaise / Math.max(1, job.targetQty));
    await addStockBatch(
      {
        companyId: params.companyId,
        branchId: params.branchId,
        warehouseId: params.warehouseId,
        productId: String(job.finishedProductId),
        batchNumber: `JOB-${job.jobNumber}`,
        qty: job.targetQty,
        unitCostPaise,
        movementType: 'JOB_OUTPUT',
        referenceType: 'JOB_ORDER',
        referenceId: String(job._id),
        referenceNumber: job.jobNumber,
        notes: `Finished goods produced from ${job.jobNumber}`,
        createdBy: params.createdBy,
      },
      session
    );
  }

  if (totalMaterialCostPaise > 0 && !job.finishedProductId) {
    await postJournalEntry(
      {
        companyId: params.companyId,
        branchId: params.branchId,
        voucherType: 'JOURNAL',
        referenceType: 'JOB_ORDER',
        referenceId: String(job._id),
        referenceNumber: job.jobNumber,
        narration: `Raw material consumption for binding job ${job.jobNumber}`,
        lines: [
          { accountCode: SYSTEM_ACCOUNT_CODES.COGS, debitPaise: totalMaterialCostPaise, creditPaise: 0 },
          { accountCode: SYSTEM_ACCOUNT_CODES.INVENTORY, debitPaise: 0, creditPaise: totalMaterialCostPaise },
        ],
        createdBy: params.createdBy,
      },
      session
    );
  }

  job.status = 'COMPLETED';
  await job.save({ session });
  return job;
}
