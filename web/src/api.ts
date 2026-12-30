const TOKEN_KEY = 'penda_token';
const DEVICE_KEY = 'penda_device';

export function getToken(): string | null { return localStorage.getItem(TOKEN_KEY); }
export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY);
}
export function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) { id = 'dev-' + Math.random().toString(36).slice(2, 12); localStorage.setItem(DEVICE_KEY, id); }
  return id;
}

export class ApiError extends Error {
  status: number; code: string; details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) { super(message); this.status = status; this.code = code; this.details = details; }
}

export async function api<T = any>(path: string, options: { method?: string; body?: unknown; formData?: FormData; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { 'X-Device-Id': deviceId() };
  const token = getToken();
  if (token && options.auth !== false) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (options.formData) body = options.formData;
  else if (options.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(options.body); }
  const res = await fetch(path, { method: options.method || (options.body !== undefined || options.formData ? 'POST' : 'GET'), headers, body });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    if (res.status === 401 && token) { setToken(null); }
    throw new ApiError(res.status, data?.code || 'ERROR', data?.error || data?.message || `Request failed (${res.status})`, data?.details);
  }
  return data as T;
}

export const fmtMoney = (n: number | null | undefined, currency = 'GHS') => {
  if (n == null) return '—';
  return `${currency === 'GHS' ? 'GH¢' : currency + ' '}${Number(n).toLocaleString('en-GH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
};
export const fmtDate = (d: string | null | undefined) => d ? new Date(d).toLocaleDateString('en-GH', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
export const fmtDateTime = (d: string | null | undefined) => d ? new Date(d).toLocaleString('en-GH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

export function countdown(to: string | null | undefined): string {
  if (!to) return '';
  const ms = new Date(to).getTime() - Date.now();
  if (ms <= 0) return 'Elapsed';
  const h = Math.floor(ms / 3600_000), m = Math.floor((ms % 3600_000) / 60_000);
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h left`;
  return `${h}h ${m}m left`;
}

export const statusClass = (status: string): string => ({
  'Pending Booking': 'st-pending', 'Pending Reservation': 'st-pending',
  'Booking Confirmed': 'st-confirmed', 'Reservation Confirmed': 'st-confirmed',
  'Receipt Submitted': 'st-receipt', 'Checked In': 'st-checked',
  'Completed': 'st-neutral', 'Cancelled': 'st-neutral', 'Expired': 'st-neutral',
  'Disputed': 'st-disputed',
}[status] || 'st-neutral');
