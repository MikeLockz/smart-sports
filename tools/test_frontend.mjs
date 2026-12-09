import assert from 'node:assert/strict';
import test from 'node:test';
import { MOCK_GAMES, SPORTS } from '../frontend/mock-data.js';
import { calcTotal, evaluateDirector, filterUniverse, countLiveBySport } from '../frontend/director.js';
import {
  SMART_SPORTS_CHANNEL_ID,
  buildStreamUrl,
  pickInitialChannel,
  describeStreamError
} from '../frontend/player.js';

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

test('player URL builder validates numeric channel IDs only', () => {
  assert.equal(buildStreamUrl('990001'), '/live/lockdev/managed/990001.ts');
  assert.equal(buildStreamUrl(18), '/live/lockdev/managed/18.ts');
  assert.equal(buildStreamUrl('../etc/passwd'), null);
  assert.equal(buildStreamUrl(''), null);
});

test('player picks Smart Sports when live and falls back to a live sports channel when off-air', () => {
  const livePick = pickInitialChannel({
    sportsState: { available: true, status: 'live', activeGame: { shortName: 'DEN @ KC' } },
    channels: [{ stream_id: 18, name: 'ESPN' }]
  });
  assert.equal(livePick.id, SMART_SPORTS_CHANNEL_ID);
  assert.equal(livePick.isSmartSports, true);

  const fallbackPick = pickInitialChannel({
    sportsState: { available: true, status: 'off_air' },
    channels: [
      { stream_id: 990001, name: 'Smart Sports' },
      { stream_id: 2, name: 'CBS 4 Denver' },
      { stream_id: 18, name: 'ESPN' }
    ]
  });
  assert.equal(fallbackPick.id, '18');
  assert.equal(fallbackPick.name, 'ESPN');
  assert.equal(fallbackPick.isSmartSports, false);
});

test('player error descriptions distinguish off-air, busy slot, and upstream errors', () => {
  const offAir = describeStreamError({
    statusCode: 404,
    channelId: SMART_SPORTS_CHANNEL_ID,
    sportsState: { nextUpcoming: { shortName: 'NAVY VS ARMY' } }
  });
  assert.match(offAir, /off-air/i);
  assert.match(offAir, /NAVY VS ARMY/);

  const busy = describeStreamError({ statusCode: 409, channelId: '18' });
  assert.match(busy, /in use/i);
});
