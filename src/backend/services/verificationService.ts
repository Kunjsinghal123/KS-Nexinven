import { VerificationStatus } from '../../shared/constants';

export interface PanVerificationResult {
  status: VerificationStatus;
  providerName: string;
  isMockProvider: boolean;
  message: string;
  holderMatch?: boolean;
}

export interface AadhaarVerificationResult {
  status: VerificationStatus;
  providerName: string;
  isMockProvider: boolean;
  message: string;
}

export interface IdentityVerificationProvider {
  readonly providerName: string;
  readonly isMockProvider: boolean;
  verifyPan(input: { pan: string; fullName: string }): Promise<PanVerificationResult>;
  verifyAadhaar(input: { aadhaar: string; fullName: string; consentAccepted: boolean }): Promise<AadhaarVerificationResult>;
}

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const AADHAAR_REGEX = /^[2-9][0-9]{11}$/;

/**
 * Sandbox/development adapter. Never claims to perform live government UIDAI/NSDL verification.
 */
export class MockIdentityVerificationProvider implements IdentityVerificationProvider {
  readonly providerName = 'MockIdentityVerificationProvider';
  readonly isMockProvider = true;

  async verifyPan(input: { pan: string; fullName: string }): Promise<PanVerificationResult> {
    const clean = input.pan.replace(/\s+/g, '').toUpperCase();
    if (!PAN_REGEX.test(clean)) {
      return {
        status: 'FAILED',
        providerName: this.providerName,
        isMockProvider: true,
        message: 'Invalid PAN format. Expected 10 characters (e.g., ABCDE1234F).',
        holderMatch: false,
      };
    }
    // Deterministic sandbox failure triggers for testing
    if (clean.startsWith('FAIL') || clean.endsWith('X')) {
      return {
        status: 'FAILED',
        providerName: this.providerName,
        isMockProvider: true,
        message: 'Sandbox verification rejected this test PAN (mock failure rule).',
        holderMatch: false,
      };
    }
    return {
      status: 'VERIFIED',
      providerName: this.providerName,
      isMockProvider: true,
      message: 'PAN format validated in sandbox mode (mock verification — configure KYC_PROVIDER_API_URL for live checks).',
      holderMatch: input.fullName.trim().length >= 2,
    };
  }

  async verifyAadhaar(input: {
    aadhaar: string;
    fullName: string;
    consentAccepted: boolean;
  }): Promise<AadhaarVerificationResult> {
    if (!input.consentAccepted) {
      return {
        status: 'FAILED',
        providerName: this.providerName,
        isMockProvider: true,
        message: 'Explicit consent is required before Aadhaar verification.',
      };
    }
    const digits = input.aadhaar.replace(/\D/g, '');
    if (digits === '000000000000' || digits === '111111111111') {
      return {
        status: 'FAILED',
        providerName: this.providerName,
        isMockProvider: true,
        message: 'Sandbox verification rejected this test Aadhaar number (mock failure rule).',
      };
    }
    if (!AADHAAR_REGEX.test(digits)) {
      return {
        status: 'FAILED',
        providerName: this.providerName,
        isMockProvider: true,
        message: 'Invalid Aadhaar number format. Expected 12 digits starting with 2–9.',
      };
    }
    return {
      status: 'VERIFIED',
      providerName: this.providerName,
      isMockProvider: true,
      message: 'Aadhaar validated in sandbox mode (only masked last-4 hash stored; configure KYC_PROVIDER_API_URL for live e-KYC).',
    };
  }
}

export function getIdentityVerificationProvider(): IdentityVerificationProvider {
  const apiUrl = process.env.KYC_PROVIDER_API_URL?.trim();
  const apiKey = process.env.KYC_PROVIDER_API_KEY?.trim();

  if (apiUrl && apiKey) {
    // Pluggable live HTTP provider adapter for authorized Indian KYC gateways (e.g., DigiLocker/Protean/Karza)
    return {
      providerName: 'ConfiguredKycProvider',
      isMockProvider: false,
      async verifyPan({ pan, fullName }) {
        try {
          const response = await fetch(`${apiUrl.replace(/\/$/, '')}/verify-pan`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({ pan, fullName }),
          });
          if (!response.ok) {
            return {
              status: 'FAILED',
              providerName: 'ConfiguredKycProvider',
              isMockProvider: false,
              message: `KYC provider returned status ${response.status}`,
            };
          }
          const data = (await response.json()) as { verified?: boolean; message?: string };
          return {
            status: data.verified ? 'VERIFIED' : 'FAILED',
            providerName: 'ConfiguredKycProvider',
            isMockProvider: false,
            message: data.message || (data.verified ? 'PAN verified.' : 'PAN verification failed.'),
          };
        } catch (err) {
          return {
            status: 'FAILED',
            providerName: 'ConfiguredKycProvider',
            isMockProvider: false,
            message: err instanceof Error ? err.message : 'KYC provider request failed.',
          };
        }
      },
      async verifyAadhaar({ aadhaar, fullName, consentAccepted }) {
        if (!consentAccepted) {
          return {
            status: 'FAILED',
            providerName: 'ConfiguredKycProvider',
            isMockProvider: false,
            message: 'Explicit consent is required.',
          };
        }
        try {
          const response = await fetch(`${apiUrl.replace(/\/$/, '')}/verify-aadhaar`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({ aadhaar, fullName, consentAccepted }),
          });
          if (!response.ok) {
            return {
              status: 'FAILED',
              providerName: 'ConfiguredKycProvider',
              isMockProvider: false,
              message: `KYC provider returned status ${response.status}`,
            };
          }
          const data = (await response.json()) as { verified?: boolean; message?: string };
          return {
            status: data.verified ? 'VERIFIED' : 'FAILED',
            providerName: 'ConfiguredKycProvider',
            isMockProvider: false,
            message: data.message || (data.verified ? 'Aadhaar verified.' : 'Aadhaar verification failed.'),
          };
        } catch (err) {
          return {
            status: 'FAILED',
            providerName: 'ConfiguredKycProvider',
            isMockProvider: false,
            message: err instanceof Error ? err.message : 'KYC provider request failed.',
          };
        }
      },
    };
  }

  return new MockIdentityVerificationProvider();
}

export function getVerificationProviderInfo() {
  const provider = getIdentityVerificationProvider();
  return {
    providerName: provider.providerName,
    isMockProvider: provider.isMockProvider,
    modeLabel: provider.isMockProvider ? 'Sandbox Mock Adapter (Dev/Test)' : 'Live Configured KYC Provider',
  };
}

export { PAN_REGEX, AADHAAR_REGEX };
