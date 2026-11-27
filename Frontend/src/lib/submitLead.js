import {
  LEAD_ENDPOINT,
  API_VITRIN_PATH,
  MIN_ELAPSED_MS,
  LEAD_CHANNELS,
  VALID_LEAD_CATEGORIES,
  contactKind,
  ticketRef,
  validateLead,
  normalizeLeadPayload,
  submitLead,
} from '../showcase/lib/submitLead.js';

export {
  LEAD_ENDPOINT,
  API_VITRIN_PATH,
  MIN_ELAPSED_MS,
  LEAD_CHANNELS,
  VALID_LEAD_CATEGORIES,
  contactKind,
  ticketRef,
  validateLead,
  normalizeLeadPayload,
  submitLead,
};

export const LEAD_STORE_KEY = 'truss.talepler.v2';
export const LEAD_EVENT = 'truss:talep';
const SEQ_FLOOR = 12;

export function readLedger() {
  try {
    const d = JSON.parse(localStorage.getItem(LEAD_STORE_KEY));
    if (d && typeof d === 'object') {
      return {
        seq: Number.isFinite(d.seq) ? d.seq : SEQ_FLOOR,
        kayitlar: Array.isArray(d.kayitlar) ? d.kayitlar.filter((x) => x && typeof x === 'object' && x.ref) : [],
        meta: d.meta && typeof d.meta === 'object' ? d.meta : {},
      };
    }
  } catch {
    /* depolama kapalı */
  }
  return { seq: SEQ_FLOOR, kayitlar: [], meta: {} };
}

export function writeLedger(d) {
  try {
    localStorage.setItem(LEAD_STORE_KEY, JSON.stringify({ ...d, kayitlar: (d.kayitlar || []).slice(-60) }));
  } catch {
    /* depolama kapalı */
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(LEAD_EVENT));
}

export function allocRef(d) {
  d.seq = Math.max(SEQ_FLOOR, d.seq) + 1;
  return ticketRef(d.seq);
}
