/**
 * Storage abstraction: local disk for development / self-hosted, Supabase
 * Storage (S3-compatible REST) when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
 * are configured (Vercel serverless has a read-only filesystem, so uploads
 * must go to object storage there).
 *
 * Modes:
 *  - "local"    : files live under server/uploads and are served at /uploads/*
 *  - "supabase" : files are uploaded to the `penda-media` bucket (public) or
 *                 `penda-private` bucket (ID documents, verification only)
 */
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

export type StorageMode = 'local' | 'supabase';

export function storageMode(): StorageMode {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const mode = (process.env.STORAGE_MODE || '').toLowerCase();
  if (mode === 'local') return 'local';
  if (url && key && mode !== 'local') return 'supabase';
  return 'local';
}

// Bucket names match the buckets provisioned in the penda-ucc Supabase project.
const PUBLIC_BUCKET = process.env.SUPABASE_PUBLIC_BUCKET || 'hostel-photos';
const PRIVATE_BUCKET = process.env.SUPABASE_PRIVATE_BUCKET || 'identity-docs';

/**
 * Persist an already-written local file into object storage when configured.
 * Returns the storage key (or the filename when local).
 */
export async function saveObject(filename: string, localPath: string | null, mime: string, scope: 'public' | 'verification' = 'public'): Promise<string> {
  if (storageMode() === 'local' || !localPath) return filename;
  const url = `${process.env.SUPABASE_URL}/storage/v1/object/${scope === 'public' ? PUBLIC_BUCKET : PRIVATE_BUCKET}/${filename}`;
  const data = await readFile(localPath);
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY as string,
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': mime || 'application/octet-stream',
      'x-upsert': 'true',
    },
    body: data,
  });
  if (!res.ok) {
    // Fall back to the local copy rather than losing the upload.
    return filename;
  }
  return `${scope === 'public' ? PUBLIC_BUCKET : PRIVATE_BUCKET}/${filename}`;
}

/** Public URL for a stored media filename. */
export function publicUrl(filename: string | null | undefined, storageKey?: string | null): string | null {
  if (!filename) return null;
  if (storageMode() === 'supabase' && storageKey && storageKey.includes('/')) {
    return `${process.env.SUPABASE_URL}/storage/v1/object/public/${storageKey}`;
  }
  return `/uploads/${basename(filename)}`;
}
