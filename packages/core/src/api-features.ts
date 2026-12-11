// Step 3A: the feature flags the console reads (GET /api/features): `features`, the code's states for this kind of service;
// `effective`, the flags in force (worked out by the server: off-only). Each flag is 'on', 'off' or 'preview'.
import type { Client } from './client.js';
import * as R from './http/routes.js';

export interface FeaturesInfo { features?: Record<string, string>; effective?: Record<string, string> }
/** GET /api/features. A runtime without the route answers 404 (the console then keeps its own defaults). */
export const featureFlags = (c: Client) => R.features<FeaturesInfo>(c);
/** The flags in force: `effective` when the server sends it, else `features` (as the console reads them), sorted by name. */
export function featureRows(f: FeaturesInfo): Array<{ flag: string; state: string }> {
  const m = f.effective && typeof f.effective === 'object' ? f.effective : f.features && typeof f.features === 'object' ? f.features : {};
  return Object.keys(m).sort().map((flag) => ({ flag, state: String(m[flag]) }));
}
