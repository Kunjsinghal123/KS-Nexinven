import crypto from 'crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { Branch, Company, PasswordResetToken, Role, User, VerificationRecord } from '../models';
import {
  encryptSensitive,
  generateResetToken,
  hashPassword,
  hashValue,
  maskAadhaar,
  maskPan,
  signAuthToken,
  verifyPassword,
} from '../utils/crypto';
import { AuthenticatedRequest, requireAuth, requirePermission } from '../middleware/auth';
import { registerBusinessWorkspace } from '../services/seedService';
import { recordAuditLog } from '../services/accountingService';
import {
  getIdentityVerificationProvider,
  getVerificationProviderInfo,
} from '../services/verificationService';
import {
  ALL_PERMISSIONS,
  ALL_USER_ROLES,
  computeEffectivePermissions,
  ROLE_METADATA,
  UserRoleName,
  VerificationStatus,
} from '../../shared/constants';

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 80,
  skip: () => process.env.VITEST === 'true' || process.env.NODE_ENV === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please wait a few minutes.' },
});

function serializeAuthUser(user: {
  _id: unknown;
  name: string;
  email: string;
  phone?: string;
  roleName: string;
  roleNames?: string[];
  accountCategory?: string;
  verificationStatus?: string;
  panMasked?: string;
  aadhaarMasked?: string;
  customPermissions?: string[];
  revokedPermissions?: string[];
  companyId: unknown;
  branchId: unknown;
}) {
  const roleName = user.roleName as UserRoleName;
  const roles: UserRoleName[] =
    Array.isArray(user.roleNames) && user.roleNames.length > 0
      ? (Array.from(new Set([roleName, ...(user.roleNames as UserRoleName[])])) as UserRoleName[])
      : [roleName];
  const permissions = computeEffectivePermissions(
    roles,
    user.customPermissions,
    user.revokedPermissions
  );
  return {
    _id: String(user._id),
    userId: String(user._id),
    name: user.name,
    email: user.email,
    phone: user.phone || '',
    role: roleName,
    roles,
    accountCategory: (user.accountCategory || ROLE_METADATA[roleName]?.category || 'BUSINESS') as 'BUSINESS' | 'PROFESSIONAL',
    verificationStatus: (user.verificationStatus || 'VERIFIED') as VerificationStatus,
    panMasked: user.panMasked || '',
    aadhaarMasked: user.aadhaarMasked || '',
    permissions,
    companyId: String(user.companyId),
    branchId: String(user.branchId),
  };
}

authRouter.get('/status', async (_req, res, next) => {
  try {
    const userCount = await User.countDocuments();
    const googleConfigured = Boolean(
      process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim()
    );
    res.json({
      needsBootstrap: userCount === 0,
      allowSelfSignup: true,
      googleConfigured,
      verificationProvider: getVerificationProviderInfo(),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/google/status', (_req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
  const hasSecret = Boolean(process.env.GOOGLE_CLIENT_SECRET?.trim());
  res.json({
    configured: Boolean(clientId && hasSecret),
    clientId: clientId || null,
    message:
      clientId && hasSecret
        ? 'Google OAuth is configured.'
        : 'Google OAuth is not configured on this server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env to enable live Google Sign-In.',
  });
});

/**
 * Verifies a real Google ID token against Google's tokeninfo endpoint when configured,
 * linking existing accounts by verified email without duplicating records.
 */
authRouter.post('/google', authLimiter, async (req, res, next) => {
  try {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      res.status(501).json({
        error:
          'Google Sign-In is not yet configured. Please add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to your server environment variables, or sign in with Email/Mobile and Password.',
      });
      return;
    }
    const { idToken } = z.object({ idToken: z.string().min(20) }).parse(req.body);
    const verifyRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
    );
    if (!verifyRes.ok) {
      res.status(401).json({ error: 'Invalid Google identity token' });
      return;
    }
    const payload = (await verifyRes.json()) as {
      aud?: string;
      sub?: string;
      email?: string;
      email_verified?: string;
      name?: string;
    };
    if (payload.aud !== clientId || !payload.email || payload.email_verified !== 'true' || !payload.sub) {
      res.status(401).json({ error: 'Google token audience or email verification check failed' });
      return;
    }

    const email = payload.email.toLowerCase().trim();
    let user = await User.findOne({ $or: [{ googleSub: payload.sub }, { email }], isDeleted: false });
    if (!user) {
      res.status(404).json({
        error: 'No NEXINVEN account is linked to this Google email yet. Please use Create Account first with PAN or Aadhaar verification.',
        code: 'ACCOUNT_NOT_FOUND',
        email,
        name: payload.name || '',
      });
      return;
    }

    if (!user.googleSub) {
      user.googleSub = payload.sub;
      user.authProvider = 'LINKED';
    }
    user.lastLoginAt = new Date();
    await user.save();

    const roleName = user.roleName as UserRoleName;
    const token = signAuthToken(
      {
        userId: String(user._id),
        email: user.email,
        role: roleName,
        companyId: String(user.companyId),
        branchId: String(user.branchId),
      },
      true
    );
    const [company, branches] = await Promise.all([
      Company.findById(user.companyId).lean(),
      Branch.find({ companyId: user.companyId, isDeleted: false }).lean(),
    ]);

    await recordAuditLog({
      companyId: String(user.companyId),
      branchId: String(user.branchId),
      userId: String(user._id),
      userEmail: user.email,
      action: 'GOOGLE_LOGIN',
      module: 'AUTH',
      summary: `${user.name} signed in via Google`,
    });

    res.json({ token, user: serializeAuthUser(user), company, branches });
  } catch (err) {
    next(err);
  }
});

const registerBusinessSchema = z.object({
  companyName: z.string().trim().min(2).max(120),
  accountCategory: z.enum(['BUSINESS', 'PROFESSIONAL']).optional().default('BUSINESS'),
  businessCategory: z.string().trim().max(80).optional().default(''),
  businessCategories: z.array(z.string().trim().min(1).max(80)).optional(),
  roleName: z.enum(ALL_USER_ROLES as [UserRoleName, ...UserRoleName[]]).optional().default('OWNER'),
  roleNames: z.array(z.enum(ALL_USER_ROLES as [UserRoleName, ...UserRoleName[]])).optional(),
  gstin: z.string().trim().max(20).optional().default(''),
  pan: z.string().trim().max(20).optional().default(''),
  aadhaar: z.string().trim().max(20).optional().default(''),
  upiId: z.string().trim().max(100).optional().default(''),
  phone: z.string().trim().max(30).optional().default(''),
  address: z.string().trim().max(250).optional().default(''),
  city: z.string().trim().max(80).optional().default(''),
  pinCode: z.string().trim().max(12).optional().default(''),
  stateCode: z.string().trim().max(4).optional(),
  stateName: z.string().trim().max(60).optional(),
  ownerName: z.string().trim().min(2).max(80),
  email: z.string().trim().email(),
  password: z.string().min(6).max(100),
  consentAccepted: z.boolean().optional().default(false),
  onboardingVersion: z.number().optional().default(1),
  seedSampleData: z.boolean().optional().default(false),
});

async function handleRegisterBusiness(
  input: z.infer<typeof registerBusinessSchema>,
  res: import('express').Response
) {
  const isNewOnboarding = input.onboardingVersion >= 2;
  if (isNewOnboarding) {
    const cleanPan = input.pan.replace(/\s+/g, '').toUpperCase();
    const cleanAadhaar = input.aadhaar.replace(/\D/g, '');
    const hasPan = cleanPan.length > 0;
    const hasAadhaar = cleanAadhaar.length > 0;

    if (!hasPan && !hasAadhaar) {
      res.status(400).json({ error: 'Please provide either a valid PAN number or a 12-digit Aadhaar number.' });
      return;
    }
    if (hasPan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(cleanPan)) {
      res.status(400).json({ error: 'Please enter a valid 10-character PAN number (e.g., ABCDE1234F).' });
      return;
    }
    if (hasAadhaar && cleanAadhaar.length !== 12) {
      res.status(400).json({ error: 'Please enter a valid 12-digit Aadhaar number.' });
      return;
    }
    if (!input.consentAccepted) {
      res.status(400).json({ error: 'You must accept identity verification consent before creating your account.' });
      return;
    }
  }

  const { company, branch, branches, user } = await registerBusinessWorkspace({
    companyName: input.companyName,
    accountCategory: input.accountCategory,
    businessCategory: input.businessCategory,
    businessCategories: input.businessCategories,
    roleName: input.roleName,
    roleNames: input.roleNames,
    gstin: input.gstin,
    pan: input.pan,
    aadhaar: input.aadhaar,
    // Do not require or encourage UPI during registration; configure in Business Payment Settings
    upiId: isNewOnboarding ? '' : input.upiId,
    phone: input.phone,
    address: input.address,
    city: input.city,
    pinCode: input.pinCode,
    stateCode: input.stateCode,
    stateName: input.stateName,
    ownerName: input.ownerName,
    email: input.email,
    password: input.password,
    consentAccepted: input.consentAccepted,
    requireVerification: isNewOnboarding,
    seedSampleData: input.seedSampleData,
  });

  const token = signAuthToken({
    userId: String(user._id),
    email: user.email,
    role: user.roleName as UserRoleName,
    companyId: String(company._id),
    branchId: String(branch._id),
  });

  res.status(201).json({
    token,
    user: serializeAuthUser(user),
    company,
    branches,
    verificationRequired: isNewOnboarding,
    verificationProvider: getVerificationProviderInfo(),
  });
}

authRouter.post('/register-business', authLimiter, async (req, res, next) => {
  try {
    const input = registerBusinessSchema.parse(req.body);
    await handleRegisterBusiness(input, res);
  } catch (err) {
    next(err);
  }
});

authRouter.post('/bootstrap', authLimiter, async (req, res, next) => {
  try {
    const input = registerBusinessSchema.parse(req.body);
    await handleRegisterBusiness(input, res);
  } catch (err) {
    next(err);
  }
});

const loginSchema = z.object({
  email: z.string().trim().min(3).optional(),
  identifier: z.string().trim().min(3).optional(),
  password: z.string().min(1),
  rememberMe: z.boolean().optional().default(false),
});

authRouter.post('/login', authLimiter, async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const rawId = (input.identifier || input.email || '').trim();
    if (!rawId) {
      res.status(400).json({ error: 'Email or mobile number is required' });
      return;
    }

    const isEmail = rawId.includes('@');
    const cleanPhone = rawId.replace(/\D/g, '');
    const query = isEmail
      ? { email: rawId.toLowerCase(), isDeleted: false }
      : {
          $or: [
            { phone: rawId },
            ...(cleanPhone.length >= 10 ? [{ phone: { $regex: `${cleanPhone.slice(-10)}$` } }] : []),
          ],
          isDeleted: false,
        };

    const user = await User.findOne(query).select('+passwordHash').exec();

    if (!user || !user.isActive || !verifyPassword(input.password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    user.lastLoginAt = new Date();
    await user.save();

    const roleName = user.roleName as UserRoleName;
    const token = signAuthToken(
      {
        userId: String(user._id),
        email: user.email,
        role: roleName,
        companyId: String(user.companyId),
        branchId: String(user.branchId),
      },
      input.rememberMe
    );

    const [company, branches] = await Promise.all([
      Company.findById(user.companyId).lean(),
      Branch.find({ companyId: user.companyId, isDeleted: false }).lean(),
    ]);

    await recordAuditLog({
      companyId: String(user.companyId),
      branchId: String(user.branchId),
      userId: String(user._id),
      userEmail: user.email,
      action: 'USER_LOGIN',
      module: 'AUTH',
      summary: `${user.name} (${roleName}) signed in`,
    });

    res.json({
      token,
      user: serializeAuthUser(user),
      company,
      branches,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/forgot-password', authLimiter, async (req, res, next) => {
  try {
    const { email } = z.object({ email: z.string().trim().email() }).parse(req.body);
    const user = await User.findOne({ email: email.toLowerCase(), isDeleted: false }).lean();
    if (!user) {
      // Avoid leaking account existence
      res.json({
        message: 'If an account matches this email, a password reset instruction has been recorded. Configure SMTP to deliver reset emails automatically.',
      });
      return;
    }

    const { rawToken, tokenHash } = generateResetToken();
    await PasswordResetToken.create({
      userId: user._id,
      tokenHash,
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });

    await recordAuditLog({
      companyId: String(user.companyId),
      userId: String(user._id),
      userEmail: user.email,
      action: 'PASSWORD_RESET_REQUESTED',
      module: 'AUTH',
      summary: 'Password reset token generated',
    });

    const isProd = process.env.NODE_ENV === 'production';
    res.json({
      message: isProd
        ? 'If an account matches this email, a reset link will be sent once SMTP mail delivery is configured.'
        : 'Development mode: SMTP is not configured. Use the one-time reset token below within 30 minutes.',
      ...(isProd ? {} : { devResetToken: rawToken }),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/reset-password', authLimiter, async (req, res, next) => {
  try {
    const { token, newPassword } = z
      .object({
        token: z.string().min(10),
        newPassword: z.string().min(6).max(100),
      })
      .parse(req.body);

    const tokenHash = crypto.createHash('sha256').update(token.trim()).digest('hex');
    const record = await PasswordResetToken.findOne({
      tokenHash,
      usedAt: null,
      expiresAt: { $gt: new Date() },
    });
    if (!record) {
      res.status(400).json({ error: 'Invalid or expired reset token' });
      return;
    }

    const user = await User.findById(record.userId);
    if (!user) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    user.passwordHash = hashPassword(newPassword);
    await user.save();
    record.usedAt = new Date();
    await record.save();

    await recordAuditLog({
      companyId: String(user.companyId),
      userId: String(user._id),
      userEmail: user.email,
      action: 'PASSWORD_RESET_COMPLETED',
      module: 'AUTH',
      summary: 'Password was reset using a one-time token',
    });

    res.json({ message: 'Password updated successfully. You can now sign in.' });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const [company, branches, verification] = await Promise.all([
      Company.findById(req.auth!.companyId).lean(),
      Branch.find({ companyId: req.auth!.companyId, isDeleted: false }).lean(),
      VerificationRecord.findOne({ userId: req.auth!.userId })
        .select('-panEncrypted -panHash -aadhaarLast4Hash')
        .lean(),
    ]);
    res.json({
      user: req.auth,
      company,
      branches,
      verification,
      verificationProvider: getVerificationProviderInfo(),
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// MANDATORY PAN & AADHAAR VERIFICATION GATE ROUTES
// ============================================================================

authRouter.get('/verification/status', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const record = await VerificationRecord.findOne({ userId: req.auth!.userId })
      .select('-panEncrypted -panHash -aadhaarLast4Hash')
      .lean();
    res.json({
      verificationStatus: req.auth!.verificationStatus,
      record,
      provider: getVerificationProviderInfo(),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/verification/pan', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { pan } = z.object({ pan: z.string().trim().min(10).max(12) }).parse(req.body);
    const cleanPan = pan.replace(/\s+/g, '').toUpperCase();
    const provider = getIdentityVerificationProvider();
    const result = await provider.verifyPan({ pan: cleanPan, fullName: req.auth!.name });

    let record = await VerificationRecord.findOne({ userId: req.auth!.userId });
    if (!record) {
      record = new VerificationRecord({
        userId: req.auth!.userId,
        companyId: req.auth!.companyId,
      });
    }

    const masked = maskPan(cleanPan);
    record.panMasked = masked;
    record.panEncrypted = encryptSensitive(cleanPan);
    record.panHash = hashValue(cleanPan);
    record.panStatus = result.status;
    record.panVerifiedAt = result.status === 'VERIFIED' ? new Date() : null;
    record.providerName = result.providerName;
    record.isMockProvider = result.isMockProvider;
    record.lastError = result.status === 'FAILED' ? result.message : '';
    record.overallStatus =
      result.status === 'VERIFIED' || record.aadhaarStatus === 'VERIFIED'
        ? 'IN_PROGRESS'
        : 'FAILED';
    record.auditHistory.push({
      step: 'PAN_VERIFICATION',
      status: result.status,
      message: result.message,
      providerName: result.providerName,
      isMockProvider: result.isMockProvider,
      timestamp: new Date(),
    });
    await record.save();

    await User.updateOne(
      { _id: req.auth!.userId },
      { $set: { panMasked: masked, verificationStatus: record.overallStatus } }
    );

    await recordAuditLog({
      companyId: req.auth!.companyId,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
      action: 'VERIFY_PAN',
      module: 'VERIFICATION',
      summary: `PAN verification ${result.status} (${masked}) via ${result.providerName}`,
    });

    res.json({
      result,
      record: {
        panMasked: record.panMasked,
        panStatus: record.panStatus,
        aadhaarMasked: record.aadhaarMasked,
        aadhaarStatus: record.aadhaarStatus,
        overallStatus: record.overallStatus,
        providerName: record.providerName,
        isMockProvider: record.isMockProvider,
        auditHistory: record.auditHistory,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/verification/aadhaar', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { aadhaar, consentAccepted } = z
      .object({
        aadhaar: z.string().trim().min(12).max(16),
        consentAccepted: z.boolean(),
      })
      .parse(req.body);

    const digits = aadhaar.replace(/\D/g, '');
    const provider = getIdentityVerificationProvider();
    const result = await provider.verifyAadhaar({
      aadhaar: digits,
      fullName: req.auth!.name,
      consentAccepted,
    });

    let record = await VerificationRecord.findOne({ userId: req.auth!.userId });
    if (!record) {
      record = new VerificationRecord({
        userId: req.auth!.userId,
        companyId: req.auth!.companyId,
      });
    }

    // Never store the full Aadhaar number — only masked string and last-4 hash
    const masked = maskAadhaar(digits);
    record.aadhaarMasked = masked;
    record.aadhaarLast4Hash = digits.length >= 4 ? hashValue(digits.slice(-4)) : '';
    record.aadhaarStatus = result.status;
    record.aadhaarVerifiedAt = result.status === 'VERIFIED' ? new Date() : null;
    record.consentAccepted = consentAccepted;
    record.consentAt = consentAccepted ? new Date() : null;
    record.providerName = result.providerName;
    record.isMockProvider = result.isMockProvider;
    record.lastError = result.status === 'FAILED' ? result.message : '';
    record.overallStatus =
      result.status === 'VERIFIED' || record.panStatus === 'VERIFIED'
        ? 'IN_PROGRESS'
        : 'FAILED';
    record.auditHistory.push({
      step: 'AADHAAR_VERIFICATION',
      status: result.status,
      message: result.message,
      providerName: result.providerName,
      isMockProvider: result.isMockProvider,
      timestamp: new Date(),
    });
    await record.save();

    await User.updateOne(
      { _id: req.auth!.userId },
      {
        $set: {
          aadhaarMasked: masked,
          kycConsentAccepted: consentAccepted,
          kycConsentAt: consentAccepted ? new Date() : null,
          verificationStatus: record.overallStatus,
        },
      }
    );

    await recordAuditLog({
      companyId: req.auth!.companyId,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
      action: 'VERIFY_AADHAAR',
      module: 'VERIFICATION',
      summary: `Aadhaar verification ${result.status} (${masked}) via ${result.providerName}`,
    });

    res.json({
      result,
      record: {
        panMasked: record.panMasked,
        panStatus: record.panStatus,
        aadhaarMasked: record.aadhaarMasked,
        aadhaarStatus: record.aadhaarStatus,
        overallStatus: record.overallStatus,
        providerName: record.providerName,
        isMockProvider: record.isMockProvider,
        auditHistory: record.auditHistory,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/verification/activate', requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const record = await VerificationRecord.findOne({ userId: req.auth!.userId });
    if (!record || (record.panStatus !== 'VERIFIED' && record.aadhaarStatus !== 'VERIFIED')) {
      res.status(400).json({
        error: 'Please complete verification for either PAN or Aadhaar before activating your account.',
      });
      return;
    }

    const verifiedDocs = [
      record.panStatus === 'VERIFIED' ? 'PAN' : '',
      record.aadhaarStatus === 'VERIFIED' ? 'Aadhaar' : '',
    ].filter(Boolean).join(' & ');

    record.overallStatus = 'VERIFIED';
    record.activatedAt = new Date();
    record.auditHistory.push({
      step: 'ACCOUNT_ACTIVATION',
      status: 'VERIFIED',
      message: `Workspace activated after ${verifiedDocs} verification.`,
      providerName: record.providerName,
      isMockProvider: record.isMockProvider,
      timestamp: new Date(),
    });
    await record.save();

    const user = await User.findByIdAndUpdate(
      req.auth!.userId,
      { $set: { verificationStatus: 'VERIFIED' } },
      { new: true }
    );
    await Company.updateOne(
      { _id: req.auth!.companyId },
      { $set: { verificationStatus: 'VERIFIED' } }
    );

    await recordAuditLog({
      companyId: req.auth!.companyId,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
      action: 'ACTIVATE_VERIFIED_ACCOUNT',
      module: 'VERIFICATION',
      summary: 'Activated workspace after identity verification',
    });

    res.json({
      message: 'Account verified and activated.',
      user: user ? serializeAuthUser(user) : req.auth,
    });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// STAFF, 11-ROLE RBAC & DYNAMIC CUSTOM PERMISSIONS
// ============================================================================

authRouter.get('/users', requireAuth, requirePermission('admin:users'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const users = await User.find({ companyId: req.auth!.companyId, isDeleted: false })
      .sort({ createdAt: -1 })
      .lean();
    res.json({
      users: users.map((u) => {
        const primaryRole = u.roleName as UserRoleName;
        const rawRoles = (u as { roleNames?: string[] }).roleNames;
        const roleNames: UserRoleName[] =
          Array.isArray(rawRoles) && rawRoles.length > 0
            ? (Array.from(new Set([primaryRole, ...(rawRoles as UserRoleName[])])) as UserRoleName[])
            : [primaryRole];
        return {
          ...u,
          _id: String(u._id),
          roleNames,
          effectivePermissions: computeEffectivePermissions(
            roleNames,
            (u as { customPermissions?: string[] }).customPermissions,
            (u as { revokedPermissions?: string[] }).revokedPermissions
          ),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

const roleEnum = z.enum(ALL_USER_ROLES as [UserRoleName, ...UserRoleName[]]);

const createUserSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  phone: z.string().optional().default(''),
  password: z.string().min(6),
  roleName: roleEnum.optional(),
  roleNames: z.array(roleEnum).min(1).optional(),
  branchId: z.string().optional(),
});

authRouter.post('/users', requireAuth, requirePermission('admin:users'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const data = createUserSchema.parse(req.body);
    const assignedRoles: UserRoleName[] = Array.from(
      new Set([
        ...(data.roleNames || []),
        ...(data.roleName ? [data.roleName] : []),
      ])
    );
    if (assignedRoles.length === 0) {
      res.status(400).json({ error: 'Please select at least one role for this user.' });
      return;
    }
    const primaryRole = assignedRoles[0];

    const exists = await User.findOne({ email: data.email.toLowerCase().trim() }).lean();
    if (exists) {
      res.status(409).json({ error: 'A user with this email already exists' });
      return;
    }

    let roleDoc = await Role.findOne({ companyId: req.auth!.companyId, name: primaryRole });
    if (!roleDoc) {
      roleDoc = await Role.create({
        companyId: req.auth!.companyId,
        name: primaryRole,
        displayName: ROLE_METADATA[primaryRole].label,
      });
    }

    let targetBranchId = req.auth!.branchId;
    if (data.branchId) {
      const branchDoc = await Branch.findOne({
        _id: data.branchId,
        companyId: req.auth!.companyId,
        isDeleted: false,
      }).lean();
      if (!branchDoc) {
        res.status(400).json({ error: 'Invalid branch for this company' });
        return;
      }
      targetBranchId = String(branchDoc._id);
    }

    const user = await User.create({
      companyId: req.auth!.companyId,
      branchId: targetBranchId,
      allowedBranchIds: [targetBranchId],
      roleId: roleDoc._id,
      roleName: primaryRole,
      roleNames: assignedRoles,
      accountCategory: ROLE_METADATA[primaryRole].category,
      name: data.name,
      email: data.email.toLowerCase().trim(),
      phone: data.phone,
      passwordHash: hashPassword(data.password),
      verificationStatus: 'VERIFIED', // Internal staff provisioned by verified Owner
    });

    await recordAuditLog({
      companyId: req.auth!.companyId,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
      action: 'CREATE_USER',
      module: 'ADMIN',
      entityId: String(user._id),
      summary: `Created user ${user.name} (${assignedRoles.join(', ')})`,
    });

    res.status(201).json({
      user: {
        _id: String(user._id),
        name: user.name,
        email: user.email,
        phone: user.phone,
        roleName: user.roleName,
        roleNames: assignedRoles,
        isActive: user.isActive,
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.patch('/users/:id/role', requireAuth, requirePermission('admin:users'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const parsed = z
      .object({
        roleName: roleEnum.optional(),
        roleNames: z.array(roleEnum).min(1).optional(),
      })
      .parse(req.body);
    const assignedRoles: UserRoleName[] = Array.from(
      new Set([
        ...(parsed.roleNames || []),
        ...(parsed.roleName ? [parsed.roleName] : []),
      ])
    );
    if (assignedRoles.length === 0) {
      res.status(400).json({ error: 'Please select at least one role.' });
      return;
    }
    const primaryRole = assignedRoles[0];

    const target = await User.findOne({ _id: req.params.id, companyId: req.auth!.companyId, isDeleted: false });
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (String(target._id) === req.auth!.userId && !assignedRoles.includes('OWNER')) {
      res.status(400).json({ error: 'Cannot remove OWNER role from your own active owner session' });
      return;
    }
    let roleDoc = await Role.findOne({ companyId: req.auth!.companyId, name: primaryRole });
    if (!roleDoc) {
      roleDoc = await Role.create({
        companyId: req.auth!.companyId,
        name: primaryRole,
        displayName: ROLE_METADATA[primaryRole].label,
      });
    }

    target.roleId = roleDoc._id;
    target.roleName = primaryRole;
    target.roleNames = assignedRoles;
    target.accountCategory = ROLE_METADATA[primaryRole].category;
    await target.save();

    await recordAuditLog({
      companyId: req.auth!.companyId,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
      action: 'UPDATE_USER_ROLE',
      module: 'ADMIN',
      entityId: String(target._id),
      summary: `Updated ${target.name} roles to ${assignedRoles.join(', ')}`,
    });

    res.json({
      user: {
        ...target.toObject(),
        roleNames: assignedRoles,
        effectivePermissions: computeEffectivePermissions(
          assignedRoles,
          target.customPermissions,
          target.revokedPermissions
        ),
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.patch('/users/:id/permissions', requireAuth, requirePermission('admin:users'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const permSchema = z.object({
      customPermissions: z.array(z.string()).default([]),
      revokedPermissions: z.array(z.string()).default([]),
    });
    const { customPermissions, revokedPermissions } = permSchema.parse(req.body);
    const validSet = new Set<string>(ALL_PERMISSIONS);
    const cleanCustom = customPermissions.filter((p) => validSet.has(p));
    const cleanRevoked = revokedPermissions.filter((p) => validSet.has(p));

    const target = await User.findOne({ _id: req.params.id, companyId: req.auth!.companyId, isDeleted: false });
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (String(target._id) === req.auth!.userId && cleanRevoked.includes('admin:users')) {
      res.status(400).json({ error: 'Cannot revoke admin:users from your own owner session' });
      return;
    }

    target.customPermissions = cleanCustom;
    target.revokedPermissions = cleanRevoked;
    await target.save();

    await recordAuditLog({
      companyId: req.auth!.companyId,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
      action: 'UPDATE_USER_PERMISSIONS',
      module: 'ADMIN',
      entityId: String(target._id),
      summary: `Updated custom permissions for ${target.name} (+${cleanCustom.length} / -${cleanRevoked.length})`,
    });

    const targetRoles: UserRoleName[] =
      Array.isArray(target.roleNames) && target.roleNames.length > 0
        ? (Array.from(new Set([target.roleName as UserRoleName, ...(target.roleNames as UserRoleName[])])) as UserRoleName[])
        : [target.roleName as UserRoleName];

    res.json({
      user: {
        ...target.toObject(),
        roleNames: targetRoles,
        effectivePermissions: computeEffectivePermissions(
          targetRoles,
          target.customPermissions,
          target.revokedPermissions
        ),
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.patch('/users/:id/toggle', requireAuth, requirePermission('admin:users'), async (req: AuthenticatedRequest, res, next) => {
  try {
    const target = await User.findOne({ _id: req.params.id, companyId: req.auth!.companyId });
    if (!target) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (String(target._id) === req.auth!.userId) {
      res.status(400).json({ error: 'Cannot deactivate your own active session account' });
      return;
    }
    target.isActive = !target.isActive;
    await target.save();
    res.json({ user: target });
  } catch (err) {
    next(err);
  }
});
