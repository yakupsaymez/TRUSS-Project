import api from './api.js';

export const STEP_UP_STORAGE_KEY = 'X-Step-Up-Token';

function readCurrentActor() {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('user') : null;
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearStepUpSession() {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(STEP_UP_STORAGE_KEY);
  } catch {
    /* ignore */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('truss:step-up-updated', { detail: { active: false } }));
  }
}

export function readStepUpSession() {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(STEP_UP_STORAGE_KEY);
    if (!raw) return null;
    if (raw.startsWith('st1.')) return { token: raw, expiresAtMs: null, expiresAt: null };
    const parsed = JSON.parse(raw);
    if (!parsed?.token || (parsed.expiresAtMs && parsed.expiresAtMs <= Date.now())) {
      sessionStorage.removeItem(STEP_UP_STORAGE_KEY);
      return null;
    }
    const actor = readCurrentActor();
    if (actor && ((parsed.userId && parsed.userId !== actor.user_id) || (parsed.orgId && parsed.orgId !== actor.org_id))) {
      sessionStorage.removeItem(STEP_UP_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveStepUpSession({ stepUpToken, expiresAt, expiresInSeconds }) {
  const actor = readCurrentActor();
  const expiresAtMs = expiresAt
    ? Date.parse(expiresAt)
    : Date.now() + (Number(expiresInSeconds) || 900) * 1000;
  const record = {
    token: stepUpToken,
    expiresAt: expiresAt || new Date(expiresAtMs).toISOString(),
    expiresAtMs,
    userId: actor?.user_id ?? null,
    orgId: actor?.org_id ?? null,
  };
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(STEP_UP_STORAGE_KEY, JSON.stringify(record));
    }
  } catch {
    /* ignore */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('truss:step-up-updated', { detail: { active: true, expiresAt: record.expiresAt } }));
  }
  return record;
}

export async function getStepUpStatus() {
  const res = await api.get('/auth/step-up/status', { silent403: true });
  return res.data;
}

export async function requestStepUpOtp(scope = 'critical_action') {
  const res = await api.post('/auth/step-up/challenge', { scope }, { silent403: true });
  return res.data;
}

export async function verifyStepUpOtp({ challengeId, code }) {
  const res = await api.post(
    '/auth/step-up/verify',
    { challengeId, code: String(code ?? '').trim() },
    { silent403: true }
  );
  const data = res.data;
  if (data?.stepUpToken) saveStepUpSession(data);
  return data;
}
