import mongoose from 'mongoose';
import {
  Branch,
  Category,
  Company,
  Contact,
  Customer,
  FinancialYear,
  JobOrder,
  License,
  Migration,
  Product,
  ProductVariant,
  Role,
  Supplier,
  User,
  VerificationRecord,
  Warehouse,
} from '../models';
import { encryptSensitive, hashPassword, hashValue, maskAadhaar, maskPan } from '../utils/crypto';
import { paiseToDec128 } from '../utils/decimal';
import { toPaise } from '../../shared/decimal';
import {
  AccountCategory,
  ALL_USER_ROLES,
  ROLE_METADATA,
  ROLE_PERMISSIONS,
  SYSTEM_ACCOUNT_CODES,
  UserRoleName,
  VerificationStatus,
} from '../../shared/constants';
import { ensureSystemAccounts, postJournalEntry, recordAuditLog } from './accountingService';
import { addStockBatch } from './inventoryService';
import { createPurchaseTransaction } from './purchaseService';
import { createSaleTransaction } from './salesPosService';
import { getVerificationProviderInfo } from './verificationService';

export async function runSchemaMigrations() {
  const migrations = [
    { version: 1, name: 'initial_nexinven_v1_schema_and_indexes' },
    { version: 2, name: 'decimal128_accounting_and_retail_segments' },
    { version: 3, name: 'advanced_gst_itc_2b_einvoice_eway_audit' },
    { version: 4, name: 'connected_ecosystem_11_roles_and_kyc_gate' },
  ];

  for (const m of migrations) {
    await Migration.updateOne(
      { version: m.version },
      { $setOnInsert: { version: m.version, name: m.name, appliedAt: new Date() } },
      { upsert: true }
    );
  }
}

export async function registerBusinessWorkspace(params: {
  companyName: string;
  accountCategory?: AccountCategory;
  businessCategory?: string;
  businessCategories?: string[];
  roleName?: UserRoleName;
  roleNames?: UserRoleName[];
  gstin?: string;
  pan?: string;
  aadhaar?: string;
  upiId?: string;
  phone?: string;
  address?: string;
  stateCode?: string;
  stateName?: string;
  city?: string;
  pinCode?: string;
  ownerName: string;
  email: string;
  password: string;
  consentAccepted?: boolean;
  requireVerification?: boolean;
  seedSampleData: boolean;
}) {
  const cleanEmail = params.email.toLowerCase().trim();
  const existingUser = await User.findOne({ email: cleanEmail }).lean();
  if (existingUser) {
    const err = new Error('An account with this email address already exists');
    (err as { status?: number }).status = 409;
    throw err;
  }

  await runSchemaMigrations();

  const accountCategory: AccountCategory = params.accountCategory || 'BUSINESS';
  const rawRoleList = [
    ...(Array.isArray(params.roleNames) ? params.roleNames : []),
    ...(params.roleName ? [params.roleName] : []),
  ].filter((r): r is UserRoleName => ALL_USER_ROLES.includes(r));
  const assignedRoles: UserRoleName[] = rawRoleList.length > 0 ? Array.from(new Set(rawRoleList)) : ['OWNER'];
  const assignedRole: UserRoleName = assignedRoles[0];

  const defaultCategory = accountCategory === 'PROFESSIONAL' ? 'Services & Consulting' : 'General Retail';
  const rawCategories = [
    ...(Array.isArray(params.businessCategories) ? params.businessCategories : []),
    ...(params.businessCategory ? [params.businessCategory] : []),
  ]
    .map((c) => String(c || '').trim())
    .filter(Boolean);
  const businessCategoriesList = rawCategories.length > 0 ? Array.from(new Set(rawCategories)) : [defaultCategory];
  const primaryBusinessCategory = businessCategoriesList[0];

  const cleanGstin = (params.gstin || '').trim().toUpperCase();
  const derivedStateCode =
    params.stateCode?.trim() ||
    (cleanGstin.length >= 2 && /^\d{2}/.test(cleanGstin) ? cleanGstin.slice(0, 2) : '27');
  const cleanPan = (params.pan || '').replace(/\s+/g, '').toUpperCase();
  const derivedPan =
    cleanPan || (cleanGstin.length >= 12 ? cleanGstin.slice(2, 12) : '');
  const cleanAadhaarDigits = (params.aadhaar || '').replace(/\D/g, '');

  const verificationRequired = params.requireVerification === true;
  const initialVerificationStatus: VerificationStatus = verificationRequired
    ? 'PENDING_VERIFICATION'
    : 'VERIFIED';

  const panMasked = derivedPan ? maskPan(derivedPan) : '';
  const aadhaarMasked = cleanAadhaarDigits.length >= 4 ? maskAadhaar(cleanAadhaarDigits) : '';

  const [company] = await Company.create([
    {
      name: params.companyName.trim(),
      legalName: params.companyName.trim(),
      accountCategory,
      businessCategory: primaryBusinessCategory,
      businessCategories: businessCategoriesList,
      gstin: cleanGstin || (params.seedSampleData ? '27AABCS1429B1Z5' : ''),
      pan: derivedPan ? maskPan(derivedPan) : (params.seedSampleData ? 'AABXX1429B' : ''),
      stateCode: derivedStateCode,
      stateName: params.stateName?.trim() || 'Maharashtra',
      city: params.city?.trim() || '',
      pinCode: params.pinCode?.trim() || '',
      address: params.address?.trim() || (params.seedSampleData ? '142 MG Road, Fort, Mumbai, Maharashtra 400001' : ''),
      phone: params.phone?.trim() || '',
      email: cleanEmail,
      // Payment UPI ID is configured independently inside Business Payment Settings after login
      upiId: params.upiId?.trim() || '',
      verificationStatus: initialVerificationStatus,
      currentFinancialYear: '2026-27',
    },
  ]);

  const branchesToCreate = params.seedSampleData
    ? [
        {
          companyId: company._id,
          code: 'HO-MUM',
          name: 'Main Flagship Store (Mumbai)',
          address: company.address,
          stateCode: company.stateCode,
          gstin: company.gstin,
          isHeadOffice: true,
        },
        {
          companyId: company._id,
          code: 'BR-PUN',
          name: 'Pune Retail Hub',
          address: '18 FC Road, Shivajinagar, Pune',
          stateCode: company.stateCode,
          gstin: company.gstin,
          isHeadOffice: false,
        },
      ]
    : [
        {
          companyId: company._id,
          code: 'HO-01',
          name: `${company.name} — Head Office`,
          address: company.address,
          stateCode: company.stateCode,
          phone: company.phone,
          gstin: company.gstin,
          isHeadOffice: true,
        },
      ];

  const createdBranches = await Branch.create(branchesToCreate);
  const hoBranch = createdBranches[0];
  const secondaryBranch = createdBranches[1];

  const warehousesToCreate = params.seedSampleData && secondaryBranch
    ? [
        {
          companyId: company._id,
          branchId: hoBranch._id,
          code: 'WH-MAIN',
          name: 'Main Storefront & Cold Shelf',
          racks: [
            { code: 'R1', shelves: ['S1', 'S2', 'S3'] },
            { code: 'R2', shelves: ['S1', 'S2'] },
          ],
          isDefault: true,
        },
        {
          companyId: company._id,
          branchId: secondaryBranch._id,
          code: 'WH-PUN',
          name: 'Pune Distribution Godown',
          racks: [{ code: 'G1', shelves: ['A1', 'A2', 'B1'] }],
          isDefault: false,
        },
      ]
    : [
        {
          companyId: company._id,
          branchId: hoBranch._id,
          code: 'WH-MAIN',
          name: 'Main Store Warehouse',
          racks: [
            { code: 'R1', shelves: ['S1', 'S2', 'S3'] },
            { code: 'R2', shelves: ['S1', 'S2'] },
          ],
          isDefault: true,
        },
      ];

  const createdWarehouses = await Warehouse.create(warehousesToCreate);
  const mainWh = createdWarehouses[0];
  const reserveWh = createdWarehouses[1] || mainWh;

  const roles = await Role.insertMany(
    ALL_USER_ROLES.map((rName) => ({
      companyId: company._id,
      name: rName,
      displayName: ROLE_METADATA[rName].label,
      permissions: ROLE_PERMISSIONS[rName],
    }))
  );

  const selectedRoleDoc = roles.find((r) => r.name === assignedRole) || roles.find((r) => r.name === 'OWNER')!;

  const ownerUser = await User.create({
    companyId: company._id,
    branchId: hoBranch._id,
    allowedBranchIds: createdBranches.map((b: { _id: unknown }) => b._id),
    roleId: selectedRoleDoc._id,
    roleName: selectedRoleDoc.name,
    roleNames: assignedRoles,
    accountCategory,
    name: params.ownerName.trim(),
    email: cleanEmail,
    phone: params.phone?.trim() || '',
    city: params.city?.trim() || '',
    pinCode: params.pinCode?.trim() || '',
    stateName: params.stateName?.trim() || 'Maharashtra',
    passwordHash: hashPassword(params.password),
    verificationStatus: initialVerificationStatus,
    panMasked,
    aadhaarMasked,
    kycConsentAccepted: Boolean(params.consentAccepted),
    kycConsentAt: params.consentAccepted ? new Date() : null,
  });

  // Always create a VerificationRecord (never stores full Aadhaar number or OTPs)
  const providerInfo = getVerificationProviderInfo();
  await VerificationRecord.create({
    userId: ownerUser._id,
    companyId: company._id,
    panMasked,
    panEncrypted: derivedPan ? encryptSensitive(derivedPan) : '',
    panHash: derivedPan ? hashValue(derivedPan) : '',
    panStatus: verificationRequired ? 'PENDING_VERIFICATION' : 'VERIFIED',
    panVerifiedAt: verificationRequired ? null : new Date(),
    aadhaarMasked,
    aadhaarLast4Hash: cleanAadhaarDigits.length >= 4 ? hashValue(cleanAadhaarDigits.slice(-4)) : '',
    aadhaarStatus: verificationRequired ? 'PENDING_VERIFICATION' : 'VERIFIED',
    aadhaarVerifiedAt: verificationRequired ? null : new Date(),
    overallStatus: initialVerificationStatus,
    providerName: providerInfo.providerName,
    isMockProvider: providerInfo.isMockProvider,
    consentAccepted: Boolean(params.consentAccepted),
    consentAt: params.consentAccepted ? new Date() : null,
    consentText: params.consentAccepted
      ? 'I consent to PAN & Aadhaar verification for activating my NEXINVEN workspace.'
      : '',
    activatedAt: verificationRequired ? null : new Date(),
    auditHistory: [
      {
        step: 'REGISTRATION',
        status: initialVerificationStatus,
        message: verificationRequired
          ? 'Account registered. Pending mandatory PAN & Aadhaar verification before workspace activation.'
          : 'Account registered and active.',
        providerName: providerInfo.providerName,
        isMockProvider: providerInfo.isMockProvider,
        timestamp: new Date(),
      },
    ],
  });

  await FinancialYear.create({
    companyId: company._id,
    label: '2026-27',
    startDate: new Date('2026-04-01T00:00:00.000Z'),
    endDate: new Date('2027-03-31T23:59:59.999Z'),
    isCurrent: true,
    openingEquity: paiseToDec128(params.seedSampleData ? toPaise(1500000) : 0),
  });

  await ensureSystemAccounts(String(company._id));

  if (params.seedSampleData) {
    await seedRetailBusinessData({
      companyId: String(company._id),
      branchId: String(hoBranch._id),
      warehouseId: String(mainWh._id),
      secondaryWarehouseId: String(reserveWh._id),
      ownerUserId: String(ownerUser._id),
    });
  }

  await recordAuditLog({
    companyId: String(company._id),
    branchId: String(hoBranch._id),
    userId: String(ownerUser._id),
    userEmail: ownerUser.email,
    action: 'REGISTER_BUSINESS',
    module: 'AUTH',
    entityId: String(company._id),
    summary: `Registered ${accountCategory.toLowerCase()} workspace "${company.name}" (${selectedRoleDoc.name})`,
  });

  return { company, branch: hoBranch, branches: createdBranches, user: ownerUser };
}

export async function bootstrapWorkspaceOwner(params: {
  companyName: string;
  gstin?: string;
  upiId?: string;
  ownerName: string;
  email: string;
  password: string;
  seedSampleData: boolean;
}) {
  return registerBusinessWorkspace(params);
}

export async function seedRetailBusinessData(params: {
  companyId: string;
  branchId: string;
  warehouseId: string;
  secondaryWarehouseId: string;
  ownerUserId: string;
}) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      // 1. Opening Capital Injection (Rs. 15,00,000 -> Cash 2,50,000 + Bank 12,50,000)
      await postJournalEntry(
        {
          companyId: params.companyId,
          branchId: params.branchId,
          voucherType: 'OPENING',
          narration: 'Opening Owner Capital Deposit for FY 2026-27',
          lines: [
            { accountCode: SYSTEM_ACCOUNT_CODES.CASH, debitPaise: toPaise(250000), creditPaise: 0 },
            { accountCode: SYSTEM_ACCOUNT_CODES.BANK, debitPaise: toPaise(1250000), creditPaise: 0 },
            { accountCode: SYSTEM_ACCOUNT_CODES.CAPITAL, debitPaise: 0, creditPaise: toPaise(1500000) },
          ],
          createdBy: params.ownerUserId,
        },
        session
      );

      // 2. Categories across all 4 retail specializations
      await Category.insertMany(
        [
          { companyId: params.companyId, name: 'Staples & Grains', segment: 'GROCERY', defaultHsn: '1006', defaultGstRate: 5 },
          { companyId: params.companyId, name: 'Packaged FMCG', segment: 'GROCERY', defaultHsn: '2106', defaultGstRate: 12 },
          { companyId: params.companyId, name: 'Paper & Binding Raw', segment: 'STATIONERY', defaultHsn: '4802', defaultGstRate: 12 },
          { companyId: params.companyId, name: 'Registers & Sets', segment: 'STATIONERY', defaultHsn: '4820', defaultGstRate: 12 },
          { companyId: params.companyId, name: 'Sports & Casual Shoes', segment: 'FOOTWEAR', defaultHsn: '6404', defaultGstRate: 12 },
          { companyId: params.companyId, name: 'Mens & Womens Apparel', segment: 'GARMENTS', defaultHsn: '6205', defaultGstRate: 12 },
        ],
        { session }
      );

      // 3. Products across all 4 segments
      const [salt, oil, sugar, maggi] = await Product.insertMany(
        [
          {
            companyId: params.companyId,
            segment: 'GROCERY',
            categoryName: 'Staples & Grains',
            brand: 'Tata',
            sku: 'KIR-SALT-1KG',
            barcode: '8901725121013',
            name: 'Tata Salt 1 kg',
            hsnCode: '2501',
            unit: 'PCS',
            mrp: paiseToDec128(toPaise(28)),
            purchasePrice: paiseToDec128(toPaise(16)),
            sellingPrice: paiseToDec128(toPaise(20)),
            gstRate: 0,
            isTaxInclusive: true,
            trackBatchExpiry: true,
            minStockAlert: 20,
          },
          {
            companyId: params.companyId,
            segment: 'GROCERY',
            categoryName: 'Staples & Grains',
            brand: 'Fortune',
            sku: 'KIR-OIL-1L',
            barcode: '8901317012345',
            name: 'Fortune Oil 1 Ltr',
            hsnCode: '1512',
            unit: 'LTR',
            mrp: paiseToDec128(toPaise(225)),
            purchasePrice: paiseToDec128(toPaise(175)),
            sellingPrice: paiseToDec128(toPaise(210)),
            gstRate: 5,
            isTaxInclusive: true,
            trackBatchExpiry: true,
            minStockAlert: 15,
          },
          {
            companyId: params.companyId,
            segment: 'GROCERY',
            categoryName: 'Staples & Grains',
            brand: 'Loose Kirana',
            sku: 'KIR-SUGAR-KG',
            barcode: '8900000100022',
            name: 'Loose Premium Sugar (Weight)',
            hsnCode: '1701',
            unit: 'KG',
            secondaryUnit: 'GM',
            conversionFactor: 1000,
            isLooseWeight: true,
            mrp: paiseToDec128(toPaise(52)),
            purchasePrice: paiseToDec128(toPaise(41)),
            sellingPrice: paiseToDec128(toPaise(48)),
            gstRate: 5,
            isTaxInclusive: true,
            minStockAlert: 25,
          },
          {
            companyId: params.companyId,
            segment: 'GROCERY',
            categoryName: 'Packaged FMCG',
            brand: 'Nestle',
            sku: 'KIR-MAGGI-70G',
            barcode: '8901058851234',
            name: 'Maggi 70g Masala',
            hsnCode: '1902',
            unit: 'PCS',
            mrp: paiseToDec128(toPaise(15)),
            purchasePrice: paiseToDec128(toPaise(12)),
            sellingPrice: paiseToDec128(toPaise(14)),
            gstRate: 12,
            isTaxInclusive: true,
            trackBatchExpiry: true,
            minStockAlert: 30,
          },
        ],
        { session }
      );

      // Book Binding & Stationery
      const [reamA4, spiralCoil, schoolBundle] = await Product.insertMany(
        [
          {
            companyId: params.companyId,
            segment: 'STATIONERY',
            categoryName: 'Paper & Binding Raw',
            brand: 'JK Copier',
            sku: 'STN-JK-A4-80',
            barcode: '8904031001122',
            name: 'JK A4 Copier Ream 80 GSM',
            hsnCode: '4802',
            unit: 'REAM',
            paperSize: 'A4',
            paperGsm: 80,
            isRawMaterial: true,
            mrp: paiseToDec128(toPaise(360)),
            purchasePrice: paiseToDec128(toPaise(265)),
            sellingPrice: paiseToDec128(toPaise(320)),
            gstRate: 12,
            isTaxInclusive: true,
            minStockAlert: 10,
          },
          {
            companyId: params.companyId,
            segment: 'STATIONERY',
            categoryName: 'Paper & Binding Raw',
            brand: 'BindPro',
            sku: 'STN-COIL-12MM',
            barcode: '8904031009988',
            name: 'Spiral Binding Coil 12mm Box',
            hsnCode: '3926',
            unit: 'BOX',
            isRawMaterial: true,
            mrp: paiseToDec128(toPaise(450)),
            purchasePrice: paiseToDec128(toPaise(310)),
            sellingPrice: paiseToDec128(toPaise(390)),
            gstRate: 18,
            isTaxInclusive: true,
            minStockAlert: 5,
          },
          {
            companyId: params.companyId,
            segment: 'STATIONERY',
            categoryName: 'Registers & Sets',
            brand: 'NexPrint',
            sku: 'STN-REG-200P',
            barcode: '8904031005544',
            name: 'Hardbound Register 200 Pages (Crown 70 GSM)',
            hsnCode: '4820',
            unit: 'PCS',
            paperSize: 'Crown',
            paperGsm: 70,
            mrp: paiseToDec128(toPaise(140)),
            purchasePrice: paiseToDec128(toPaise(88)),
            sellingPrice: paiseToDec128(toPaise(120)),
            gstRate: 12,
            isTaxInclusive: true,
            minStockAlert: 20,
          },
        ],
        { session }
      );

      // Footwear with Size/Color Variants
      const [runnerShoe] = await Product.insertMany(
        [
          {
            companyId: params.companyId,
            segment: 'FOOTWEAR',
            categoryName: 'Sports & Casual Shoes',
            brand: 'Campus',
            sku: 'FTW-CMP-402',
            barcode: '8907711220402',
            name: 'Campus Nitro Runner Art-402',
            articleNumber: 'ART-402',
            hsnCode: '6404',
            unit: 'PAIR',
            hasVariants: true,
            mrp: paiseToDec128(toPaise(1899)),
            purchasePrice: paiseToDec128(toPaise(1120)),
            sellingPrice: paiseToDec128(toPaise(1599)),
            gstRate: 12,
            isTaxInclusive: true,
            minStockAlert: 6,
          },
        ],
        { session }
      );

      const shoeVariants = await ProductVariant.insertMany(
        [
          {
            companyId: params.companyId,
            productId: runnerShoe._id,
            variantSku: 'FTW-CMP-402-UK7-BLK',
            barcode: '8907711220407',
            size: 'UK 7',
            color: 'Obsidian Black',
            mrp: paiseToDec128(toPaise(1899)),
            purchasePrice: paiseToDec128(toPaise(1120)),
            sellingPrice: paiseToDec128(toPaise(1599)),
          },
          {
            companyId: params.companyId,
            productId: runnerShoe._id,
            variantSku: 'FTW-CMP-402-UK8-BLK',
            barcode: '8907711220408',
            size: 'UK 8',
            color: 'Obsidian Black',
            mrp: paiseToDec128(toPaise(1899)),
            purchasePrice: paiseToDec128(toPaise(1120)),
            sellingPrice: paiseToDec128(toPaise(1599)),
          },
          {
            companyId: params.companyId,
            productId: runnerShoe._id,
            variantSku: 'FTW-CMP-402-UK9-BLU',
            barcode: '8907711220409',
            size: 'UK 9',
            color: 'Cobalt Blue',
            mrp: paiseToDec128(toPaise(1899)),
            purchasePrice: paiseToDec128(toPaise(1120)),
            sellingPrice: paiseToDec128(toPaise(1599)),
          },
        ],
        { session }
      );

      // Garments with Size/Color/Season Matrix
      const [linenShirt] = await Product.insertMany(
        [
          {
            companyId: params.companyId,
            segment: 'GARMENTS',
            categoryName: 'Mens & Womens Apparel',
            brand: 'FabIndia Craft',
            sku: 'GAR-LIN-880',
            barcode: '8905522008801',
            name: 'Woven Cotton-Linen Formal Shirt',
            designStyle: 'Mandarin Collar Slim',
            seasonCollection: 'Winter-Spring 2026',
            hsnCode: '6205',
            unit: 'PCS',
            hasVariants: true,
            mrp: paiseToDec128(toPaise(1499)),
            purchasePrice: paiseToDec128(toPaise(850)),
            sellingPrice: paiseToDec128(toPaise(1299)),
            gstRate: 12,
            isTaxInclusive: true,
            minStockAlert: 8,
          },
        ],
        { session }
      );

      const shirtVariants = await ProductVariant.insertMany(
        [
          {
            companyId: params.companyId,
            productId: linenShirt._id,
            variantSku: 'GAR-LIN-880-M-WHT',
            barcode: '8905522008811',
            size: 'M',
            color: 'Ivory White',
            mrp: paiseToDec128(toPaise(1499)),
            purchasePrice: paiseToDec128(toPaise(850)),
            sellingPrice: paiseToDec128(toPaise(1299)),
          },
          {
            companyId: params.companyId,
            productId: linenShirt._id,
            variantSku: 'GAR-LIN-880-L-NVY',
            barcode: '8905522008812',
            size: 'L',
            color: 'Navy Blue',
            mrp: paiseToDec128(toPaise(1499)),
            purchasePrice: paiseToDec128(toPaise(850)),
            sellingPrice: paiseToDec128(toPaise(1299)),
          },
        ],
        { session }
      );

      // 4. Suppliers & Customers
      const [supAbc, supGlobal, supShreeRam] = await Supplier.insertMany(
        [
          {
            companyId: params.companyId,
            name: 'ABC Traders',
            phone: '+91 98204 11220',
            gstin: '27AAACA8821B1Z2',
            stateCode: '27',
            address: 'APMC Grain Market, Vashi, Navi Mumbai',
          },
          {
            companyId: params.companyId,
            name: 'Global Enterprises',
            phone: '+91 98204 77880',
            gstin: '27AABCG5544C1Z8',
            stateCode: '27',
            address: 'MIDC Paper & Footwear Hub, Thane',
          },
          {
            companyId: params.companyId,
            name: 'Shree Ram Traders',
            phone: '+91 98192 33445',
            gstin: '27AADCS3321D1Z9',
            stateCode: '27',
            address: 'Kalbadevi Textile Market, Mumbai',
          },
        ],
        { session }
      );

      const [custRohan, custVidya] = await Customer.insertMany(
        [
          {
            companyId: params.companyId,
            name: 'Rohan Deshmukh',
            phone: '+91 98211 55443',
            stateCode: '27',
            address: 'Colaba, Mumbai',
            creditLimit: paiseToDec128(toPaise(25000)),
          },
          {
            companyId: params.companyId,
            name: 'Vidya Bharti College Trust',
            phone: '+91 98200 99887',
            gstin: '27AABTV1122E1Z4',
            stateCode: '27',
            address: 'Dadar West, Mumbai',
            creditLimit: paiseToDec128(toPaise(150000)),
          },
        ],
        { session }
      );

      // 5. Opening Stock Batches (including a near-expiry batch so Expiry Alerts work from real MongoDB data)
      const nearExpiry = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
      const nextYear = new Date(Date.now() + 300 * 24 * 60 * 60 * 1000);

      await addStockBatch(
        {
          companyId: params.companyId,
          branchId: params.branchId,
          warehouseId: params.warehouseId,
          productId: String(salt._id),
          batchNumber: 'SALT-B01',
          expiryDate: nextYear,
          qty: 120,
          unitCostPaise: toPaise(16),
          movementType: 'OPENING',
          notes: 'Opening kirana stock',
          createdBy: params.ownerUserId,
        },
        session
      );

      await addStockBatch(
        {
          companyId: params.companyId,
          branchId: params.branchId,
          warehouseId: params.warehouseId,
          productId: String(maggi._id),
          batchNumber: 'MAG-EXP14',
          expiryDate: nearExpiry,
          qty: 45,
          unitCostPaise: toPaise(12),
          movementType: 'OPENING',
          notes: 'Near-expiry batch (FEFO priority)',
          createdBy: params.ownerUserId,
        },
        session
      );

      await addStockBatch(
        {
          companyId: params.companyId,
          branchId: params.branchId,
          warehouseId: params.warehouseId,
          productId: String(sugar._id),
          batchNumber: 'SUG-LOOSE-1',
          qty: 85,
          unitCostPaise: toPaise(41),
          movementType: 'OPENING',
          notes: 'Loose sack stock (kg)',
          createdBy: params.ownerUserId,
        },
        session
      );

      await addStockBatch(
        {
          companyId: params.companyId,
          branchId: params.branchId,
          warehouseId: params.warehouseId,
          productId: String(reamA4._id),
          batchNumber: 'JK-A4-26',
          qty: 40,
          unitCostPaise: toPaise(265),
          movementType: 'OPENING',
          createdBy: params.ownerUserId,
        },
        session
      );

      await addStockBatch(
        {
          companyId: params.companyId,
          branchId: params.branchId,
          warehouseId: params.warehouseId,
          productId: String(spiralCoil._id),
          batchNumber: 'COIL-12',
          qty: 18,
          unitCostPaise: toPaise(310),
          movementType: 'OPENING',
          createdBy: params.ownerUserId,
        },
        session
      );

      await addStockBatch(
        {
          companyId: params.companyId,
          branchId: params.branchId,
          warehouseId: params.warehouseId,
          productId: String(schoolBundle._id),
          batchNumber: 'REG-26',
          qty: 65,
          unitCostPaise: toPaise(88),
          movementType: 'OPENING',
          createdBy: params.ownerUserId,
        },
        session
      );

      for (const sv of shoeVariants) {
        await addStockBatch(
          {
            companyId: params.companyId,
            branchId: params.branchId,
            warehouseId: params.warehouseId,
            productId: String(runnerShoe._id),
            variantId: String(sv._id),
            batchNumber: `FTW-${sv.size}`,
            qty: 12,
            unitCostPaise: toPaise(1120),
            movementType: 'OPENING',
            createdBy: params.ownerUserId,
          },
          session
        );
      }

      for (const gv of shirtVariants) {
        await addStockBatch(
          {
            companyId: params.companyId,
            branchId: params.branchId,
            warehouseId: params.warehouseId,
            productId: String(linenShirt._id),
            variantId: String(gv._id),
            batchNumber: `GAR-${gv.size}`,
            qty: 14,
            unitCostPaise: toPaise(850),
            movementType: 'OPENING',
            createdBy: params.ownerUserId,
          },
          session
        );
      }

      // 6. Real Purchases (including Matched + GSTR-2B Mismatched entries for Reconciliation)
      await createPurchaseTransaction(
        {
          companyId: params.companyId,
          branchId: params.branchId,
          warehouseId: params.warehouseId,
          supplierId: String(supAbc._id),
          supplierBillNo: 'INV-1245',
          paidAmount: 0,
          gstr2bStatus: 'MISSING_IN_2B',
          gstr2bReportedAmount: 0,
          items: [{ productId: String(oil._id), qty: 300, unitCost: 175, batchNumber: 'OIL-26B', expiryDate: nextYear.toISOString() }],
          createdBy: params.ownerUserId,
        },
        session
      );

      await createPurchaseTransaction(
        {
          companyId: params.companyId,
          branchId: params.branchId,
          warehouseId: params.warehouseId,
          supplierId: String(supGlobal._id),
          supplierBillNo: 'INV-1260',
          paidAmount: 20000,
          paymentMode: 'BANK_TRANSFER',
          gstr2bStatus: 'VALUE_MISMATCH',
          gstr2bReportedAmount: 48500,
          items: [{ productId: String(reamA4._id), qty: 150, unitCost: 265, batchNumber: 'JK-BATCH-9' }],
          createdBy: params.ownerUserId,
        },
        session
      );

      await createPurchaseTransaction(
        {
          companyId: params.companyId,
          branchId: params.branchId,
          warehouseId: params.warehouseId,
          supplierId: String(supShreeRam._id),
          supplierBillNo: 'INV-1278',
          paidAmount: 45000,
          paymentMode: 'BANK_TRANSFER',
          gstr2bStatus: 'MATCHED',
          items: [{ productId: String(linenShirt._id), variantId: String(shirtVariants[0]._id), qty: 40, unitCost: 850, batchNumber: 'GAR-NEW' }],
          createdBy: params.ownerUserId,
        },
        session
      );

      // 7. Real Completed Sales
      await createSaleTransaction(
        {
          companyId: params.companyId,
          branchId: params.branchId,
          warehouseId: params.warehouseId,
          documentType: 'POS_BILL',
          customerId: String(custRohan._id),
          items: [
            { productId: String(salt._id), qty: 2 },
            { productId: String(oil._id), qty: 1 },
            { productId: String(maggi._id), qty: 5 },
          ],
          payments: [{ mode: 'UPI', amount: 320, reference: 'UPI-661209' }],
          createdBy: params.ownerUserId,
        },
        session
      );

      await createSaleTransaction(
        {
          companyId: params.companyId,
          branchId: params.branchId,
          warehouseId: params.warehouseId,
          documentType: 'TAX_INVOICE',
          customerId: String(custVidya._id),
          items: [
            { productId: String(reamA4._id), qty: 20 },
            { productId: String(schoolBundle._id), qty: 40 },
          ],
          payments: [{ mode: 'BANK_TRANSFER', amount: 6000, reference: 'NEFT-8841' }],
          createdBy: params.ownerUserId,
        },
        session
      );

      // 8. Binding Job Order (Stationery)
      await JobOrder.create(
        [
          {
            companyId: params.companyId,
            branchId: params.branchId,
            jobNumber: 'JOB-2601',
            customerId: custVidya._id,
            customerName: custVidya.name,
            title: '250 Spiral Lab Manuals (80 GSM A4)',
            bindingType: 'SPIRAL',
            paperSize: 'A4',
            paperGsm: 80,
            targetQty: 250,
            status: 'IN_PROGRESS',
            materialsConsumed: [
              { productId: reamA4._id, productName: reamA4.name, qty: 10, unitCost: paiseToDec128(toPaise(265)) },
              { productId: spiralCoil._id, productName: spiralCoil.name, qty: 3, unitCost: paiseToDec128(toPaise(310)) },
            ],
            laborCharge: paiseToDec128(toPaise(3500)),
            totalJobPrice: paiseToDec128(toPaise(7080)),
            dueDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000),
            createdBy: params.ownerUserId,
          },
        ],
        { session }
      );

      // 9. Licenses & Compliance Documents
      await License.insertMany(
        [
          {
            companyId: params.companyId,
            branchId: params.branchId,
            licenseType: 'GST_REGISTRATION',
            title: 'GST Certificate (Form GST REG-06)',
            registrationNumber: '27AABCS1429B1Z5',
            issuingAuthority: 'Goods and Services Tax Network',
            issueDate: new Date('2021-07-01'),
            expiryDate: null,
            status: 'ACTIVE',
          },
          {
            companyId: params.companyId,
            branchId: params.branchId,
            licenseType: 'FSSAI',
            title: 'FSSAI Retail Grocery License',
            registrationNumber: '11524001000892',
            issuingAuthority: 'Food Safety & Standards Authority of India',
            issueDate: new Date('2024-01-15'),
            expiryDate: new Date(Date.now() + 22 * 24 * 60 * 60 * 1000),
            reminderDaysBefore: 30,
            status: 'EXPIRING_SOON',
          },
          {
            companyId: params.companyId,
            branchId: params.branchId,
            licenseType: 'TRADE_LICENSE',
            title: 'BMC Municipal Shop & Trade License',
            registrationNumber: 'BMC-TL-2026-88412',
            issuingAuthority: 'Brihanmumbai Municipal Corporation',
            issueDate: new Date('2025-04-01'),
            expiryDate: new Date('2027-03-31'),
            status: 'ACTIVE',
          },
        ],
        { session }
      );

      // 10. Contacts (Business Partners + Private Owner Contact)
      await Contact.insertMany(
        [
          {
            companyId: params.companyId,
            ownerUserId: params.ownerUserId,
            category: 'BUSINESS_PARTNER',
            isPrivate: false,
            name: 'CA Rajeshwari Iyer',
            companyName: 'Iyer & Associates Chartered Accountants',
            phones: ['+91 98203 11400', '+91 22 2265 8810'],
            emails: ['rajeshwari@iyerca.in'],
            notes: 'Monthly GSTR-1 / 3B & financial audit partner',
          },
          {
            companyId: params.companyId,
            ownerUserId: params.ownerUserId,
            category: 'PRIVATE',
            isPrivate: true,
            name: 'Vikramaditya Mehta (Private Angel Investor)',
            companyName: 'Mehta Family Office',
            phones: ['+91 98200 10101'],
            emails: ['v.mehta@familyoffice.in'],
            notes: 'Private expansion credit line discussion — owner eyes only',
          },
        ],
        { session }
      );
    });
  } finally {
    await session.endSession();
  }
}
