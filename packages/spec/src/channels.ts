// Capability 24, Channels: the shape every channel vendor plug fills in (the founder's decision: the interface and one fake
// test plug now, vendors later), and the words the console and the CLI share. A vendor plug declares a settings schema
// (the same pattern as capability 21's provider schemas): its fields, which are required, which are secret. Secret fields
// are entered only in the browser, never in a terminal.

/** The channels Settings › Channels offers today (its cards and its "Pick a channel" list, a design preview): the words
 *  `aka connect <vendor>` accepts. */
export const CHANNEL_VENDORS: ReadonlyArray<{ id: string; name: string; kind: string }> = [
  { id: 'slack', name: 'Slack', kind: 'chat' },
  { id: 'teams', name: 'Microsoft Teams', kind: 'chat' },
  { id: 'whatsapp', name: 'WhatsApp', kind: 'chat' },
  { id: 'sms', name: 'SMS', kind: 'SMS' },
  { id: 'voice', name: 'Voice', kind: 'voice' },
  { id: 'email', name: 'Email', kind: 'email' },
  { id: 'extension', name: 'Extensions', kind: 'extension' },
  { id: 'google-chat', name: 'Google Chat', kind: 'chat' },
  { id: 'zoom', name: 'Zoom Team Chat', kind: 'chat' },
  { id: 'telegram', name: 'Telegram', kind: 'chat' },
  { id: 'vscode', name: 'VS Code extension', kind: 'extension' },
  { id: 'google-workspace', name: 'Google Workspace add-on', kind: 'extension' },
];
const squash = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
/** The vendor a word names (its id or its name, any case, spaces and dashes ignored), or undefined. */
export function channelVendor(word: string): { id: string; name: string; kind: string } | undefined {
  const w = squash(word);
  if (!w) return undefined;
  return CHANNEL_VENDORS.find((v) => squash(v.id) === w || squash(v.name) === w);
}
/** `aka connect <word>` for a word Channels does not offer: the refusal, with the list it does offer. */
export const unknownChannelText = (word: string) => `No channel called "${word}". Channels offers: ${CHANNEL_VENDORS.map((v) => v.name).join(', ')}.`;
/** What every /api/channels route answers while no channel plug is installed. */
export const CHANNELS_NOT_AVAILABLE = 'not available yet';

/** One setting a channel plug needs (as capability 21's provider fields). */
export interface ChannelSettingField {
  key: string;
  label: string;
  type: 'text' | 'url' | 'secret';
  required?: boolean;
  /** Entered only in the browser and kept in the organization's secrets (never in a file, never in a terminal). */
  secret?: boolean;
  default?: string;
  /** A secret's variable name (where it is kept). */
  env?: string;
  placeholder?: string;
}
/** What connecting one vendor takes. */
export interface ChannelSettingsSchema { kind: string; name: string; fields: ChannelSettingField[]; directions: Array<'in' | 'out'> }
/** The fields a settings object misses or gets wrong for a schema (empty: it is good). Secret values are never echoed. */
export function channelSettingsProblems(schema: ChannelSettingsSchema, settings: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const f of schema.fields) {
    const v = settings[f.key];
    if (v === undefined || v === null || v === '') { if (f.required && f.default === undefined) out.push(`${f.label} is required`); continue; }
    if (typeof v !== 'string') { out.push(`${f.label} must be text`); continue; }
    if (f.type === 'url' && !/^https?:\/\/\S+$/i.test(v)) out.push(`${f.label} must be an http(s) address`);
  }
  for (const k of Object.keys(settings)) if (!schema.fields.some((f) => f.key === k)) out.push(`${k} is not a setting of ${schema.name}`);
  return out;
}
