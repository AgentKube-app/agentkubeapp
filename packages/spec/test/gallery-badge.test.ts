// Console item #16: a Gallery template's one badge, in the words the console's template page and `aka gallery` share.
import { describe, expect, it } from 'vitest';
import { GALLERY_BADGES, galleryBadgeMark, galleryBadgeOf, galleryBadgeText, galleryPublishedText, galleryPublishQuestion, galleryScopeNote, isGalleryBadge } from '../src/index.js';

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
  it('publishing for everyone, unverified: AgentKubeApp staff approve it (never the organization, never at once), marked Unverified', () => {
    for (const approver of [true, false]) {
      expect(galleryScopeNote('global', approver, 'unverified')).toBe('AgentKubeApp staff approve it; every organization then sees it, marked Unverified (published as your organization’s, not verified by AgentKubeApp).');
      expect(galleryPublishQuestion('greeter', 'global', approver, 'unverified')).toBe('Submit greeter for everyone, unverified (every organization, after AgentKubeApp staff approve it, marked Unverified)?');
    }
    expect(galleryPublishedText(false, 'global', 'unverified')).toBe('Sent. It waits for AgentKubeApp to approve it (it is then marked Unverified); you will see the result in Gallery › Templates under Your submissions.');
    // the organization and verified paths are as before
    expect(galleryScopeNote('global', true)).toBe('AgentKubeApp reviews it; every organization sees it, Verified.');
    expect(galleryPublishedText(false, 'org')).toBe('Sent. It waits for your organization’s Owner or Admin to approve it; you will see the result in Gallery › Templates under Your submissions.');
    expect(galleryPublishedText(false, 'global')).toBe('Sent. It waits for AgentKubeApp to approve it; you will see the result in Gallery › Templates under Your submissions.');
  });
});
