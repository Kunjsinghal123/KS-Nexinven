import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import ExcelJS from 'exceljs';
import {
  Account,
  BackupRecord,
  Company,
  Contact,
  Customer,
  Expense,
  JournalEntry,
  License,
  Product,
  ProductVariant,
  Purchase,
  Sale,
  SaleItem,
  Supplier,
} from '../models';
import { dec128ToNumber } from '../utils/decimal';

export async function generateUpiQrDataUrl(params: {
  upiId: string;
  payeeName: string;
  amount: number;
  note: string;
}): Promise<string> {
  const payload = `upi://pay?pa=${encodeURIComponent(params.upiId)}&pn=${encodeURIComponent(params.payeeName)}&am=${params.amount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(params.note)}`;
  return QRCode.toDataURL(payload, { width: 220, margin: 1 });
}

export async function generateInvoicePdfBuffer(companyId: string, saleId: string): Promise<Buffer> {
  const [company, sale, items] = await Promise.all([
    Company.findById(companyId).lean(),
    Sale.findOne({ _id: saleId, companyId }).lean(),
    SaleItem.find({ saleId }).lean(),
  ]);
  if (!company || !sale) throw new Error('Invoice not found');

  const logoPath = path.resolve(process.cwd(), 'public/assets/aistudio/image_c5ff2639.png');
  const hasLogo = fs.existsSync(logoPath);

  const docTitleMap: Record<string, string> = {
    POS_BILL: 'TAX INVOICE (POS BILL)',
    TAX_INVOICE: 'TAX INVOICE',
    BILL_OF_SUPPLY: 'BILL OF SUPPLY',
    PROFORMA: 'PROFORMA INVOICE — NOT A TAX INVOICE',
    QUOTATION: 'QUOTATION / ESTIMATE',
    SALES_ORDER: 'SALES ORDER',
    DELIVERY_CHALLAN: 'DELIVERY CHALLAN',
    CREDIT_NOTE: 'CREDIT NOTE',
    DEBIT_NOTE: 'DEBIT NOTE',
  };
  const docTitle = docTitleMap[sale.documentType] || sale.documentType.replace(/_/g, ' ');

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    if (hasLogo) {
      try {
        doc.image(logoPath, 465, 30, { width: 85 });
      } catch {
        // Fallback gracefully if image cannot be embedded
      }
    }

    doc.fontSize(18).font('Helvetica-Bold').fillColor('#0F172A').text(company.name, 40, 38, { width: 400 });
    doc.fontSize(9).font('Helvetica').fillColor('#334155').text(
      `GSTIN: ${company.gstin || 'Unregistered / Optional'} | State: ${company.stateName} (${company.stateCode}) | Phone: ${company.phone || '-'}`,
      40,
      62
    );
    if (company.address) doc.text(company.address, 40, 75, { width: 410 });
    doc.moveDown(1.1);

    doc.moveTo(40, 108).lineTo(550, 108).strokeColor('#0D9488').lineWidth(1.5).stroke();
    doc.strokeColor('#CBD5E1').lineWidth(0.75);

    doc.fontSize(12).font('Helvetica-Bold').fillColor(sale.documentType === 'PROFORMA' ? '#B45309' : '#0F172A').text(
      `${docTitle}: ${sale.invoiceNumber}`,
      40,
      118
    );
    if (sale.documentType === 'PROFORMA') {
      doc.fontSize(8).font('Helvetica-Bold').fillColor('#B45309').text(
        'Disclaimer: This Proforma Invoice is an estimate/payment request and is NOT a valid Tax Invoice for GST Input Tax Credit.',
        40,
        134
      );
    }

    const metaY = sale.documentType === 'PROFORMA' ? 150 : 138;
    doc.fontSize(9).font('Helvetica').fillColor('#334155');
    doc.text(`Date: ${new Date(sale.date).toLocaleString('en-IN')}`, 40, metaY);
    doc.text(`Customer: ${sale.customerName}${sale.customerPhone ? ` (${sale.customerPhone})` : ''}`, 40, metaY + 13);
    if (sale.customerGstin) doc.text(`Customer GSTIN: ${sale.customerGstin}`, 40, metaY + 26);

    // Table Header
    const startY = metaY + (sale.customerGstin ? 48 : 36);
    doc.rect(40, startY - 4, 510, 18).fill('#F1F5F9');
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9);
    doc.text('#', 44, startY, { width: 22 });
    doc.text('Item / HSN', 68, startY, { width: 205 });
    doc.text('Qty', 280, startY, { width: 50, align: 'right' });
    doc.text('Rate', 335, startY, { width: 65, align: 'right' });
    doc.text('GST', 405, startY, { width: 55, align: 'right' });
    doc.text('Amount', 465, startY, { width: 82, align: 'right' });

    let y = startY + 22;
    doc.font('Helvetica').fontSize(9).fillColor('#1E293B');
    items.forEach((item, idx) => {
      const taxTotal = dec128ToNumber(item.cgst) + dec128ToNumber(item.sgst) + dec128ToNumber(item.igst);
      doc.text(String(idx + 1), 44, y, { width: 22 });
      doc.text(`${item.productName} (HSN ${item.hsnCode || '-'})`, 68, y, { width: 205 });
      doc.text(`${item.qty} ${item.unit}`, 280, y, { width: 50, align: 'right' });
      doc.text(`INR ${dec128ToNumber(item.unitPrice).toFixed(2)}`, 335, y, { width: 65, align: 'right' });
      doc.text(`INR ${taxTotal.toFixed(2)}`, 405, y, { width: 55, align: 'right' });
      doc.text(`INR ${dec128ToNumber(item.lineTotal).toFixed(2)}`, 465, y, { width: 82, align: 'right' });
      y += 20;
    });

    doc.moveTo(40, y + 4).lineTo(550, y + 4).stroke();
    y += 14;
    doc.font('Helvetica').fontSize(10).fillColor('#334155');
    doc.text(`Taxable Total: INR ${dec128ToNumber(sale.taxableTotal).toFixed(2)}`, 280, y, { width: 270, align: 'right' });
    y += 15;
    doc.text(
      `CGST: INR ${dec128ToNumber(sale.cgstTotal).toFixed(2)} | SGST: INR ${dec128ToNumber(sale.sgstTotal).toFixed(2)} | IGST: INR ${dec128ToNumber(sale.igstTotal).toFixed(2)}`,
      160,
      y,
      { width: 390, align: 'right' }
    );
    y += 18;
    doc.font('Helvetica-Bold').fontSize(12).fillColor('#0F172A');
    doc.text(`Grand Total: INR ${dec128ToNumber(sale.grandTotal).toFixed(2)}`, 260, y, { width: 290, align: 'right' });
    y += 16;
    doc.font('Helvetica').fontSize(9).fillColor('#475569');
    doc.text(`Paid: INR ${dec128ToNumber(sale.paidAmount).toFixed(2)} | Status: ${sale.paymentStatus}`, 260, y, { width: 290, align: 'right' });

    if (company.upiId) {
      doc.fontSize(8.5).fillColor('#0F766E').text(`Payment UPI ID: ${company.upiId}`, 40, y);
    }
    if (company.bankAccountNumber) {
      doc.fontSize(8).fillColor('#475569').text(
        `Bank: ${company.bankAccountName || company.name} | A/C: ${company.bankAccountNumber} | IFSC: ${company.bankIfsc || '-'}`,
        40,
        y + 12
      );
    }

    doc.fontSize(7.5).fillColor('#64748B').text(
      'Declaration: We declare that this document shows the actual price of the goods/services described and that all particulars are true and correct.',
      40,
      732,
      { width: 510, align: 'left' }
    );
    doc.fontSize(8).fillColor('#475569').text(
      'Generated on NEXINVEN — One Connected Platform for Business, Finance & Professional Management (nexinven.com)',
      40,
      760,
      { width: 510, align: 'center' }
    );

    doc.end();
  });
}

export async function buildSpreadsheetBuffer(
  rows: Array<Record<string, unknown>>,
  sheetName: string,
  format: 'xlsx' | 'csv'
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  if (rows.length > 0) {
    const cols = Object.keys(rows[0]);
    ws.columns = cols.map((c) => ({ header: c, key: c, width: 20 }));
    for (const r of rows) {
      ws.addRow(r);
    }
  }
  const out = format === 'csv' ? await wb.csv.writeBuffer() : await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

export async function createCompanyBackup(companyId: string, userId?: string) {
  const [
    company,
    accounts,
    products,
    variants,
    customers,
    suppliers,
    contacts,
    sales,
    purchases,
    journals,
    expenses,
    licenses,
  ] = await Promise.all([
    Company.findById(companyId).lean(),
    Account.find({ companyId }).lean(),
    Product.find({ companyId }).lean(),
    ProductVariant.find({ companyId }).lean(),
    Customer.find({ companyId }).lean(),
    Supplier.find({ companyId }).lean(),
    Contact.find({ companyId }).lean(),
    Sale.find({ companyId }).lean(),
    Purchase.find({ companyId }).lean(),
    JournalEntry.find({ companyId }).lean(),
    Expense.find({ companyId }).lean(),
    License.find({ companyId }).lean(),
  ]);

  const payload = {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    company,
    collections: {
      accounts,
      products,
      variants,
      customers,
      suppliers,
      contacts,
      sales,
      purchases,
      journals,
      expenses,
      licenses,
    },
  };

  const jsonStr = JSON.stringify(payload, null, 2);
  const checksum = crypto.createHash('sha256').update(jsonStr).digest('hex').slice(0, 16);
  const filename = `nexinven-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const docsCount =
    accounts.length +
    products.length +
    variants.length +
    customers.length +
    suppliers.length +
    contacts.length +
    sales.length +
    purchases.length +
    journals.length +
    expenses.length +
    licenses.length;

  await BackupRecord.create({
    companyId,
    createdBy: userId || null,
    filename,
    format: 'JSON',
    collectionsCount: 11,
    documentsCount: docsCount,
    sizeBytes: Buffer.byteLength(jsonStr, 'utf8'),
    checksum,
    status: 'COMPLETED',
    notes: 'Full verified company snapshot',
  });

  return { filename, jsonStr, checksum, docsCount };
}
