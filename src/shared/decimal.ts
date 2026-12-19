/**
 * Decimal-safe monetary and quantity arithmetic for NEXINVEN ERP.
 * All currency math uses integer paise (1 INR = 100 paise) to prevent
 * IEEE-754 floating-point drift in double-entry accounting and GST calculations.
 */

export function toPaise(amount: number | string): number {
  if (typeof amount === 'number') {
    if (!Number.isFinite(amount)) return 0;
    return Math.round(amount * 100);
  }
  const cleaned = String(amount).replace(/,/g, '').trim();
  if (!cleaned) return 0;
  const negative = cleaned.startsWith('-');
  const unsigned = negative ? cleaned.slice(1) : cleaned;
  const [wholePart = '0', fracPart = ''] = unsigned.split('.');
  const whole = parseInt(wholePart.replace(/\D/g, '') || '0', 10);
  const paddedFrac = (fracPart.replace(/\D/g, '') + '00').slice(0, 2);
  const frac = parseInt(paddedFrac, 10);
  const total = whole * 100 + frac;
  return negative ? -total : total;
}

export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

export function paiseToFixed(paise: number): string {
  const negative = paise < 0;
  const abs = Math.abs(Math.round(paise));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

export function formatINR(amount: number | string): string {
  const num = typeof amount === 'string' ? parseFloat(amount) : amount;
  if (!Number.isFinite(num)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatINRCompact(amount: number): string {
  if (!Number.isFinite(amount)) return '₹0';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export interface GstLineCalculation {
  taxablePaise: number;
  discountPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
  lineTotalPaise: number;
}

/**
 * Calculates GST breakup in integer paise.
 * Supports tax-exclusive and tax-inclusive (MRP) retail pricing.
 */
export function calculateGstLine(params: {
  qty: number;
  unitPricePaise: number;
  discountPercent?: number;
  discountPaise?: number;
  gstRatePercent: number;
  isInterState: boolean;
  isTaxInclusive?: boolean;
}): GstLineCalculation {
  const {
    qty,
    unitPricePaise,
    discountPercent = 0,
    discountPaise: explicitDiscountPaise = 0,
    gstRatePercent,
    isInterState,
    isTaxInclusive = false,
  } = params;

  const grossPaise = Math.round(qty * unitPricePaise);
  const pctDiscount = Math.round((grossPaise * discountPercent) / 100);
  const discountPaise = Math.min(grossPaise, pctDiscount + explicitDiscountPaise);
  const netAfterDiscount = Math.max(0, grossPaise - discountPaise);

  let taxablePaise = netAfterDiscount;
  let totalTaxPaise = 0;

  if (gstRatePercent > 0) {
    if (isTaxInclusive) {
      taxablePaise = Math.round((netAfterDiscount * 100) / (100 + gstRatePercent));
      totalTaxPaise = netAfterDiscount - taxablePaise;
    } else {
      totalTaxPaise = Math.round((taxablePaise * gstRatePercent) / 100);
    }
  }

  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;

  if (isInterState) {
    igstPaise = totalTaxPaise;
  } else {
    cgstPaise = Math.floor(totalTaxPaise / 2);
    sgstPaise = totalTaxPaise - cgstPaise;
  }

  return {
    taxablePaise,
    discountPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    totalTaxPaise,
    lineTotalPaise: taxablePaise + totalTaxPaise,
  };
}
