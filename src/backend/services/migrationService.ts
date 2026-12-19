
import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { XMLParser } from 'fast-xml-parser';
import ExcelJS from 'exceljs';
import mongoose from 'mongoose';
import {
  Account,
  Customer,
  ImportJob,
  MigrationImportItem,
  Product,
  Supplier,
} from '../models';
import { paiseToDec128 } from '../utils/decimal';
import { toPaise } from '../../shared/decimal';
import { recordAuditLog } from './accountingService';

export type MigrationFormat = 'XLSX' | 'CSV' | 'XML' | 'JSON';
export type MigrationTarget =
  | 'PRODUCTS'
  | 'CUSTOMERS'
  | 'SUPPLIERS'
  | 'OPENING_BALANCES';

export const MIGRATION_BATCH_SIZE = Math.max(
  100,
  Math.min(2000, Number(process.env.MIGRATION_BATCH_SIZE || 500))
);

const MAX_INLINE_FORMAT_BYTES = 30 * 1024 * 1024;
const ERROR_SAMPLE_LIMIT = 1000;

const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

function detectFormat(filename: string): MigrationFormat {
  const ext = path.extname(filename).toLowerCase();

  if (ext === '.xlsx' || ext === '.xls') return 'XLSX';
  if (ext === '.csv') return 'CSV';
  if (ext === '.xml') return 'XML';
  if (ext === '.json') return 'JSON';

  throw new Error(
    'Unsupported file type. Upload XLSX, CSV, XML or JSON.'
  );
}

function cellValue(value: unknown): unknown {
  if (value && typeof value === 'object') {
    const v = value as Record<string, unknown>;

    if ('result' in v) return v.result;
    if ('text' in v) return v.text;

    if ('richText' in v && Array.isArray(v.richText)) {
      return v.richText
        .map((x: any) => x.text || '')
        .join('');
    }

    if ('hyperlink' in v && 'text' in v) {
      return v.text;
    }
  }

  return value ?? '';
}

// RFC-4180 compatible streaming CSV reader.
// Supports escaped quotes and newlines inside quoted cells.
async function* csvRecords(
  filePath: string
): AsyncGenerator<string[]> {
  const stream = fs.createReadStream(filePath, {
    encoding: 'utf8',
  });

  let record: string[] = [];
  let field = '';
  let quoted = false;
  let pendingQuote = false;

  for await (const chunk of stream) {
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk[i];

      if (quoted) {
        if (ch === '"') {
          if (chunk[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            quoted = false;
            pendingQuote = true;
          }
        } else {
          field += ch;
        }

        continue;
      }

      if (pendingQuote) {
        pendingQuote = false;
      }

      if (ch === '"' && field.length === 0) {
        quoted = true;
      } else if (ch === ',') {
        record.push(field);
        field = '';
      } else if (ch === '\n') {
        record.push(field.replace(/\r$/, ''));
        field = '';

        yield record;

        record = [];
      } else {
        field += ch;
      }
    }
  }

  if (quoted) {
    throw new Error(
      'CSV file has an unclosed quoted field.'
    );
  }

  if (field.length || record.length) {
    record.push(field.replace(/\r$/, ''));
    yield record;
  }
}

async function* fileRows(
  filePath: string,
  format: MigrationFormat
): AsyncGenerator<{
  rowNumber: number;
  row: Record<string, unknown>;
}> {
  if (format === 'CSV') {
    let headers: string[] = [];
    let rowNumber = 0;

    for await (const cells of csvRecords(filePath)) {
      rowNumber++;

      if (rowNumber === 1) {
        headers = cells.map((v, i) =>
          String(v || `Col${i + 1}`).trim()
        );

        continue;
      }

      const row: Record<string, unknown> = {};

      headers.forEach((header, i) => {
        if (header) {
          row[header] = cells[i] ?? '';
        }
      });

      yield { rowNumber, row };
    }

    return;
  }

  if (format === 'XLSX') {
    const reader = new (ExcelJS as any).stream.xlsx.WorkbookReader(
      filePath,
      {
        entries: 'emit',
        sharedStrings: 'cache',
        hyperlinks: 'ignore',
        styles: 'ignore',
        worksheets: 'emit',
      }
    );

    let firstSheet = true;
    let headers: string[] = [];
    let rowNumber = 0;

    for await (const worksheet of reader) {
      if (!firstSheet) break;

      firstSheet = false;

      for await (const row of worksheet) {
        rowNumber++;

        const values = (row.values || []) as unknown[];

        if (rowNumber === 1) {
          headers = values
            .slice(1)
            .map((v, i) =>
              String(cellValue(v) || `Col${i + 1}`).trim()
            );

          continue;
        }

        const result: Record<string, unknown> = {};

        headers.forEach((header, i) => {
          if (header) {
            result[header] = cellValue(values[i + 1]);
          }
        });

        yield {
          rowNumber,
          row: result,
        };
      }
    }

    return;
  }

  const stat = await fs.promises.stat(filePath);

  if (stat.size > MAX_INLINE_FORMAT_BYTES) {
    throw new Error(
      `${format} files are limited to ${
        MAX_INLINE_FORMAT_BYTES / 1024 / 1024
      } MB. Use CSV or XLSX for large imports.`
    );
  }

  const raw = await fs.promises.readFile(
    filePath,
    'utf8'
  );

  let parsed: any;

  if (format === 'JSON') {
    parsed = JSON.parse(raw);

    parsed = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.rows)
        ? parsed.rows
        : [parsed];
  } else {
    // FIX: Do not use the second callback argument as a string.
    // In the installed fast-xml-parser typings it is JPathOrMatcher.
    const xml = new XMLParser({
      ignoreAttributes: false,
      isArray: (name) =>
        /^(row|record)$/i.test(name),
    }).parse(raw);

    const rootKey = Object.keys(xml)[0];
    const root = rootKey ? xml[rootKey] : null;

    const candidate =
      root && typeof root === 'object'
        ? Object.values(root).find(Array.isArray)
        : null;

    parsed = Array.isArray(root)
      ? root
      : Array.isArray(candidate)
        ? candidate
        : [root];
  }

  let rowNumber = 1;

  for (const item of parsed || []) {
    rowNumber++;

    if (
      item &&
      typeof item === 'object' &&
      !Array.isArray(item)
    ) {
      yield {
        rowNumber,
        row: item as Record<string, unknown>,
      };
    }
  }
}

export async function inspectMigrationFile(
  filePath: string,
  filename: string
) {
  const format = detectFormat(filename);

  const columns = new Set<string>();
  const previewRows: Array<Record<string, unknown>> = [];

  let totalRows = 0;

  for await (const item of fileRows(filePath, format)) {
    totalRows++;

    Object.keys(item.row).forEach((key) =>
      columns.add(key)
    );

    if (previewRows.length < 15) {
      previewRows.push(item.row);
    }
  }

  return {
    format,
    columns: Array.from(columns),
    totalRows,
    previewRows,
  };
}

function safeNumber(
  value: unknown,
  fallback = 0
): number {
  if (
    value === '' ||
    value === null ||
    value === undefined
  ) {
    return fallback;
  }

  const n = Number(
    String(value).replace(/,/g, '').trim()
  );

  if (!Number.isFinite(n)) {
    throw new Error(
      `Invalid numeric value: ${String(value)}`
    );
  }

  return n;
}

const FIELD_ALIASES: Record<string, string[]> = {
  name: ['name', 'Product Name', 'Customer Name', 'Supplier Name', 'Name'],
  sku: ['sku', 'SKU', 'SKU Code', 'Product Code', 'Item Code'],
  segment: ['segment', 'Retail Segment', 'Segment'],
  unit: ['unit', 'Unit', 'UOM'],
  mrp: ['mrp', 'MRP'],
  sellingPrice: ['sellingPrice', 'Sell Price', 'Selling Price', 'Sale Price'],
  purchasePrice: ['purchasePrice', 'Cost', 'Purchase Price', 'Cost Price'],
  gstRate: ['gstRate', 'GST %', 'GST Rate', 'Tax %'],
  totalStockQty: ['totalStockQty', 'Opening Qty', 'Stock Qty', 'Quantity', 'Qty'],
  barcode: ['barcode', 'Barcode', 'EAN', 'UPC'],
  categoryName: ['categoryName', 'Category', 'Category Name'],
  brand: ['brand', 'Brand'],
  hsnCode: ['hsnCode', 'HSN', 'HSN Code'],
  paperSize: ['paperSize', 'Paper Size'],
  paperGsm: ['paperGsm', 'Paper GSM', 'GSM'],
  phone: ['phone', 'Phone', 'Mobile', 'Mobile Number'],
  email: ['email', 'Email'],
  gstin: ['gstin', 'GSTIN'],
  address: ['address', 'Address'],
  openingBalance: ['openingBalance', 'Opening Balance', 'Balance'],
  code: ['code', 'Code', 'Account Code'],
  balance: ['balance', 'Balance', 'Opening Balance'],
};

function value(
  row: Record<string, unknown>,
  mapping: Record<string, string>,
  key: string
): unknown {
  const mapped = mapping[key];
  if (mapped && Object.prototype.hasOwnProperty.call(row, mapped)) return row[mapped];
  const aliases = FIELD_ALIASES[key] || [key];
  for (const alias of aliases) {
    if (Object.prototype.hasOwnProperty.call(row, alias)) return row[alias];
  }
  return row[key];
}

function errorMessage(error: any): string {
  if (!error) return 'Unknown database error';
  if (error.code === 11000) {
    const fields = Object.keys(error.keyPattern || error.keyValue || {}).join(', ');
    return `Duplicate key${fields ? ` (${fields})` : ''}`;
  }
  return String(error.message || error.errmsg || error);
}

async function insertManyWithRowErrors(
  Model: any,
  records: Array<Record<string, any>>
): Promise<{ ids: mongoose.Types.ObjectId[]; errors: string[] }> {
  if (!records.length) return { ids: [], errors: [] };
  const sourceRows = records.map((record) => Number(record.__sourceRow || 0));
  const docs = records.map(({ __sourceRow, ...record }) => record);
  try {
    const inserted = await Model.insertMany(docs, { ordered: false });
    return { ids: inserted.map((doc: any) => doc._id), errors: [] };
  } catch (error: any) {
    const insertedDocs = Array.isArray(error.insertedDocs) ? error.insertedDocs : [];
    const ids = insertedDocs.map((doc: any) => doc._id).filter(Boolean);
    const errors: string[] = [];
    const writeErrors = Array.isArray(error.writeErrors) ? error.writeErrors : [];
    for (const item of writeErrors) {
      const index = Number(item.index ?? item.err?.index);
      const rowNumber = Number.isInteger(index) ? sourceRows[index] : 0;
      errors.push(`Row ${rowNumber || 'unknown'}: ${errorMessage(item.err || item)}`);
    }
    // Validation errors can be exposed separately by Mongoose versions.
    if (!writeErrors.length) {
      const validationErrors = error.mongoose?.validationErrors || error.validationErrors;
      if (validationErrors && typeof validationErrors === 'object') {
        for (const [indexText, validationError] of Object.entries(validationErrors)) {
          const index = Number(indexText);
          errors.push(`Row ${sourceRows[index] || 'unknown'}: ${errorMessage(validationError)}`);
        }
      }
    }
    if (!errors.length) errors.push(`Batch insert failed: ${errorMessage(error)}`);
    return { ids, errors };
  }
}

function textValue(v: unknown): string {
  return String(v ?? '').trim();
}

async function persistBatch(
  job: any,
  batch: Array<{
    rowNumber: number;
    row: Record<string, unknown>;
  }>
) {
  const companyId = job.companyId;

  const ids: mongoose.Types.ObjectId[] = [];
  const errors: string[] = [];

  let duplicates = 0;

  const map = job.mapping || {};

  const get = (
    r: Record<string, unknown>,
    k: string
  ) => value(r, map, k);

  if (job.targetModule === 'PRODUCTS') {
    const prepared: any[] = [];

    for (const item of batch) {
      try {
        const name = textValue(
          get(item.row, 'name')
        );

        const sku = textValue(
          get(item.row, 'sku') ||
          `MIG-${item.rowNumber}`
        ).toUpperCase();

        if (!name) {
          throw new Error('Product name is required');
        }

        const rawSegment = textValue(
          get(item.row, 'segment') || 'GROCERY'
        ).toUpperCase();
        const segmentAliases: Record<string, string> = {
          BOOK_BINDING_STATIONERY: 'STATIONERY',
          BOOK_BINDING: 'STATIONERY',
          GENERAL_RETAIL: 'GENERAL_RETAIL',
        };
        const segment = segmentAliases[rawSegment] || rawSegment;
        if (!['GROCERY', 'STATIONERY', 'FOOTWEAR', 'GARMENTS', 'GENERAL_RETAIL'].includes(segment)) {
          throw new Error(`Unsupported segment: ${rawSegment}`);
        }

        const selling = safeNumber(
          get(item.row, 'sellingPrice')
        );

        const mrp = safeNumber(
          get(item.row, 'mrp'),
          selling
        );

        const purchase = safeNumber(
          get(item.row, 'purchasePrice'),
          selling * 0.8
        );

        prepared.push({
          __sourceRow: item.rowNumber,
          companyId,
          name,
          sku,
          segment,
          barcode: textValue(
            get(item.row, 'barcode') || sku
          ),
          categoryName: textValue(
            get(item.row, 'categoryName') || 'Imported'
          ),
          brand: textValue(
            get(item.row, 'brand')
          ),
          hsnCode: textValue(
            get(item.row, 'hsnCode') || '0000'
          ),
          unit: textValue(
            get(item.row, 'unit') || 'PCS'
          ).toUpperCase(),
          paperSize: textValue(get(item.row, 'paperSize')),
          paperGsm: safeNumber(get(item.row, 'paperGsm'), 0),
          mrp: paiseToDec128(toPaise(mrp)),
          purchasePrice: paiseToDec128(
            toPaise(purchase)
          ),
          sellingPrice: paiseToDec128(
            toPaise(selling)
          ),
          gstRate: safeNumber(
            get(item.row, 'gstRate'),
            5
          ),
          totalStockQty: safeNumber(
            get(item.row, 'totalStockQty')
          ),
        });
      } catch (e) {
        errors.push(
          `Row ${item.rowNumber}: ${(e as Error).message}`
        );
      }
    }

    const skus = prepared.map((p) => p.sku);

    const existing = new Set(
      (
        await Product.find({
          companyId,
          sku: { $in: skus },
        })
          .select('sku')
          .lean()
      ).map((p: any) => p.sku)
    );

    const seen = new Set<string>();

    const fresh: any[] = [];
    for (const product of prepared) {
      const originalSku = product.sku;
      if (existing.has(product.sku) || seen.has(product.sku)) {
        // Keep every source row: generate a traceable deterministic SKU for duplicates.
        const suffix = `-DUP-${product.__sourceRow}`;
        let candidate = `${originalSku}${suffix}`;
        let counter = 1;
        while (existing.has(candidate) || seen.has(candidate)) {
          candidate = `${originalSku}${suffix}-${counter++}`;
        }
        product.sku = candidate;
        if (!product.barcode || product.barcode === originalSku) product.barcode = candidate;
      }
      seen.add(product.sku);
      fresh.push(product);
    }

    if (fresh.length) {
      const inserted = await insertManyWithRowErrors(Product, fresh);
      ids.push(...inserted.ids);
      errors.push(...inserted.errors);
    }
  } else if (job.targetModule === 'CUSTOMERS') {
    const prepared: any[] = [];

    for (const item of batch) {
      try {
        const name = textValue(
          get(item.row, 'name')
        );

        const phone = textValue(
          get(item.row, 'phone')
        );

        if (!name) {
          throw new Error('Customer name is required');
        }

        prepared.push({
          __sourceRow: item.rowNumber,
          companyId,
          name,
          phone,
          email: textValue(
            get(item.row, 'email')
          ),
          gstin: textValue(
            get(item.row, 'gstin')
          ).toUpperCase(),
          address: textValue(
            get(item.row, 'address')
          ),
          outstandingBalance: paiseToDec128(
            toPaise(
              safeNumber(
                get(item.row, 'openingBalance')
              )
            )
          ),
        });
      } catch (e) {
        errors.push(
          `Row ${item.rowNumber}: ${(e as Error).message}`
        );
      }
    }

    const pairs = prepared.map((p) => ({
      name: p.name,
      phone: p.phone,
    }));

    const existingRows = pairs.length
      ? await Customer.find({
          companyId,
          $or: pairs,
        })
          .select('name phone')
          .lean()
      : [];

    const keyOf = (p: any) =>
      `${String(p.name).trim().toLowerCase()}|${String(
        p.phone || ''
      ).trim()}`;

    const existing = new Set(
      existingRows.map(keyOf)
    );

    const seen = new Set<string>();

    const fresh = prepared.filter((p) => {
      const key = keyOf(p);

      if (
        existing.has(key) ||
        seen.has(key)
      ) {
        duplicates++;
        return false;
      }

      seen.add(key);
      return true;
    });

    if (fresh.length) {
      const inserted = await insertManyWithRowErrors(Customer, fresh);
      ids.push(...inserted.ids);
      errors.push(...inserted.errors);
    }
  } else if (job.targetModule === 'SUPPLIERS') {
    const prepared: any[] = [];

    for (const item of batch) {
      try {
        const name = textValue(
          get(item.row, 'name')
        );

        if (!name) {
          throw new Error('Supplier name is required');
        }

        prepared.push({
          __sourceRow: item.rowNumber,
          companyId,
          name,
          phone: textValue(
            get(item.row, 'phone')
          ),
          email: textValue(
            get(item.row, 'email')
          ),
          gstin: textValue(
            get(item.row, 'gstin')
          ).toUpperCase(),
          address: textValue(
            get(item.row, 'address')
          ),
          outstandingBalance: paiseToDec128(
            toPaise(
              safeNumber(
                get(item.row, 'openingBalance')
              )
            )
          ),
        });
      } catch (e) {
        errors.push(
          `Row ${item.rowNumber}: ${(e as Error).message}`
        );
      }
    }

    const names = prepared.map((p) => p.name);

    const existing = new Set(
      (
        await Supplier.find({
          companyId,
          name: { $in: names },
        })
          .select('name')
          .lean()
      ).map((p: any) => p.name.toLowerCase())
    );

    const seen = new Set<string>();

    const fresh = prepared.filter((p) => {
      const k = p.name.toLowerCase();

      if (
        existing.has(k) ||
        seen.has(k)
      ) {
        duplicates++;
        return false;
      }

      seen.add(k);
      return true;
    });

    if (fresh.length) {
      const inserted = await insertManyWithRowErrors(Supplier, fresh);
      ids.push(...inserted.ids);
      errors.push(...inserted.errors);
    }
  } else {
    for (const item of batch) {
      try {
        const code = textValue(
          get(item.row, 'code')
        );

        const name = textValue(
          get(item.row, 'name')
        );

        const balance = safeNumber(
          get(item.row, 'balance')
        );

        if (!code || !name) {
          throw new Error(
            'Account code and name are required'
          );
        }

        const existing = await Account.findOne({
          companyId,
          code,
        })
          .select('_id')
          .lean();

        if (existing) {
          duplicates++;
          continue;
        }

        const doc = await Account.create({
          companyId,
          code,
          name,
          type: 'ASSET',
          normalBalance: 'DEBIT',
          openingBalance: paiseToDec128(
            toPaise(balance)
          ),
          balance: paiseToDec128(
            toPaise(balance)
          ),
        });

        ids.push(doc._id);
      } catch (e) {
        errors.push(
          `Row ${item.rowNumber}: ${(e as Error).message}`
        );
      }
    }
  }

  if (ids.length) {
    await MigrationImportItem.insertMany(
      ids.map((entityId) => ({
        companyId,
        jobId: job._id,
        targetModule: job.targetModule,
        entityId,
      })),
      { ordered: false }
    );
  }

  return {
    imported: ids.length,
    duplicates,
    errors,
  };
}

let workerStarted = false;
let workerStopping = false;

export function stopMigrationWorker() {
  workerStopping = true;
}

export function startMigrationWorker() {
  if (workerStarted) return;

  workerStarted = true;
  workerStopping = false;

  void (async () => {
    // Recover jobs interrupted by a process restart.
    // Checkpoints prevent re-importing completed batches.
    await ImportJob.updateMany(
      { status: 'RUNNING' },
      { $set: { status: 'QUEUED' } }
    ).catch((e) =>
      console.error('[migration-recovery]', e)
    );

    while (!workerStopping) {
      try {
        const job = await ImportJob.findOneAndUpdate(
          { status: 'QUEUED' },
          {
            $set: {
              status: 'RUNNING',
              startedAt: new Date(),
              workerHeartbeatAt: new Date(),
            },
          },
          {
            sort: { createdAt: 1 },
            returnDocument: 'after',
          }
        );

        if (!job) {
          await sleep(1500);
          continue;
        }

        try {
          let batch: Array<{
            rowNumber: number;
            row: Record<string, unknown>;
          }> = [];

          let processed = Number(
            job.lastProcessedRow || 0
          );

          let imported = Number(
            job.importedCount || 0
          );

          let duplicates = Number(
            job.skippedDuplicates || 0
          );

          let errorCount = Number(
            job.errorCount || 0
          );

          const errors = [...(job.errors || [])];

          for await (const item of fileRows(
            job.sourcePath,
            job.format
          )) {
            if (item.rowNumber <= processed) {
              continue;
            }

            batch.push(item);

            if (
              batch.length >= MIGRATION_BATCH_SIZE
            ) {
              const result = await persistBatch(
                job,
                batch
              );

              imported += result.imported;
              duplicates += result.duplicates;
              errorCount += result.errors.length;

              errors.push(
                ...result.errors.slice(
                  0,
                  Math.max(
                    0,
                    ERROR_SAMPLE_LIMIT - errors.length
                  )
                )
              );

              processed =
                batch[batch.length - 1].rowNumber;

              await ImportJob.updateOne(
                { _id: job._id },
                {
                  $set: {
                    importedCount: imported,
                    skippedDuplicates: duplicates,
                    errorCount,
                    errors,
                    lastProcessedRow: processed,
                    workerHeartbeatAt: new Date(),
                  },
                }
              );

              batch = [];
            }
          }

          if (batch.length) {
            const result = await persistBatch(
              job,
              batch
            );

            imported += result.imported;
            duplicates += result.duplicates;
            errorCount += result.errors.length;

            errors.push(
              ...result.errors.slice(
                0,
                Math.max(
                  0,
                  ERROR_SAMPLE_LIMIT - errors.length
                )
              )
            );

            processed =
              batch[batch.length - 1].rowNumber;
          }

          const finalStatus =
            errorCount > 0
              ? 'PARTIAL'
              : 'COMPLETED';

          await ImportJob.updateOne(
            { _id: job._id },
            {
              $set: {
                status: finalStatus,
                importedCount: imported,
                skippedDuplicates: duplicates,
                errorCount,
                errors,
                lastProcessedRow: processed,
                completedAt: new Date(),
              },
            }
          );

          await recordAuditLog({
            companyId: String(job.companyId),
            userId: job.createdBy
              ? String(job.createdBy)
              : undefined,
            action: 'DATA_MIGRATION_IMPORT',
            module: 'MIGRATION',
            entityId: String(job._id),
            summary: `Imported ${imported} ${job.targetModule} rows from ${job.filename}`,
          });
        } catch (e) {
          await ImportJob.updateOne(
            { _id: job._id },
            {
              $set: {
                status: 'FAILED',
                failureReason: (e as Error).message,
                completedAt: new Date(),
              },
            }
          );
        }
      } catch (e) {
        console.error('[migration-worker]', e);
        await sleep(2500);
      }
    }
  })();
}

export async function createMigrationJob(params: {
  companyId: string;
  userId?: string;
  filename: string;
  filePath: string;
  format: MigrationFormat;
  targetModule: MigrationTarget;
  mapping: Record<string, string>;
  totalRows: number;
}) {
  return ImportJob.create({
    companyId: params.companyId,
    createdBy: params.userId || undefined,
    filename: params.filename,
    sourcePath: params.filePath,
    format: params.format,
    targetModule: params.targetModule,
    mapping: params.mapping,
    totalRows: params.totalRows,
    status: 'QUEUED',
    importedCount: 0,
    skippedDuplicates: 0,
    errorCount: 0,
    lastProcessedRow: 0,
    errors: [],
  });
}

export async function rollbackMigrationJob(
  companyId: string,
  jobId: string,
  userId?: string
) {
  const job = await ImportJob.findOne({
    _id: jobId,
    companyId,
  });

  if (!job) {
    throw new Error('Import job not found');
  }

  if (
    ['QUEUED', 'RUNNING'].includes(job.status)
  ) {
    throw new Error(
      'Cannot rollback a job while it is queued or running.'
    );
  }

  if (job.status === 'ROLLED_BACK') {
    throw new Error(
      'Import job was already rolled back'
    );
  }

  const Model =
    job.targetModule === 'PRODUCTS'
      ? Product
      : job.targetModule === 'CUSTOMERS'
        ? Customer
        : job.targetModule === 'SUPPLIERS'
          ? Supplier
          : Account;

  const cursor = MigrationImportItem.find({
    companyId,
    jobId: job._id,
  })
    .select('entityId')
    .lean()
    .cursor();

  let ids: mongoose.Types.ObjectId[] = [];

  for await (const item of cursor) {
    ids.push(item.entityId);

    if (ids.length >= 1000) {
      await Model.deleteMany({
        _id: { $in: ids },
        companyId,
      });

      ids = [];
    }
  }

  if (ids.length) {
    await Model.deleteMany({
      _id: { $in: ids },
      companyId,
    });
  }

  // Legacy jobs used an embedded ID array.
  // Keep backward compatibility for those records.
  if (
    !job.sourcePath &&
    job.importedEntityIds?.length
  ) {
    await Model.deleteMany({
      _id: { $in: job.importedEntityIds },
      companyId,
    });
  }

  await MigrationImportItem.deleteMany({
    companyId,
    jobId: job._id,
  });

  job.status = 'ROLLED_BACK';
  await job.save();

  if (job.sourcePath) {
    await fs.promises
      .unlink(job.sourcePath)
      .catch(() => undefined);
  }

  await recordAuditLog({
    companyId,
    userId,
    action: 'DATA_MIGRATION_ROLLBACK',
    module: 'MIGRATION',
    entityId: String(job._id),
    summary: `Rolled back ${job.importedCount} ${job.targetModule} records from ${job.filename}`,
  });

  return job;
}

export async function cleanupMigrationFile(
  filePath: string
) {
  await fs.promises
    .unlink(filePath)
    .catch(() => undefined);
}
