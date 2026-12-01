import { randomUUID } from 'crypto';
import { supabase } from '../config/database';

const DATA_URL_PREFIX = /^data:(image\/[a-zA-Z0-9.+-]+);base64,/;
export const IMAGES_BUCKET = 'community-images';
export const MAX_BASE64_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

function mimeToExtension(contentType: string): string {
  switch (contentType.toLowerCase()) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    default:
      return 'jpg';
  }
}

export function isBase64ImageDataUrl(input: unknown): input is string {
  return typeof input === 'string' && DATA_URL_PREFIX.test(input.trim());
}

export function parseBase64Image(input: string): {
  buffer: Buffer;
  contentType: string;
  extension: string;
} | null {
  if (!input || typeof input !== 'string') return null;

  const trimmed = input.trim();
  const match = trimmed.match(DATA_URL_PREFIX);
  const contentType = (match?.[1] ?? 'image/jpeg').toLowerCase();
  const raw = match ? trimmed.slice(match[0].length) : trimmed;
  const buffer = Buffer.from(raw, 'base64');

  if (buffer.length === 0) return null;

  const extension = mimeToExtension(contentType);
  return { buffer, contentType, extension };
}

/**
 * Strictly validates a base64 image string (MIME type, valid payload, and max decoded size).
 * Throws `{ status: 400, message }` on validation failure.
 */
export function validateAndParseBase64Image(
  input: string,
  fieldName: string,
  maxBytes: number = MAX_BASE64_IMAGE_BYTES
): {
  buffer: Buffer;
  contentType: string;
  extension: string;
} {
  if (typeof input !== 'string' || !input.trim()) {
    throw { status: 400, message: `${fieldName} must be a non-empty base64 image string` };
  }

  const trimmed = input.trim();
  const dataPrefixMatch = trimmed.match(/^data:([^;]+);base64,/i);
  if (trimmed.startsWith('data:') && !dataPrefixMatch) {
    throw { status: 400, message: `${fieldName} has an invalid data URL format` };
  }

  const contentType = (dataPrefixMatch?.[1] ?? 'image/jpeg').toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.has(contentType)) {
    throw {
      status: 400,
      message: `${fieldName} must be a supported image type (jpeg, png, webp, or gif)`,
    };
  }

  const raw = dataPrefixMatch ? trimmed.slice(dataPrefixMatch[0].length).replace(/\s+/g, '') : trimmed.replace(/\s+/g, '');
  if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    throw { status: 400, message: `${fieldName} contains invalid base64 data` };
  }

  const buffer = Buffer.from(raw, 'base64');
  if (buffer.length === 0) {
    throw { status: 400, message: `${fieldName} decoded to an empty image` };
  }
  if (buffer.length > maxBytes) {
    const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
    throw { status: 400, message: `${fieldName} exceeds maximum allowed size of ${maxMb}MB` };
  }

  return {
    buffer,
    contentType: contentType === 'image/jpg' ? 'image/jpeg' : contentType,
    extension: mimeToExtension(contentType),
  };
}

/**
 * Uploads a base64 encoded image to Supabase Storage and returns its public URL.
 */
export async function uploadBase64Image(
  folder: string,
  base64String: string
): Promise<string | null> {
  const parsed = parseBase64Image(base64String);
  if (!parsed) return null;

  const path = `${folder}/${randomUUID()}.${parsed.extension}`;
  const { error } = await supabase.storage
    .from(IMAGES_BUCKET)
    .upload(path, parsed.buffer, { contentType: parsed.contentType });

  if (error) {
    console.warn(`[imageUpload] Upload to ${path} failed:`, error.message);
    return null;
  }

  const { data } = supabase.storage.from(IMAGES_BUCKET).getPublicUrl(path);
  return data?.publicUrl || null;
}

/**
 * Validates and uploads a base64 image to Supabase Storage, throwing on validation or storage error.
 */
export async function uploadValidatedBase64Image(
  folder: string,
  filePrefix: string,
  base64String: string,
  fieldName: string,
  maxBytes: number = MAX_BASE64_IMAGE_BYTES
): Promise<string> {
  const parsed = validateAndParseBase64Image(base64String, fieldName, maxBytes);
  const path = `${folder}/${filePrefix}_${randomUUID()}.${parsed.extension}`;

  const { error } = await supabase.storage
    .from(IMAGES_BUCKET)
    .upload(path, parsed.buffer, { contentType: parsed.contentType });

  if (error) {
    throw { status: 500, message: `Failed to upload ${fieldName}: ${error.message}` };
  }

  const { data } = supabase.storage.from(IMAGES_BUCKET).getPublicUrl(path);
  if (!data?.publicUrl) {
    throw { status: 500, message: `Failed to resolve public URL for ${fieldName}` };
  }
  return data.publicUrl;
}

