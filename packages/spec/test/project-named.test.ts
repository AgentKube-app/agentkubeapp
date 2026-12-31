// A project sent with a call: by its slug or by its name ("My Alpha"), as a header can carry it.
import { describe, expect, it } from 'vitest';
import { projectHeaderValue, projectsNamed, sentProject } from '../src/index.js';

const PROJECTS = [{ slug: 'default', name: 'Acme' }, { slug: 'my-alpha', name: 'My Alpha' }, { slug: 'two', name: 'Same' }, { slug: 'three', name: 'same' }, { slug: 'beta', name: 'my-alpha' }];
describe('the project a sent text means', () => {
  it('a slug first, else every project with that name', () => {
    expect(projectsNamed('My Alpha', PROJECTS).map((p) => p.slug)).toEqual(['my-alpha']);
    expect(projectsNamed('MY-ALPHA', PROJECTS).map((p) => p.slug)).toEqual(['my-alpha']);
    expect(projectsNamed('Same', PROJECTS).map((p) => p.slug)).toEqual(['two', 'three']);
    expect(projectsNamed('Omega', PROJECTS)).toEqual([]);
    expect(projectsNamed('  ', PROJECTS)).toEqual([]);
  });
  it('a name with letters a header cannot carry arrives whole; a plain one is sent as it is', () => {
    expect(projectHeaderValue('My Alpha')).toBe('My Alpha');
    for (const name of ['Prüfung 東京', '50% off', 'My Alpha']) expect(sentProject(projectHeaderValue(name))).toBe(name);
    expect(sentProject(undefined, ' q ')).toBe('q');
    expect(sentProject('h', 'q')).toBe('h');
    expect(sentProject('')).toBe('');
  });
});
