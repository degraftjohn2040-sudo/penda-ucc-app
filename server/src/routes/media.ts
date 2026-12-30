import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { all, get, insert, run } from '../db/connection.js';
import { authenticate, audit } from '../lib/security.js';
import { ok, fail } from '../lib/http.js';
import { storageMode, saveObject } from '../lib/storage.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const UPLOADS = resolve(__dirname, '../../uploads');
const ALLOWED = new Set(['.jpg', '.jpeg', '.png', '.webp']);

export async function mediaRoutes(app: FastifyInstance) {
  // -------------------------------------------------------------------
  // FR-008/009/010 — upload listing photos (manager)
  // -------------------------------------------------------------------
  app.post('/api/manager/listings/:id/photos', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const hostelId = Number((req.params as any).id);
    const hostel = await get<any>('SELECT * FROM hostels WHERE id = ? AND manager_id = ?', hostelId, user.id);
    if (!hostel) return fail(reply, 404, 'NOT_FOUND', 'Listing not found.');
    if (!existsSync(UPLOADS)) mkdirSync(UPLOADS, { recursive: true });

    const uploaded: any[] = [];
    try {
      const parts = req.files({ limits: { fileSize: 8 * 1024 * 1024, files: 8 } });
      for await (const part of parts) {
        const ext = extname(part.filename || '').toLowerCase();
        if (!ALLOWED.has(ext)) { part.file.resume(); continue; }
        const filename = `h${hostelId}-${randomBytes(6).toString('hex')}${ext}`;
        const dest = resolve(UPLOADS, filename);
        await pipeline(part.file, createWriteStream(dest));
        const key = await saveObject(filename, dest, part.mimetype);
        const count = (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM media WHERE hostel_id = ? AND kind = 'photo' AND removed_at IS NULL`, hostelId))?.n ?? 0;
        const id = await insert(
          `INSERT INTO media (hostel_id, kind, visibility, filename, original_name, mime, size_bytes, is_primary, sort_order, uploaded_by, storage_key)
           VALUES (?, 'photo', 'public', ?, ?, ?, ?, ?, ?, ?, ?)`,
          hostelId, filename, part.filename, part.mimetype, 0, count === 0 ? 1 : 0, count, user.id, key);
        uploaded.push({ id, filename, is_primary: count === 0, url: `/uploads/${filename}` });
      }
    } catch (err) {
      return fail(reply, 400, 'UPLOAD_FAILED', 'The photo could not be uploaded. Use a JPG, PNG or WEBP image under 8 MB.');
    }
    await audit({ actorId: user.id, actorRole: 'manager', action: 'media.uploaded', entityType: 'hostel', entityId: hostelId, summary: `Uploaded ${uploaded.length} photo(s)` });
    return ok(reply, { uploaded, storage: storageMode }, 201);
  });

  app.delete('/api/manager/media/:id', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const id = Number((req.params as any).id);
    const media = await get<any>(`SELECT m.*, h.manager_id FROM media m JOIN hostels h ON h.id = m.hostel_id WHERE m.id = ?`, id);
    if (!media || media.manager_id !== user.id) return fail(reply, 404, 'NOT_FOUND', 'Photo not found.');
    await run(`UPDATE media SET removed_at = datetime('now') WHERE id = ?`, id);
    return ok(reply, { ok: true });
  });

  app.post('/api/manager/media/:id/primary', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    const id = Number((req.params as any).id);
    const media = await get<any>(`SELECT m.*, h.manager_id FROM media m JOIN hostels h ON h.id = m.hostel_id WHERE m.id = ?`, id);
    if (!media || media.manager_id !== user.id) return fail(reply, 404, 'NOT_FOUND', 'Photo not found.');
    await run('UPDATE media SET is_primary = 0 WHERE hostel_id = ?', media.hostel_id);
    await run('UPDATE media SET is_primary = 1 WHERE id = ?', id);
    return ok(reply, { ok: true });
  });

  // -------------------------------------------------------------------
  // FR-014/062/063/064 identity & authority document upload (private, managers)
  // -------------------------------------------------------------------
  app.post('/api/manager/verification', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    if (!existsSync(UPLOADS)) mkdirSync(UPLOADS, { recursive: true });
    const { type, note } = (req.query as any);
    let saved = 0;
    try {
      const parts = req.files({ limits: { fileSize: 8 * 1024 * 1024, files: 4 } });
      for await (const part of parts) {
        const ext = extname(part.filename || '').toLowerCase();
        if (!ALLOWED.has(ext)) { part.file.resume(); continue; }
        const filename = `v-${user.id}-${randomBytes(6).toString('hex')}${ext}`;
        const dest = resolve(UPLOADS, filename);
        await pipeline(part.file, createWriteStream(dest));
        const key = await saveObject(filename, dest, part.mimetype, 'verification');
        await insert(`INSERT INTO media (kind, visibility, filename, original_name, mime, size_bytes, uploaded_by, storage_key) VALUES ('id_document', 'verification_only', ?, ?, ?, 0, ?, ?)`,
          filename, part.filename, part.mimetype, user.id, key);
        saved++;
      }
    } catch { /* ignore */ }
    const reqType = type === 'authority_to_manage' ? 'authority_to_manage' : 'manager_identity';
    const id = await insert(`INSERT INTO verification_requests (user_id, type, status, payload) VALUES (?, ?, 'pending', ?)`,
      user.id, reqType, JSON.stringify({ note: note || '', documents: saved }));
    await audit({ actorId: user.id, actorRole: 'manager', action: 'verification.submitted', entityType: 'verification', entityId: id, summary: `${reqType} submitted with ${saved} document(s)` });
    return ok(reply, { ok: true, verification_id: id, status: 'pending', documents: saved }, 201);
  });

  app.get('/api/manager/verification', async (req, reply) => {
    const user = await authenticate(req, reply, ['manager']);
    if (!user) return;
    return ok(reply, {
      requests: await all<any>(`SELECT id, type, status, submitted_at, reviewed_at, reason, is_relist FROM verification_requests WHERE user_id = ? ORDER BY id DESC`, user.id),
      status: await get<any>('SELECT student_status, status FROM users WHERE id = ?', user.id),
    });
  });
}
