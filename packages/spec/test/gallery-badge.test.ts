// Console item #16: a Gallery template's one badge, in the words the console's template page and `aka gallery` share.
import { describe, expect, it } from 'vitest';
import { GALLERY_BADGES, galleryBadgeMark, galleryBadgeOf, galleryBadgeText, isGalleryBadge } from '../src/index.js';

describe('Gallery badges', () => {
  it('three words: Verified by AgentKubeApp, Verified by <org>, Unverified, each with its mark', () => {
    expect(GALLERY_BADGES.map((b) => `${galleryBadgeMark(b)} ${galleryBadgeText(b, 'Northwind Health')}`)).toEqual(['✓ Verified by AgentKubeApp', '✓ Verified by Northwind Health', '! Unverified']);
    expect(isGalleryBadge('org')).toBe(true);
    expect(isGalleryBadge('staff')).toBe(false);
  });
  it('from a signed body: an organization\'s own is verified by it, with or without verifiedBy (templates signed before it)', () => {
    expect(galleryBadgeOf({ scope: 'org', verifiedBy: 'org' })).toBe('org');
    expect(galleryBadgeOf({ scope: 'org' })).toBe('org');
    expect(galleryBadgeOf({ scope: 'global' })).toBe('agentkubeapp');
    expect(galleryBadgeOf({ scope: 'global', unverified: true })).toBe('unverified');
  });
});
