// Files sent to a conversation in parts (PUT /api/sessions/:id/files/:name): what the site, the server, the console, the CLI
// and the AI-app server share.

/** Carries an upload's secret with each of its parts (the parts need no other sign-in): "<organization>.<secret>". */
export const UPLOAD_HEADER = 'x-agentkubeapp-upload';
/** Video and sound a conversation takes: extension → media type. */
export const MEDIA_UPLOAD_TYPES: Record<string, string> = {
  mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac', ogg: 'audio/ogg',
};
/** The most one file may be, whatever a conversation asks for. */
export const LARGE_FILE_BYTES = 200 * 1024 * 1024;
/** One part. */
export const UPLOAD_PART_BYTES = 4 * 1024 * 1024;
/** A file that goes in parts before its message, not inside it: over 10 MB, or video and sound larger than one part. */
export const goesInParts = (f: { size: number; type?: string }): boolean => f.size > 10 * 1024 * 1024 || (/^(video|audio)\//.test(f.type ?? '') && f.size > UPLOAD_PART_BYTES);
