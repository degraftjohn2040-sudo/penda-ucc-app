import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { get } from '../db/connection.js';
import { authenticate } from '../lib/security.js';
import { ok, fail } from '../lib/http.js';
import { getBool, getNumber } from '../lib/settings.js';
import { assistantReply, assistantHistory, clearAssistantHistory, recordAssistantTurn } from '../lib/assistant.js';

export async function assistantRoutes(app: FastifyInstance) {
  /** Public: is the assistant switched on? (visible limits) */
  app.get('/api/assistant/status', async (_req, reply) => {
    return ok(reply, {
      enabled: getBool('ai_assistant_enabled', true),
      daily_limit: getNumber('ai_daily_message_limit', 40),
      disclosure: 'PENDA Assistant is an AI helper grounded in live PENDA listing data. It cannot take payments, change bookings, or share contact details. It never reveals or replaces the official PENDA app as the only place payment accounts are shown.',
    });
  });

  app.post('/api/assistant/chat', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    if (!getBool('ai_assistant_enabled', true)) return fail(reply, 503, 'ASSISTANT_DISABLED', 'The PENDA Assistant is currently turned off by the administrator.');

    const body = z.object({ message: z.string().trim().min(1).max(1200) }).parse(req.body);

    // Fair-use cap enforced before calling the model.
    const limit = getNumber('ai_daily_message_limit', 40);
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const used = (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM ai_messages WHERE user_id = ? AND role = 'user' AND created_at > ?`, user.id, since))?.n ?? 0;
    if (used >= limit) {
      return fail(reply, 429, 'ASSISTANT_LIMIT_REACHED', `You have used all ${limit} assistant messages for today. Please try again tomorrow.`);
    }

    const history = await assistantHistory(user.id, 10);
    const result = await assistantReply({ userId: user.id, role: user.role, message: body.message, history });
    await recordAssistantTurn(user.id, body.message, result.reply);
    return ok(reply, { ...result, daily_limit: limit, messages_used_today: used + 1 });
  });

  app.get('/api/assistant/history', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    return ok(reply, { messages: await assistantHistory(user.id, 40) });
  });

  app.delete('/api/assistant/history', async (req, reply) => {
    const user = await authenticate(req, reply);
    if (!user) return;
    await clearAssistantHistory(user.id);
    return ok(reply, { ok: true });
  });
}
