import { Router } from 'express';
import {
  Account,
  Branch,
  ComplianceTask,
  Customer,
  DeliveryOrder,
  Expense,
  LegalCase,
  License,
  Notification,
  Product,
  ProfessionalClient,
  Purchase,
  Sale,
  SharedDocument,
  StockBatch,
  Supplier,
} from '../models';
import {
  AuthenticatedRequest,
  requireAuth,
  requirePermission,
} from '../middleware/auth';
import { dec128ToNumber, dec128ToPaise } from '../utils/decimal';
import { fromPaise } from '../../shared/decimal';
import { SYSTEM_ACCOUNT_CODES } from '../../shared/constants';
import { computeFinancialStatements } from '../services/accountingService';

export const dashboardRouter = Router();

dashboardRouter.get(
  '/',
  requireAuth,
  requirePermission('dashboard:view'),
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const companyId = req.auth!.companyId;
      const now = new Date();
      const thirtyDaysLater = new Date(
        now.getTime() + 30 * 24 * 60 * 60 * 1000
      );

      const [
        sales,
        purchases,
        expenses,
        products,
        batches,
        customers,
        suppliers,
        accounts,
        branches,
        notifications,
        licenses,
        statements,
      ] = await Promise.all([
        Sale.find({
          companyId,
          status: { $in: ['COMPLETED', 'PARTIAL_RETURN'] },
        })
          .sort({ date: -1 })
          .lean(),
        Purchase.find({
          companyId,
          returnStatus: { $ne: 'RETURNED' },
        })
          .sort({ date: -1 })
          .lean(),
        Expense.find({ companyId }).sort({ date: -1 }).lean(),
        Product.find({ companyId, isDeleted: false }).lean(),
        StockBatch.find({ companyId, availableQty: { $gt: 0 } }).lean(),
        Customer.find({ companyId, isDeleted: false }).lean(),
        Supplier.find({ companyId, isDeleted: false }).lean(),
        Account.find({ companyId, isDeleted: false }).lean(),
        Branch.find({ companyId, isDeleted: false }).lean(),
        Notification.find({ companyId })
          .sort({ createdAt: -1 })
          .limit(12)
          .lean(),
        License.find({ companyId }).lean(),
        computeFinancialStatements(companyId),
      ]);

      // Only batches belonging to active products contribute to dashboard
      // inventory valuation and expiry alerts. Archived products remain in
      // transaction and stock history; their records are not hard-deleted.
      const activeProductIds = new Set(
        products.map((product) => String(product._id))
      );

      const activeBatches = batches.filter((batch) =>
        activeProductIds.has(String(batch.productId))
      );

      const totalSalesPaise = sales.reduce(
        (sum, sale) => sum + dec128ToPaise(sale.grandTotal),
        0
      );
      const totalPurchasePaise = purchases.reduce(
        (sum, purchase) => sum + dec128ToPaise(purchase.grandTotal),
        0
      );
      const totalExpensesPaise = expenses.reduce(
        (sum, expense) => sum + dec128ToPaise(expense.amount),
        0
      );
      const receivablesPaise = customers.reduce(
        (sum, customer) => sum + dec128ToPaise(customer.outstandingBalance),
        0
      );
      const payablesPaise = suppliers.reduce(
        (sum, supplier) => sum + dec128ToPaise(supplier.outstandingBalance),
        0
      );

      const cashAcc = accounts.find(
        (account) => account.code === SYSTEM_ACCOUNT_CODES.CASH
      );
      const bankAcc = accounts.find(
        (account) => account.code === SYSTEM_ACCOUNT_CODES.BANK
      );
      const cashBalance =
        dec128ToNumber(cashAcc?.balance) +
        dec128ToNumber(bankAcc?.balance);

      // Inventory valuation from active products' available stock batches.
      const inventoryValuePaise = activeBatches.reduce(
        (sum, batch) =>
          sum +
          Math.round(
            batch.availableQty * dec128ToPaise(batch.unitCost)
          ),
        0
      );

      const lowStockProducts = products
        .filter((product) => product.totalStockQty <= product.minStockAlert)
        .slice(0, 8)
        .map((product) => ({
          _id: String(product._id),
          name: product.name,
          sku: product.sku,
          segment: product.segment,
          totalStockQty: product.totalStockQty,
          minStockAlert: product.minStockAlert,
          unit: product.unit,
        }));

      const expiringBatches = activeBatches
        .filter(
          (batch) =>
            batch.expiryDate && batch.expiryDate <= thirtyDaysLater
        )
        .map((batch) => {
          const product = products.find(
            (item) => String(item._id) === String(batch.productId)
          );

          return {
            _id: String(batch._id),
            productName: product?.name || 'Item',
            sku: product?.sku || '',
            batchNumber: batch.batchNumber,
            availableQty: batch.availableQty,
            expiryDate: batch.expiryDate,
          };
        });

      // GST Summary
      const outputGstPaise = sales.reduce(
        (sum, sale) =>
          sum +
          dec128ToPaise(sale.cgstTotal) +
          dec128ToPaise(sale.sgstTotal) +
          dec128ToPaise(sale.igstTotal),
        0
      );

      const inputGstPaise = purchases
        .filter(
          (purchase) =>
            purchase.gstr2bStatus === 'MATCHED' ||
            purchase.gstr2bStatus === 'ACCEPTED'
        )
        .reduce(
          (sum, purchase) =>
            sum +
            dec128ToPaise(purchase.cgstTotal) +
            dec128ToPaise(purchase.sgstTotal) +
            dec128ToPaise(purchase.igstTotal),
          0
        );

      // Branch performance breakdown
      const branchPerformance = branches.map((branch) => {
        const branchSales = sales.filter(
          (sale) => String(sale.branchId) === String(branch._id)
        );
        const branchPurchases = purchases.filter(
          (purchase) =>
            String(purchase.branchId) === String(branch._id)
        );

        return {
          branchId: String(branch._id),
          code: branch.code,
          name: branch.name,
          salesCount: branchSales.length,
          salesTotal: fromPaise(
            branchSales.reduce(
              (sum, sale) => sum + dec128ToPaise(sale.grandTotal),
              0
            )
          ),
          purchaseTotal: fromPaise(
            branchPurchases.reduce(
              (sum, purchase) =>
                sum + dec128ToPaise(purchase.grandTotal),
              0
            )
          ),
        };
      });

      // Active product stock selling value by retail segment.
      const segmentRevenue: Record<string, number> = {
        GROCERY: 0,
        STATIONERY: 0,
        FOOTWEAR: 0,
        GARMENTS: 0,
      };

      products.forEach((product) => {
        segmentRevenue[product.segment] =
          (segmentRevenue[product.segment] || 0) +
          product.totalStockQty *
            dec128ToNumber(product.sellingPrice);
      });

      const recentTransactions = [
        ...sales.slice(0, 6).map((sale) => ({
          _id: String(sale._id),
          type: 'SALE',
          number: sale.invoiceNumber,
          party: sale.customerName,
          amount: dec128ToNumber(sale.grandTotal),
          status: sale.paymentStatus,
          date: sale.date,
        })),
        ...purchases.slice(0, 4).map((purchase) => ({
          _id: String(purchase._id),
          type: 'PURCHASE',
          number: purchase.billNumber,
          party: purchase.supplierName,
          amount: dec128ToNumber(purchase.grandTotal),
          status: purchase.paymentStatus,
          date: purchase.date,
        })),
      ]
        .sort(
          (a, b) =>
            new Date(b.date).getTime() -
            new Date(a.date).getTime()
        )
        .slice(0, 8);

      const expiringLicensesCount = licenses.filter(
        (license) =>
          license.expiryDate &&
          new Date(license.expiryDate) <= thirtyDaysLater
      ).length;

      const perms = new Set(req.auth!.permissions);
      const canSeeFinance = perms.has('finance:read') || perms.has('gst:read') || req.auth!.role === 'OWNER' || req.auth!.role === 'MANAGER';

      const [pendingDeliveries, assignedToMeDeliveries, sharedIncomingPending, clientsCount, complianceOpen, activeCases] =
        await Promise.all([
          DeliveryOrder.countDocuments({ companyId, status: { $in: ['ASSIGNED', 'OUT_FOR_DELIVERY'] } }),
          DeliveryOrder.countDocuments({ companyId, assignedToUserId: req.auth!.userId, status: { $in: ['ASSIGNED', 'OUT_FOR_DELIVERY'] } }),
          SharedDocument.countDocuments({ receiverCompanyId: companyId, status: 'SHARED' }),
          ProfessionalClient.countDocuments({ companyId, isDeleted: false }),
          ComplianceTask.countDocuments({ companyId, status: { $in: ['PENDING', 'IN_PROGRESS', 'OVERDUE'] } }),
          LegalCase.countDocuments({ companyId, status: { $in: ['ACTIVE', 'HEARING_SCHEDULED'] } }),
        ]);

      res.json({
        kpis: canSeeFinance
          ? {
              totalSales: fromPaise(totalSalesPaise),
              totalPurchases: fromPaise(totalPurchasePaise),
              totalExpenses: fromPaise(totalExpensesPaise),
              grossProfit: statements.profitAndLoss.grossProfit,
              netProfit: statements.profitAndLoss.netProfit,
              cashFlowBalance: cashBalance,
              receivables: fromPaise(receivablesPaise),
              payables: fromPaise(payablesPaise),
              inventoryValue: fromPaise(inventoryValuePaise),
              outputGst: fromPaise(outputGstPaise),
              inputGst: fromPaise(inputGstPaise),
              netGstPayable: fromPaise(Math.max(0, outputGstPaise - inputGstPaise)),
              expiringLicensesCount,
              totalProducts: products.length,
            }
          : {
              totalSales: 0,
              totalPurchases: 0,
              totalExpenses: 0,
              grossProfit: 0,
              netProfit: 0,
              cashFlowBalance: 0,
              receivables: 0,
              payables: 0,
              inventoryValue: 0,
              outputGst: 0,
              inputGst: 0,
              netGstPayable: 0,
              expiringLicensesCount,
              totalProducts: products.length,
            },
        deliveryStats: {
          pendingDeliveries,
          assignedToMeDeliveries,
        },
        connectedStats: {
          incomingPendingCount: sharedIncomingPending,
        },
        professionalStats: {
          clientsCount,
          complianceOpenCount: complianceOpen,
          activeCasesCount: activeCases,
        },
        lowStockProducts: perms.has('inventory:read') ? lowStockProducts : [],
        expiringBatches: perms.has('inventory:read') ? expiringBatches : [],
        branchPerformance: canSeeFinance ? branchPerformance : [],
        segmentStockDistribution: perms.has('inventory:read')
          ? Object.entries(segmentRevenue).map(([segment, value]) => ({
              segment,
              value: Math.round(value),
            }))
          : [],
        recentTransactions: canSeeFinance ? recentTransactions : [],
        notifications,
      });
    } catch (err) {
      next(err);
    }
  }
);
