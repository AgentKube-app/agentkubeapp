// Colours for the terminal (cli-look-and-feel.md §1): plain ANSI, no dependency. Truecolor when the terminal says so
// (COLORTERM), else 256 colours, else the 16 basic ones; none in plain mode.

/** 0: no colour (plain mode), 1: 16 colours, 2: 256 colours, 3: truecolor. */
export type ColorLevel = 0 | 1 | 2 | 3;
export type Rgb = readonly [number, number, number];

/** The console accent, #7f9cf0. */
export const BRAND: Rgb = [0x7f, 0x9c, 0xf0];
/** The logo sweep (§1a): the console blue through violet to pink. */
export const GRADIENT: readonly Rgb[] = [BRAND, [0xa7, 0x8b, 0xfa], [0xf4, 0x72, 0xb6]];

/** The terminal's background: the text colours are picked for it so every one stays easy to read (contrast 4.5:1 or more). */
export type Background = 'dark' | 'light';
/** The text colours on a dark and on a light background. The brand blue on dark; a deeper shade of it on light. The secondary
 *  text (grey) is near-white on dark and dark grey on light, never a faint mid grey. */
export const TEXT: Record<Background, Record<'blue' | 'green' | 'amber' | 'red' | 'grey', Rgb>> = {
  dark: { blue: BRAND, green: [0x5f, 0xd7, 0x87], amber: [0xf0, 0xb4, 0x5a], red: [0xf0, 0x6e, 0x6e], grey: [0xd0, 0xd4, 0xda] },
  light: { blue: [0x3f, 0x63, 0xcc], green: [0x1a, 0x7f, 0x37], amber: [0x8a, 0x5c, 0x00], red: [0xc6, 0x28, 0x28], grey: [0x4a, 0x4f, 0x57] },
};
/** The 16-colour fallbacks: blue, green, yellow, red, and for grey the light grey (dark) or black (light). */
const BASIC: Record<Background, Record<ColorName, number>> = {
  dark: { blue: 94, green: 32, amber: 33, red: 31, grey: 37 },
  light: { blue: 34, green: 32, amber: 33, red: 31, grey: 30 },
};
export type ColorName = keyof (typeof TEXT)['dark'];

/** The background from the environment: AKA_BACKGROUND (set at start from the terminal's answer), else COLORFGBG, else dark. */
export function backgroundOf(env: NodeJS.ProcessEnv): Background {
  const v = (env.AKA_BACKGROUND ?? '').toLowerCase();
  if (v === 'light' || v === 'dark') return v;
  const last = (env.COLORFGBG ?? '').split(';').pop() ?? '';
  if (/^\d+$/.test(last)) return last === '7' || last === '15' ? 'light' : 'dark';
  return 'dark';
}

/** WCAG relative luminance of a colour. */
export function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
/** WCAG contrast ratio between two colours (1 to 21). */
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

export interface ColorEnv { tty: boolean; env: NodeJS.ProcessEnv; plain?: boolean }

/** True when the output gets no colour, no header and no spinner: not a terminal, NO_COLOR, --plain or --json. */
export function isPlain(o: ColorEnv): boolean {
  return !!o.plain || !o.tty || (o.env.NO_COLOR !== undefined && o.env.NO_COLOR !== '');
}

export function colorLevel(o: ColorEnv): ColorLevel {
  if (isPlain(o)) return 0;
  const ct = (o.env.COLORTERM ?? '').toLowerCase();
  if (ct === 'truecolor' || ct === '24bit') return 3;
  if (/256/.test(o.env.TERM ?? '')) return 2;
  return 1;
}

/** The nearest colour of the 256-colour cube (16–231) or grey ramp (232–255). */
export function to256([r, g, b]: Rgb): number {
  if (r === g && g === b) {
    if (r < 8) return 16;
    if (r > 248) return 231;
    return Math.round(((r - 8) / 247) * 24) + 232;
  }
  const q = (v: number) => (v < 48 ? 0 : v < 115 ? 1 : Math.round((v - 35) / 40));
  return 16 + 36 * q(r) + 6 * q(g) + q(b);
}

/** The SGR code that sets the foreground to `rgb` (`basic` on 16 colours); '' in plain mode. */
export function fg(level: ColorLevel, rgb: Rgb, basic: number): string {
  if (level === 0) return '';
  if (level === 3) return `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m`;
  if (level === 2) return `\x1b[38;5;${to256(rgb)}m`;
  return `\x1b[${basic}m`;
}

export const RESET = '\x1b[0m';

export interface Paint {
  level: ColorLevel;
  blue: (s: string) => string;
  green: (s: string) => string;
  amber: (s: string) => string;
  red: (s: string) => string;
  grey: (s: string) => string;
  /** Headings and names: bold, in the terminal's own text colour. */
  white: (s: string) => string;
  /** `s` in the colour `rgb` (16 colours: the brand blue). */
  rgb: (s: string, rgb: Rgb) => string;
}

export function paint(level: ColorLevel, bg: Background = 'dark'): Paint {
  const wrap = (code: string) => (s: string) => (code && s ? `${code}${s}${RESET}` : s);
  const named = (n: ColorName) => wrap(fg(level, TEXT[bg][n], BASIC[bg][n]));
  return {
    level,
    blue: named('blue'), green: named('green'), amber: named('amber'), red: named('red'), grey: named('grey'),
    white: wrap(level ? '\x1b[1m' : ''),
    rgb: (s, rgb) => wrap(fg(level, rgb, BASIC[bg].blue))(s),
  };
}

/** The colour at `t` (0..1) along `stops`. */
export function sweep(stops: readonly Rgb[], t: number): Rgb {
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x)); const f = x - i;
  const [a, b] = [stops[i], stops[i + 1]];
  return [0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * f)) as unknown as Rgb;
}
