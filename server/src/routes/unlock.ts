import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { all, get, insert, run, tx } from '../db/connection.js';
import { authenticate, audit } from '../lib/security.js';
import { ok, fail } from '../lib/http.js';
import { getNumber, getSetting } from '../lib/settings.js';
import { getFeeProvider } from '../lib/payments.js';
import { newReference } from '../lib/inventory.js';

export async function unlockRoutes(app: FastifyInstance) {
  // FR-154/155/177 — start PENDA service-fee payment to unlock a listing.
  // Fee is PENDA's own fee only; accommodation money is never handled.
  app.post('/api/unlock/start', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    const { hostel_id } = z.object({ hostel_id: z.coerce.number().int().positive() }).parse(req.body);
    const hostel = await get<any>(`SELECT * FROM hostels WHERE id = ? AND status = 'live'`, hostel_id);
    if (!hostel) return fail(reply, 404, 'NOT_FOUND', 'This listing is not available.');

    const nowIso = new Date().toISOString();
    const existing = await get<any>(
      `SELECT * FROM unlock_entitlements WHERE user_id = ? AND hostel_id = ? AND revoked_at IS NULL AND expires_at > ?`,
      user.id, hostel_id, nowIso);
    if (existing) {
      return ok(reply, { already_unlocked: true, expires_at: existing.expires_at });
    }

    // FR-182 unlock limits
    const limit = getNumber('unlock_limit_per_period', 10);
    const periodDays = getNumber('unlock_limit_period_days', 7);
    const since = new Date(Date.now() - periodDays * 86400_000).toISOString();
    const used = (await get<{ n: number }>(
      `SELECT COUNT(DISTINCT hostel_id) AS n FROM unlock_entitlements WHERE user_id = ? AND granted_at > ?`, user.id, since))?.n ?? 0;
    if (used >= limit) {
      await audit({ actorId: user.id, actorRole: user.role, action: 'unlock.limit_reached', entityType: 'user', entityId: user.id, summary: `Unlock limit of ${limit} reached` });
      return fail(reply, 429, 'UNLOCK_LIMIT_REACHED', `You have reached the unlock limit of ${limit} listings for this period.`);
    }

    const amount = getNumber('service_fee_amount');
    const currency = getSetting('service_fee_currency');
    const reference = newReference('FEE');
    const providerName = getSetting('payment_provider', 'simulated');
    const provider = getFeeProvider(providerName);

    const paymentId = await insert(
      `INSERT INTO service_fee_payments (reference, user_id, hostel_id, amount, currency, provider, status)
       VALUES (?, ?, ?, ?, ?, ?, 'pending')`, reference, user.id, hostel_id, amount, currency, providerName);

    let result;
    try {
      result = await provider.initialize({
        reference, amount, currency, email: user.email || `${user.phone}@penda.local`,
        metadata: { purpose: 'service_fee', hostel_id, user_id: user.id, description: `PENDA service fee — unlock ${hostel.name}` },
      });
    } catch (err) {
      await run(`UPDATE service_fee_payments SET status = 'failed', metadata = ? WHERE id = ?`, JSON.stringify({ error: (err as Error).message }), paymentId);
      return fail(reply, 503, 'PAYMENT_PROVIDER_UNAVAILABLE', (err as Error).message);
    }

    await run(`UPDATE service_fee_payments SET provider_ref = ?, status = ?, paid_at = ? WHERE id = ?`,
      result.provider_ref, result.status === 'paid' ? 'paid' : 'pending',
      result.status === 'paid' ? new Date().toISOString() : null, paymentId);

    if (result.status === 'paid') {
      return ok(reply, await completeUnlock(user.id, hostel_id, paymentId));
    }
    return ok(reply, {
      payment_reference: reference, authorization_url: result.authorization_url,
      provider: result.provider, status: 'pending', message: result.message,
      amount, currency,
    }, 201);
  });

  // FR-155 — verify a pending fee payment / callback
  app.post('/api/unlock/verify', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    const { reference } = z.object({ reference: z.string().min(4) }).parse(req.body);
    const payment = await get<any>(`SELECT * FROM service_fee_payments WHERE reference = ? AND user_id = ?`, reference, user.id);
    if (!payment) return fail(reply, 404, 'NOT_FOUND', 'Payment not found.');
    if (payment.status === 'paid') return ok(reply, await completeUnlock(user.id, payment.hostel_id, payment.id));

    const provider = getFeeProvider(payment.provider);
    const result = await provider.verify(reference);
    if (result.status === 'paid') {
      await run(`UPDATE service_fee_payments SET status = 'paid', paid_at = datetime('now') WHERE id = ?`, payment.id);
      return ok(reply, await completeUnlock(user.id, payment.hostel_id, payment.id));
    }
    return ok(reply, { status: result.status, message: result.message });
  });

  /** Paystack webhook (fee only). Not authenticated by session; verify by reference. */
  app.post('/api/unlock/webhook/paystack', async (req, reply) => {
    const body = req.body as any;
    const reference = body?.data?.reference;
    if (reference) {
      const payment = await get<any>(`SELECT * FROM service_fee_payments WHERE reference = ?`, reference);
      if (payment && payment.status !== 'paid' && body?.event === 'charge.success') {
        await run(`UPDATE service_fee_payments SET status = 'paid', paid_at = datetime('now') WHERE id = ?`, payment.id);
        await completeUnlock(payment.user_id, payment.hostel_id, payment.id);
      }
    }
    return ok(reply, { received: true });
  });

  // FR-156 — my service-fee receipts (PENDA's own fee only)
  app.get('/api/unlock/payments', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    return ok(reply, {
      payments: await all<any>(
        `SELECT p.reference, p.amount, p.currency, p.status, p.paid_at, p.provider, h.name AS hostel_name, h.id AS hostel_id
         FROM service_fee_payments p LEFT JOIN hostels h ON h.id = p.hostel_id
         WHERE p.user_id = ? ORDER BY p.id DESC LIMIT 100`, user.id),
      entitlements: await all<any>(
        `SELECT e.hostel_id, h.name AS hostel_name, e.granted_at, e.expires_at
         FROM unlock_entitlements e JOIN hostels h ON h.id = e.hostel_id
         WHERE e.user_id = ? AND e.revoked_at IS NULL AND e.expires_at > ? ORDER BY e.expires_at DESC`, user.id, new Date().toISOString()),
    });
  });

  app.get('/api/unlock/entitlement/:hostelId', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    const hostelId = Number((req.params as any).hostelId);
    const ent = await get<any>(
      `SELECT * FROM unlock_entitlements WHERE user_id = ? AND hostel_id = ? AND revoked_at IS NULL AND expires_at > ?
       ORDER BY expires_at DESC LIMIT 1`, user.id, hostelId, new Date().toISOString());
    return ok(reply, { unlocked: !!ent, expires_at: ent?.expires_at ?? null });
  });
}

/** Grant entitlement + notify + audit + record unlock event. */
async function completeUnlock(userId: number, hostelId: number, paymentId: number) {
  const accessDays = getNumber('access_period_days', 30);
  const expiresAt = new Date(Date.now() + accessDays * 86400_000).toISOString();
  await tx(async () => {
    const existing = await get<any>(
      `SELECT * FROM unlock_entitlements WHERE user_id = ? AND hostel_id = ? AND revoked_at IS NULL AND expires_at > ?`,
      userId, hostelId, new Date().toISOString());
    if (!existing) {
      await insert(`INSERT INTO unlock_entitlements (user_id, hostel_id, payment_id, expires_at) VALUES (?, ?, ?, ?)`,
        userId, hostelId, paymentId, expiresAt);
    }
    await insert(`INSERT INTO unlock_events (user_id, hostel_id, created_at) VALUES (?, ?, datetime('now'))`, userId, hostelId);
  });
  const hostel = await get<any>('SELECT name FROM hostels WHERE id = ?', hostelId);
  await insert(`INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, 'success', ?, ?, ?)`, userId,
    'Listing unlocked', `You can now view the exact location, verified manager contact and payment account for ${hostel?.name} until ${expiresAt.slice(0, 10)}.`,
    `/listings/${hostelId}`);
  await audit({ actorId: userId, actorRole: 'student', action: 'unlock.granted', entityType: 'hostel', entityId: hostelId, summary: `Listing unlocked for ${accessDays} days` });
  return { unlocked: true, expires_at: expiresAt, access_days: accessDays };
}
