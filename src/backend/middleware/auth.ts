import { NextFunction, Request, Response } from 'express';
import { Branch, User } from '../models';
import { sanitizeNoSql, verifyAuthToken } from '../utils/crypto';
import {
  AccountCategory,
  computeEffectivePermissions,
  PermissionKey,
  UserRoleName,
  VerificationStatus,
} from '../../shared/constants';

export interface AuthenticatedRequest extends Request {
  auth?: {
    userId: string;
    email: string;
    name: string;
    role: UserRoleName;
    roles?: UserRoleName[];
    accountCategory: AccountCategory;
    verificationStatus: VerificationStatus;
    permissions: PermissionKey[];
    companyId: string;
    branchId: string;
  };
}

export function sanitizeBodyMiddleware(req: Request, _res: Response, next: NextFunction) {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeNoSql(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    for (const k of Object.keys(req.query)) {
      if (k.startsWith('$')) {
        delete (req.query as Record<string, unknown>)[k];
      }
    }
  }
  next();
}

export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const token = header.slice(7).trim();
    const payload = verifyAuthToken(token);

    const user = await User.findOne({
      _id: payload.userId,
      isActive: true,
      isDeleted: false,
    }).lean();

    if (!user) {
      res.status(401).json({ error: 'Account inactive or not found' });
      return;
    }

    const roleName = user.roleName as UserRoleName;
    const rawRoleNames = (user as { roleNames?: string[] }).roleNames;
    const roles: UserRoleName[] =
      Array.isArray(rawRoleNames) && rawRoleNames.length > 0
        ? (Array.from(new Set([roleName, ...(rawRoleNames as UserRoleName[])])) as UserRoleName[])
        : [roleName];
    const verificationStatus = ((user as { verificationStatus?: VerificationStatus }).verificationStatus ||
      'VERIFIED') as VerificationStatus;
    const accountCategory = ((user as { accountCategory?: AccountCategory }).accountCategory ||
      'BUSINESS') as AccountCategory;

    let activeBranchId = String(user.branchId);
    const requestedBranch =
      typeof req.headers['x-branch-id'] === 'string' ? req.headers['x-branch-id'].trim() : '';

    if (requestedBranch && requestedBranch !== activeBranchId) {
      const allowedSet = new Set((user.allowedBranchIds || []).map((b: unknown) => String(b)));
      if (allowedSet.has(requestedBranch)) {
        activeBranchId = requestedBranch;
      } else if (roles.includes('OWNER')) {
        const branchInCompany = await Branch.exists({
          _id: requestedBranch,
          companyId: user.companyId,
          isDeleted: false,
        });
        if (branchInCompany) {
          activeBranchId = requestedBranch;
        }
      }
    }

    const permissions = computeEffectivePermissions(
      roles,
      (user as { customPermissions?: string[] }).customPermissions,
      (user as { revokedPermissions?: string[] }).revokedPermissions
    );

    req.auth = {
      userId: String(user._id),
      email: user.email,
      name: user.name,
      role: roleName,
      roles,
      accountCategory,
      verificationStatus,
      permissions,
      companyId: String(user.companyId),
      branchId: activeBranchId,
    };

    // Block unverified users from accessing protected workspace APIs (except /api/auth/*)
    const isAuthRoute = req.baseUrl === '/api/auth' || req.originalUrl.startsWith('/api/auth/');
    if (!isAuthRoute && verificationStatus !== 'VERIFIED') {
      res.status(403).json({
        error: 'Identity verification (PAN or Aadhaar) is required before accessing workspace modules.',
        code: 'VERIFICATION_REQUIRED',
        verificationStatus,
      });
      return;
    }

    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session token' });
  }
}

export function requirePermission(permission: PermissionKey) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!req.auth.permissions.includes(permission)) {
      res.status(403).json({ error: `Permission denied: requires ${permission}` });
      return;
    }
    next();
  };
}

export function errorHandler(err: Error, _req: Request, res: Response, _next: NextFunction) {
  const status = (err as { status?: number }).status || 400;
  res.status(status).json({
    error: err.message || 'Unexpected server error',
  });
}
