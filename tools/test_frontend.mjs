import assert from 'node:assert/strict';
import test from 'node:test';
import { MOCK_GAMES, SPORTS } from '../frontend/mock-data.js';
import { calcTotal, evaluateDirector, filterUniverse, countLiveBySport } from '../frontend/director.js';

function baseState(overrides = {}) {
  return {
    sportFilter: 'all',
    search: '',
    sortBy: 'priority',
    streamFilter: 'all',
    pinnedGameId: null,
    skippedIds: new Set(),
    simHalftimeOnTop: false,
    ...overrides
  };
}

test('auto-director selects highest priority live favorite game', () => {
  const decision = evaluateDirector(MOCK_GAMES, baseState());
  assert.equal(decision.status, 'live');
  assert.equal(decision.active.id, 'nfl-den-kc');
  assert.equal(decision.active.total, 473);
  assert.equal(calcTotal(MOCK_GAMES[0]), 473);
});

test('halftime jump switches off #1 Broncos and exposes paused primary', () => {
  const decision = evaluateDirector(MOCK_GAMES, baseState({ simHalftimeOnTop: true }));
  assert.equal(decision.status, 'halftime_jump');
  assert.equal(decision.pausedPrimary.id, 'nfl-den-kc');
  assert.notEqual(decision.active.id, 'nfl-den-kc');
  assert.equal(decision.active.inBreak, false);
});

test('manual pin overrides auto-director and skip excludes game', () => {
  const pinned = evaluateDirector(MOCK_GAMES, baseState({ pinnedGameId: 'cbb-pur-msu' }));
  assert.equal(pinned.status, 'pinned');
  assert.equal(pinned.active.id, 'cbb-pur-msu');

  const skipped = evaluateDirector(MOCK_GAMES, baseState({ skippedIds: new Set(['nfl-den-kc']) }));
  assert.notEqual(skipped.active.id, 'nfl-den-kc');
});

test('universe filters by my teams, sport, stream tier, and search query', () => {
  const myOnly = filterUniverse(MOCK_GAMES, baseState({ sportFilter: 'my' }));
  assert.ok(myOnly.length >= 5);
  assert.ok(myOnly.every((g) => g.isFavorite));

  const rawOnly = filterUniverse(MOCK_GAMES, baseState({ streamFilter: 'raw' }));
  assert.ok(rawOnly.every((g) => g.streams.some((s) => s.tier === 'raw')));

  const search = filterUniverse(MOCK_GAMES, baseState({ search: 'verstappen' }));
  assert.equal(search.length, 1);
  assert.equal(search[0].id, 'f1-abu-dhabi');

  assert.equal(SPORTS.length, 10);
  assert.ok(countLiveBySport(MOCK_GAMES, 'all') >= 10);
});
