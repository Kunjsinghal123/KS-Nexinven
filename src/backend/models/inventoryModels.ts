import mongoose, { Schema } from 'mongoose';

const dec0 = () => mongoose.Types.Decimal128.fromString('0.00');

const categorySchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    name: { type: String, required: true, trim: true },
    segment: {
      type: String,
      enum: ['GROCERY', 'STATIONERY', 'FOOTWEAR', 'GARMENTS', 'GENERAL_RETAIL'],
      required: true,
    },
    defaultHsn: { type: String, default: '' },
    defaultGstRate: { type: Number, default: 5 },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);
categorySchema.index({ companyId: 1, name: 1, segment: 1 }, { unique: true });

const warehouseSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    address: { type: String, default: '' },
    racks: {
      type: [
        {
          code: { type: String, required: true },
          shelves: { type: [String], default: ['S1', 'S2'] },
        },
      ],
      default: [{ code: 'R1', shelves: ['S1', 'S2', 'S3'] }],
    },
    isDefault: { type: Boolean, default: false },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);
warehouseSchema.index({ companyId: 1, code: 1 }, { unique: true });

const productSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    segment: {
      type: String,
      enum: ['GROCERY', 'STATIONERY', 'FOOTWEAR', 'GARMENTS', 'GENERAL_RETAIL'],
      required: true,
      index: true,
    },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', default: null },
    categoryName: { type: String, default: 'General' },
    brand: { type: String, default: '' },
    sku: { type: String, required: true, trim: true, uppercase: true },
    barcode: { type: String, trim: true, default: '' },
    name: { type: String, required: true, trim: true },
    hsnCode: { type: String, default: '0000' },
    unit: { type: String, required: true, default: 'PCS' }, // PCS, KG, GM, LTR, BOX, REAM, SET, PAIR
    secondaryUnit: { type: String, default: '' },
    conversionFactor: { type: Number, default: 1 }, // e.g., 1 KG = 1000 GM
    isLooseWeight: { type: Boolean, default: false },
    isRawMaterial: { type: Boolean, default: false },
    isBundle: { type: Boolean, default: false },
    bundleItems: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product' },
        name: String,
        qty: Number,
      },
    ],
    // Segment-specific attributes
    articleNumber: { type: String, default: '' }, // Footwear
    designStyle: { type: String, default: '' }, // Garments
    seasonCollection: { type: String, default: '' }, // Garments
    paperSize: { type: String, default: '' }, // Stationery (A4, A3, Legal, Crown)
    paperGsm: { type: Number, default: 0 }, // Stationery (70, 80, 100, 300 GSM)
    // Pricing & GST
    mrp: { type: Schema.Types.Decimal128, required: true, default: dec0 },
    purchasePrice: { type: Schema.Types.Decimal128, required: true, default: dec0 },
    sellingPrice: { type: Schema.Types.Decimal128, required: true, default: dec0 },
    gstRate: { type: Number, required: true, default: 5 },
    isTaxInclusive: { type: Boolean, default: true },
    minStockAlert: { type: Number, default: 10 },
    trackBatchExpiry: { type: Boolean, default: false },
    hasVariants: { type: Boolean, default: false },
    valuationMethod: { type: String, enum: ['FIFO', 'FEFO'], default: 'FEFO' },
    totalStockQty: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
    isDeleted: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
productSchema.index({ companyId: 1, sku: 1 }, { unique: true });
productSchema.index({ companyId: 1, barcode: 1 });
productSchema.index({ companyId: 1, name: 'text', sku: 'text', barcode: 'text', brand: 'text' });

const productVariantSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantSku: { type: String, required: true, trim: true, uppercase: true },
    barcode: { type: String, default: '' },
    size: { type: String, default: '' }, // UK 7, 8, 9 / S, M, L, XL
    color: { type: String, default: '' },
    styleOrPattern: { type: String, default: '' },
    mrp: { type: Schema.Types.Decimal128, default: dec0 },
    purchasePrice: { type: Schema.Types.Decimal128, default: dec0 },
    sellingPrice: { type: Schema.Types.Decimal128, default: dec0 },
    stockQty: { type: Number, default: 0 },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true }
);
productVariantSchema.index({ companyId: 1, variantSku: 1 }, { unique: true });

const stockBatchSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    warehouseId: { type: Schema.Types.ObjectId, ref: 'Warehouse', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', default: null },
    batchNumber: { type: String, required: true, trim: true },
    rackCode: { type: String, default: 'R1' },
    shelfCode: { type: String, default: 'S1' },
    mfgDate: { type: Date, default: null },
    expiryDate: { type: Date, default: null, index: true },
    receivedQty: { type: Number, required: true },
    availableQty: { type: Number, required: true, min: 0 },
    unitCost: { type: Schema.Types.Decimal128, required: true, default: dec0 },
    mrp: { type: Schema.Types.Decimal128, default: dec0 },
    receivedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);
stockBatchSchema.index({ companyId: 1, productId: 1, warehouseId: 1, expiryDate: 1 });

const stockMovementSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    warehouseId: { type: Schema.Types.ObjectId, ref: 'Warehouse', required: true, index: true },
    toWarehouseId: { type: Schema.Types.ObjectId, ref: 'Warehouse', default: null },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    variantId: { type: Schema.Types.ObjectId, ref: 'ProductVariant', default: null },
    batchId: { type: Schema.Types.ObjectId, ref: 'StockBatch', default: null },
    movementType: {
      type: String,
      required: true,
      enum: [
        'OPENING',
        'PURCHASE_IN',
        'SALE_OUT',
        'SALES_RETURN_IN',
        'PURCHASE_RETURN_OUT',
        'ADJUSTMENT_IN',
        'ADJUSTMENT_OUT',
        'DAMAGED_OUT',
        'TRANSFER_OUT',
        'TRANSFER_IN',
        'JOB_CONSUMPTION',
        'JOB_OUTPUT',
      ],
    },
    qtyChange: { type: Number, required: true }, // positive for in, negative for out
    balanceAfter: { type: Number, required: true },
    unitCost: { type: Schema.Types.Decimal128, default: dec0 },
    referenceType: { type: String, default: '' },
    referenceId: { type: Schema.Types.ObjectId, default: null },
    referenceNumber: { type: String, default: '' },
    notes: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
stockMovementSchema.index({ companyId: 1, productId: 1, createdAt: -1 });

const jobOrderSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    jobNumber: { type: String, required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', default: null },
    customerName: { type: String, required: true },
    title: { type: String, required: true }, // e.g., "Spiral Binding 200 Registers (80 GSM A4)"
    bindingType: {
      type: String,
      enum: ['SPIRAL', 'HARDCOVER', 'SOFTCOVER', 'PERFECT_BIND', 'LAMINATION', 'CUSTOM_PRINT'],
      default: 'SPIRAL',
    },
    paperSize: { type: String, default: 'A4' },
    paperGsm: { type: Number, default: 80 },
    targetQty: { type: Number, required: true, min: 1 },
    status: { type: String, enum: ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'DELIVERED'], default: 'PENDING' },
    materialsConsumed: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        productName: { type: String, required: true },
        qty: { type: Number, required: true },
        unitCost: { type: Schema.Types.Decimal128, default: dec0 },
      },
    ],
    laborCharge: { type: Schema.Types.Decimal128, default: dec0 },
    totalJobPrice: { type: Schema.Types.Decimal128, default: dec0 },
    finishedProductId: { type: Schema.Types.ObjectId, ref: 'Product', default: null },
    dueDate: { type: Date, default: null },
    notes: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
jobOrderSchema.index({ companyId: 1, jobNumber: 1 }, { unique: true });

export const Category = mongoose.models.Category || mongoose.model('Category', categorySchema);
export const Warehouse = mongoose.models.Warehouse || mongoose.model('Warehouse', warehouseSchema);
export const Product = mongoose.models.Product || mongoose.model('Product', productSchema);
export const ProductVariant = mongoose.models.ProductVariant || mongoose.model('ProductVariant', productVariantSchema);
export const StockBatch = mongoose.models.StockBatch || mongoose.model('StockBatch', stockBatchSchema);
export const StockMovement = mongoose.models.StockMovement || mongoose.model('StockMovement', stockMovementSchema);
export const JobOrder = mongoose.models.JobOrder || mongoose.model('JobOrder', jobOrderSchema);
