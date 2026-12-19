import mongoose from 'mongoose';
import QRCode from 'qrcode';
import {
  Branch,
  Company,
  Customer,
  EInvoiceRecord,
  EWayBillRecord,
  GSTActivityLog,
  Invoice,
  Notification,
  Purchase,
  PurchaseItem,
  Sale,
  SaleItem,
  Supplier,
} from '../models';
import { dec128ToNumber, paiseToDec128 } from '../utils/decimal';
import { fromPaise, toPaise } from '../../shared/decimal';
import { validateGstin, validateHsnSac, validateVehicleNumber } from '../../shared/gstValidation';
import { recordAuditLog } from './accountingService';

export function isIrpIntegrationConfigured(): boolean {
  return Boolean(
    process.env.IRP_GSP_API_URL?.trim() &&
      process.env.IRP_GSP_CLIENT_ID?.trim() &&
      process.env.IRP_GSP_CLIENT_SECRET?.trim()
  );
}

export function isEwayIntegrationConfigured(): boolean {
  return Boolean(
    process.env.EWAY_GSP_API_URL?.trim() &&
      process.env.EWAY_GSP_CLIENT_ID?.trim() &&
      process.env.EWAY_GSP_CLIENT_SECRET?.trim()
  );
}

function formatNicDate(date: Date | string): string {
  const d = new Date(date);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function validateHttpsEndpoint(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Integration endpoint must use HTTPS');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '169.254.169.254' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.')
  ) {
    throw new Error('Disallowed private/loopback integration endpoint host');
  }
  return parsed;
}

// ============================================================================
// MODULE C: E-INVOICE & IRN MANAGEMENT
// ============================================================================

export async function getEInvoiceWorkspace(companyId: string) {
  const [company, sales, records, logs] = await Promise.all([
    Company.findById(companyId).lean(),
    Sale.find({
      companyId,
      status: { $in: ['COMPLETED', 'PARTIAL_RETURN'] },
      documentType: { $in: ['TAX_INVOICE', 'POS_BILL', 'CREDIT_NOTE', 'DEBIT_NOTE'] },
    })
      .sort({ date: -1 })
      .limit(100)
      .lean(),
    EInvoiceRecord.find({ companyId }).sort({ createdAt: -1 }).limit(150).lean(),
    GSTActivityLog.find({ companyId, module: 'EINVOICE' }).sort({ createdAt: -1 }).limit(30).lean(),
  ]);

  const turnoverThresholdCr = Number(process.env.EINVOICE_TURNOVER_THRESHOLD_CR || 5);
  const companyTurnoverCr = Number(company?.annualTurnoverCr || 0);
  const eInvoiceMandatory = Boolean(company?.eInvoiceApplicable) || companyTurnoverCr >= turnoverThresholdCr;

  const existingSaleIds = new Set(records.map((r) => String(r.saleId)));
  const eligibleCandidates = sales
    .filter((s) => !existingSaleIds.has(String(s._id)))
    .map((s) => ({
      _id: String(s._id),
      invoiceNumber: s.invoiceNumber,
      documentType: s.documentType,
      customerName: s.customerName,
      customerGstin: s.customerGstin || '',
      date: s.date,
      grandTotal: dec128ToNumber(s.grandTotal),
      isB2B: Boolean(s.customerGstin && s.customerGstin.trim().length > 0),
    }));

  return {
    integrationStatus: {
      irpConfigured: isIrpIntegrationConfigured(),
      providerUrlConfigured: Boolean(process.env.IRP_GSP_API_URL?.trim()),
      turnoverThresholdCr,
      companyTurnoverCr,
      eInvoiceApplicable: eInvoiceMandatory,
      message: isIrpIntegrationConfigured()
        ? 'Authorized IRP/GSP endpoint configured on server.'
        : 'IRP/GSP credentials not configured in server environment. Preparation, validation, and genuine IRP JSON import are active; live IRP submission requires IRP_GSP_API_URL, IRP_GSP_CLIENT_ID, and IRP_GSP_CLIENT_SECRET.',
    },
    eligibleCandidates,
    records: records.map((r) => ({
      ...r,
      _id: String(r._id),
      saleId: String(r.saleId),
      taxableValue: dec128ToNumber(r.taxableValue),
      taxTotal: dec128ToNumber(r.taxTotal),
      grandTotal: dec128ToNumber(r.grandTotal),
    })),
    history: logs.map((l) => ({
      _id: String(l._id),
      action: l.action,
      referenceNumber: l.referenceNumber,
      summary: l.summary,
      userEmail: l.userEmail,
      createdAt: l.createdAt,
    })),
  };
}

export async function prepareEInvoice(params: {
  companyId: string;
  saleId: string;
  userId: string;
  userEmail: string;
}) {
  const [company, branch, sale, saleItems] = await Promise.all([
    Company.findById(params.companyId).lean(),
    Branch.findOne({ companyId: params.companyId, isDeleted: false }).lean(),
    Sale.findOne({ _id: params.saleId, companyId: params.companyId }).lean(),
    SaleItem.find({ saleId: params.saleId, companyId: params.companyId }).lean(),
  ]);

  if (!company || !sale) throw new Error('Company or Sales invoice not found');
  if (['QUOTATION', 'PROFORMA'].includes(sale.documentType)) {
    throw new Error('Quotations and Proforma invoices are not eligible for E-Invoicing.');
  }

  let customer = sale.customerId
    ? await Customer.findOne({ _id: sale.customerId, companyId: params.companyId }).lean()
    : null;

  const sellerGstin = (company.gstin || '').trim().toUpperCase();
  const buyerGstin = (sale.customerGstin || customer?.gstin || '').trim().toUpperCase();
  const validationErrors: string[] = [];

  const sellerCheck = validateGstin(sellerGstin);
  if (!sellerGstin || !sellerCheck.validFormat || !sellerCheck.validStateCode) {
    validationErrors.push(`Invalid Seller GSTIN (${sellerGstin || 'Empty'})`);
  }

  let eligibilityStatus: 'ELIGIBLE' | 'EXEMPT_B2C' | 'EXEMPT_BELOW_THRESHOLD' | 'INVALID_DATA' = 'ELIGIBLE';
  if (!buyerGstin) {
    eligibilityStatus = 'EXEMPT_B2C';
    validationErrors.push('B2C invoice without Buyer GSTIN — E-Invoice IRN is not applicable for B2C supplies.');
  } else {
    const buyerCheck = validateGstin(buyerGstin);
    if (!buyerCheck.validFormat || !buyerCheck.validStateCode) {
      eligibilityStatus = 'INVALID_DATA';
      validationErrors.push(`Invalid Buyer GSTIN (${buyerGstin})`);
    }
  }

  const turnoverThresholdCr = Number(process.env.EINVOICE_TURNOVER_THRESHOLD_CR || 5);
  const eInvoiceApplicable = Boolean(company.eInvoiceApplicable) || Number(company.annualTurnoverCr || 0) >= turnoverThresholdCr;
  if (eligibilityStatus === 'ELIGIBLE' && !eInvoiceApplicable) {
    eligibilityStatus = 'EXEMPT_BELOW_THRESHOLD';
  }

  for (const item of saleItems) {
    const hsnCheck = validateHsnSac(item.hsnCode || '');
    if (!hsnCheck.valid) {
      validationErrors.push(`Item "${item.productName}": ${hsnCheck.reason}`);
      if (eligibilityStatus === 'ELIGIBLE') eligibilityStatus = 'INVALID_DATA';
    }
  }

  const taxableTotal = dec128ToNumber(sale.taxableTotal);
  const cgstTotal = dec128ToNumber(sale.cgstTotal);
  const sgstTotal = dec128ToNumber(sale.sgstTotal);
  const igstTotal = dec128ToNumber(sale.igstTotal);
  const grandTotal = dec128ToNumber(sale.grandTotal);
  const taxTotal = Number((cgstTotal + sgstTotal + igstTotal).toFixed(2));

  // NIC/IRP v1.03 standard payload
  const irpPayload = {
    Version: '1.1',
    TranDtls: {
      TaxSch: 'GST',
      SupTyp: buyerGstin ? 'B2B' : 'B2C',
      RegRev: 'N',
      IgstOnIntra: 'N',
    },
    DocDtls: {
      Typ: sale.documentType === 'CREDIT_NOTE' ? 'CRN' : sale.documentType === 'DEBIT_NOTE' ? 'DBN' : 'INV',
      No: sale.invoiceNumber,
      Dt: formatNicDate(sale.date),
    },
    SellerDtls: {
      Gstin: sellerGstin,
      LglNm: company.legalName || company.name,
      TrdNm: company.name,
      Addr1: company.address || branch?.address || 'Store Address',
      Loc: company.stateName || 'Mumbai',
      Pin: 400001,
      Stcd: company.stateCode || '27',
    },
    BuyerDtls: {
      Gstin: buyerGstin || 'URP',
      LglNm: sale.customerName,
      Pos: buyerGstin ? buyerGstin.slice(0, 2) : company.stateCode || '27',
      Addr1: customer?.address || 'Customer Address',
      Loc: company.stateName || 'Local',
      Pin: 400001,
      Stcd: customer?.stateCode || (buyerGstin ? buyerGstin.slice(0, 2) : company.stateCode || '27'),
    },
    ItemList: saleItems.map((it, idx) => ({
      SlNo: String(idx + 1),
      PrdDesc: it.productName,
      IsServc: 'N',
      HsnCd: it.hsnCode || '',
      Qty: it.qty,
      Unit: it.unit || 'PCS',
      UnitPrice: dec128ToNumber(it.unitPrice),
      TotAmt: Number((dec128ToNumber(it.unitPrice) * it.qty).toFixed(2)),
      Discount: dec128ToNumber(it.discount),
      AssAmt: dec128ToNumber(it.taxableValue),
      GstRt: it.gstRate,
      IgstAmt: dec128ToNumber(it.igst),
      CgstAmt: dec128ToNumber(it.cgst),
      SgstAmt: dec128ToNumber(it.sgst),
      TotItemVal: dec128ToNumber(it.lineTotal),
    })),
    ValDtls: {
      AssVal: taxableTotal,
      CgstVal: cgstTotal,
      SgstVal: sgstTotal,
      IgstVal: igstTotal,
      Discount: dec128ToNumber(sale.discountTotal),
      TotInvVal: grandTotal,
    },
  };

  const existing = await EInvoiceRecord.findOne({ companyId: params.companyId, saleId: sale._id });
  if (existing && existing.status === 'GENERATED') {
    throw new Error(`E-Invoice already generated for ${sale.invoiceNumber} (IRN: ${existing.irn}).`);
  }

  const record = await EInvoiceRecord.findOneAndUpdate(
    { companyId: params.companyId, saleId: sale._id },
    {
      $set: {
        branchId: sale.branchId,
        invoiceNumber: sale.invoiceNumber,
        documentType: sale.documentType,
        customerName: sale.customerName,
        customerGstin: buyerGstin,
        invoiceDate: sale.date,
        taxableValue: sale.taxableTotal,
        taxTotal: paiseToDec128(toPaise(taxTotal)),
        grandTotal: sale.grandTotal,
        eligibilityStatus,
        validationErrors,
        status: 'PREPARED',
        source: 'PREPARED_IN_APP',
        irpPayload,
        errorMessage: '',
        createdBy: params.userId,
      },
      $push: {
        history: {
          status: 'PREPARED',
          note:
            validationErrors.length > 0
              ? `Prepared with validation warnings: ${validationErrors.join('; ')}`
              : 'E-Invoice JSON payload prepared and validated (not yet submitted to IRP)',
          actorEmail: params.userEmail,
          timestamp: new Date(),
        },
      },
    },
    { upsert: true, returnDocument: 'after' }
  );

  await GSTActivityLog.create({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    module: 'EINVOICE',
    action: 'EINVOICE_PREPARED',
    entityType: 'EInvoiceRecord',
    entityId: String(record._id),
    referenceNumber: sale.invoiceNumber,
    summary: `Prepared E-Invoice payload for ${sale.invoiceNumber} (${eligibilityStatus})`,
  });

  return record;
}

export async function submitEInvoiceToIrp(params: {
  companyId: string;
  recordId: string;
  userId: string;
  userEmail: string;
}) {
  const record = await EInvoiceRecord.findOne({ _id: params.recordId, companyId: params.companyId });
  if (!record) throw new Error('E-Invoice record not found');
  if (record.status === 'GENERATED') throw new Error('IRN is already generated for this invoice.');
  if (record.status === 'CANCELLED') throw new Error('Cancelled E-Invoice cannot be submitted.');
  if (record.validationErrors.length > 0 || record.eligibilityStatus === 'EXEMPT_B2C' || record.eligibilityStatus === 'INVALID_DATA') {
    throw new Error(`Cannot submit E-Invoice: ${record.validationErrors.join('; ') || record.eligibilityStatus}`);
  }

  if (!isIrpIntegrationConfigured()) {
    record.status = 'FAILED';
    record.errorMessage =
      'Authorized IRP/GSP API credentials are not configured (IRP_GSP_API_URL / IRP_GSP_CLIENT_ID / IRP_GSP_CLIENT_SECRET). Cannot simulate or fabricate IRN.';
    record.history.push({
      status: 'FAILED',
      note: record.errorMessage,
      actorEmail: params.userEmail,
      timestamp: new Date(),
    });
    await record.save();

    const err = new Error(record.errorMessage);
    (err as { status?: number }).status = 422;
    throw err;
  }

  const endpoint = validateHttpsEndpoint(process.env.IRP_GSP_API_URL!);
  record.status = 'SUBMITTED';
  record.history.push({
    status: 'SUBMITTED',
    note: `Submitted payload to configured IRP/GSP endpoint (${endpoint.hostname})`,
    actorEmail: params.userEmail,
    timestamp: new Date(),
  });
  await record.save();

  const res = await fetch(endpoint.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'client_id': process.env.IRP_GSP_CLIENT_ID!,
      'client_secret': process.env.IRP_GSP_CLIENT_SECRET!,
    },
    body: JSON.stringify(record.irpPayload),
  });

  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || !body.Irn) {
    record.status = 'FAILED';
    record.irpResponse = body;
    record.errorMessage = body.ErrorMessage || body.message || `IRP rejected submission (HTTP ${res.status})`;
    record.history.push({
      status: 'FAILED',
      note: record.errorMessage,
      actorEmail: params.userEmail,
      timestamp: new Date(),
    });
    await record.save();
    throw new Error(record.errorMessage);
  }

  record.status = 'GENERATED';
  record.source = 'IRP_API';
  record.irn = String(body.Irn);
  record.ackNumber = String(body.AckNo || '');
  record.ackDate = body.AckDt ? new Date(body.AckDt) : new Date();
  record.signedInvoice = String(body.SignedInvoice || '');
  record.signedQrCode = String(body.SignedQRCode || '');
  record.irpResponse = body;
  record.errorMessage = '';
  record.history.push({
    status: 'GENERATED',
    note: `IRN generated by IRP: ${record.irn}`,
    actorEmail: params.userEmail,
    timestamp: new Date(),
  });
  await record.save();

  await Invoice.updateOne(
    { companyId: params.companyId, saleId: record.saleId },
    { $set: { irn: record.irn } }
  );

  await GSTActivityLog.create({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    module: 'EINVOICE',
    action: 'EINVOICE_IRP_GENERATED',
    entityType: 'EInvoiceRecord',
    entityId: String(record._id),
    referenceNumber: record.invoiceNumber,
    summary: `IRP generated IRN ${record.irn} for ${record.invoiceNumber}`,
  });

  return record;
}

export async function importEInvoiceJsonRecord(params: {
  companyId: string;
  saleId?: string;
  jsonContent: string;
  userId: string;
  userEmail: string;
}) {
  const parsed = JSON.parse(params.jsonContent) as Record<string, any>;
  const root = parsed?.data ?? parsed;

  const irn = String(root?.Irn ?? root?.irn ?? '').trim();
  const ackNumber = String(root?.AckNo ?? root?.ackNumber ?? '').trim();
  const ackDateRaw = root?.AckDt ?? root?.ackDate;
  const signedInvoice = String(root?.SignedInvoice ?? root?.signedInvoice ?? '');
  const signedQrCode = String(root?.SignedQRCode ?? root?.signedQrCode ?? '');
  const docNo = String(root?.DocDtls?.No ?? root?.invoiceNumber ?? '').trim();

  if (!irn || irn.length < 16) {
    throw new Error('Imported E-Invoice JSON must contain a valid official IRN string.');
  }

  // Prevent duplicate IRN in company
  const duplicateIrn = await EInvoiceRecord.findOne({ companyId: params.companyId, irn }).lean();
  if (duplicateIrn) {
    throw new Error(`Duplicate IRN: ${irn} is already recorded against invoice ${duplicateIrn.invoiceNumber}.`);
  }

  let sale = null;
  if (params.saleId) {
    sale = await Sale.findOne({ _id: params.saleId, companyId: params.companyId }).lean();
  } else if (docNo) {
    sale = await Sale.findOne({ companyId: params.companyId, invoiceNumber: docNo }).lean();
  }
  if (!sale) {
    throw new Error(`No matching sales invoice found${docNo ? ` for "${docNo}"` : ''}. Select the target invoice first.`);
  }

  const taxTotalPaise =
    toPaise(dec128ToNumber(sale.cgstTotal)) +
    toPaise(dec128ToNumber(sale.sgstTotal)) +
    toPaise(dec128ToNumber(sale.igstTotal));

  const record = await EInvoiceRecord.findOneAndUpdate(
    { companyId: params.companyId, saleId: sale._id },
    {
      $set: {
        branchId: sale.branchId,
        invoiceNumber: sale.invoiceNumber,
        documentType: sale.documentType,
        customerName: sale.customerName,
        customerGstin: sale.customerGstin || '',
        invoiceDate: sale.date,
        taxableValue: sale.taxableTotal,
        taxTotal: paiseToDec128(taxTotalPaise),
        grandTotal: sale.grandTotal,
        eligibilityStatus: sale.customerGstin ? 'ELIGIBLE' : 'EXEMPT_B2C',
        validationErrors: [],
        status: 'GENERATED',
        source: 'JSON_IMPORT',
        irn,
        ackNumber,
        ackDate: ackDateRaw ? new Date(ackDateRaw) : new Date(),
        signedInvoice,
        signedQrCode,
        irpResponse: root,
        errorMessage: '',
      },
      $push: {
        history: {
          status: 'GENERATED',
          note: `Imported official E-Invoice JSON (IRN ${irn}, Ack ${ackNumber || 'N/A'})`,
          actorEmail: params.userEmail,
          timestamp: new Date(),
        },
      },
    },
    { upsert: true, returnDocument: 'after' }
  );

  await Invoice.updateOne(
    { companyId: params.companyId, saleId: sale._id },
    { $set: { irn } }
  );

  await GSTActivityLog.create({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    module: 'EINVOICE',
    action: 'EINVOICE_JSON_IMPORTED',
    entityType: 'EInvoiceRecord',
    entityId: String(record._id),
    referenceNumber: sale.invoiceNumber,
    summary: `Imported E-Invoice IRN ${irn} for ${sale.invoiceNumber}`,
  });

  await recordAuditLog({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    action: 'EINVOICE_JSON_IMPORT',
    module: 'GST_COMPLIANCE',
    entityType: 'EInvoiceRecord',
    entityId: String(record._id),
    summary: `Imported E-Invoice JSON with IRN ${irn}`,
  });

  return record;
}

export async function cancelEInvoiceRecord(params: {
  companyId: string;
  recordId: string;
  reason: string;
  userId: string;
  userEmail: string;
}) {
  const record = await EInvoiceRecord.findOne({ _id: params.recordId, companyId: params.companyId });
  if (!record) throw new Error('E-Invoice record not found');
  if (record.status === 'CANCELLED') throw new Error('E-Invoice is already cancelled.');

  record.status = 'CANCELLED';
  record.cancelReason = params.reason;
  record.cancelledAt = new Date();
  record.history.push({
    status: 'CANCELLED',
    note: `Cancelled: ${params.reason}${record.irn && !isIrpIntegrationConfigured() ? ' (Recorded locally; ensure IRN cancellation on NIC portal within 24h)' : ''}`,
    actorEmail: params.userEmail,
    timestamp: new Date(),
  });
  await record.save();

  await GSTActivityLog.create({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    module: 'EINVOICE',
    action: 'EINVOICE_CANCELLED',
    entityType: 'EInvoiceRecord',
    entityId: String(record._id),
    referenceNumber: record.invoiceNumber,
    summary: `Cancelled E-Invoice ${record.invoiceNumber}: ${params.reason}`,
  });

  return record;
}

export async function getEInvoiceQrImageDataUrl(payload: string): Promise<string | null> {
  if (!payload || !payload.trim()) return null;
  return QRCode.toDataURL(payload, { width: 220, margin: 1 });
}

// ============================================================================
// MODULE D: E-WAY BILL MANAGEMENT
// ============================================================================

export async function getEWayBillWorkspace(companyId: string) {
  const now = new Date();
  // Auto-mark expired active E-Way Bills
  await EWayBillRecord.updateMany(
    {
      companyId,
      status: 'GENERATED',
      validUpto: { $ne: null, $lt: now },
    },
    { $set: { status: 'EXPIRED' } }
  );

  const [sales, purchases, records, logs] = await Promise.all([
    Sale.find({ companyId, status: { $in: ['COMPLETED', 'PARTIAL_RETURN'] } })
      .sort({ date: -1 })
      .limit(60)
      .lean(),
    Purchase.find({ companyId, returnStatus: { $ne: 'RETURNED' } })
      .sort({ date: -1 })
      .limit(60)
      .lean(),
    EWayBillRecord.find({ companyId }).sort({ createdAt: -1 }).limit(150).lean(),
    GSTActivityLog.find({ companyId, module: 'EWAYBILL' }).sort({ createdAt: -1 }).limit(30).lean(),
  ]);

  const in24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const expiringAlerts = records
    .filter((r) => r.status === 'GENERATED' && r.validUpto && new Date(r.validUpto) <= in24Hours)
    .map((r) => ({
      _id: String(r._id),
      ewbNumber: r.ewbNumber,
      documentNumber: r.documentNumber,
      partyName: r.partyName,
      validUpto: r.validUpto,
      hoursRemaining: Math.max(0, Math.round((new Date(r.validUpto!).getTime() - now.getTime()) / (1000 * 60 * 60))),
    }));

  // Ensure expiry notification exists if expiring within 24h
  for (const alert of expiringAlerts) {
    const exists = await Notification.exists({
      companyId,
      type: 'GST',
      title: `E-Way Bill Expiring: ${alert.ewbNumber || alert.documentNumber}`,
      isRead: false,
    });
    if (!exists) {
      await Notification.create({
        companyId,
        type: 'GST',
        severity: 'WARNING',
        title: `E-Way Bill Expiring: ${alert.ewbNumber || alert.documentNumber}`,
        message: `E-Way Bill for ${alert.partyName} expires in ${alert.hoursRemaining}h.`,
        linkModule: 'gst_tally',
      });
    }
  }

  return {
    integrationStatus: {
      ewayConfigured: isEwayIntegrationConfigured(),
      thresholdInr: Number(process.env.EWAY_DEFAULT_THRESHOLD_INR || 50000),
      message: isEwayIntegrationConfigured()
        ? 'Authorized E-Way Bill GSP endpoint configured.'
        : 'NIC E-Way Bill GSP credentials not configured (EWAY_GSP_API_URL). Preparation, payload validation, and portal EWB number tracking are active without fake generation.',
    },
    transactions: {
      sales: sales.map((s) => ({
        _id: String(s._id),
        number: s.invoiceNumber,
        partyName: s.customerName,
        partyGstin: s.customerGstin || '',
        amount: dec128ToNumber(s.grandTotal),
        date: s.date,
      })),
      purchases: purchases.map((p) => ({
        _id: String(p._id),
        number: p.supplierBillNo || p.billNumber,
        partyName: p.supplierName,
        partyGstin: p.supplierGstin || '',
        amount: dec128ToNumber(p.grandTotal),
        date: p.date,
      })),
    },
    expiringAlerts,
    records: records.map((r) => ({
      ...r,
      _id: String(r._id),
      saleId: r.saleId ? String(r.saleId) : null,
      purchaseId: r.purchaseId ? String(r.purchaseId) : null,
      documentValue: dec128ToNumber(r.documentValue),
    })),
    history: logs.map((l) => ({
      _id: String(l._id),
      action: l.action,
      referenceNumber: l.referenceNumber,
      summary: l.summary,
      userEmail: l.userEmail,
      createdAt: l.createdAt,
    })),
  };
}

export async function prepareEWayBill(params: {
  companyId: string;
  transactionType: 'SALE' | 'PURCHASE';
  transactionId: string;
  transporterName?: string;
  transporterId?: string;
  transportMode: 'ROAD' | 'RAIL' | 'AIR' | 'SHIP';
  vehicleNumber?: string;
  vehicleType?: 'REGULAR' | 'ODC';
  transDocNo?: string;
  transDocDate?: string;
  dispatchAddress: string;
  dispatchPincode: string;
  dispatchStateCode: string;
  deliveryAddress: string;
  deliveryPincode: string;
  deliveryStateCode: string;
  distanceKm: number;
  userId: string;
  userEmail: string;
}) {
  const company = await Company.findById(params.companyId).lean();
  if (!company) throw new Error('Company not found');

  if (!/^\d{6}$/.test(params.dispatchPincode) || !/^\d{6}$/.test(params.deliveryPincode)) {
    throw new Error('Dispatch and delivery pincodes must be valid 6-digit Indian PIN codes.');
  }
  if (params.distanceKm <= 0) {
    throw new Error('Approximate transport distance (in KM) must be greater than zero.');
  }
  if (params.transportMode === 'ROAD' && params.vehicleNumber && !validateVehicleNumber(params.vehicleNumber)) {
    throw new Error(`Invalid Indian vehicle number format: "${params.vehicleNumber}" (e.g. MH01AB1234).`);
  }
  if (params.transportMode === 'ROAD' && !params.vehicleNumber && !params.transporterId) {
    throw new Error('Either Vehicle Number or Transporter ID is required for Road transport.');
  }

  let docNumber = '';
  let docDate = new Date();
  let partyName = '';
  let partyGstin = '';
  let docValue = 0;
  let taxableValue = 0;
  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  let itemList: Array<Record<string, unknown>> = [];
  let branchId = '';
  let saleId: string | null = null;
  let purchaseId: string | null = null;

  if (params.transactionType === 'SALE') {
    const sale = await Sale.findOne({ _id: params.transactionId, companyId: params.companyId }).lean();
    if (!sale) throw new Error('Sales transaction not found');
    const items = await SaleItem.find({ saleId: sale._id }).lean();
    docNumber = sale.invoiceNumber;
    docDate = sale.date;
    partyName = sale.customerName;
    partyGstin = sale.customerGstin || '';
    docValue = dec128ToNumber(sale.grandTotal);
    taxableValue = dec128ToNumber(sale.taxableTotal);
    cgst = dec128ToNumber(sale.cgstTotal);
    sgst = dec128ToNumber(sale.sgstTotal);
    igst = dec128ToNumber(sale.igstTotal);
    branchId = String(sale.branchId);
    saleId = String(sale._id);
    itemList = items.map((it) => ({
      productName: it.productName,
      hsnCode: it.hsnCode || '',
      quantity: it.qty,
      qtyUnit: it.unit || 'PCS',
      taxableAmount: dec128ToNumber(it.taxableValue),
      cgstRate: it.gstRate / 2,
      sgstRate: it.gstRate / 2,
      igstRate: it.gstRate,
    }));
  } else {
    const purchase = await Purchase.findOne({ _id: params.transactionId, companyId: params.companyId }).lean();
    if (!purchase) throw new Error('Purchase transaction not found');
    const items = await PurchaseItem.find({ purchaseId: purchase._id }).lean();
    docNumber = purchase.supplierBillNo || purchase.billNumber;
    docDate = purchase.date;
    partyName = purchase.supplierName;
    partyGstin = purchase.supplierGstin || '';
    docValue = dec128ToNumber(purchase.grandTotal);
    taxableValue = dec128ToNumber(purchase.taxableTotal);
    cgst = dec128ToNumber(purchase.cgstTotal);
    sgst = dec128ToNumber(purchase.sgstTotal);
    igst = dec128ToNumber(purchase.igstTotal);
    branchId = String(purchase.branchId);
    purchaseId = String(purchase._id);
    itemList = items.map((it) => ({
      productName: it.productName,
      hsnCode: it.hsnCode || '',
      quantity: it.qty,
      qtyUnit: it.unit || 'PCS',
      taxableAmount: dec128ToNumber(it.taxableValue),
      cgstRate: it.gstRate / 2,
      sgstRate: it.gstRate / 2,
      igstRate: it.gstRate,
    }));
  }

  const nicPayload = {
    supplyType: params.transactionType === 'SALE' ? 'O' : 'I',
    subSupplyType: '1',
    docType: 'INV',
    docNo: docNumber,
    docDate: formatNicDate(docDate),
    fromGstin: params.transactionType === 'SALE' ? company.gstin || 'URP' : partyGstin || 'URP',
    fromTrdName: params.transactionType === 'SALE' ? company.name : partyName,
    fromAddr1: params.dispatchAddress,
    fromPincode: Number(params.dispatchPincode),
    fromStateCode: Number(params.dispatchStateCode),
    toGstin: params.transactionType === 'SALE' ? partyGstin || 'URP' : company.gstin || 'URP',
    toTrdName: params.transactionType === 'SALE' ? partyName : company.name,
    toAddr1: params.deliveryAddress,
    toPincode: Number(params.deliveryPincode),
    toStateCode: Number(params.deliveryStateCode),
    transactionType: 1,
    totalValue: taxableValue,
    cgstValue: cgst,
    sgstValue: sgst,
    igstValue: igst,
    totInvValue: docValue,
    transporterId: params.transporterId || '',
    transporterName: params.transporterName || '',
    transDocNo: params.transDocNo || '',
    transDocDate: params.transDocDate ? formatNicDate(params.transDocDate) : '',
    transMode: params.transportMode === 'ROAD' ? '1' : params.transportMode === 'RAIL' ? '2' : params.transportMode === 'AIR' ? '3' : '4',
    transDistance: String(params.distanceKm),
    vehicleNo: (params.vehicleNumber || '').toUpperCase().replace(/\s+/g, ''),
    vehicleType: params.vehicleType === 'ODC' ? 'O' : 'R',
    itemList,
  };

  const record = await EWayBillRecord.create({
    companyId: params.companyId,
    branchId,
    transactionType: params.transactionType,
    saleId,
    purchaseId,
    documentNumber: docNumber,
    documentDate: docDate,
    partyName,
    partyGstin,
    documentValue: paiseToDec128(toPaise(docValue)),
    transporterName: params.transporterName || '',
    transporterId: (params.transporterId || '').toUpperCase(),
    transportMode: params.transportMode,
    vehicleNumber: (params.vehicleNumber || '').toUpperCase().replace(/\s+/g, ''),
    vehicleType: params.vehicleType || 'REGULAR',
    transDocNo: params.transDocNo || '',
    transDocDate: params.transDocDate ? new Date(params.transDocDate) : null,
    dispatchAddress: params.dispatchAddress,
    dispatchPincode: params.dispatchPincode,
    dispatchStateCode: params.dispatchStateCode,
    deliveryAddress: params.deliveryAddress,
    deliveryPincode: params.deliveryPincode,
    deliveryStateCode: params.deliveryStateCode,
    distanceKm: params.distanceKm,
    status: 'PREPARED',
    payload: nicPayload,
    history: [
      {
        status: 'PREPARED',
        note: 'E-Way Bill payload prepared and validated locally (not yet submitted to NIC portal)',
        actorEmail: params.userEmail,
        timestamp: new Date(),
      },
    ],
    createdBy: params.userId,
  });

  await GSTActivityLog.create({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    module: 'EWAYBILL',
    action: 'EWAYBILL_PREPARED',
    entityType: 'EWayBillRecord',
    entityId: String(record._id),
    referenceNumber: docNumber,
    summary: `Prepared E-Way Bill payload for ${params.transactionType} ${docNumber} (${params.distanceKm} km, ${params.transportMode})`,
  });

  return record;
}

export async function submitOrRecordEWayBill(params: {
  companyId: string;
  recordId: string;
  mode: 'SUBMIT_API' | 'RECORD_PORTAL_EWB';
  ewbNumber?: string;
  ewbDate?: string;
  validUpto?: string;
  userId: string;
  userEmail: string;
}) {
  const record = await EWayBillRecord.findOne({ _id: params.recordId, companyId: params.companyId });
  if (!record) throw new Error('E-Way Bill record not found');
  if (record.status === 'CANCELLED') throw new Error('Cancelled E-Way Bill cannot be updated.');

  if (params.mode === 'RECORD_PORTAL_EWB') {
    const ewbNum = String(params.ewbNumber || '').trim();
    if (!/^\d{12}$/.test(ewbNum)) {
      throw new Error('Official NIC E-Way Bill Number must be a 12-digit number.');
    }
    const duplicate = await EWayBillRecord.findOne({
      companyId: params.companyId,
      ewbNumber: ewbNum,
      _id: { $ne: record._id },
    }).lean();
    if (duplicate) {
      throw new Error(`Duplicate E-Way Bill Number ${ewbNum} already exists.`);
    }
    const ewbDate = params.ewbDate ? new Date(params.ewbDate) : new Date();
    // Standard NIC Rule 138 validity: 1 day per 200 km (min 1 day) if validUpto not supplied
    const validityDays = Math.max(1, Math.ceil((record.distanceKm || 1) / 200));
    const validUpto = params.validUpto
      ? new Date(params.validUpto)
      : new Date(ewbDate.getTime() + validityDays * 24 * 60 * 60 * 1000);

    record.ewbNumber = ewbNum;
    record.ewbDate = ewbDate;
    record.validUpto = validUpto;
    record.status = validUpto < new Date() ? 'EXPIRED' : 'GENERATED';
    record.errorMessage = '';
    record.history.push({
      status: record.status,
      note: `Recorded official NIC E-Way Bill #${ewbNum} valid upto ${validUpto.toLocaleString('en-IN')}`,
      actorEmail: params.userEmail,
      timestamp: new Date(),
    });
    await record.save();

    await GSTActivityLog.create({
      companyId: params.companyId,
      userId: params.userId,
      userEmail: params.userEmail,
      module: 'EWAYBILL',
      action: 'EWAYBILL_RECORDED',
      entityType: 'EWayBillRecord',
      entityId: String(record._id),
      referenceNumber: ewbNum,
      summary: `Recorded official E-Way Bill ${ewbNum} for ${record.documentNumber}`,
    });
    return record;
  }

  // SUBMIT_API
  if (!isEwayIntegrationConfigured()) {
    record.status = 'FAILED';
    record.errorMessage =
      'Authorized E-Way Bill GSP credentials are not configured (EWAY_GSP_API_URL / EWAY_GSP_CLIENT_ID / EWAY_GSP_CLIENT_SECRET). Use portal EWB recording or configure GSP credentials.';
    record.history.push({
      status: 'FAILED',
      note: record.errorMessage,
      actorEmail: params.userEmail,
      timestamp: new Date(),
    });
    await record.save();
    const err = new Error(record.errorMessage);
    (err as { status?: number }).status = 422;
    throw err;
  }

  const endpoint = validateHttpsEndpoint(process.env.EWAY_GSP_API_URL!);
  record.status = 'SUBMITTED';
  await record.save();

  const res = await fetch(endpoint.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'client_id': process.env.EWAY_GSP_CLIENT_ID!,
      'client_secret': process.env.EWAY_GSP_CLIENT_SECRET!,
    },
    body: JSON.stringify(record.payload),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || !body.ewayBillNo) {
    record.status = 'FAILED';
    record.apiResponse = body;
    record.errorMessage = body.error || body.message || `E-Way Bill GSP error (HTTP ${res.status})`;
    record.history.push({
      status: 'FAILED',
      note: record.errorMessage,
      actorEmail: params.userEmail,
      timestamp: new Date(),
    });
    await record.save();
    throw new Error(record.errorMessage);
  }

  record.status = 'GENERATED';
  record.ewbNumber = String(body.ewayBillNo);
  record.ewbDate = body.ewayBillDate ? new Date(body.ewayBillDate) : new Date();
  record.validUpto = body.validUpto ? new Date(body.validUpto) : null;
  record.apiResponse = body;
  record.errorMessage = '';
  record.history.push({
    status: 'GENERATED',
    note: `Generated via GSP API: EWB #${record.ewbNumber}`,
    actorEmail: params.userEmail,
    timestamp: new Date(),
  });
  await record.save();

  await GSTActivityLog.create({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    module: 'EWAYBILL',
    action: 'EWAYBILL_GENERATED',
    entityType: 'EWayBillRecord',
    entityId: String(record._id),
    referenceNumber: record.ewbNumber,
    summary: `Generated E-Way Bill ${record.ewbNumber} via GSP API`,
  });

  return record;
}

export async function cancelEWayBillRecord(params: {
  companyId: string;
  recordId: string;
  reason: string;
  userId: string;
  userEmail: string;
}) {
  const record = await EWayBillRecord.findOne({ _id: params.recordId, companyId: params.companyId });
  if (!record) throw new Error('E-Way Bill record not found');
  if (record.status === 'CANCELLED') throw new Error('E-Way Bill is already cancelled.');

  record.status = 'CANCELLED';
  record.cancelReason = params.reason;
  record.cancelledAt = new Date();
  record.history.push({
    status: 'CANCELLED',
    note: `Cancelled: ${params.reason}`,
    actorEmail: params.userEmail,
    timestamp: new Date(),
  });
  await record.save();

  await GSTActivityLog.create({
    companyId: params.companyId,
    userId: params.userId,
    userEmail: params.userEmail,
    module: 'EWAYBILL',
    action: 'EWAYBILL_CANCELLED',
    entityType: 'EWayBillRecord',
    entityId: String(record._id),
    referenceNumber: record.ewbNumber || record.documentNumber,
    summary: `Cancelled E-Way Bill ${record.ewbNumber || record.documentNumber}: ${params.reason}`,
  });

  return record;
}
