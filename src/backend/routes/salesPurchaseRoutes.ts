import { Router } from 'express';
import { z } from 'zod';
import { runInTransaction } from '../config/db';
import {
  Company,
  Purchase,
  PurchaseItem,
  Sale,
  SaleItem,
  Warehouse,
} from '../models';
import { AuthenticatedRequest, requireAuth, requirePermission } from '../middleware/auth';
import { createSaleTransaction, processSalesReturn } from '../services/salesPosService';
import { createPurchaseTransaction, processPurchaseReturn } from '../services/purchaseService';
import { generateInvoicePdfBuffer, generateUpiQrDataUrl } from '../services/documentService';
import { dec128ToNumber } from '../utils/decimal';
import { broadcastEvent } from '../sockets/wsServer';

export const salesPurchaseRouter = Router();

salesPurchaseRouter.get('/sales', requireAuth, requirePermission('inventory:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const filter: Record<string, unknown> = { companyId: req.auth!.companyId };
    if (req.query.status) filter.status = String(req.query.status);
    if (req.query.documentType) filter.documentType = String(req.query.documentType);

    const sales = await Sale.find(filter).sort({ date: -1, createdAt: -1 }).limit(100).lean();
    const saleIds = sales.map((s) => s._id);
    const items = await SaleItem.find({ saleId: { $in: saleIds } }).lean();

    const itemMap = new Map<string, Array<Record<string, unknown>>>();
    for (const it of items) {
      const key = String(it.saleId);
      const list = itemMap.get(key) || [];
      list.push({
        ...it,
        _id: String(it._id),
        unitPrice: dec128ToNumber(it.unitPrice),
        taxableValue: dec128ToNumber(it.taxableValue),
        cgst: dec128ToNumber(it.cgst),
        sgst: dec128ToNumber(it.sgst),
        igst: dec128ToNumber(it.igst),
        lineTotal: dec128ToNumber(it.lineTotal),
      });
      itemMap.set(key, list);
    }

    res.json({
      sales: sales.map((s) => ({
        ...s,
        _id: String(s._id),
        taxableTotal: dec128ToNumber(s.taxableTotal),
        discountTotal: dec128ToNumber(s.discountTotal),
        cgstTotal: dec128ToNumber(s.cgstTotal),
        sgstTotal: dec128ToNumber(s.sgstTotal),
        igstTotal: dec128ToNumber(s.igstTotal),
        grandTotal: dec128ToNumber(s.grandTotal),
        paidAmount: dec128ToNumber(s.paidAmount),
        balanceDue: dec128ToNumber(s.balanceDue),
        paymentBreakdown: (s.paymentBreakdown || []).map((pb: { mode: string; amount: unknown; reference?: string }) => ({
          mode: pb.mode,
          amount: dec128ToNumber(pb.amount as never),
          reference: pb.reference || '',
        })),
        items: itemMap.get(String(s._id)) || [],
      })),
    });
  } catch (err) {
    next(err);
  }
});

const createSaleSchema = z.object({
  warehouseId: z.string().optional(),
  documentType: z
    .enum(['POS_BILL', 'TAX_INVOICE', 'BILL_OF_SUPPLY', 'QUOTATION', 'PROFORMA', 'SALES_ORDER', 'DELIVERY_CHALLAN'])
    .optional()
    .default('POS_BILL'),
  status: z.enum(['COMPLETED', 'HELD', 'QUOTATION', 'DRAFT', 'ORDER_CONFIRMED', 'DISPATCHED']).optional().default('COMPLETED'),
  customerId: z.string().optional().nullable(),
  customerName: z.string().optional(),
  customerPhone: z.string().optional(),
  customerGstin: z.string().optional(),
  isInterState: z.boolean().optional(),
  resumedFromSaleId: z.string().optional(),
  idempotencyKey: z.string().optional(),
  items: z
    .array(
      z.object({
        productId: z.string(),
        variantId: z.string().optional().nullable(),
        qty: z.number().positive(),
        unitPrice: z.number().min(0).optional(),
        discountPercent: z.number().min(0).max(100).optional(),
      })
    )
    .min(1),
  payments: z
    .array(
      z.object({
        mode: z.enum(['CASH', 'UPI', 'CARD', 'CREDIT', 'BANK_TRANSFER']),
        amount: z.number().min(0),
        reference: z.string().optional(),
      })
    )
    .optional(),
});

salesPurchaseRouter.post('/sales', requireAuth, requirePermission('pos:sell'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = createSaleSchema.parse(req.body);
    const result = await runInTransaction(async (session) => {
      let whId = input.warehouseId;
      if (!whId) {
        const defaultWh = await Warehouse.findOne({ companyId: req.auth!.companyId, isDefault: true }).session(session);
        if (!defaultWh) throw new Error('No warehouse configured');
        whId = String(defaultWh._id);
      }
      return createSaleTransaction(
        {
          companyId: req.auth!.companyId,
          branchId: req.auth!.branchId,
          warehouseId: whId,
          documentType: input.documentType,
          status: input.status,
          customerId: input.customerId,
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          customerGstin: input.customerGstin,
          isInterState: input.isInterState,
          resumedFromSaleId: input.resumedFromSaleId,
          idempotencyKey: input.idempotencyKey,
          items: input.items,
          payments: input.payments,
          createdBy: req.auth!.userId,
        },
        session
      );
    });

    const company = await Company.findById(req.auth!.companyId).lean();
    const grandTotal = dec128ToNumber(result.sale.grandTotal);
    const upiQrDataUrl = company?.upiId
      ? await generateUpiQrDataUrl({
          upiId: company.upiId,
          payeeName: company.name,
          amount: grandTotal,
          note: result.sale.invoiceNumber,
        })
      : null;

    if (result.sale.status === 'COMPLETED') {
      broadcastEvent({
        companyId: req.auth!.companyId,
        type: 'SALE_COMPLETED',
        payload: {
          invoiceNumber: result.sale.invoiceNumber,
          grandTotal,
          customerName: result.sale.customerName,
        },
      });
    }

    res.status(201).json({
      sale: {
        ...result.sale.toObject(),
        _id: String(result.sale._id),
        taxableTotal: dec128ToNumber(result.sale.taxableTotal),
        cgstTotal: dec128ToNumber(result.sale.cgstTotal),
        sgstTotal: dec128ToNumber(result.sale.sgstTotal),
        igstTotal: dec128ToNumber(result.sale.igstTotal),
        grandTotal,
        paidAmount: dec128ToNumber(result.sale.paidAmount),
        balanceDue: dec128ToNumber(result.sale.balanceDue),
      },
      items: result.items.map((it) => ({
        ...it.toObject(),
        unitPrice: dec128ToNumber(it.unitPrice),
        lineTotal: dec128ToNumber(it.lineTotal),
      })),
      upiQrDataUrl,
    });
  } catch (err) {
    next(err);
  }
});

salesPurchaseRouter.post('/sales/:id/return', requireAuth, requirePermission('pos:return'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const schema = z.object({
      items: z.array(z.object({ saleItemId: z.string(), returnQty: z.number().positive() })).min(1),
      refundMode: z.enum(['CASH', 'UPI', 'CREDIT_NOTE']).default('CASH'),
      reason: z.string().optional().default('Customer return'),
    });
    const input = schema.parse(req.body);
    const result = await runInTransaction(async (session) => {
      const wh = await Warehouse.findOne({ companyId: req.auth!.companyId, isDefault: true }).session(session);
      if (!wh) throw new Error('Default warehouse missing');
      return processSalesReturn(
        {
          companyId: req.auth!.companyId,
          branchId: req.auth!.branchId,
          warehouseId: String(wh._id),
          saleId: String(req.params.id),
          items: input.items,
          refundMode: input.refundMode,
          reason: input.reason,
          createdBy: req.auth!.userId,
        },
        session
      );
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

salesPurchaseRouter.get('/sales/:id/pdf', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const buffer = await generateInvoicePdfBuffer(req.auth!.companyId, String(req.params.id));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="invoice-${req.params.id}.pdf"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

salesPurchaseRouter.post('/pos/upi-qr', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { amount, note } = z.object({ amount: z.number().positive(), note: z.string().optional() }).parse(req.body);
    const company = await Company.findById(req.auth!.companyId).lean();
    const upiId = company?.upiId?.trim() || '';
    if (!upiId) {
      res.status(400).json({
        error: 'No UPI ID configured for this business. Please configure your own UPI ID in Settings → Payment Settings.',
        code: 'UPI_NOT_CONFIGURED',
      });
      return;
    }
    const dataUrl = await generateUpiQrDataUrl({
      upiId,
      payeeName: company?.name || 'NEXINVEN Business',
      amount,
      note: note || 'Invoice Payment',
    });
    res.json({
      upiId,
      qrDataUrl: dataUrl,
      notice: 'Generating a UPI QR does not automatically confirm payment. Verify receipt in your bank/UPI app before marking PAID.',
    });
  } catch (err) {
    next(err);
  }
});

salesPurchaseRouter.get('/purchases', requireAuth, requirePermission('inventory:read'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const purchases = await Purchase.find({ companyId: req.auth!.companyId }).sort({ date: -1 }).limit(100).lean();
    const ids = purchases.map((p) => p._id);
    const items = await PurchaseItem.find({ purchaseId: { $in: ids } }).lean();
    const itemMap = new Map<string, Array<Record<string, unknown>>>();
    for (const it of items) {
      const k = String(it.purchaseId);
      const arr = itemMap.get(k) || [];
      arr.push({
        ...it,
        _id: String(it._id),
        unitCost: dec128ToNumber(it.unitCost),
        lineTotal: dec128ToNumber(it.lineTotal),
      });
      itemMap.set(k, arr);
    }

    res.json({
      purchases: purchases.map((p) => ({
        ...p,
        _id: String(p._id),
        taxableTotal: dec128ToNumber(p.taxableTotal),
        cgstTotal: dec128ToNumber(p.cgstTotal),
        sgstTotal: dec128ToNumber(p.sgstTotal),
        igstTotal: dec128ToNumber(p.igstTotal),
        grandTotal: dec128ToNumber(p.grandTotal),
        paidAmount: dec128ToNumber(p.paidAmount),
        balanceDue: dec128ToNumber(p.balanceDue),
        items: itemMap.get(String(p._id)) || [],
      })),
    });
  } catch (err) {
    next(err);
  }
});

salesPurchaseRouter.post('/purchases', requireAuth, requirePermission('inventory:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const schema = z.object({
      warehouseId: z.string().optional(),
      supplierId: z.string(),
      supplierBillNo: z.string().optional(),
      paidAmount: z.number().min(0).optional().default(0),
      paymentMode: z.enum(['CASH', 'UPI', 'BANK_TRANSFER']).optional().default('BANK_TRANSFER'),
      gstr2bStatus: z.enum(['MATCHED', 'MISSING_IN_2B', 'VALUE_MISMATCH']).optional().default('MATCHED'),
      items: z
        .array(
          z.object({
            productId: z.string(),
            variantId: z.string().optional().nullable(),
            qty: z.number().positive(),
            unitCost: z.number().positive(),
            batchNumber: z.string().optional(),
            expiryDate: z.string().optional().nullable(),
          })
        )
        .min(1),
    });
    const input = schema.parse(req.body);
    const purchase = await runInTransaction(async (session) => {
      let whId = input.warehouseId;
      if (!whId) {
        const wh = await Warehouse.findOne({ companyId: req.auth!.companyId, isDefault: true }).session(session);
        if (!wh) throw new Error('Default warehouse missing');
        whId = String(wh._id);
      }
      return createPurchaseTransaction(
        {
          companyId: req.auth!.companyId,
          branchId: req.auth!.branchId,
          warehouseId: whId,
          supplierId: input.supplierId,
          supplierBillNo: input.supplierBillNo,
          paidAmount: input.paidAmount,
          paymentMode: input.paymentMode,
          gstr2bStatus: input.gstr2bStatus,
          items: input.items,
          createdBy: req.auth!.userId,
        },
        session
      );
    });
    res.status(201).json({
      purchase: {
        ...purchase.toObject(),
        grandTotal: dec128ToNumber(purchase.grandTotal),
      },
    });
  } catch (err) {
    next(err);
  }
});

salesPurchaseRouter.post('/purchases/:id/return', requireAuth, requirePermission('inventory:write'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const result = await runInTransaction(async (session) => {
      const wh = await Warehouse.findOne({ companyId: req.auth!.companyId, isDefault: true }).session(session);
      if (!wh) throw new Error('Default warehouse missing');
      return processPurchaseReturn(
        {
          companyId: req.auth!.companyId,
          branchId: req.auth!.branchId,
          warehouseId: String(wh._id),
          purchaseId: String(req.params.id),
          reason: String(req.body?.reason || 'Returned to supplier'),
          createdBy: req.auth!.userId,
        },
        session
      );
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});
