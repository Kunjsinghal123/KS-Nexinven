import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { UserRoleName } from '../../shared/constants';

// Runtime key fallbacks when environment keys are not configured
const RUNTIME_JWT_SECRET = crypto.randomBytes(32).toString('hex');
const RUNTIME_FIELD_KEY = crypto.randomBytes(32);

function getJwtSecret(): string {
  return process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16
    ? process.env.JWT_SECRET.trim()
    : RUNTIME_JWT_SECRET;
}

function getFieldEncryptionKey(): Buffer {
  const raw = process.env.FIELD_ENCRYPTION_KEY?.trim();
  if (raw && raw.length >= 16) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  return RUNTIME_FIELD_KEY;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

/**
 * Encrypts sensitive PII (e.g., PAN) using AES-256-GCM.
 * Never used to persist full Aadhaar numbers.
 */
export function encryptSensitive(plainText: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getFieldEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSensitive(cipherText: string): string {
  const parts = cipherText.split(':');
  if (parts.length !== 3) return '';
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getFieldEncryptionKey(),
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function hashValue(value: string): string {
  return crypto
    .createHash('sha256')
    .update(`${value.trim().toUpperCase()}::nexinven`)
    .digest('hex');
}

export function maskPan(pan: string): string {
  const clean = pan.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length < 10) return clean ? 'XXXXX****X' : '';
  return `${clean.slice(0, 3)}XX${clean.slice(5, 9)}${clean.slice(9)}`;
}

export function maskAadhaar(aadhaar: string): string {
  const digits = aadhaar.replace(/\D/g, '');
  if (digits.length < 4) return 'XXXX-XXXX-XXXX';
  return `XXXX-XXXX-${digits.slice(-4)}`;
}

export function generateResetToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  return { rawToken, tokenHash };
}

export interface AuthTokenPayload {
  userId: string;
  email: string;
  role: UserRoleName;
  companyId: string;
  branchId: string;
}

export function signAuthToken(payload: AuthTokenPayload, rememberMe = false): string {
  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: rememberMe ? '7d' : '12h',
    issuer: 'nexinven-erp',
  });
}

export function verifyAuthToken(token: string): AuthTokenPayload {
  const decoded = jwt.verify(token, getJwtSecret(), { issuer: 'nexinven-erp' });
  if (typeof decoded === 'string') {
    throw new Error('Invalid token payload');
  }
  return decoded as AuthTokenPayload;
}

/**
 * Recursively strips MongoDB operator keys ($gt, $ne, $where, etc.) and prototype keys
 * from untrusted request objects to block NoSQL injection.
 */
export function sanitizeNoSql<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeNoSql(item)) as unknown as T;
  }
  if (typeof input === 'object' && !(input instanceof Date)) {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (k.startsWith('$') || k === '__proto__' || k === 'constructor' || k === 'prototype') {
        continue;
      }
      clean[k] = sanitizeNoSql(v);
    }
    return clean as T;
  }
  return input;
}
