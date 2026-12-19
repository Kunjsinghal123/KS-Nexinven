// In-memory session token & branch storage (never persisted to localStorage)
let memoryToken: string | null = null;
let memoryBranchId: string | null = null;

export function setAuthSession(token: string | null, branchId?: string | null) {
  memoryToken = token;
  if (branchId !== undefined) memoryBranchId = branchId;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function setActiveBranch(branchId: string) {
  memoryBranchId = branchId;
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body?.error) errMsg = body.error;
    } catch {
      // ignore non-json body
    }
    throw new Error(errMsg);
  }
  return res.json() as Promise<T>;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string>),
  };

  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (memoryToken) {
    headers['Authorization'] = `Bearer ${memoryToken}`;
  }
  if (memoryBranchId) {
    headers['X-Branch-Id'] = memoryBranchId;
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });
  return handleResponse<T>(res);
}

export async function downloadProtectedFile(path: string, fallbackFilename: string) {
  const headers: Record<string, string> = {};
  if (memoryToken) headers['Authorization'] = `Bearer ${memoryToken}`;
  if (memoryBranchId) headers['X-Branch-Id'] = memoryBranchId;

  const res = await fetch(path, { headers });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackFilename;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
