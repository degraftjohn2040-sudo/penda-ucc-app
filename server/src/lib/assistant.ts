/**
 * PENDA Assistant — a grounded, safety-first AI layer.
 *
 * Design principles (aligned with the SRS's anti-impersonation and direct-payment
 * guarantees):
 *  1. GROUNDED: answers are built from live PENDA data (listings, the signed-in
 *     student's own bookings, settings) — never invented.
 *  2. READ-ONLY: the assistant can never create a booking, call a payment
 *     provider, change a setting, or modify any record. Its only side effect is
 *     writing the conversation to `ai_messages` (audit trail).
 *  3. ANTI-IMPERSONATION: it never reveals or accepts phone numbers, MoMo/bank
 *     numbers, email addresses or exact pins. It always reminds students that
 *     PENDA never sends payment details via SMS/WhatsApp/call, and that
 *     accommodation money is paid directly to the verified manager account
 *     shown inside the app.
 *  4. DETERMINISTIC CORE + OPTIONAL LLM: a built-in intent engine answers
 *     common questions without any external service. When AI_PROVIDER is
 *     `openai-compatible` and AI_API_KEY/AI_BASE_URL/AI_MODEL are set, the same
 *     grounded context is passed to that model (with the same system rails);
 *     if the call fails the deterministic engine answers instead.
 */
import { all, get, insert, run } from '../db/connection.js';
import { getBool, getNumber, getSetting } from './settings.js';

export interface AssistantReply {
  reply: string;
  suggestions: string[];
  actions: Array<{ label: string; to: string }>;
  grounded: boolean;
  provider: 'local' | 'openai-compatible';
  citations: Array<{ label: string; to: string }>;
}

const SYSTEM_RAILS = `You are PENDA Assistant for the PENDA UCC Student Hostel Finder (University of Cape Coast, Ghana).
Rules you must always obey:
- PENDA never collects, holds, transfers or settles accommodation money. Students pay the verified manager directly. PENDA only collects its own small service fee to unlock a listing.
- Never provide or accept phone numbers, mobile-money or bank account numbers, email addresses, or exact map coordinates. Tell the user such details are shown only inside the PENDA app after unlocking the listing.
- PENDA never contacts students about payment or account details by SMS, WhatsApp, call or email. Warn strongly about anyone who does.
- You cannot book a bed, take a payment, cancel a booking or change settings. Direct the user to the right screen.
- Use only the data supplied in the CONTEXT block. If the answer is not in the context, say you are not sure and suggest checking the app or contacting PENDA support.
- Be concise, warm and practical. Answer in the language of the question (English or simple Twi-influenced English).`;

/** PII scrub — belt-and-braces on top of the rules (FR-113). */
export function scrubPersonalData(text: string): string {
  return text
    .replace(/(\+?233|0)\d{9}/g, '[number hidden]')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, '[email hidden]')
    .replace(/\b\d{10,16}\b/g, '[account number hidden]');
}

function fmtMoney(amount: unknown): string {
  const n = Number(amount || 0);
  return `GHS ${n.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// ---------------------------------------------------------------------------
// Context builders (live, read-only)
// ---------------------------------------------------------------------------
async function listingContext(term?: string): Promise<string> {
  let rows = await all<any>(`SELECT * FROM hostels WHERE status = 'live' AND verification_status = 'verified' LIMIT 25`);
  if (term) {
    const t = term.toLowerCase();
    rows = rows.filter(h => (h.name || '').toLowerCase().includes(t) || (h.community || '').toLowerCase().includes(t) || (h.accommodation_type || '').includes(t));
  }
  if (!rows.length) return 'No live verified listings match.';
  const lines: string[] = [];
  for (const h of rows.slice(0, 12)) {
    const rt = await all<any>('SELECT name, price_amount, price_basis, deposit_amount FROM room_types WHERE hostel_id = ? AND is_active = 1 ORDER BY price_amount', h.id);
    const avail = (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM beds WHERE hostel_id = ? AND status = 'available'`, h.id))?.n ?? 0;
    const prices = rt.map(r => Number(r.price_amount));
    const priceText = prices.length ? `from ${fmtMoney(Math.min(...prices))} ${rt[0].price_basis.replace('_', ' ')}` : 'price on request';
    lines.push(`- ${h.name} (${h.accommodation_type === 'homestel' ? 'Homestel' : 'Standard Hostel'}) in ${h.community}: ${priceText}; ${avail} bed(s) available; verified. Link: /listings/${h.slug}`);
  }
  return lines.join('\n');
}

async function userBookingContext(userId: number): Promise<string> {
  const rows = await all<any>(
    `SELECT b.reference, b.status, b.booking_type, b.payment_deadline, b.hold_expires_at, b.price_amount, b.deposit_amount,
            h.name AS hostel_name, bd.code AS bed_code
     FROM bookings b JOIN hostels h ON h.id = b.hostel_id JOIN beds bd ON bd.id = b.bed_id
     WHERE b.booker_user_id = ? ORDER BY b.id DESC LIMIT 10`, userId);
  if (!rows.length) return 'This student has no bookings or reservations yet.';
  return rows.map(b => `- ${b.reference}: ${b.booking_type} at ${b.hostel_name}, bed ${b.bed_code}, status "${b.status}", price ${fmtMoney(b.price_amount)}, deposit ${fmtMoney(b.deposit_amount)}${b.payment_deadline ? `, payment deadline ${b.payment_deadline}` : ''}. Link: /student/bookings`).join('\n');
}

async function entitlementContext(userId: number): Promise<string> {
  const rows = await all<any>(
    `SELECT h.name, e.expires_at FROM unlock_entitlements e JOIN hostels h ON h.id = e.hostel_id
     WHERE e.user_id = ? AND e.revoked_at IS NULL AND e.expires_at > ? ORDER BY e.expires_at DESC`, userId, new Date().toISOString());
  if (!rows.length) return 'No active unlocks.';
  return rows.map(r => `- ${r.name} until ${r.expires_at.slice(0, 10)}`).join('\n');
}

// ---------------------------------------------------------------------------
// Optional OpenAI-compatible call (same rails, same context)
// ---------------------------------------------------------------------------
async function callLlm(system: string, messages: Array<{ role: string; content: string }>): Promise<string | null> {
  if (getSetting('ai_provider', 'local') !== 'openai-compatible') return null;
  const apiKey = process.env.AI_API_KEY;
  const baseUrl = process.env.AI_BASE_URL;
  const model = process.env.AI_MODEL;
  if (!apiKey || !baseUrl || !model) return null;
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, temperature: 0.2, max_tokens: 400, messages: [{ role: 'system', content: system }, ...messages] }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    return typeof text === 'string' && text.trim() ? scrubPersonalData(text.trim()) : null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Deterministic grounded intent engine
// ---------------------------------------------------------------------------
export async function assistantReply(args: { userId: number; role: string; message: string; history?: Array<{ role: string; content: string }> }): Promise<AssistantReply> {
  const msg = args.message.toLowerCase();
  const isStudent = args.role === 'student';
  const fee = getNumber('service_fee_amount', 5);
  const currency = getSetting('service_fee_currency', 'GHS');
  const accessDays = getNumber('access_period_days', 30);
  const windowHours = getNumber('default_payment_window_hours', 48);

  const suggestions = [
    'Find me a hostel in Kwaprow',
    'How does the service fee work?',
    isStudent ? 'What is my booking status?' : 'How do I get verified as a manager?',
    'How do I stay safe from scammers?',
  ];
  const actions: Array<{ label: string; to: string }> = [];
  const citations: Array<{ label: string; to: string }> = [];

  let reply = '';

  // 1) Search / recommendation intent
  const communityMatch = /(kwaprow|amamoma|apewosika|ayensu|kokoado|akotokyir|amisano|essuekyir|nkanfoa|ola|pedu|duakor|adisadel|bakaano|tantri)/.exec(msg);
  if (/(hostel|room|bed|accommodation|find|search|near|around|available|cheap|price|cost|how much|homestel)/.test(msg) && !/(fee|unlock|scam|impersonat|refund|payment account)/.test(msg)) {
    const ctx = await listingContext(communityMatch ? communityMatch[1] : undefined);
    const label = communityMatch ? `In ${communityMatch[1][0].toUpperCase()}${communityMatch[1].slice(1)}` : 'Live verified listings right now';
    reply = `${label}:\n${ctx}\n\nUse the Search page to filter by price, facilities and availability, and compare up to three listings. You pay PENDA's ${currency} ${fee.toFixed(2)} service fee only when you choose to unlock a listing's exact details.`;
    suggestions.splice(0, suggestions.length, 'How does the service fee work?', 'What does unlocking show me?', 'How do I reserve a specific bed?', 'How do I stay safe from scammers?');
    actions.push({ label: 'Open search', to: '/' });
    citations.push({ label: 'Search listings', to: '/' });
  }
  // 2) Service fee / unlock intent
  else if (/(fee|unlock|pay penda|service charge|how much does penda|what do i pay)/.test(msg)) {
    reply = `PENDA charges a one-off service fee of ${currency} ${fee.toFixed(2)} to unlock a listing for ${accessDays} days. Unlocking shows you the exact location and map pin, the verified manager's name and contact, and the verified payment account shown inside PENDA.\n\nPENDA never collects, holds or transfers your accommodation rent or deposit — you pay the manager directly to the verified account shown in the app. PENDA only collects its own service fee.`;
    actions.push({ label: 'See live listings', to: '/' });
  }
  // 3) Booking status (student)
  else if (/(my booking|booking status|reservation|reserve|hold|deadline|receipt|confirm|check-in|check in|renew)/.test(msg) && isStudent) {
    const bookings = await userBookingContext(args.userId);
    reply = `Here is your current booking information from PENDA:\n${bookings}\n\nA bed is held for ${windowHours} hours after you request it. After you pay the manager directly, open the booking and tap “I have paid” — the manager then confirms on their side. Only a confirmed booking counts as a reservation in PENDA.`;
    actions.push({ label: 'My bookings', to: '/student/bookings' });
    citations.push({ label: 'My bookings', to: '/student/bookings' });
    if (/(pay|paid|receipt)/.test(msg)) reply += `\n\nWhen you mark a receipt submitted, remember the amounts you enter are your own declaration; the manager declares what they received. Neither is verified by PENDA.`;
  }
  // 4) Manager verification
  else if (/(manager|list my|verify|verification|ghana card|authority|publish|go live|homestel)/.test(msg)) {
    reply = `Hostel managers list their property and go through a verification check: a valid ID (Ghana Card) selfie match, and a declaration that you have the authority to manage the property. A verified payment account (bank or mobile money) is also checked before students can see it.\n\nOnce verified, you can add room types, rooms and individual beds, upload photos, and confirm availability. Your listing validity is ${getNumber('listing_validity_days', 90)} days, and managers are asked to re-confirm availability every ${getNumber('availability_cadence_days', 7)} days.`;
    actions.push({ label: 'Manager sign-up', to: '/register' });
  }
  // 5) Safety / anti-impersonation
  else if (/(scam|impersonat|whatsapp|sms|fake|safe|safety|report|dispute)/.test(msg)) {
    reply = `Stay safe by following these PENDA rules:\n• PENDA never sends payment details or account numbers by SMS, WhatsApp, phone call or email. A manager's payment account is valid only when you view it inside the PENDA app.\n• Pay only to the verified account shown in the app after you unlock the listing. Never pay to a personal number you were sent privately.\n• If a hostel confirms a booking inside PENDA and something goes wrong, open the booking and start a dispute — PENDA staff can review the case.\n• Report suspicious listings or impersonation from the listing page.`;
    actions.push({ label: 'Report an issue', to: '/messages' });
  }
  // 6) How to book
  else if (/(book|booking|how do i book|how to book|process|steps)/.test(msg)) {
    reply = `To book a bed in PENDA:\n1. Search and compare verified listings (free, no account needed).\n2. Unlock the listing you like by paying PENDA's ${currency} ${fee.toFixed(2)} service fee — this shows the exact pin, verified manager contact and verified payment account.\n3. Choose a specific bed, read and accept the terms, and confirm who will stay in it.\n4. The bed is held for ${windowHours} hours while you pay the manager directly to the verified account.\n5. Mark “I have paid” — the manager checks their account and confirms. Only then is your booking confirmed.`;
    actions.push({ label: 'Start searching', to: '/' });
  }
  // 7) Greeting / help fallback
  else if (/(hi|hello|hey|good (morning|afternoon|evening)|help|what can you do)/.test(msg)) {
    reply = `Hello! I am PENDA Assistant. I can help you find verified hostels near UCC, explain how the service fee and unlocking work, check your booking status, and talk you through staying safe from scammers. I cannot take payments or change bookings — for that, use the app screens. What would you like help with?`;
  } else {
    reply = `I'm not sure I have that in PENDA's data. Here is what I can help with:\n• Finding verified hostels near UCC\n• How PENDA's service fee and unlocking work\n• Your booking or reservation status\n• Staying safe from scammers and reporting issues\n\nIf this is about an account or payment to PENDA, please contact PENDA support.`;
  }

  // 8) Optional LLM refinement with the same rails + grounded context
  const context = [
    `SERVICE FEE: ${currency} ${fee.toFixed(2)} for ${accessDays} days access. Payment window: ${windowHours} hours.`,
    `LIVE LISTINGS:\n${(await listingContext(communityMatch?.[1])).slice(0, 1500)}`,
    isStudent ? `USER BOOKINGS:\n${await userBookingContext(args.userId)}` : '',
    isStudent ? `USER UNLOCKS:\n${await entitlementContext(args.userId)}` : '',
  ].filter(Boolean).join('\n\n');
  const llm = await callLlm(`${SYSTEM_RAILS}\n\nCONTEXT:\n${context}`,
    [...(args.history ?? []).slice(-6).map(h => ({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content })),
      { role: 'user', content: args.message }]);
  if (llm) reply = llm;

  return { reply: scrubPersonalData(reply), suggestions, actions, grounded: true, provider: llm ? 'openai-compatible' : 'local', citations };
}

/** Persist a turn + enforce the daily fair-use cap. Returns { allowed, used, limit }. */
export async function recordAssistantTurn(userId: number, userMessage: string, reply: string): Promise<{ allowed: boolean; used: number; limit: number }> {
  const limit = getNumber('ai_daily_message_limit', 40);
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const used = (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM ai_messages WHERE user_id = ? AND role = 'user' AND created_at > ?`, userId, since))?.n ?? 0;
  if (used >= limit) return { allowed: false, used, limit };
  await insert(`INSERT INTO ai_messages (user_id, role, content) VALUES (?, 'user', ?)`, userId, scrubPersonalData(userMessage).slice(0, 2000));
  await insert(`INSERT INTO ai_messages (user_id, role, content) VALUES (?, 'assistant', ?)`, userId, scrubPersonalData(reply).slice(0, 6000));
  return { allowed: true, used: used + 1, limit };
}

export async function assistantHistory(userId: number, limit = 30): Promise<Array<{ role: string; content: string; created_at: string }>> {
  const rows = await all<any>(`SELECT role, content, created_at FROM ai_messages WHERE user_id = ? ORDER BY id DESC LIMIT ?`, userId, limit);
  return rows.reverse();
}

export async function clearAssistantHistory(userId: number): Promise<void> {
  await run('DELETE FROM ai_messages WHERE user_id = ?', userId);
}
