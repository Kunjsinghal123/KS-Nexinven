import { Router } from 'express';
import { z } from 'zod';
import { runInTransaction } from '../config/db';
import {
  Company,
  DeliveryOrder,
  MessageLog,
  Product,
  SharedDocument,
  Supplier,
  User,
  Warehouse,
} from '../models';
import { AuthenticatedRequest, requireAuth, requirePermission } from '../middleware/auth';
import { createPurchaseTransaction } from '../services/purchaseService';
import { recordAuditLog } from '../services/accountingService';
import { paiseToDec128 } from '../utils/decimal';
import { toPaise } from '../../shared/decimal';

export const ecosystemRouter = Router();

// ============================================================================
// VERIFIED BUSINESS DIRECTORY (safe public metadata only — no UPI/financials)
// ============================================================================

ecosystemRouter.get(
  '/businesses',
  requireAuth,
  requirePermission('ecosystem:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const q = String(req.query.q || '').trim();
      const filter: Record<string, unknown> = {
        _id: { $ne: req.auth!.companyId },
        verificationStatus: 'VERIFIED',
      };
      if (q) {
        const regex = { $regex: q, $options: 'i' };
        filter.$or = [{ name: regex }, { businessCategory: regex }, { businessCategories: regex }, { gstin: regex }, { city: regex }];
      }
      const list = await Company.find(filter)
        .select('name accountCategory businessCategory businessCategories stateName city gstin email phone verificationStatus')
        .limit(30)
        .lean();

      res.json({
        businesses: list.map((b) => ({
          _id: String(b._id),
          name: b.name,
          accountCategory: b.accountCategory || 'BUSINESS',
          businessCategory: b.businessCategory || 'General Retail',
          businessCategories:
            Array.isArray((b as { businessCategories?: string[] }).businessCategories) &&
            (b as { businessCategories?: string[] }).businessCategories!.length > 0
              ? (b as { businessCategories?: string[] }).businessCategories!
              : [b.businessCategory || 'General Retail'],
          stateName: b.stateName,
          city: b.city || '',
          gstin: b.gstin || '',
          email: b.email || '',
          phone: b.phone || '',
          verificationStatus: b.verificationStatus || 'VERIFIED',
        })),
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// CONNECTED BUSINESS-TO-BUSINESS SHARED DOCUMENTS (EXPLICIT ACCEPT / REJECT)
// ============================================================================

ecosystemRouter.get(
  '/shared-documents',
  requireAuth,
  requirePermission('ecosystem:read'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const companyId = req.auth!.companyId;
      const [sent, received] = await Promise.all([
        SharedDocument.find({ senderCompanyId: companyId }).sort({ createdAt: -1 }).limit(50).lean(),
        SharedDocument.find({ receiverCompanyId: companyId }).sort({ createdAt: -1 }).limit(50).lean(),
      ]);

      res.json({
        sent: sent.map((d) => ({ ...d, _id: String(d._id) })),
        received: received.map((d) => ({ ...d, _id: String(d._id) })),
      });
    } catch (err) {
      next(err);
    }
  }
);

const shareDocumentSchema = z.object({
  receiverCompanyId: z.string().optional(),
  receiverEmailOrGstin: z.string().trim().min(3),
  receiverPhone: z.string().trim().optional().default(''),
  documentType: z
    .enum(['TAX_INVOICE', 'PROFORMA', 'QUOTATION', 'PURCHASE_ORDER', 'BILL_OF_SUPPLY', 'DELIVERY_CHALLAN'])
    .default('TAX_INVOICE'),
  documentNumber: z.string().trim().min(2),
  isInterState: z.boolean().optional().default(false),
  notes: z.string().max(400).optional().default(''),
  items: z
    .array(
      z.object({
        productName: z.string().min(1),
        sku: z.string().optional().default(''),
        hsnCode: z.string().optional().default(''),
        qty: z.number().positive(),
        unit: z.string().optional().default('PCS'),
        unitPrice: z.number().min(0),
        gstRate: z.number().min(0).max(28).default(0),
      })
    )
    .min(1),
});

ecosystemRouter.post(
  '/shared-documents',
  requireAuth,
  requirePermission('ecosystem:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = shareDocumentSchema.parse(req.body);
      const senderCompany = await Company.findById(req.auth!.companyId).lean();
      if (!senderCompany) {
        res.status(404).json({ error: 'Sender workspace not found' });
        return;
      }

      let receiverCompany = null;
      if (input.receiverCompanyId) {
        receiverCompany = await Company.findById(input.receiverCompanyId).lean();
      } else {
        const key = input.receiverEmailOrGstin.trim();
        receiverCompany = await Company.findOne({
          _id: { $ne: req.auth!.companyId },
          $or: [
            { email: key.toLowerCase() },
            { gstin: key.toUpperCase() },
          ],
        }).lean();
      }

      let taxableTotal = 0;
      let taxTotal = 0;
      const items = input.items.map((it) => {
        const taxableValue = Number((it.qty * it.unitPrice).toFixed(2));
        const taxAmount = Number(((taxableValue * it.gstRate) / 100).toFixed(2));
        const lineTotal = Number((taxableValue + taxAmount).toFixed(2));
        taxableTotal += taxableValue;
        taxTotal += taxAmount;
        return {
          ...it,
          taxableValue,
          taxAmount,
          lineTotal,
        };
      });

      const doc = await SharedDocument.create({
        senderCompanyId: senderCompany._id,
        senderCompanyName: senderCompany.name,
        senderGstin: senderCompany.gstin || '',
        senderEmail: senderCompany.email || '',
        senderPhone: senderCompany.phone || '',
        senderStateCode: senderCompany.stateCode || '27',
        receiverCompanyId: receiverCompany?._id || null,
        receiverCompanyName: receiverCompany?.name || input.receiverEmailOrGstin,
        receiverEmailOrGstin: input.receiverEmailOrGstin,
        receiverPhone: input.receiverPhone || receiverCompany?.phone || '',
        documentType: input.documentType,
        documentNumber: input.documentNumber,
        items,
        taxableTotal: Number(taxableTotal.toFixed(2)),
        taxTotal: Number(taxTotal.toFixed(2)),
        grandTotal: Number((taxableTotal + taxTotal).toFixed(2)),
        isInterState: input.isInterState,
        status: 'SHARED',
        notes: input.notes,
        createdBy: req.auth!.userId,
      });

      await recordAuditLog({
        companyId: req.auth!.companyId,
        userId: req.auth!.userId,
        userEmail: req.auth!.email,
        action: 'SHARE_CONNECTED_DOCUMENT',
        module: 'ECOSYSTEM',
        entityId: String(doc._id),
        summary: `Shared ${input.documentType} ${input.documentNumber} with ${doc.receiverCompanyName} (awaiting explicit receiver confirmation)`,
      });

      res.status(201).json({
        document: { ...doc.toObject(), _id: String(doc._id) },
        matchedWorkspace: Boolean(receiverCompany),
      });
    } catch (err) {
      next(err);
    }
  }
);

ecosystemRouter.post(
  '/shared-documents/:id/respond',
  requireAuth,
  requirePermission('ecosystem:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const { action, note } = z
        .object({
          action: z.enum(['ACCEPT', 'REJECT']),
          note: z.string().max(300).optional().default(''),
        })
        .parse(req.body);

      const sharedDoc = await SharedDocument.findOne({
        _id: req.params.id,
        receiverCompanyId: req.auth!.companyId,
      });

      if (!sharedDoc) {
        res.status(404).json({ error: 'Shared document not found for this workspace' });
        return;
      }
      if (sharedDoc.status !== 'SHARED') {
        res.status(400).json({ error: `Document already processed (${sharedDoc.status})` });
        return;
      }

      if (action === 'REJECT') {
        sharedDoc.status = 'REJECTED';
        sharedDoc.responseNote = note;
        sharedDoc.respondedAt = new Date();
        sharedDoc.respondedBy = req.auth!.userId as never;
        await sharedDoc.save();

        await recordAuditLog({
          companyId: req.auth!.companyId,
          userId: req.auth!.userId,
          userEmail: req.auth!.email,
          action: 'REJECT_SHARED_DOCUMENT',
          module: 'ECOSYSTEM',
          entityId: String(sharedDoc._id),
          summary: `Rejected ${sharedDoc.documentType} ${sharedDoc.documentNumber} from ${sharedDoc.senderCompanyName}`,
        });

        res.json({ document: sharedDoc, message: 'Document rejected. No stock or ledger entries were posted.' });
        return;
      }

      // ACCEPT flow: atomically create Supplier (if missing), create/match Products, and post Purchase + Stock + Ledger
      let createdPurchaseId: string | null = null;
      const postPurchase = ['TAX_INVOICE', 'BILL_OF_SUPPLY'].includes(sharedDoc.documentType);

      await runInTransaction(async (session) => {
        if (postPurchase) {
          const wh = await Warehouse.findOne({ companyId: req.auth!.companyId, isDefault: true }).session(session);
          if (!wh) throw new Error('Default warehouse is required to accept incoming stock.');

          let supplier = await Supplier.findOne({
            companyId: req.auth!.companyId,
            isDeleted: false,
            $or: [
              ...(sharedDoc.senderGstin ? [{ gstin: sharedDoc.senderGstin }] : []),
              { name: sharedDoc.senderCompanyName },
            ],
          }).session(session);

          if (!supplier) {
            const [createdSupplier] = await Supplier.create(
              [
                {
                  companyId: req.auth!.companyId,
                  name: sharedDoc.senderCompanyName,
                  gstin: sharedDoc.senderGstin || '',
                  email: sharedDoc.senderEmail || '',
                  phone: sharedDoc.senderPhone || '',
                  stateCode: sharedDoc.senderStateCode || '27',
                },
              ],
              { session }
            );
            supplier = createdSupplier;
          }

          const purchaseItems: Array<{
            productId: string;
            qty: number;
            unitCost: number;
            batchNumber: string;
          }> = [];

          for (const item of sharedDoc.items) {
            const candidateSku = (item.sku || item.productName.replace(/[^A-Za-z0-9]/g, '').slice(0, 10)).toUpperCase();
            let product = await Product.findOne({
              companyId: req.auth!.companyId,
              isDeleted: false,
              $or: [
                { sku: candidateSku },
                { name: item.productName },
              ],
            }).session(session);

            if (!product) {
              const uniqueSku = `${candidateSku}-${Math.floor(100 + Math.random() * 900)}`;
              const [createdProduct] = await Product.create(
                [
                  {
                    companyId: req.auth!.companyId,
                    segment: 'GENERAL_RETAIL',
                    categoryName: 'Connected Trade',
                    sku: uniqueSku,
                    barcode: uniqueSku,
                    name: item.productName,
                    hsnCode: item.hsnCode || '0000',
                    unit: item.unit || 'PCS',
                    mrp: paiseToDec128(toPaise(item.unitPrice * 1.2)),
                    purchasePrice: paiseToDec128(toPaise(item.unitPrice)),
                    sellingPrice: paiseToDec128(toPaise(item.unitPrice * 1.15)),
                    gstRate: item.gstRate || 0,
                    isTaxInclusive: false,
                  },
                ],
                { session }
              );
              product = createdProduct;
            }

            purchaseItems.push({
              productId: String(product._id),
              qty: item.qty,
              unitCost: Math.max(0.01, item.unitPrice),
              batchNumber: `CON-${sharedDoc.documentNumber}`,
            });
          }

          const purchase = await createPurchaseTransaction(
            {
              companyId: req.auth!.companyId,
              branchId: req.auth!.branchId,
              warehouseId: String(wh._id),
              supplierId: String(supplier._id),
              supplierBillNo: sharedDoc.documentNumber,
              paidAmount: 0,
              gstr2bStatus: 'MATCHED',
              idempotencyKey: `shared-doc-${sharedDoc._id}`,
              items: purchaseItems,
              createdBy: req.auth!.userId,
            },
            session
          );
          createdPurchaseId = String(purchase._id);
          sharedDoc.linkedPurchaseId = purchase._id;
        }

        sharedDoc.status = 'ACCEPTED';
        sharedDoc.responseNote = note;
        sharedDoc.respondedAt = new Date();
        sharedDoc.respondedBy = req.auth!.userId as never;
        await sharedDoc.save({ session });
      });

      await recordAuditLog({
        companyId: req.auth!.companyId,
        userId: req.auth!.userId,
        userEmail: req.auth!.email,
        action: 'ACCEPT_SHARED_DOCUMENT',
        module: 'ECOSYSTEM',
        entityId: String(sharedDoc._id),
        summary: postPurchase
          ? `Accepted ${sharedDoc.documentNumber} and posted Purchase, stock batches & payable ledger`
          : `Accepted ${sharedDoc.documentType} ${sharedDoc.documentNumber}`,
      });

      res.json({
        document: sharedDoc,
        linkedPurchaseId: createdPurchaseId,
        message: postPurchase
          ? 'Accepted! Purchase entry, stock batches, and supplier payable ledger updated atomically.'
          : 'Document accepted and saved to your workspace.',
      });
    } catch (err) {
      next(err);
    }
  }
);

// ============================================================================
// WHATSAPP SHARING & MESSAGE LOGS (Click-to-WA + Pluggable Cloud API)
// ============================================================================

ecosystemRouter.get('/whatsapp/status', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const company = await Company.findById(req.auth!.companyId).select('whatsappEnabled whatsappConsentRequired').lean();
    const cloudConfigured = Boolean(
      process.env.WHATSAPP_ACCESS_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
    );
    res.json({
      cloudApiConfigured: cloudConfigured,
      mode: cloudConfigured ? 'WHATSAPP_CLOUD_API' : 'CLICK_TO_WHATSAPP',
      whatsappEnabled: company?.whatsappEnabled ?? true,
      whatsappConsentRequired: company?.whatsappConsentRequired ?? true,
    });
  } catch (err) {
    next(err);
  }
});

ecosystemRouter.get('/whatsapp/logs', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const logs = await MessageLog.find({ companyId: req.auth!.companyId })
      .sort({ createdAt: -1 })
      .limit(60)
      .lean();
    res.json({ logs: logs.map((l) => ({ ...l, _id: String(l._id) })) });
  } catch (err) {
    next(err);
  }
});

ecosystemRouter.post('/whatsapp/send', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const input = z
      .object({
        recipientPhone: z.string().trim().min(8).max(20),
        recipientName: z.string().trim().optional().default(''),
        documentType: z.string().trim().optional().default('INVOICE'),
        referenceId: z.string().trim().optional().default(''),
        referenceNumber: z.string().trim().optional().default(''),
        messageText: z.string().trim().min(3).max(1500),
        consentConfirmed: z.boolean(),
      })
      .parse(req.body);

    if (!input.consentConfirmed) {
      res.status(400).json({ error: 'Recipient messaging consent must be confirmed before sending.' });
      return;
    }

    const digits = input.recipientPhone.replace(/\D/g, '');
    const e164Phone = digits.length === 10 ? `91${digits}` : digits;

    const waToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
    const waPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();

    if (waToken && waPhoneId) {
      try {
        const apiRes = await fetch(`https://graph.facebook.com/v20.0/${waPhoneId}/messages`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${waToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: e164Phone,
            type: 'text',
            text: { body: input.messageText },
          }),
        });
        const data = (await apiRes.json()) as { messages?: Array<{ id?: string }>; error?: { message?: string } };
        const log = await MessageLog.create({
          companyId: req.auth!.companyId,
          channel: 'WHATSAPP_CLOUD_API',
          recipientPhone: e164Phone,
          recipientName: input.recipientName,
          documentType: input.documentType,
          referenceId: input.referenceId,
          referenceNumber: input.referenceNumber,
          consentConfirmed: true,
          status: apiRes.ok ? 'SENT' : 'FAILED',
          providerMessageId: data.messages?.[0]?.id || '',
          errorMessage: apiRes.ok ? '' : data.error?.message || `HTTP ${apiRes.status}`,
          previewText: input.messageText.slice(0, 240),
          createdBy: req.auth!.userId,
        });
        res.status(apiRes.ok ? 200 : 502).json({
          log,
          statusNote: apiRes.ok
            ? 'Message submitted to WhatsApp Cloud API (status: SENT — awaiting webhook for delivery).'
            : 'WhatsApp Cloud API delivery failed.',
        });
        return;
      } catch (err) {
        const log = await MessageLog.create({
          companyId: req.auth!.companyId,
          channel: 'WHATSAPP_CLOUD_API',
          recipientPhone: e164Phone,
          recipientName: input.recipientName,
          documentType: input.documentType,
          referenceId: input.referenceId,
          referenceNumber: input.referenceNumber,
          consentConfirmed: true,
          status: 'FAILED',
          errorMessage: err instanceof Error ? err.message : 'Network error',
          previewText: input.messageText.slice(0, 240),
          createdBy: req.auth!.userId,
        });
        res.status(502).json({ log, error: 'Failed to reach WhatsApp Cloud API.' });
        return;
      }
    }

    // Honest Click-to-WhatsApp mode — never claims DELIVERED just because a link was opened
    const clickToWaUrl = `https://wa.me/${e164Phone}?text=${encodeURIComponent(input.messageText)}`;
    const log = await MessageLog.create({
      companyId: req.auth!.companyId,
      channel: 'WHATSAPP_LINK',
      recipientPhone: e164Phone,
      recipientName: input.recipientName,
      documentType: input.documentType,
      referenceId: input.referenceId,
      referenceNumber: input.referenceNumber,
      consentConfirmed: true,
      status: 'INITIATED_CLICK_TO_WA',
      previewText: input.messageText.slice(0, 240),
      createdBy: req.auth!.userId,
    });

    res.json({
      log,
      clickToWaUrl,
      statusNote: 'Click-to-WhatsApp link prepared. Opening WhatsApp does not automatically confirm message delivery.',
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// DELIVERIES MODULE (Strictly scoped for Delivery Staff vs Managers/Owners)
// ============================================================================

ecosystemRouter.get('/deliveries', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const canViewAll = req.auth!.permissions.includes('deliveries:read') || req.auth!.permissions.includes('deliveries:write');
    const canViewAssigned = req.auth!.permissions.includes('deliveries:assigned');
    if (!canViewAll && !canViewAssigned) {
      res.status(403).json({ error: 'Permission denied: delivery access required' });
      return;
    }

    const filter: Record<string, unknown> = { companyId: req.auth!.companyId };
    if (!canViewAll) {
      filter.assignedToUserId = req.auth!.userId;
    }

    const [deliveries, deliveryStaff] = await Promise.all([
      DeliveryOrder.find(filter).sort({ createdAt: -1 }).limit(100).lean(),
      canViewAll
        ? User.find({
            companyId: req.auth!.companyId,
            isActive: true,
            isDeleted: false,
            $or: [
              { roleName: { $in: ['DELIVERY_STAFF', 'STAFF_MEMBER', 'SALES_EXECUTIVE', 'MANAGER', 'OWNER'] } },
              { roleNames: { $in: ['DELIVERY_STAFF', 'STAFF_MEMBER', 'SALES_EXECUTIVE', 'MANAGER', 'OWNER'] } },
            ],
          })
            .select('name email roleName roleNames phone')
            .lean()
        : Promise.resolve([]),
    ]);

    res.json({
      deliveries: deliveries.map((d) => ({ ...d, _id: String(d._id) })),
      deliveryStaff: deliveryStaff.map((s) => ({ ...s, _id: String(s._id) })),
    });
  } catch (err) {
    next(err);
  }
});

ecosystemRouter.post(
  '/deliveries',
  requireAuth,
  requirePermission('deliveries:write'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          saleId: z.string().optional().nullable(),
          invoiceNumber: z.string().trim().optional().default(''),
          customerName: z.string().trim().min(2),
          customerPhone: z.string().trim().optional().default(''),
          deliveryAddress: z.string().trim().min(4),
          itemsSummary: z.string().trim().optional().default(''),
          assignedToUserId: z.string().optional().nullable(),
          scheduledDate: z.string().optional(),
        })
        .parse(req.body);

      let assignedName = '';
      if (input.assignedToUserId) {
        const assignee = await User.findOne({
          _id: input.assignedToUserId,
          companyId: req.auth!.companyId,
          isDeleted: false,
        }).lean();
        if (!assignee) {
          res.status(400).json({ error: 'Assigned staff member not found in this workspace' });
          return;
        }
        assignedName = assignee.name;
      }

      const order = await DeliveryOrder.create({
        companyId: req.auth!.companyId,
        branchId: req.auth!.branchId,
        saleId: input.saleId || null,
        invoiceNumber: input.invoiceNumber,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        deliveryAddress: input.deliveryAddress,
        itemsSummary: input.itemsSummary,
        assignedToUserId: input.assignedToUserId || null,
        assignedToName: assignedName,
        scheduledDate: input.scheduledDate ? new Date(input.scheduledDate) : new Date(),
        status: 'ASSIGNED',
        createdBy: req.auth!.userId,
      });

      res.status(201).json({ delivery: order });
    } catch (err) {
      next(err);
    }
  }
);

ecosystemRouter.patch('/deliveries/:id/status', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const canManageAll = req.auth!.permissions.includes('deliveries:write');
    const canUpdateAssigned = req.auth!.permissions.includes('deliveries:assigned');
    if (!canManageAll && !canUpdateAssigned) {
      res.status(403).json({ error: 'Permission denied' });
      return;
    }

    const input = z
      .object({
        status: z.enum(['ASSIGNED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED']),
        recipientName: z.string().trim().optional().default(''),
        proofNote: z.string().trim().max(400).optional().default(''),
        failureReason: z.string().trim().max(300).optional().default(''),
      })
      .parse(req.body);

    const filter: Record<string, unknown> = {
      _id: req.params.id,
      companyId: req.auth!.companyId,
    };
    if (!canManageAll) {
      filter.assignedToUserId = req.auth!.userId;
    }

    const order = await DeliveryOrder.findOne(filter);
    if (!order) {
      res.status(404).json({ error: 'Delivery order not found or not assigned to you' });
      return;
    }

    order.status = input.status;
    if (input.recipientName) order.recipientName = input.recipientName;
    if (input.proofNote) order.proofNote = input.proofNote;
    if (input.failureReason) order.failureReason = input.failureReason;
    if (input.status === 'DELIVERED') order.deliveredAt = new Date();
    await order.save();

    await recordAuditLog({
      companyId: req.auth!.companyId,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
      action: 'UPDATE_DELIVERY_STATUS',
      module: 'DELIVERIES',
      entityId: String(order._id),
      summary: `Delivery for ${order.customerName} (${order.invoiceNumber || 'Order'}) marked ${input.status}`,
    });

    res.json({ delivery: order });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// INDEPENDENT BUSINESS PAYMENT SETTINGS (UPI ID configured separately from signup)
// ============================================================================

ecosystemRouter.get('/payment-settings', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const company = await Company.findById(req.auth!.companyId)
      .select('name upiId bankAccountName bankAccountNumber bankIfsc paymentInstructions whatsappEnabled whatsappConsentRequired')
      .lean();
    res.json({
      settings: company,
      whatsappCloudConfigured: Boolean(
        process.env.WHATSAPP_ACCESS_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim()
      ),
    });
  } catch (err) {
    next(err);
  }
});

ecosystemRouter.put(
  '/payment-settings',
  requireAuth,
  requirePermission('payments:configure'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const input = z
        .object({
          upiId: z.string().trim().max(100).optional().default(''),
          bankAccountName: z.string().trim().max(120).optional().default(''),
          bankAccountNumber: z.string().trim().max(40).optional().default(''),
          bankIfsc: z.string().trim().max(20).optional().default(''),
          paymentInstructions: z.string().trim().max(400).optional().default(''),
          whatsappEnabled: z.boolean().optional().default(true),
          whatsappConsentRequired: z.boolean().optional().default(true),
        })
        .parse(req.body);

      if (input.upiId && !/^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(input.upiId)) {
        res.status(400).json({ error: 'Please enter a valid UPI ID (e.g., yourbusiness@bank).' });
        return;
      }

      const company = await Company.findById(req.auth!.companyId);
      if (!company) {
        res.status(404).json({ error: 'Workspace not found' });
        return;
      }
      company.upiId = input.upiId;
      company.bankAccountName = input.bankAccountName;
      company.bankAccountNumber = input.bankAccountNumber;
      company.bankIfsc = input.bankIfsc.toUpperCase();
      company.paymentInstructions = input.paymentInstructions;
      company.whatsappEnabled = input.whatsappEnabled;
      company.whatsappConsentRequired = input.whatsappConsentRequired;
      await company.save();

      await recordAuditLog({
        companyId: req.auth!.companyId,
        userId: req.auth!.userId,
        userEmail: req.auth!.email,
        action: 'UPDATE_PAYMENT_SETTINGS',
        module: 'SETTINGS',
        summary: `Updated independent payment & WhatsApp settings (UPI: ${input.upiId ? 'configured' : 'cleared'})`,
      });

      res.json({
        settings: {
          name: company.name,
          upiId: company.upiId,
          bankAccountName: company.bankAccountName,
          bankAccountNumber: company.bankAccountNumber,
          bankIfsc: company.bankIfsc,
          paymentInstructions: company.paymentInstructions,
          whatsappEnabled: company.whatsappEnabled,
          whatsappConsentRequired: company.whatsappConsentRequired,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);
