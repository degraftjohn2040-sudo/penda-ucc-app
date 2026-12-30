import type { FastifyInstance } from 'fastify';
import { all } from '../db/connection.js';
import { ok } from '../lib/http.js';
import { getNumber, getSetting, getJson } from '../lib/settings.js';

export async function publicRoutes(app: FastifyInstance) {
  /** Public, non-sensitive configuration used by the web client to render consistently. */
  app.get('/api/config', async (_req, reply) => {
    return ok(reply, {
      brand: { name: 'PENDA', tagline: 'Find • Book • Stay', module: 'UCC Student Hostel Finder' },
      service_fee: {
        amount: getNumber('service_fee_amount'),
        currency: getSetting('service_fee_currency'),
        access_days: getNumber('access_period_days'),
      },
      payment_window_hours: getNumber('default_payment_window_hours'),
      hold_limit_active: getNumber('hold_limit_active'),
      renewal_window_days: getNumber('renewal_window_days'),
      campus_reference: {
        name: getSetting('campus_reference_name'),
        latitude: getNumber('campus_reference_latitude'),
        longitude: getNumber('campus_reference_longitude'),
      },
      accommodation_types: [
        { value: 'standard_hostel', label: 'Standard Hostel', description: 'Purpose-built student hostel with shared or single rooms.' },
        { value: 'homestel', label: 'Homestel', description: 'A homely, family-run student residence in a community near campus.' },
      ],
      communities: (await all<{ name: string }>('SELECT name FROM communities WHERE is_active = 1 ORDER BY name')).map(c => c.name),
      price_bases: ['month', 'semester', 'term', 'academic_year'],
      official_channels: getJson<string[]>('official_channels', ['PENDA app']),
      anti_impersonation_notice: 'PENDA never sends payment account details by SMS, WhatsApp, phone call or email. A manager’s payment details are valid only when viewed inside the PENDA app.',
      direct_payment_notice: 'PENDA never collects, holds or transfers accommodation rent or deposits. Students pay the verified manager directly. PENDA collects only its own disclosed service fee.',
      terms_version: getSetting('terms_version', '1.0'),
    });
  });

  app.get('/api/master/facilities', async (_req, reply) => {
    return ok(reply, { facilities: await all<any>('SELECT * FROM facilities ORDER BY category, name') });
  });

  app.get('/api/master/communities', async (_req, reply) => {
    return ok(reply, { communities: await all<any>('SELECT id, name, aliases FROM communities WHERE is_active = 1 ORDER BY name') });
  });
}
