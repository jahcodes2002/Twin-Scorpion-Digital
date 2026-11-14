export interface AuthLikeUser {
  getIdToken: () => Promise<string>;
}

export interface AuthLike {
  authStateReady: () => Promise<void>;
  currentUser: AuthLikeUser | null;
}

export interface AdminBackendSessionResult {
  authorized: boolean;
  uid?: string;
  email?: string;
  source?: string;
  status?: number;
  reason?: string;
  errorType?: 'unauthenticated' | 'unauthorized' | 'network' | 'malformed' | 'server';
}

export async function buildAuthorizedBackendHeaders(
  authInstance: AuthLike
): Promise<Record<string, string>> {
  await authInstance.authStateReady();
  const user = authInstance.currentUser;
  if (!user) {
    throw new Error('Authentication required: no signed-in Firebase user.');
  }

  const token = await user.getIdToken();
  if (!token || !token.trim()) {
    throw new Error('Authentication required: unable to obtain Firebase ID token.');
  }

  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function requestAdminBackendSession(options: {
  getHeaders: () => Promise<Record<string, string>>;
  fetchFn?: typeof fetch;
  endpoint?: string;
}): Promise<AdminBackendSessionResult> {
  const fetchImpl = options.fetchFn || fetch;
  const endpoint = options.endpoint || '/api/admin/session';

  let headers: Record<string, string>;
  try {
    headers = await options.getHeaders();
  } catch (err) {
    return {
      authorized: false,
      errorType: 'unauthenticated',
      reason: err instanceof Error ? err.message : 'Authentication required.',
    };
  }

  let res: Response;
  try {
    res = await fetchImpl(endpoint, {
      method: 'GET',
      headers,
    });
  } catch {
    return {
      authorized: false,
      errorType: 'network',
      reason: 'Unable to reach backend administrator verification endpoint.',
    };
  }

  let parsed: unknown = null;
  try {
    parsed = await res.json();
  } catch {
    return {
      authorized: false,
      status: res.status,
      errorType: 'malformed',
      reason: 'Backend administrator verification returned a malformed response.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      authorized: false,
      status: res.status,
      errorType: 'malformed',
      reason: 'Backend administrator verification returned an invalid payload.',
    };
  }

  const body = parsed as {
    authorized?: unknown;
    uid?: unknown;
    email?: unknown;
    source?: unknown;
    message?: unknown;
  };

  if (!res.ok) {
    const errorType =
      res.status === 401
        ? 'unauthenticated'
        : res.status === 403
        ? 'unauthorized'
        : 'server';
    return {
      authorized: false,
      status: res.status,
      errorType,
      reason:
        typeof body.message === 'string' && body.message.trim()
          ? body.message
          : `Backend administrator verification failed (${res.status}).`,
    };
  }

  if (body.authorized !== true) {
    return {
      authorized: false,
      status: res.status,
      errorType: 'unauthorized',
      reason:
        typeof body.message === 'string' && body.message.trim()
          ? body.message
          : 'Backend administrator authorization was denied.',
    };
  }

  return {
    authorized: true,
    status: res.status,
    uid: typeof body.uid === 'string' ? body.uid : undefined,
    email: typeof body.email === 'string' ? body.email : undefined,
    source: typeof body.source === 'string' ? body.source : undefined,
  };
}
