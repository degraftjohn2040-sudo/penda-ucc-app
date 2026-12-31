import type { FastifyReply } from 'fastify';
import { ZodError } from 'zod';

export class AppError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function fail(reply: FastifyReply, status: number, code: string, message: string, details?: unknown) {
  return reply.code(status).send({ error: message, code, details });
}

export function handleError(reply: FastifyReply, err: unknown) {
  if (err instanceof AppError) return fail(reply, err.status, err.code, err.message, err.details);
  if (err instanceof ZodError) {
    const fields = err.errors.map(e => ({ path: e.path.join('.'), message: e.message }));
    return fail(reply, 422, 'VALIDATION_ERROR', fields[0] ? `${fields[0].path}: ${fields[0].message}` : 'Invalid input', fields);
  }
  if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
    return fail(reply, 409, 'CONFLICT', 'A record with these details already exists.');
  }
  // Framework errors (bad JSON body, payload too large, unsupported media
  // type, rate limiting…) carry their own 4xx status — preserve it instead of
  // masking a client mistake as a 500.
  const status = (err as any)?.statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) {
    const message = err instanceof Error && err.message ? err.message : 'Bad request';
    return fail(reply, status, (err as any)?.code ? String((err as any).code) : 'BAD_REQUEST', message);
  }
  const message = err instanceof Error ? err.message : 'Unexpected error';
  console.error('[penda] unhandled error:', err);
  return fail(reply, 500, 'INTERNAL_ERROR', process.env.NODE_ENV === 'production' ? 'Something went wrong.' : message);
}

export function ok<T>(reply: FastifyReply, payload: T, status = 200) {
  return reply.code(status).send(payload);
}

/** Haversine distance in kilometres. */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Walking-time estimate at ~4.5 km/h (indicative). */
export function walkingMinutes(km: number): number {
  return Math.max(1, Math.round((km / 4.5) * 60));
}
