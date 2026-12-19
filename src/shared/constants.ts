export type RetailSegment =
  | 'GROCERY'
  | 'STATIONERY'
  | 'FOOTWEAR'
  | 'GARMENTS'
  | 'GENERAL_RETAIL';

export type AccountCategory = 'BUSINESS' | 'PROFESSIONAL';

export type VerificationStatus =
  | 'PENDING_VERIFICATION'
  | 'IN_PROGRESS'
  | 'VERIFIED'
  | 'FAILED'
  | 'REVERIFICATION_REQUIRED';

export type UserRoleName =
  // 5 Business Subcategories
  | 'OWNER'
  | 'MANAGER'
  | 'STAFF_MEMBER'
  | 'SALES_EXECUTIVE'
  | 'DELIVERY_STAFF'
  // 6 Professional Subcategories
  | 'CHARTERED_ACCOUNTANT'
  | 'TAX_PRACTITIONER'
  | 'ADVOCATE'
  | 'CONSULTANT_CS'
  | 'COMPLIANCE_EXECUTIVE'
  | 'LEGAL_EXECUTIVE'
  // Legacy roles preserved for backward compatibility
  | 'ACCOUNTANT'
  | 'INVENTORY_MANAGER'
  | 'POS_CASHIER';

export const ALL_USER_ROLES: UserRoleName[] = [
  'OWNER',
  'MANAGER',
  'STAFF_MEMBER',
  'SALES_EXECUTIVE',
  'DELIVERY_STAFF',
  'CHARTERED_ACCOUNTANT',
  'TAX_PRACTITIONER',
  'ADVOCATE',
  'CONSULTANT_CS',
  'COMPLIANCE_EXECUTIVE',
  'LEGAL_EXECUTIVE',
  'ACCOUNTANT',
  'INVENTORY_MANAGER',
  'POS_CASHIER',
];

export const BUSINESS_ONBOARDING_ROLES: UserRoleName[] = [
  'OWNER',
  'MANAGER',
  'STAFF_MEMBER',
  'SALES_EXECUTIVE',
  'DELIVERY_STAFF',
];

export const PROFESSIONAL_ONBOARDING_ROLES: UserRoleName[] = [
  'CHARTERED_ACCOUNTANT',
  'TAX_PRACTITIONER',
  'ADVOCATE',
  'CONSULTANT_CS',
  'COMPLIANCE_EXECUTIVE',
  'LEGAL_EXECUTIVE',
];

export interface RoleMetadata {
  label: string;
  category: AccountCategory;
  description: string;
  isLegacy?: boolean;
}

export const ROLE_METADATA: Record<UserRoleName, RoleMetadata> = {
  OWNER: {
    label: 'Owner / Business Admin',
    category: 'BUSINESS',
    description: 'Full access to business operations, finance, compliance, team permissions, and payments.',
  },
  MANAGER: {
    label: 'Manager',
    category: 'BUSINESS',
    description: 'Manage daily sales, purchases, inventory, deliveries, and team approvals.',
  },
  STAFF_MEMBER: {
    label: 'Staff Member',
    category: 'BUSINESS',
    description: 'Basic access to assigned tasks, billing support, and inventory lookup.',
  },
  SALES_EXECUTIVE: {
    label: 'Sales Executive',
    category: 'BUSINESS',
    description: 'Create quotations, proforma invoices, sales orders, POS bills, and manage customers.',
  },
  DELIVERY_STAFF: {
    label: 'Delivery Staff',
    category: 'BUSINESS',
    description: 'View assigned delivery orders and update dispatch, completion, and proof of delivery.',
  },
  CHARTERED_ACCOUNTANT: {
    label: 'Chartered Accountant (CA)',
    category: 'PROFESSIONAL',
    description: 'Manage client financials, audits, GST reconciliation, ITR/compliance calendars, and documents.',
  },
  TAX_PRACTITIONER: {
    label: 'Tax Practitioner',
    category: 'PROFESSIONAL',
    description: 'Prepare GST, TDS/TCS, and tax compliance schedules for clients.',
  },
  ADVOCATE: {
    label: 'Advocate',
    category: 'PROFESSIONAL',
    description: 'Manage legal clients, active cases, court hearings, and case documents.',
  },
  CONSULTANT_CS: {
    label: 'Consultant / Company Secretary (CS)',
    category: 'PROFESSIONAL',
    description: 'Handle ROC/MCA filings, corporate compliance calendars, and advisory clients.',
  },
  COMPLIANCE_EXECUTIVE: {
    label: 'Compliance Executive',
    category: 'PROFESSIONAL',
    description: 'Track statutory licenses, filing tasks, client documentation, and deadlines.',
  },
  LEGAL_EXECUTIVE: {
    label: 'Legal Executive',
    category: 'PROFESSIONAL',
    description: 'Support legal case tracking, hearing schedules, notices, and client records.',
  },
  ACCOUNTANT: {
    label: 'Accountant (Legacy)',
    category: 'BUSINESS',
    description: 'Access ledgers, financial reports, GST reconciliation, and accounting XML exchange.',
    isLegacy: true,
  },
  INVENTORY_MANAGER: {
    label: 'Inventory Manager (Legacy)',
    category: 'BUSINESS',
    description: 'Manage products, batches, warehouses, purchases, and damaged stock records.',
    isLegacy: true,
  },
  POS_CASHIER: {
    label: 'POS Cashier (Legacy)',
    category: 'BUSINESS',
    description: 'Counter billing, returns, customer lookup, and basic stock checks.',
    isLegacy: true,
  },
};

export type PermissionKey =
  | 'dashboard:view'
  | 'finance:read'
  | 'finance:write'
  | 'gst:read'
  | 'gst:write'
  | 'inventory:read'
  | 'inventory:write'
  | 'inventory:damaged'
  | 'pos:sell'
  | 'pos:return'
  | 'sales:orders'
  | 'contacts:read'
  | 'contacts:write'
  | 'contacts:private'
  | 'licenses:read'
  | 'licenses:write'
  | 'migration:run'
  | 'admin:users'
  | 'admin:backup'
  | 'admin:settings'
  | 'admin:data_management'
  | 'payments:configure'
  | 'approvals:manage'
  | 'ecosystem:read'
  | 'ecosystem:write'
  | 'deliveries:read'
  | 'deliveries:write'
  | 'deliveries:assigned'
  | 'professional:clients'
  | 'professional:cases'
  | 'professional:compliance';

export const ALL_PERMISSIONS: PermissionKey[] = [
  'dashboard:view',
  'finance:read',
  'finance:write',
  'gst:read',
  'gst:write',
  'inventory:read',
  'inventory:write',
  'inventory:damaged',
  'pos:sell',
  'pos:return',
  'sales:orders',
  'contacts:read',
  'contacts:write',
  'contacts:private',
  'licenses:read',
  'licenses:write',
  'migration:run',
  'admin:users',
  'admin:backup',
  'admin:settings',
  'admin:data_management',
  'payments:configure',
  'approvals:manage',
  'ecosystem:read',
  'ecosystem:write',
  'deliveries:read',
  'deliveries:write',
  'deliveries:assigned',
  'professional:clients',
  'professional:cases',
  'professional:compliance',
];

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  'dashboard:view': 'View Dashboard',
  'finance:read': 'View Finance & Ledgers',
  'finance:write': 'Post Vouchers & Expenses',
  'gst:read': 'View Tax & Compliance',
  'gst:write': 'Manage GST & XML Exchange',
  'inventory:read': 'View Inventory & Batches',
  'inventory:write': 'Manage Products & Stock',
  'inventory:damaged': 'Record Damaged Stock',
  'pos:sell': 'Create Bills & POS Sales',
  'pos:return': 'Process Sales Returns',
  'sales:orders': 'Create Quotations & Sales Orders',
  'contacts:read': 'View Directory & Licenses',
  'contacts:write': 'Edit Contacts',
  'contacts:private': 'Access Private Directory',
  'licenses:read': 'View Licenses',
  'licenses:write': 'Manage Licenses',
  'migration:run': 'Run Data Import / Migration',
  'admin:users': 'Manage Staff & Permissions',
  'admin:backup': 'Manage Backups',
  'admin:settings': 'Edit Workspace Settings',
  'admin:data_management': 'Reset / Export Workspace Data',
  'payments:configure': 'Configure UPI & Bank Settings',
  'approvals:manage': 'Approve Shared Documents & Orders',
  'ecosystem:read': 'View Connected Trade Network',
  'ecosystem:write': 'Share & Respond to Trade Documents',
  'deliveries:read': 'View All Deliveries',
  'deliveries:write': 'Assign & Manage Deliveries',
  'deliveries:assigned': 'Update Own Assigned Deliveries',
  'professional:clients': 'Manage Professional Clients',
  'professional:cases': 'Manage Legal Cases & Hearings',
  'professional:compliance': 'Manage Compliance Calendar & Tasks',
};

export const ROLE_PERMISSIONS: Record<UserRoleName, PermissionKey[]> = {
  OWNER: [...ALL_PERMISSIONS],
  MANAGER: [
    'dashboard:view',
    'finance:read',
    'gst:read',
    'inventory:read',
    'inventory:write',
    'inventory:damaged',
    'pos:sell',
    'pos:return',
    'sales:orders',
    'contacts:read',
    'contacts:write',
    'licenses:read',
    'licenses:write',
    'migration:run',
    'approvals:manage',
    'ecosystem:read',
    'ecosystem:write',
    'deliveries:read',
    'deliveries:write',
  ],
  STAFF_MEMBER: [
    'dashboard:view',
    'inventory:read',
    'pos:sell',
    'contacts:read',
    'deliveries:assigned',
  ],
  SALES_EXECUTIVE: [
    'dashboard:view',
    'inventory:read',
    'pos:sell',
    'sales:orders',
    'contacts:read',
    'contacts:write',
    'ecosystem:read',
    'ecosystem:write',
    'deliveries:read',
  ],
  DELIVERY_STAFF: [
    'dashboard:view',
    'deliveries:assigned',
  ],
  CHARTERED_ACCOUNTANT: [
    'dashboard:view',
    'finance:read',
    'finance:write',
    'gst:read',
    'gst:write',
    'inventory:read',
    'contacts:read',
    'contacts:write',
    'licenses:read',
    'licenses:write',
    'migration:run',
    'ecosystem:read',
    'professional:clients',
    'professional:compliance',
  ],
  TAX_PRACTITIONER: [
    'dashboard:view',
    'finance:read',
    'gst:read',
    'gst:write',
    'contacts:read',
    'contacts:write',
    'licenses:read',
    'professional:clients',
    'professional:compliance',
  ],
  ADVOCATE: [
    'dashboard:view',
    'contacts:read',
    'contacts:write',
    'licenses:read',
    'licenses:write',
    'professional:clients',
    'professional:cases',
    'professional:compliance',
  ],
  CONSULTANT_CS: [
    'dashboard:view',
    'finance:read',
    'gst:read',
    'contacts:read',
    'contacts:write',
    'licenses:read',
    'licenses:write',
    'professional:clients',
    'professional:compliance',
  ],
  COMPLIANCE_EXECUTIVE: [
    'dashboard:view',
    'gst:read',
    'contacts:read',
    'contacts:write',
    'licenses:read',
    'licenses:write',
    'professional:clients',
    'professional:compliance',
  ],
  LEGAL_EXECUTIVE: [
    'dashboard:view',
    'contacts:read',
    'contacts:write',
    'licenses:read',
    'professional:clients',
    'professional:cases',
  ],
  // Legacy roles preserved
  ACCOUNTANT: [
    'dashboard:view',
    'finance:read',
    'finance:write',
    'gst:read',
    'gst:write',
    'inventory:read',
    'contacts:read',
    'contacts:write',
    'licenses:read',
    'migration:run',
    'ecosystem:read',
  ],
  INVENTORY_MANAGER: [
    'dashboard:view',
    'inventory:read',
    'inventory:write',
    'inventory:damaged',
    'contacts:read',
    'contacts:write',
    'licenses:read',
    'migration:run',
    'ecosystem:read',
    'deliveries:read',
  ],
  POS_CASHIER: [
    'dashboard:view',
    'inventory:read',
    'pos:sell',
    'pos:return',
    'sales:orders',
    'contacts:read',
    'contacts:write',
  ],
};

export function getBasePermissionsForRoles(roleNames: UserRoleName[]): PermissionKey[] {
  const base = new Set<PermissionKey>();
  for (const r of roleNames) {
    for (const p of ROLE_PERMISSIONS[r] || []) {
      base.add(p);
    }
  }
  return Array.from(base);
}

export function computeEffectivePermissions(
  roleNameOrNames: UserRoleName | UserRoleName[],
  customPermissions?: string[] | null,
  revokedPermissions?: string[] | null
): PermissionKey[] {
  const roles = Array.isArray(roleNameOrNames) ? roleNameOrNames : [roleNameOrNames];
  const base = new Set<string>(getBasePermissionsForRoles(roles));
  for (const p of customPermissions || []) {
    if ((ALL_PERMISSIONS as string[]).includes(p)) {
      base.add(p);
    }
  }
  for (const r of revokedPermissions || []) {
    base.delete(r);
  }
  return Array.from(base) as PermissionKey[];
}

export const RETAIL_SEGMENT_LABELS: Record<RetailSegment, string> = {
  GROCERY: 'Grocery & General Store',
  STATIONERY: 'Stationery & Book Binding',
  FOOTWEAR: 'Footwear',
  GARMENTS: 'Garments & Apparel',
  GENERAL_RETAIL: 'General Retail',
};

export const BUSINESS_CATEGORIES = [
  'Grocery & Kirana',
  'Manufacturing',
  'Wholesale & Distribution',
  'Stationery & Book Binding',
  'Footwear & Apparel',
  'Garments & Textiles',
  'Electronics & Hardware',
  'Pharmacy & Healthcare',
  'Food & Beverages',
  'FMCG & Dairy',
  'Logistics & Transport',
  'Construction & Building Materials',
  'Services & Consulting',
  'Accounting & Audit Practice',
  'Legal Practice',
  'Tax & Compliance Advisory',
  'Other',
] as const;

export const INDIAN_STATES = [
  { code: '01', name: 'Jammu and Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
] as const;

export const GST_SLABS = [0, 5, 12, 18, 28] as const;

export const SYSTEM_ACCOUNT_CODES = {
  CASH: '1001',
  BANK: '1002',
  BANK_UPI: '1002',
  RECEIVABLE: '1101',
  ACCOUNTS_RECEIVABLE: '1101',
  INVENTORY: '1201',
  INPUT_CGST: '1301',
  INPUT_SGST: '1302',
  INPUT_IGST: '1303',
  PAYABLE: '2001',
  ACCOUNTS_PAYABLE: '2001',
  OUTPUT_CGST: '2101',
  OUTPUT_SGST: '2102',
  OUTPUT_IGST: '2103',
  CAPITAL: '3001',
  SALES: '4001',
  PURCHASE: '5001',
  COGS: '5002',
  EXPENSE: '6001',
  OPERATING_EXPENSES: '6001',
} as const;
