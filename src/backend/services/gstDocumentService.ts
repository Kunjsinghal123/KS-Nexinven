import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import {
  Company,
  EInvoiceRecord,
  EWayBillRecord,
  GSTAuditIssue,
  GSTAuditReport,
  GSTReconciliation,
  GSTReconciliationItem,
  ITCRecord,
} from '../models';
import { dec128ToNumber } from '../utils/decimal';
import { buildSpreadsheetBuffer } from './documentService';

export async function exportItcReportBuffer(params: {
  companyId: string;
  period?: string;
  format: 'xlsx' | 'csv';
}): Promise<{ buffer: Buffer; filename: string }> {
  const filter: Record<string, unknown> = { companyId: params.companyId };
  if (params.period && params.period !== 'ALL') filter.period = params.period;
  const records = await ITCRecord.find(filter).sort({ invoiceDate: -1 }).lean();

  const rows = records.map((r) => ({
    BillNumber: r.billNumber,
    SupplierBillNo: r.supplierBillNo,
    SupplierName: r.supplierName,
    SupplierGSTIN: r.supplierGstin,
    InvoiceDate: new Date(r.invoiceDate).toISOString().slice(0, 10),
    Period: r.period,
    TaxableValue: dec128ToNumber(r.taxableValue),
    CGST: dec128ToNumber(r.cgst),
    SGST: dec128ToNumber(r.sgst),
    IGST: dec128ToNumber(r.igst),
    TotalITC: dec128ToNumber(r.totalItc),
    SystemSuggestedStatus: r.systemSuggestedStatus,
    EligibilityStatus: r.eligibilityStatus,
    ReversedAmount: dec128ToNumber(r.reversedAmount),
    ReavailedAmount: dec128ToNumber(r.reavailedAmount),
    RuleFlags: (r.ruleFlags || []).join('; '),
    Reason: r.eligibilityReason,
  }));

  const buffer = await buildSpreadsheetBuffer(rows, 'ITC_Register', params.format);
  return {
    buffer,
    filename: `nexinven-itc-report-${params.period || 'all'}.${params.format}`,
  };
}

export async function exportGstr2bReconciliationBuffer(params: {
  companyId: string;
  reconciliationId?: string;
  format: 'xlsx' | 'csv';
}): Promise<{ buffer: Buffer; filename: string }> {
  const recon = params.reconciliationId
    ? await GSTReconciliation.findOne({ _id: params.reconciliationId, companyId: params.companyId }).lean()
    : await GSTReconciliation.findOne({ companyId: params.companyId }).sort({ createdAt: -1 }).lean();
  if (!recon) throw new Error('No GSTR-2B reconciliation found to export');

  const items = await GSTReconciliationItem.find({
    companyId: params.companyId,
    reconciliationId: recon._id,
  }).lean();

  const rows = items.map((it) => ({
    MatchCategory: it.matchCategory,
    ReviewStatus_Internal: it.reviewStatus,
    SupplierName: it.supplierName,
    BookGSTIN: it.supplierGstinBook,
    GSTR2B_GSTIN: it.supplierGstin2b,
    BookInvoiceNo: it.invoiceNoBook,
    GSTR2B_InvoiceNo: it.invoiceNo2b,
    TaxableBook: dec128ToNumber(it.taxableBook),
    Taxable2B: dec128ToNumber(it.taxable2b),
    CGST_Book: dec128ToNumber(it.cgstBook),
    CGST_2B: dec128ToNumber(it.cgst2b),
    SGST_Book: dec128ToNumber(it.sgstBook),
    SGST_2B: dec128ToNumber(it.sgst2b),
    IGST_Book: dec128ToNumber(it.igstBook),
    IGST_2B: dec128ToNumber(it.igst2b),
    MismatchReasons: (it.mismatchReasons || []).join('; '),
    ReviewNote: it.reviewNote || '',
  }));

  const buffer = await buildSpreadsheetBuffer(rows, 'GSTR2B_Reconciliation', params.format);
  return {
    buffer,
    filename: `nexinven-gstr2b-recon-${recon.period}.${params.format}`,
  };
}

export async function exportEInvoiceDocument(params: {
  companyId: string;
  recordId: string;
  format: 'pdf' | 'json';
}): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
  const [company, record] = await Promise.all([
    Company.findById(params.companyId).lean(),
    EInvoiceRecord.findOne({ _id: params.recordId, companyId: params.companyId }).lean(),
  ]);
  if (!company || !record) throw new Error('E-Invoice record not found');

  if (params.format === 'json') {
    const payload = {
      status: record.status,
      irn: record.irn || null,
      ackNumber: record.ackNumber || null,
      ackDate: record.ackDate || null,
      signedQrCode: record.signedQrCode || null,
      irpPayload: record.irpPayload,
    };
    return {
      buffer: Buffer.from(JSON.stringify(payload, null, 2), 'utf8'),
      filename: `einvoice-${record.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '-')}.json`,
      contentType: 'application/json; charset=utf-8',
    };
  }

  let qrBuffer: Buffer | null = null;
  if (record.signedQrCode) {
    qrBuffer = await QRCode.toBuffer(record.signedQrCode, { width: 120, margin: 1 });
  }

  const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(16).font('Helvetica-Bold').text(`${company.name} — E-Invoice Summary`);
    doc.fontSize(9).font('Helvetica').text(`Supplier GSTIN: ${company.gstin || 'N/A'} | State: ${company.stateName} (${company.stateCode})`);
    doc.moveDown(0.5);

    if (!record.irn) {
      doc.fontSize(10).font('Helvetica-Bold').fillColor('#B45309')
        .text('PREPARATION DRAFT — NO OFFICIAL IRN REGISTERED ON NIC IRP YET');
      doc.fillColor('#000000');
    } else {
      doc.fontSize(9).font('Helvetica-Bold').text(`IRN: ${record.irn}`);
      doc.font('Helvetica').text(`Ack No: ${record.ackNumber || '-'} | Ack Date: ${record.ackDate ? new Date(record.ackDate).toLocaleString('en-IN') : '-'}`);
    }

    if (qrBuffer) {
      doc.image(qrBuffer, 430, 40, { width: 110 });
    }

    doc.moveDown(1);
    doc.fontSize(10).font('Helvetica-Bold').text(`Invoice: ${record.invoiceNumber} (${record.documentType})`);
    doc.fontSize(9).font('Helvetica').text(`Date: ${new Date(record.invoiceDate).toLocaleDateString('en-IN')}`);
    doc.text(`Buyer: ${record.customerName} | GSTIN: ${record.customerGstin || 'URP (B2C)'}`);
    doc.text(`Status: ${record.status} | Eligibility: ${record.eligibilityStatus}`);
    doc.moveDown(0.75);

    doc.font('Helvetica-Bold').text(`Taxable Value: INR ${dec128ToNumber(record.taxableValue).toFixed(2)}`);
    doc.text(`Total GST: INR ${dec128ToNumber(record.taxTotal).toFixed(2)}`);
    doc.text(`Grand Total: INR ${dec128ToNumber(record.grandTotal).toFixed(2)}`);
    doc.moveDown(1);

    const items = Array.isArray((record.irpPayload as any)?.ItemList) ? (record.irpPayload as any).ItemList : [];
    if (items.length > 0) {
      doc.fontSize(9).font('Helvetica-Bold').text('Line Items (NIC v1.1 Payload):');
      doc.moveDown(0.3);
      doc.font('Helvetica');
      items.forEach((it: any, idx: number) => {
        doc.text(`${idx + 1}. ${it.PrdDesc} | HSN ${it.HsnCd || '-'} | Qty ${it.Qty} ${it.Unit} | Taxable ${it.AssAmt} | GST ${it.GstRt}% | Total ${it.TotItemVal}`);
      });
    }

    doc.end();
  });

  return {
    buffer: pdfBuffer,
    filename: `einvoice-${record.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '-')}.pdf`,
    contentType: 'application/pdf',
  };
}

export async function exportEWayBillDocument(params: {
  companyId: string;
  recordId: string;
  format: 'pdf' | 'json';
}): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
  const [company, record] = await Promise.all([
    Company.findById(params.companyId).lean(),
    EWayBillRecord.findOne({ _id: params.recordId, companyId: params.companyId }).lean(),
  ]);
  if (!company || !record) throw new Error('E-Way Bill record not found');

  if (params.format === 'json') {
    return {
      buffer: Buffer.from(
        JSON.stringify(
          {
            status: record.status,
            ewbNumber: record.ewbNumber || null,
            ewbDate: record.ewbDate || null,
            validUpto: record.validUpto || null,
            nicPayload: record.payload,
          },
          null,
          2
        ),
        'utf8'
      ),
      filename: `ewaybill-${record.documentNumber.replace(/[^a-zA-Z0-9_-]/g, '-')}.json`,
      contentType: 'application/json; charset=utf-8',
    };
  }

  const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(16).font('Helvetica-Bold').text(`${company.name} — E-Way Bill Document`);
    doc.fontSize(9).font('Helvetica').text(`GSTIN: ${company.gstin || 'N/A'}`);
    doc.moveDown(0.5);

    if (!record.ewbNumber) {
      doc.fontSize(10).font('Helvetica-Bold').fillColor('#B45309')
        .text('PREPARED DRAFT — NOT GENERATED ON OFFICIAL NIC E-WAY BILL PORTAL');
      doc.fillColor('#000000');
    } else {
      doc.fontSize(11).font('Helvetica-Bold').text(`Official EWB No: ${record.ewbNumber}`);
      doc.fontSize(9).font('Helvetica').text(
        `Generated: ${record.ewbDate ? new Date(record.ewbDate).toLocaleString('en-IN') : '-'} | Valid Upto: ${record.validUpto ? new Date(record.validUpto).toLocaleString('en-IN') : '-'}`
      );
    }

    doc.moveDown(0.75);
    doc.fontSize(10).font('Helvetica-Bold').text(`${record.transactionType} Document: ${record.documentNumber}`);
    doc.fontSize(9).font('Helvetica').text(`Party: ${record.partyName} (${record.partyGstin || 'URP'})`);
    doc.text(`Document Value: INR ${dec128ToNumber(record.documentValue).toFixed(2)} | Status: ${record.status}`);
    doc.moveDown(0.5);
    doc.text(`Transport Mode: ${record.transportMode} | Distance: ${record.distanceKm} KM`);
    doc.text(`Vehicle No: ${record.vehicleNumber || '-'} (${record.vehicleType}) | Transporter: ${record.transporterName || '-'} (${record.transporterId || '-'})`);
    doc.moveDown(0.5);
    doc.text(`Dispatch From: ${record.dispatchAddress} (PIN ${record.dispatchPincode}, State ${record.dispatchStateCode})`);
    doc.text(`Deliver To: ${record.deliveryAddress} (PIN ${record.deliveryPincode}, State ${record.deliveryStateCode})`);

    doc.end();
  });

  return {
    buffer: pdfBuffer,
    filename: `ewaybill-${record.documentNumber.replace(/[^a-zA-Z0-9_-]/g, '-')}.pdf`,
    contentType: 'application/pdf',
  };
}

export async function exportGstAuditReportBuffer(params: {
  companyId: string;
  reportId?: string;
  format: 'xlsx' | 'pdf';
}): Promise<{ buffer: Buffer; filename: string; contentType: string }> {
  const report = params.reportId
    ? await GSTAuditReport.findOne({ _id: params.reportId, companyId: params.companyId }).lean()
    : await GSTAuditReport.findOne({ companyId: params.companyId }).sort({ createdAt: -1 }).lean();
  if (!report) throw new Error('No GST audit report found to export');

  const issues = await GSTAuditIssue.find({ companyId: params.companyId, reportId: report._id })
    .sort({ severity: 1 })
    .lean();

  if (params.format === 'xlsx') {
    const rows = issues.map((i) => ({
      Period: i.period,
      Severity: i.severity,
      Category: i.category,
      EntityType: i.entityType,
      ReferenceNumber: i.referenceNumber,
      Title: i.title,
      Description: i.description,
      ExpectedValue: i.expectedValue,
      ActualValue: i.actualValue,
      Status: i.status,
      ResolutionNote: i.resolutionNote,
    }));
    const buffer = await buildSpreadsheetBuffer(rows, 'GST_Audit_Issues', 'xlsx');
    return {
      buffer,
      filename: `nexinven-gst-audit-${report.period}.xlsx`,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  const company = await Company.findById(params.companyId).lean();
  const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(16).font('Helvetica-Bold').text(`${company?.name || 'NEXINVEN'} — GST Pre-Filing Audit Summary`);
    doc.fontSize(9).font('Helvetica').text(`Period: ${report.period} | Scope: ${report.returnScope} | Checks Run: ${report.totalChecksRun}`);
    doc.text(`Critical: ${report.criticalCount} | Warnings: ${report.warningCount} | Info: ${report.infoCount} | Resolved: ${report.resolvedCount}`);
    doc.moveDown(0.75);

    doc.fontSize(11).font('Helvetica-Bold').text('Month-End Filing Checklist');
    doc.fontSize(9).font('Helvetica');
    (report.checklist || []).forEach((c: any) => {
      doc.text(`[${c.passed ? 'PASS' : 'FAIL'}] ${c.label} — ${c.details}`);
    });
    doc.moveDown(0.75);

    doc.fontSize(11).font('Helvetica-Bold').text(`Detected Issues (${issues.length})`);
    doc.fontSize(8.5).font('Helvetica');
    issues.slice(0, 60).forEach((i, idx) => {
      doc.text(`${idx + 1}. [${i.severity}] (${i.status}) ${i.title} | Ref: ${i.referenceNumber} — ${i.description}`);
    });

    doc.end();
  });

  return {
    buffer: pdfBuffer,
    filename: `nexinven-gst-audit-${report.period}.pdf`,
    contentType: 'application/pdf',
  };
}
