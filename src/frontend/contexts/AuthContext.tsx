import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, setActiveBranch, setAuthSession } from '../lib/api';
import {
  AccountCategory,
  PermissionKey,
  UserRoleName,
  VerificationStatus,
} from '../../shared/constants';

export interface AuthUser {
  _id: string;
  userId?: string;
  name: string;
  email: string;
  phone?: string;
  role: UserRoleName;
  roles?: UserRoleName[];
  accountCategory: AccountCategory;
  verificationStatus: VerificationStatus;
  panMasked?: string;
  aadhaarMasked?: string;
  permissions: PermissionKey[];
  companyId: string;
  branchId: string;
}

export interface CompanyInfo {
  _id: string;
  name: string;
  legalName: string;
  accountCategory?: AccountCategory;
  businessCategory?: string;
  businessCategories?: string[];
  gstin: string;
  pan: string;
  stateCode: string;
  stateName: string;
  city?: string;
  pinCode?: string;
  address: string;
  phone: string;
  email: string;
  upiId: string;
  bankAccountName?: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
  paymentInstructions?: string;
  whatsappEnabled?: boolean;
  whatsappConsentRequired?: boolean;
  verificationStatus?: VerificationStatus;
  currentFinancialYear: string;
}

export interface BranchInfo {
  _id: string;
  code: string;
  name: string;
  address: string;
  isHeadOffice: boolean;
}

export interface RegisterBusinessPayload {
  companyName: string;
  accountCategory: AccountCategory;
  businessCategory: string;
  businessCategories?: string[];
  roleName: UserRoleName;
  roleNames?: UserRoleName[];
  gstin?: string;
  pan: string;
  aadhaar: string;
  phone?: string;
  address?: string;
  city?: string;
  pinCode?: string;
  stateCode?: string;
  stateName?: string;
  ownerName: string;
  email: string;
  password: string;
  consentAccepted: boolean;
  onboardingVersion: number;
  seedSampleData: boolean;
}

interface AuthContextValue {
  loading: boolean;
  needsBootstrap: boolean;
  googleConfigured: boolean;
  user: AuthUser | null;
  company: CompanyInfo | null;
  branches: BranchInfo[];
  activeBranchId: string;
  wsLive: boolean;
  liveBanner: string | null;
  switchBranch: (branchId: string) => void;
  hasPermission: (perm: PermissionKey) => boolean;
  login: (identifier: string, password: string, rememberMe?: boolean) => Promise<void>;
  googleLogin: (idToken: string) => Promise<void>;
  bootstrap: (payload: RegisterBusinessPayload) => Promise<void>;
  registerBusiness: (payload: RegisterBusinessPayload) => Promise<void>;
  logout: () => void;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [googleConfigured, setGoogleConfigured] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [company, setCompany] = useState<CompanyInfo | null>(null);
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [activeBranchId, setActiveBranchId] = useState('');
  const [wsLive, setWsLive] = useState(false);
  const [liveBanner, setLiveBanner] = useState<string | null>(null);

  const checkStatus = useCallback(async () => {
    try {
      const res = await apiRequest<{
        needsBootstrap: boolean;
        googleConfigured?: boolean;
      }>('/api/auth/status');
      setNeedsBootstrap(res.needsBootstrap);
      setGoogleConfigured(Boolean(res.googleConfigured));
    } catch {
      // ignore initial check error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  useEffect(() => {
    if (!user || user.verificationStatus !== 'VERIFIED') return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    ws.onopen = () => setWsLive(true);
    ws.onclose = () => setWsLive(false);
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'SALE_COMPLETED' && msg.payload?.invoiceNumber) {
          setLiveBanner(`Bill ${msg.payload.invoiceNumber} posted (₹${msg.payload.grandTotal})`);
          setTimeout(() => setLiveBanner(null), 5000);
        }
      } catch {
        // ignore
      }
    };
    return () => ws.close();
  }, [user]);

  const applySession = (res: {
    token: string;
    user: AuthUser;
    company: CompanyInfo;
    branches?: BranchInfo[];
  }) => {
    setAuthSession(res.token, res.user.branchId);
    setUser({
      ...res.user,
      _id: res.user._id || res.user.userId || '',
      accountCategory: res.user.accountCategory || 'BUSINESS',
      verificationStatus: res.user.verificationStatus || 'VERIFIED',
    });
    setCompany(res.company);
    setBranches(res.branches || []);
    setActiveBranchId(res.user.branchId);
    setNeedsBootstrap(false);
  };

  const login = async (identifier: string, password: string, rememberMe = false) => {
    const res = await apiRequest<{
      token: string;
      user: AuthUser;
      company: CompanyInfo;
      branches: BranchInfo[];
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password, rememberMe }),
    });
    applySession(res);
  };

  const googleLogin = async (idToken: string) => {
    const res = await apiRequest<{
      token: string;
      user: AuthUser;
      company: CompanyInfo;
      branches: BranchInfo[];
    }>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
    applySession(res);
  };

  const registerBusiness = async (payload: RegisterBusinessPayload) => {
    const res = await apiRequest<{
      token: string;
      user: AuthUser;
      company: CompanyInfo;
      branches: BranchInfo[];
    }>('/api/auth/register-business', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    applySession(res);
  };

  const bootstrap = async (payload: RegisterBusinessPayload) => {
    await registerBusiness(payload);
  };

  const refreshSession = async () => {
    try {
      const res = await apiRequest<{
        user: AuthUser;
        company: CompanyInfo;
        branches: BranchInfo[];
      }>('/api/auth/me');
      setUser({
        ...res.user,
        _id: res.user._id || res.user.userId || '',
        accountCategory: res.user.accountCategory || 'BUSINESS',
        verificationStatus: res.user.verificationStatus || 'VERIFIED',
      });
      setCompany(res.company);
      setBranches(res.branches || []);
    } catch {
      // ignore if not signed in
    }
  };

  const switchBranch = (branchId: string) => {
    setActiveBranch(branchId);
    setActiveBranchId(branchId);
  };

  const logout = () => {
    setAuthSession(null, null);
    setUser(null);
    setCompany(null);
    setBranches([]);
    setActiveBranchId('');
  };

  const hasPermission = (perm: PermissionKey) => {
    return Boolean(user?.permissions.includes(perm));
  };

  return (
    <AuthContext.Provider
      value={{
        loading,
        needsBootstrap,
        googleConfigured,
        user,
        company,
        branches,
        activeBranchId,
        wsLive,
        liveBanner,
        switchBranch,
        hasPermission,
        login,
        googleLogin,
        bootstrap,
        registerBusiness,
        logout,
        refreshSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
