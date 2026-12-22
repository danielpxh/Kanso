import crypto from 'node:crypto';

/**
 * Minimal Cloudinary helpers using signed requests, so no SDK is needed.
 * The browser uploads the file straight to Cloudinary with a signature from us,
 * then tells us the result. We check Cloudinary's own signature on that result
 * before saving anything.
 */

export const MAX_BYTES = 10 * 1024 * 1024;
export const RESOURCE_TYPES = ['image', 'video', 'raw'];

/** Cloudinary's request signature: sorted params, joined, secret appended, SHA-1. */
export function signParams(params, apiSecret) {
  const text = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return crypto.createHash('sha1').update(text + apiSecret).digest('hex');
}

/** Checks the signature Cloudinary puts on an upload response. */
export function verifyUpload({ publicId, version, signature }, apiSecret) {
  const expected = Buffer.from(signParams({ public_id: publicId, version }, apiSecret));
  const given = Buffer.from(String(signature ?? ''));
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

/** Keeps a safe file extension for raw files, e.g. "report.PDF" -> "pdf". */
export function safeExtension(filename) {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(String(filename ?? ''));
  return m ? m[1].toLowerCase() : '';
}

/** Everything the browser needs for one signed upload. */
export function uploadSignature(cfg, { boardId, cardId, resourceType, filename }) {
  const random = crypto.randomBytes(9).toString('base64url');
  const ext = resourceType === 'raw' ? safeExtension(filename) : '';
  // Raw files keep their extension in the public id so downloads open correctly.
  const publicId = `kanso/${boardId}/${cardId}/${random}${ext ? `.${ext}` : ''}`;
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { public_id: publicId, timestamp };
  return {
    uploadUrl: `https://api.cloudinary.com/v1_1/${cfg.cloudName}/${resourceType}/upload`,
    fields: { ...params, api_key: cfg.apiKey, signature: signParams(params, cfg.apiSecret) },
  };
}

/** Best effort: removes a file from Cloudinary. Logs and moves on if it fails. */
export async function destroyFile(cfg, { publicId, resourceType }) {
  if (!cfg) return;
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { public_id: publicId, timestamp };
  const body = new URLSearchParams({ ...params, api_key: cfg.apiKey, signature: signParams(params, cfg.apiSecret) });
  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/${resourceType}/destroy`, {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.warn(`[cloudinary] destroy ${publicId} -> ${res.status}`);
  } catch (err) {
    console.warn(`[cloudinary] destroy ${publicId} failed: ${err.message}`);
  }
}
