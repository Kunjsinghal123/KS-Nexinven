import { Router } from 'express';
import { z } from 'zod';
import { runInTransaction } from '../config/db';
import {
  Category,
  JobOrder,
  Product,
  ProductVariant,
  StockBatch,
  StockMovement,
  Warehouse,
} from '../models';
import { AuthenticatedRequest, requireAuth, requirePermission } from '../middleware/auth';
import {
  addStockBatch,
  completeBindingJobOrder,
  deductStockFefo,
  transferWarehouseStock,
} from '../services/inventoryService';
import { dec128ToNumber, paiseToDec128 } from '../utils/decimal';
import { toPaise } from '../../shared/decimal';

export const inventoryRouter = Router();

inventoryRouter.get('/products', requireAuth, requirePermission('inventory:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const filter: Record<string, unknown> = { companyId: req.auth!.companyId, isDeleted: false };
    if (req.query.segment && req.query.segment !== 'ALL') {
      filter.segment = String(req.query.segment);
    }
    if (req.query.search) {
      const q = String(req.query.search).trim();
      filter.$or = [
        { name: { $regex: q, $options: 'i' } },
        { sku: { $regex: q, $options: 'i' } },
        { barcode: { $regex: q, $options: 'i' } },
        { brand: { $regex: q, $options: 'i' } },
      ];
    }

    const [products, variants] = await Promise.all([
      Product.find(filter).sort({ createdAt: -1 }).lean(),
      ProductVariant.find({ companyId: req.auth!.companyId, isDeleted: false }).lean(),
    ]);

    const variantMap = new Map<string, Array<Record<string, unknown>>>();
    for (const v of variants) {
      const key = String(v.productId);
      const list = variantMap.get(key) || [];
      list.push({
        ...v,
        _id: String(v._id),
        productId: key,
        mrp: dec128ToNumber(v.mrp),
        purchasePrice: dec128ToNumber(v.purchasePrice),
        sellingPrice: dec128ToNumber(v.sellingPrice),
      });
      variantMap.set(key, list);
    }

    res.json({
      products: products.map((p) => ({
        ...p,
        _id: String(p._id),
        mrp: dec128ToNumber(p.mrp),
        purchasePrice: dec128ToNumber(p.purchasePrice),
        sellingPrice: dec128ToNumber(p.sellingPrice),
        variants: variantMap.get(String(p._id)) || [],
      })),
    });
  } catch (err) {
    next(err);
  }
});

const createProductSchema = z.object({
  segment: z.enum(['GROCERY', 'STATIONERY', 'FOOTWEAR', 'GARMENTS']),
  categoryName: z.string().default('General'),
  brand: z.string().optional().default(''),
  sku: z.string().min(2),
  barcode: z.string().optional().default(''),
  name: z.string().min(2),
  hsnCode: z.string().optional().default('0000'),
  unit: z.string().default('PCS'),
  secondaryUnit: z.string().optional().default(''),
  conversionFactor: z.number().optional().default(1),
  isLooseWeight: z.boolean().optional().default(false),
  isRawMaterial: z.boolean().optional().default(false),
  articleNumber: z.string().optional().default(''),
  designStyle: z.string().optional().default(''),
  seasonCollection: z.string().optional().default(''),
  paperSize: z.string().optional().default(''),
  paperGsm: z.number().optional().default(0),
  mrp: z.number().min(0),
  purchasePrice: z.number().min(0),
  sellingPrice: z.number().min(0),
  gstRate: z.number().min(0).max(28),
  isTaxInclusive: z.boolean().optional().default(true),
  minStockAlert: z.number().optional().default(10),
  trackBatchExpiry: z.boolean().optional().default(false),
  openingQty: z.number().min(0).optional().default(0),
  warehouseId: z.string().optional(),
  expiryDate: z.string().optional().nullable(),
  variants: z
    .array(
      z.object({
        size: z.string(),
        color: z.string(),
        stockQty: z.number().min(0).default(0),
        sellingPrice: z.number().optional(),
      })
    )
    .optional(),
});

inventoryRouter.post('/products', requireAuth, requirePermission('inventory:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = createProductSchema.parse(req.body);
    const created = await runInTransaction(async (session) => {
      const warehouses = await Warehouse.find({ companyId: req.auth!.companyId, isDeleted: false }).session(session);
      const targetWh =
        warehouses.find((w) => String(w._id) === input.warehouseId) ||
        warehouses.find((w) => w.isDefault) ||
        warehouses[0];

      const [product] = await Product.create(
        [
          {
            companyId: req.auth!.companyId,
            segment: input.segment,
            categoryName: input.categoryName,
            brand: input.brand,
            sku: input.sku.toUpperCase().trim(),
            barcode: input.barcode || input.sku.toUpperCase().trim(),
            name: input.name.trim(),
            hsnCode: input.hsnCode,
            unit: input.unit.toUpperCase(),
            secondaryUnit: input.secondaryUnit,
            conversionFactor: input.conversionFactor,
            isLooseWeight: input.isLooseWeight,
            isRawMaterial: input.isRawMaterial,
            articleNumber: input.articleNumber,
            designStyle: input.designStyle,
            seasonCollection: input.seasonCollection,
            paperSize: input.paperSize,
            paperGsm: input.paperGsm,
            mrp: paiseToDec128(toPaise(input.mrp)),
            purchasePrice: paiseToDec128(toPaise(input.purchasePrice)),
            sellingPrice: paiseToDec128(toPaise(input.sellingPrice)),
            gstRate: input.gstRate,
            isTaxInclusive: input.isTaxInclusive,
            minStockAlert: input.minStockAlert,
            trackBatchExpiry: input.trackBatchExpiry,
            hasVariants: Boolean(input.variants && input.variants.length > 0),
          },
        ],
        { session }
      );

      if (input.variants && input.variants.length > 0) {
        for (const v of input.variants) {
          const variantSku = `${product.sku}-${v.size.replace(/\s+/g, '')}-${v.color.slice(0, 3)}`.toUpperCase();
          const [variant] = await ProductVariant.create(
            [
              {
                companyId: req.auth!.companyId,
                productId: product._id,
                variantSku,
                barcode: variantSku,
                size: v.size,
                color: v.color,
                mrp: paiseToDec128(toPaise(input.mrp)),
                purchasePrice: paiseToDec128(toPaise(input.purchasePrice)),
                sellingPrice: paiseToDec128(toPaise(v.sellingPrice ?? input.sellingPrice)),
              },
            ],
            { session }
          );
          if (v.stockQty > 0 && targetWh) {
            await addStockBatch(
              {
                companyId: req.auth!.companyId,
                branchId: req.auth!.branchId,
                warehouseId: String(targetWh._id),
                productId: String(product._id),
                variantId: String(variant._id),
                batchNumber: `OPN-${variantSku}`,
                qty: v.stockQty,
                unitCostPaise: toPaise(input.purchasePrice),
                movementType: 'OPENING',
                createdBy: req.auth!.userId,
              },
              session
            );
          }
        }
      } else if (input.openingQty > 0 && targetWh) {
        await addStockBatch(
          {
            companyId: req.auth!.companyId,
            branchId: req.auth!.branchId,
            warehouseId: String(targetWh._id),
            productId: String(product._id),
            batchNumber: `OPN-${product.sku}`,
            expiryDate: input.expiryDate ? new Date(input.expiryDate) : null,
            qty: input.openingQty,
            unitCostPaise: toPaise(input.purchasePrice),
            movementType: 'OPENING',
            createdBy: req.auth!.userId,
          },
          session
        );
      }

      return Product.findById(product._id).session(session);
    });

    res.status(201).json({
      product: {
        ...created!.toObject(),
        mrp: dec128ToNumber(created!.mrp),
        purchasePrice: dec128ToNumber(created!.purchasePrice),
        sellingPrice: dec128ToNumber(created!.sellingPrice),
      },
    });
  } catch (err) {
    next(err);
  }
});

inventoryRouter.put('/products/:id', requireAuth, requirePermission('inventory:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const p = await Product.findOne({ _id: req.params.id, companyId: req.auth!.companyId, isDeleted: false });
    if (!p) {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    const { name, mrp, purchasePrice, sellingPrice, gstRate, minStockAlert, barcode, categoryName } = req.body;
    if (name) p.name = String(name);
    if (barcode !== undefined) p.barcode = String(barcode);
    if (categoryName) p.categoryName = String(categoryName);
    if (mrp !== undefined) p.mrp = paiseToDec128(toPaise(Number(mrp)));
    if (purchasePrice !== undefined) p.purchasePrice = paiseToDec128(toPaise(Number(purchasePrice)));
    if (sellingPrice !== undefined) p.sellingPrice = paiseToDec128(toPaise(Number(sellingPrice)));
    if (gstRate !== undefined) p.gstRate = Number(gstRate);
    if (minStockAlert !== undefined) p.minStockAlert = Number(minStockAlert);
    await p.save();
    res.json({ product: p });
  } catch (err) {
    next(err);
  }
});

inventoryRouter.delete(
  '/products/:id',
  requireAuth,
  requirePermission('inventory:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const productId = String(req.params.id);
      const companyId = req.auth!.companyId;

      if (!/^[0-9a-fA-F]{24}$/.test(productId)) {
        res.status(400).json({ error: 'Invalid product ID' });
        return;
      }

      const result = await runInTransaction(async (session) => {
        const product = await Product.findOne({
          _id: productId,
          companyId,
          isDeleted: false,
        }).session(session);

        if (!product) {
          const error = new Error('Product not found') as Error & { status?: number };
          error.status = 404;
          throw error;
        }

        // Archive the product even when it has stock. Historical stock,
        // purchase, sales and movement records are intentionally preserved.
        product.isDeleted = true;
        product.deletedAt = new Date();
        await product.save({ session });

        // Hide variants from active inventory without deleting their history.
        await ProductVariant.updateMany(
          {
            companyId,
            productId: product._id,
            isDeleted: false,
          },
          {
            $set: { isDeleted: true },
          },
          { session }
        );

        return {
          id: String(product._id),
          name: product.name,
          sku: product.sku,
        };
      });

      res.json({
        success: true,
        message: 'Product removed from active inventory successfully.',
        product: result,
      });
    } catch (err) {
      next(err);
    }
  }
);

inventoryRouter.get('/warehouses', requireAuth, requirePermission('inventory:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const [warehouses, categories, batches, movements] = await Promise.all([
      Warehouse.find({ companyId: req.auth!.companyId, isDeleted: false }).lean(),
      Category.find({ companyId: req.auth!.companyId, isDeleted: false }).lean(),
      StockBatch.find({ companyId: req.auth!.companyId, availableQty: { $gt: 0 } })
        .populate('productId', 'name sku unit')
        .populate('warehouseId', 'name code')
        .sort({ expiryDate: 1 })
        .limit(100)
        .lean(),
      StockMovement.find({ companyId: req.auth!.companyId })
        .populate('productId', 'name sku unit')
        .populate('warehouseId', 'name code')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);

    res.json({
      warehouses,
      categories,
      batches: batches.map((b) => ({
        ...b,
        _id: String(b._id),
        unitCost: dec128ToNumber(b.unitCost),
        mrp: dec128ToNumber(b.mrp),
      })),
      movements: movements.map((m) => ({
        ...m,
        _id: String(m._id),
        unitCost: dec128ToNumber(m.unitCost),
      })),
    });
  } catch (err) {
    next(err);
  }
});

const adjustSchema = z.object({
  warehouseId: z.string(),
  productId: z.string(),
  variantId: z.string().optional().nullable(),
  direction: z.enum(['IN', 'OUT']),
  qty: z.number().positive(),
  batchNumber: z.string().optional().default('ADJ-01'),
  notes: z.string().optional().default('Manual stock adjustment'),
});

inventoryRouter.post('/adjust', requireAuth, requirePermission('inventory:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = adjustSchema.parse(req.body);
    const result = await runInTransaction(async (session) => {
      const prod = await Product.findById(input.productId).session(session);
      if (!prod) throw new Error('Product not found');
      if (input.direction === 'IN') {
        return addStockBatch(
          {
            companyId: req.auth!.companyId,
            branchId: req.auth!.branchId,
            warehouseId: input.warehouseId,
            productId: input.productId,
            variantId: input.variantId,
            batchNumber: input.batchNumber,
            qty: input.qty,
            unitCostPaise: Math.round(dec128ToNumber(prod.purchasePrice) * 100),
            movementType: 'ADJUSTMENT_IN',
            notes: input.notes,
            createdBy: req.auth!.userId,
          },
          session
        );
      }
      return deductStockFefo(
        {
          companyId: req.auth!.companyId,
          branchId: req.auth!.branchId,
          warehouseId: input.warehouseId,
          productId: input.productId,
          variantId: input.variantId,
          qty: input.qty,
          movementType: 'ADJUSTMENT_OUT',
          notes: input.notes,
          createdBy: req.auth!.userId,
        },
        session
      );
    });
    res.json({ result });
  } catch (err) {
    next(err);
  }
});

const damagedSchema = z.object({
  warehouseId: z.string().optional(),
  productId: z.string(),
  variantId: z.string().optional().nullable(),
  qty: z.number().positive(),
  reason: z.string().trim().min(2).max(300),
});

inventoryRouter.post('/damaged', requireAuth, requirePermission('inventory:damaged'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = damagedSchema.parse(req.body);
    const result = await runInTransaction(async (session) => {
      let whId = input.warehouseId;
      if (!whId) {
        const wh = await Warehouse.findOne({ companyId: req.auth!.companyId, isDefault: true }).session(session);
        if (!wh) throw new Error('Default warehouse missing');
        whId = String(wh._id);
      }
      return deductStockFefo(
        {
          companyId: req.auth!.companyId,
          branchId: req.auth!.branchId,
          warehouseId: whId,
          productId: input.productId,
          variantId: input.variantId,
          qty: input.qty,
          movementType: 'DAMAGED_OUT',
          referenceType: 'DAMAGED_STOCK',
          notes: `Damaged stock write-off: ${input.reason}`,
          createdBy: req.auth!.userId,
        },
        session
      );
    });
    res.json({ result, message: 'Damaged stock recorded and deducted from inventory.' });
  } catch (err) {
    next(err);
  }
});

const transferSchema = z.object({
  fromWarehouseId: z.string(),
  toWarehouseId: z.string(),
  productId: z.string(),
  variantId: z.string().optional().nullable(),
  qty: z.number().positive(),
  notes: z.string().optional().default(''),
});

inventoryRouter.post('/transfer', requireAuth, requirePermission('inventory:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = transferSchema.parse(req.body);
    const result = await runInTransaction(async (session) => {
      return transferWarehouseStock(
        {
          companyId: req.auth!.companyId,
          branchId: req.auth!.branchId,
          ...input,
          createdBy: req.auth!.userId,
        },
        session
      );
    });
    res.json({ result });
  } catch (err) {
    next(err);
  }
});

inventoryRouter.get('/job-orders', requireAuth, requirePermission('inventory:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const jobs = await JobOrder.find({ companyId: req.auth!.companyId }).sort({ createdAt: -1 }).lean();
    res.json({
      jobOrders: jobs.map((j) => ({
        ...j,
        _id: String(j._id),
        laborCharge: dec128ToNumber(j.laborCharge),
        totalJobPrice: dec128ToNumber(j.totalJobPrice),
      })),
    });
  } catch (err) {
    next(err);
  }
});

const createJobSchema = z.object({
  customerName: z.string().min(2),
  title: z.string().min(3),
  bindingType: z.enum(['SPIRAL', 'HARDCOVER', 'SOFTCOVER', 'PERFECT_BIND', 'LAMINATION', 'CUSTOM_PRINT']),
  paperSize: z.string().default('A4'),
  paperGsm: z.number().default(80),
  targetQty: z.number().int().positive(),
  laborCharge: z.number().min(0),
  materials: z.array(z.object({ productId: z.string(), qty: z.number().positive() })).default([]),
});

inventoryRouter.post('/job-orders', requireAuth, requirePermission('inventory:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = createJobSchema.parse(req.body);
    const count = await JobOrder.countDocuments({ companyId: req.auth!.companyId });
    const jobNumber = `JOB-${String(2601 + count)}`;

    let materialCostPaise = 0;
    const materialsConsumed = [];
    for (const m of input.materials) {
      const prod = await Product.findOne({ _id: m.productId, companyId: req.auth!.companyId }).lean();
      if (!prod) throw new Error('Raw material product not found');
      const unitCost = dec128ToNumber(prod.purchasePrice);
      materialCostPaise += toPaise(unitCost * m.qty);
      materialsConsumed.push({
        productId: prod._id,
        productName: prod.name,
        qty: m.qty,
        unitCost: paiseToDec128(toPaise(unitCost)),
      });
    }

    const laborPaise = toPaise(input.laborCharge);
    const totalPaise = materialCostPaise + laborPaise;

    const job = await JobOrder.create({
      companyId: req.auth!.companyId,
      branchId: req.auth!.branchId,
      jobNumber,
      customerName: input.customerName,
      title: input.title,
      bindingType: input.bindingType,
      paperSize: input.paperSize,
      paperGsm: input.paperGsm,
      targetQty: input.targetQty,
      status: 'IN_PROGRESS',
      materialsConsumed,
      laborCharge: paiseToDec128(laborPaise),
      totalJobPrice: paiseToDec128(totalPaise),
      createdBy: req.auth!.userId,
    });

    res.status(201).json({
      jobOrder: {
        ...job.toObject(),
        laborCharge: dec128ToNumber(job.laborCharge),
        totalJobPrice: dec128ToNumber(job.totalJobPrice),
      },
    });
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/job-orders/:id/complete', requireAuth, requirePermission('inventory:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const job = await runInTransaction(async (session) => {
      const wh = await Warehouse.findOne({ companyId: req.auth!.companyId, isDefault: true }).session(session);
      if (!wh) throw new Error('Default warehouse missing');
      return completeBindingJobOrder(
        {
          companyId: req.auth!.companyId,
          branchId: req.auth!.branchId,
          warehouseId: String(wh._id),
          jobOrderId: String(req.params.id),
          createdBy: req.auth!.userId,
        },
        session
      );
    });
    res.json({ jobOrder: job });
  } catch (err) {
    next(err);
  }
});
