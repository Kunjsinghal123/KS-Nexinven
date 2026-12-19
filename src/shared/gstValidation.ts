export const INDIAN_STATE_CODES: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Old)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
};

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function computeGstinCheckDigit(gstin14: string): string {
  let factor = 2;
  let sum = 0;
  const codePoint = (ch: string) => GSTIN_CHARS.indexOf(ch);
  for (let i = gstin14.length - 1; i >= 0; i--) {
    let cp = codePoint(gstin14[i]);
    if (cp < 0) return '';
    let digit = factor * cp;
    factor = factor === 2 ? 1 : 2;
    digit = Math.floor(digit / 36) + (digit % 36);
    sum += digit;
  }
  const checkCodePoint = (36 - (sum % 36)) % 36;
  return GSTIN_CHARS[checkCodePoint] || '';
}

export interface GstinValidationResult {
  gstin: string;
  validFormat: boolean;
  validStateCode: boolean;
  validChecksum: boolean;
  stateCode: string;
  stateName: string;
  pan: string;
  error?: string;
}

export function validateGstin(raw: string): GstinValidationResult {
  const gstin = String(raw || '').trim().toUpperCase();
  if (!gstin) {
    return {
      gstin: '',
      validFormat: false,
      validStateCode: false,
      validChecksum: false,
      stateCode: '',
      stateName: '',
      pan: '',
      error: 'GSTIN is empty',
    };
  }
  const validFormat = GSTIN_REGEX.test(gstin);
  const stateCode = gstin.slice(0, 2);
  const validStateCode = Boolean(INDIAN_STATE_CODES[stateCode]);
  const pan = gstin.length >= 12 ? gstin.slice(2, 12) : '';
  const validChecksum = validFormat && computeGstinCheckDigit(gstin.slice(0, 14)) === gstin[14];

  let error: string | undefined;
  if (!validFormat) {
    error = 'GSTIN must be 15 alphanumeric characters (e.g. 27AABCS1429B1Z5)';
  } else if (!validStateCode) {
    error = `Unknown Indian GST state code "${stateCode}"`;
  }

  return {
    gstin,
    validFormat,
    validStateCode,
    validChecksum,
    stateCode,
    stateName: INDIAN_STATE_CODES[stateCode] || '',
    pan,
    error,
  };
}

export function validateHsnSac(raw: string): { valid: boolean; code: string; reason?: string } {
  const code = String(raw || '').trim();
  if (!code || code === '0000' || code === '-') {
    return { valid: false, code, reason: 'Missing or placeholder HSN/SAC code' };
  }
  if (!/^\d{4}(\d{2})?(\d{2})?$/.test(code)) {
    return { valid: false, code, reason: 'HSN/SAC must be 4, 6, or 8 digits' };
  }
  return { valid: true, code };
}

export function validateVehicleNumber(raw: string): boolean {
  const cleaned = String(raw || '').trim().toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/.test(cleaned);
}
