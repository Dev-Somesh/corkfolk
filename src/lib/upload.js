/**
 * Client-side 5 MB photo upload pipeline:
 * 1. Validate MIME type & byte size locally
 * 2. Request signed upload URL via POST /api/media/upload-url
 * 3. PUT image bytes to the signed URL
 * 4. Finalize EXIF-stripped WebP variants via POST /api/media/finalize
 */

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export const ALLOWED_UPLOAD_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

/** Validate that a selected File is an allowed image type within the 5 MB cap. */
export function validateImageFile(file) {
  if (!file) {
    return { ok: false, error: "Please choose an image file." };
  }
  if (!ALLOWED_UPLOAD_TYPES.has(file.type)) {
    return {
      ok: false,
      error: "Please upload a JPEG, PNG, WebP, or GIF image.",
    };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: "This image file appears to be empty." };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, error: "Image must be 5 MB or smaller." };
  }
  return { ok: true };
}

async function readApiError(res, fallback) {
  const data = await res.json().catch(() => null);
  return data?.error?.message || fallback;
}

/**
 * Upload a story photo through the signed-URL + finalize flow.
 * Supports either authenticated Owner/Editor JWT (`accessToken`) or
 * contributor `inviteToken` + `turnstileToken`.
 */
export async function uploadStoryImage(
  file,
  { boardSlug, inviteToken, turnstileToken, accessToken } = {}
) {
  const check = validateImageFile(file);
  if (!check.ok) {
    throw new Error(check.error);
  }
  if (!boardSlug) {
    throw new Error("Board slug is required for upload.");
  }

  const authHeaders = { "Content-Type": "application/json" };
  if (accessToken) {
    authHeaders.Authorization = `Bearer ${accessToken}`;
  }

  const urlRes = await fetch("/api/media/upload-url", {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      boardSlug,
      mimeType: file.type,
      byteSize: file.size,
      ...(inviteToken ? { inviteToken } : {}),
      ...(turnstileToken ? { turnstileToken } : {}),
    }),
  });
  if (!urlRes.ok) {
    throw new Error(
      await readApiError(urlRes, `Upload initialization failed (${urlRes.status}).`)
    );
  }

  const { mediaId, uploadUrl, finalizeToken } = await urlRes.json();
  if (!mediaId || !uploadUrl) {
    throw new Error("Server returned an incomplete upload target.");
  }

  const putRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": file.type },
    body: file,
  });
  if (!putRes.ok) {
    throw new Error(`Image upload failed (${putRes.status}).`);
  }

  const finRes = await fetch("/api/media/finalize", {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      mediaId,
      ...(finalizeToken ? { finalizeToken } : {}),
      ...(inviteToken ? { inviteToken } : {}),
    }),
  });
  if (!finRes.ok) {
    throw new Error(
      await readApiError(finRes, `Image processing failed (${finRes.status}).`)
    );
  }

  return finRes.json();
}
