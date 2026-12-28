// A file sent to a conversation in parts, once for the console, the CLI and the SDK: ask (the caller's sign-in), then each
// part with the upload's own secret. Fetch only, no Node.js module.
import { UPLOAD_HEADER } from '@agentkubeapp/spec';
import { ApiError, errorText, readBody, type Transport } from './transport.js';
import { sessionFilePath, startUpload } from './routes.js';

/** What an upload was given: its secret, and the file as so many parts of `partBytes`. */
export interface UploadStart { name: string; size: number; upload: string; partBytes: number; parts: number; until: string }
/** A file read a piece at a time (a browser File, or one on disk): never whole in memory. */
export interface PartSource { name: string; size: number; read(start: number, end: number): Promise<Uint8Array | Blob> }
/** A file of a message that was sent before it. */
export interface SentUpload { name: string; sent: true }

/** Sends the file; the answer goes in the message's `files` (the server may have changed the name to keep it unique). */
export async function uploadInParts(t: Transport, id: string, f: PartSource, o: { base: string; fetch?: typeof fetch; signal?: AbortSignal }): Promise<SentUpload> {
  const u = await startUpload<UploadStart>(t, id, f.name, { size: f.size });
  let name = u.name;
  for (let i = 0; i < u.parts; i++) {
    const part = await f.read(i * u.partBytes, Math.min(f.size, (i + 1) * u.partBytes));
    const res = await (o.fetch ?? fetch)(`${o.base}${sessionFilePath(id, u.name)}?part=${i}`, { method: 'PUT', headers: { [UPLOAD_HEADER]: u.upload, 'content-type': 'application/octet-stream' }, body: part as BodyInit, signal: o.signal });
    const data = await readBody(res);
    if (!res.ok) throw new ApiError(res.status, errorText(data, `${res.status} ${res.statusText}`), data);
    name = (data as { file?: { name?: string } } | null)?.file?.name ?? name;
  }
  return { name, sent: true };
}
