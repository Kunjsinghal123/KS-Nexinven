
import { Router } from 'express';
import mongoose from 'mongoose';
import { runInTransaction } from '../config/db';

import {
  AuditLog,
  Invoice,
  JournalEntry,
  LedgerEntry,
  Payment,
  Purchase,
  PurchaseItem,
  Sale,
  SaleItem,
  StockMovement,
  TaxRecord,
} from '../models';

import {
  AuthenticatedRequest,
  requireAuth,
  requirePermission,
} from '../middleware/auth';

export const dataManagementRouter = Router();

const registry = {
  sales: {
    model: Sale,
    label: 'Sales',
    referenceField: 'invoiceNumber',
    childModel: SaleItem,
    childField: 'saleId',
  },
  purchases: {
    model: Purchase,
    label: 'Purchases',
    referenceField: 'billNumber',
    childModel: PurchaseItem,
    childField: 'purchaseId',
  },
} as const;

type TransactionModule = keyof typeof registry;

function isValidId(id: string): boolean {
  return mongoose.Types.ObjectId.isValid(id);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getModule(value: string): TransactionModule | null {
  return value === 'sales' || value === 'purchases' ? value : null;
}

async function getDeletionBlockReason(
  module: TransactionModule,
  record: any,
  companyId: mongoose.Types.ObjectId,
  session: mongoose.ClientSession
): Promise<string | null> {
  const recordId = record._id;

  const journalQuery: Record<string, unknown> = {
    companyId,
    $or: [
      { referenceId: recordId },
      { _id: record.journalEntryId || null },
    ],
  };

  const journalIds = await JournalEntry.find(journalQuery)
    .distinct('_id')
    .session(session);

  const [payment, journal, ledger, tax, movement] = await Promise.all([
    Payment.exists({
      companyId,
      referenceType: module === 'sales' ? 'SALE' : 'PURCHASE',
      referenceId: recordId,
    }).session(session),

    JournalEntry.exists({
      companyId,
      $or: [
        { referenceId: recordId },
        ...(record.journalEntryId ? [{ _id: record.journalEntryId }] : []),
      ],
    }).session(session),

    journalIds.length
      ? LedgerEntry.exists({
          companyId,
          journalEntryId: { $in: journalIds },
        }).session(session)
      : Promise.resolve(null),

    TaxRecord.exists({
      companyId,
      referenceId: recordId,
    }).session(session),

    StockMovement.exists({
      companyId,
      referenceId: recordId,
    }).session(session),
  ]);

  if (payment) {
    return 'This transaction has linked payments. Reverse or settle the payment first.';
  }

  if (journal || ledger) {
    return 'This transaction has linked accounting entries. Use the accounting reversal workflow first.';
  }

  if (tax) {
    return 'This transaction has linked GST/tax records. It cannot be directly deleted.';
  }

  if (movement) {
    return 'This transaction has linked stock movements. Use the stock reversal workflow first.';
  }

  if (module === 'sales') {
    const invoice = await Invoice.exists({
      companyId,
      saleId: recordId,
    }).session(session);

    if (invoice) {
      return 'This sale has a linked invoice. Handle invoice cancellation first.';
    }

    if (['COMPLETED', 'RETURNED', 'PARTIAL_RETURN'].includes(record.status)) {
      return 'Completed or returned sales cannot be permanently deleted from this screen.';
    }
  }

  if (module === 'purchases') {
    if (record.returnStatus && record.returnStatus !== 'NONE') {
      return 'A purchase with return activity cannot be permanently deleted.';
    }

    if (
      record.paymentStatus === 'PAID' ||
      record.paymentStatus === 'PARTIAL' ||
      Number(record.paidAmount?.toString?.() || 0) > 0
    ) {
      return 'A paid or partially paid purchase cannot be permanently deleted.';
    }
  }

  return null;
}

/**
 * GET /api/admin/data-management/records
 * Lists only Sales and Purchase records.
 */
dataManagementRouter.get(
  '/data-management/records',
  requireAuth,
  requirePermission('admin:data_management'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const companyId = new mongoose.Types.ObjectId(req.auth!.companyId);
      const selectedModule = String(req.query.module || 'all');
      const search = String(req.query.search || '').trim();

      const modules: TransactionModule[] =
        selectedModule === 'all'
          ? ['sales', 'purchases']
          : getModule(selectedModule)
            ? [getModule(selectedModule)!]
            : [];

      if (!modules.length) {
        res.status(400).json({ error: 'Only sales and purchases are supported.' });
        return;
      }

      const records: Array<{
        id: string;
        module: TransactionModule;
        moduleLabel: string;
        name: string;
        reference: string;
        date: Date | null;
        status: string;
        protected: boolean;
      }> = [];

      for (const module of modules) {
        const config = registry[module];
        const query: Record<string, any> = { companyId };

        if (search) {
          const regex = new RegExp(escapeRegex(search), 'i');
          query.$or = [
            { [config.referenceField]: regex },
            ...(isValidId(search)
              ? [{ _id: new mongoose.Types.ObjectId(search) }]
              : []),
          ];
        }

        const found = await config.model
          .find(query)
          .select('_id companyId invoiceNumber billNumber date createdAt status paymentStatus returnStatus')
          .sort({ date: -1, createdAt: -1 })
          .limit(300)
          .lean();

        for (const record of found) {
          const reference = String(
            (record as any)[config.referenceField] || record._id
          );

          records.push({
            id: String(record._id),
            module,
            moduleLabel: config.label,
            name: reference,
            reference: String(record._id),
            date: (record as any).date || (record as any).createdAt || null,
            status:
              (record as any).status ||
              (record as any).paymentStatus ||
              (record as any).returnStatus ||
              '',
            protected: false,
          });
        }
      }

      records.sort(
        (a, b) =>
          new Date(b.date || 0).getTime() -
          new Date(a.date || 0).getTime()
      );

      res.json({
        records,
        modules: [
          { key: 'sales', label: 'Sales' },
          { key: 'purchases', label: 'Purchases' },
        ],
        total: records.length,
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * DELETE /api/admin/data-management/records/:module/:id
 * Permanently deletes only eligible Sales/Purchase records.
 */
dataManagementRouter.delete(
  '/data-management/records/:module/:id',
  requireAuth,
  requirePermission('admin:data_management'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const module = getModule(String(req.params.module));
      const id = String(req.params.id);

      if (!module) {
        res.status(400).json({
          error: 'Only sales and purchases can be deleted from this screen.',
        });
        return;
      }

      if (!isValidId(id)) {
        res.status(400).json({ error: 'Invalid record ID.' });
        return;
      }

      const companyId = new mongoose.Types.ObjectId(req.auth!.companyId);
      const objectId = new mongoose.Types.ObjectId(id);
      const config = registry[module];

      const deletedRecord = await runInTransaction(async (session) => {
        const record = await config.model.findOne({
          _id: objectId,
          companyId,
        }).session(session).lean();

        if (!record) {
          throw new Error('Record not found in your company.');
        }

        const blockReason = await getDeletionBlockReason(
          module,
          record,
          companyId,
          session
        );

        if (blockReason) {
          const error = new Error(blockReason) as Error & { status?: number };
          error.status = 409;
          throw error;
        }

        const childResult = await config.childModel.deleteMany({
          companyId,
          [config.childField]: objectId,
        }).session(session);

        const parentResult = await config.model.deleteOne({
          _id: objectId,
          companyId,
        }).session(session);

        if (parentResult.deletedCount !== 1) {
          throw new Error('Record could not be deleted.');
        }

        return {
          name: String((record as any)[config.referenceField] || record._id),
          childCount: childResult.deletedCount,
        };
      });

      await AuditLog.create({
        companyId,
        branchId: req.auth!.branchId,
        userId: req.auth!.userId,
        userEmail: req.auth!.email,
        action: 'PERMANENT_DELETE',
        module,
        entityType: module,
        entityId: id,
        summary: `Permanently deleted ${module}: ${deletedRecord.name}`,
        metadata: {
          recordId: id,
          recordName: deletedRecord.name,
          deletedChildRecords: deletedRecord.childCount,
          permanent: true,
        },
      });

      res.json({
        success: true,
        message: `${deletedRecord.name} permanently deleted.`,
        deletedId: id,
      });
    } catch (error) {
      next(error);
    }
  }
);
