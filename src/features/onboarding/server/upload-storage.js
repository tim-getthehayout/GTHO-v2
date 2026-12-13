/**
 * @file #437 PR D Phase 2 D3a — Storage REST for the onboarding-documents bucket, AS THE OWNER
 * (their own JWT, so 067's owner-only storage.objects policies apply; brief §4.7, §6). The upload
 * URL is a signed upload URL minted with the owner's JWT; reads run here as the owner and no read
 * URL is ever handed to the browser, the model or the provider.
 */
import { httpError } from '../../assistant/server/http.js';

export const UPLOAD_BUCKET = 'onboarding-documents';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** Review N4: <operation uuid>/<session uuid>/<file uuid>[/rows.json] only, like the 067 policy. */
export const OBJECT_PATH_RE = new RegExp('^' + UUID + '/' + UUID + '/' + UUID + '(/rows\\.json)?$');
export function checkObjectPath(path) {
  if (typeof path !== 'string' || !OBJECT_PATH_RE.test(path)) throw httpError(400, 'upload-invalid');
  return path;
}
const encodePath = (path) => checkObjectPath(path).split('/').map(encodeURIComponent).join('/');

/** @param {{fetch: typeof fetch, supabaseUrl: string, anonKey: string, token: string}} deps */
export function createOwnerStorage({ fetch: fetchFn, supabaseUrl, anonKey, token }) {
  const base = supabaseUrl.replace(/\/$/, '') + '/storage/v1';
  const headers = (extra = {}) => ({ apikey: anonKey, Authorization: 'Bearer ' + token, ...extra });
  return {
    /** A signed upload URL for one object (2 hours, Storage's default); absolute. */
    async signUpload(path) {
      const res = await fetchFn(base + '/object/upload/sign/' + UPLOAD_BUCKET + '/' + encodePath(path), { method: 'POST', headers: headers({ 'Content-Type': 'application/json' }), body: '{}' });
      if (!res.ok) throw httpError(502, 'upload-sign-failed');
      const body = await res.json().catch(() => null);
      if (typeof body?.url !== 'string') throw httpError(502, 'upload-sign-failed');
      return base + (body.url.startsWith('/') ? body.url : '/' + body.url);
    },
    /** The object's text, refused past maxBytes (checked on the header and on the body). */
    async download(path, maxBytes) {
      const res = await fetchFn(base + '/object/authenticated/' + UPLOAD_BUCKET + '/' + encodePath(path), { method: 'GET', headers: headers() });
      if (res.status === 404 || res.status === 400) throw httpError(409, 'upload-missing');
      if (!res.ok) throw httpError(502, 'upload-read-failed');
      const declared = Number(res.headers?.get?.('content-length'));
      if (Number.isFinite(declared) && declared > maxBytes) throw httpError(413, 'upload-too-large');
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length > maxBytes) throw httpError(413, 'upload-too-large');
      return new TextDecoder().decode(buf);
    },
    /** Deletes objects by full path (Storage API, never SQL). */
    async remove(paths) {
      if (!paths.length) return;
      paths.forEach(checkObjectPath);
      const res = await fetchFn(base + '/object/' + UPLOAD_BUCKET, { method: 'DELETE', headers: headers({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefixes: paths }) });
      if (!res.ok) throw httpError(502, 'upload-delete-failed');
    },
  };
}
