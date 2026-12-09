import assert from 'node:assert/strict';
import test from 'node:test';
import { MOCK_GAMES, SPORTS } from '../frontend/mock-data.js';
import { calcTotal, evaluateDirector, filterUniverse, countLiveBySport } from '../frontend/director.js';
import {
  SMART_SPORTS_CHANNEL_ID,
  buildStreamUrl,
  pickInitialChannel,
  describeStreamError,
  buildPlayerConfig,
  computeBufferAhead,
  formatStatsSummary
} from '../frontend/player.js';
import {
  normalizeDirectorState,
  createLiveSportsClient,
  formatCountdown,
  formatRelativeAgo
} from '../frontend/live-client.js';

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

test('player config enables worker/stash jitter buffer and relaxes live latency chasing', () => {
  const cfg = buildPlayerConfig({ workerSupported: true });
  assert.equal(cfg.enableWorker, true);
  assert.equal(cfg.enableStashBuffer, true);
  assert.ok(cfg.stashInitialSize >= 256 * 1024);
  assert.equal(cfg.autoCleanupSourceBuffer, true);
  assert.ok(cfg.liveBufferLatencyMaxLatency >= 5.0);
  assert.ok(cfg.liveBufferLatencyMinRemain >= 1.5);
  assert.equal(buildPlayerConfig({ workerSupported: false }).enableWorker, false);

  const fakeBuffered = {
    length: 2,
    start: (i) => (i === 0 ? 0 : 10),
    end: (i) => (i === 0 ? 4 : 13.45)
  };
  assert.equal(computeBufferAhead(fakeBuffered, 11.2), 2.25);
  assert.equal(computeBufferAhead({ length: 0 }, 5), 0);

  const summary = formatStatsSummary({
    speedKbps: 6420,
    bufferSec: 2.34,
    droppedFrames: 3,
    totalFrames: 1800,
    stallCount: 1,
    lastStallMs: 850,
    resolution: '1920x1080',
    videoCodec: 'avc1.64002a',
    audioCodec: 'mp4a.40.2'
  });
  assert.equal(summary.bitrate, '6420 kbps');
  assert.equal(summary.buffer, '2.34s');
  assert.equal(summary.frames, '3 / 1800');
  assert.match(summary.stalls, /1 \(last 850ms\)/);
  assert.match(summary.media, /1920x1080/);
});

test('normalizeDirectorState maps enriched sports-director payloads, multi-stream options, and upcoming slate', () => {
  const nowMs = Date.parse('2026-12-09T01:00:00Z');
  const raw = {
    available: true,
    revision: 7,
    status: 'live',
    switchToken: '2:1',
    pinnedGameId: null,
    hysteresisHeld: false,
    channelsKnown: 157,
    rawStreamsKnown: 2766,
    activeGame: {
      gameId: 'nfl:den',
      sport: 'nfl',
      state: 'in',
      name: 'Denver Broncos at Kansas City Chiefs',
      shortName: 'DEN @ KC',
      away: { abbr: 'DEN', name: 'Denver Broncos', score: 24, record: '9-4', rank: null, isFav: true },
      home: { abbr: 'KC', name: 'Kansas City Chiefs', score: 21, record: '11-2', rank: null, isFav: false },
      note: 'Monday Night Football',
      statusDetail: 'Q3 · 6:42',
      gameProgress: 64,
      htReturnMin: 11,
      redditComments: 4200,
      channelId: '1',
      channelName: 'ABC 7 Denver',
      selectedStreamId: '1',
      streams: [
        { id: '18', name: 'ESPN', tier: 'curated', healthy: true, quality: '1080p60', note: 'Curated Linear' },
        { id: '1', name: 'ABC 7 Denver', tier: 'curated', healthy: true, quality: 'HD', note: 'Denver Local EPG verified' },
        { id: 'raw:401', name: 'NFL PPV · DEN @ KC', tier: 'raw', healthy: null, quality: '1080p', note: 'Tier 2 Raw' }
      ],
      score: 430,
      breakdown: {
        sport: 100, favorite: 250, conference: 0, stakes: 0, matchup: 40,
        crunch: 28, blowout: 0, buzz: 12, pregame: 0,
        favoriteLabel: 'Denver Broncos', stakesTier: 'regular', matchupTier: 'marquee'
      }
    },
    topGames: [],
    skippedGames: [],
    upcomingGames: [
      {
        gameId: 'cfb:army-navy',
        sport: 'cfb',
        state: 'upcoming',
        name: 'Navy Midshipmen at Army Black Knights',
        shortName: 'NAVY @ ARMY',
        startTime: '2026-12-12T20:00:00Z',
        channelId: '2',
        channelName: 'CBS 4 Denver',
        streams: [{ id: '2', name: 'CBS 4 Denver', tier: 'curated', healthy: true, quality: 'HD', note: 'Curated' }],
        score: 100,
        breakdown: { sport: 70, favorite: 0, conference: 0, stakes: 30, matchup: 0, crunch: 0, blowout: 0, buzz: 0, pregame: 0 }
      }
    ],
    excludedGames: [
      { gameId: 'cfb:army-navy', sport: 'cfb', shortName: 'NAVY @ ARMY', reasonCode: 'upcoming', reasonText: 'Starts soon' },
      { gameId: 'nba:det', sport: 'nba', shortName: 'DET @ CHA', scoreText: 'DET 60 - CHA 90', reasonCode: 'channel_down', reasonText: 'Channel flagged down' }
    ],
    switchHistory: [
      {
        at: '2026-12-09T00:45:00Z',
        fromChannel: 'ESPN',
        toChannel: 'ABC 7 Denver',
        gameId: 'nfl:den',
        sport: 'nfl',
        game: 'DEN @ KC',
        reason: 'source switch (ABC 7 Denver)',
        tag: 'Source Switch',
        tagType: 'primary',
        prevGameId: 'nfl:den',
        prevSport: 'nfl',
        prevMatchup: 'DEN 21 - KC 21',
        prevChannel: 'ESPN',
        streamedMin: 14
      }
    ],
    updatedAt: '2026-12-09T00:59:50Z'
  };

  const vm = normalizeDirectorState(raw, nowMs);
  assert.equal(vm.available, true);
  assert.equal(vm.status, 'live');
  assert.equal(vm.active.id, 'nfl:den');
  assert.equal(vm.active.selectedStreamId, '1');
  assert.equal(vm.active.streams.length, 3);
  assert.equal(vm.games.length, 2);
  assert.equal(vm.filteredGames.length, 1);
  assert.equal(vm.filteredGames[0].id, 'nba:det');
  assert.equal(vm.feedHistory[0].agoText, '15m ago');
  assert.equal(vm.feedHistory[0].streamedMin, 14);
  assert.equal(formatCountdown('2026-12-09T01:05:30Z', nowMs), '05:30');
  assert.equal(formatRelativeAgo('2026-12-09T00:59:45Z', nowMs), 'Just now');
});

test('createLiveSportsClient uses SSE real-time updates and falls back gracefully to ETag polling on errors', async () => {
  const transports = [];
  const received = [];
  let pollCalls = 0;
  let lastIfNoneMatch = null;
  let esInstance = null;

  class FakeEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = new Map();
      this.closed = false;
      esInstance = this;
    }
    addEventListener(type, fn) {
      this.listeners.set(type, fn);
    }
    emit(type, data) {
      const fn = this.listeners.get(type);
      if (fn) fn({ data: JSON.stringify(data) });
    }
    close() {
      this.closed = true;
    }
  }

  const fakeFetch = async (url, opts = {}) => {
    if (url === '/api/sports/control') {
      const payload = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        headers: new Map([['etag', '"r3-3:1"']]),
        json: async () => ({ available: true, revision: 3, switchToken: '3:1', status: 'live', targetChannelId: payload.channelId })
      };
    }
    pollCalls += 1;
    lastIfNoneMatch = opts.headers?.['If-None-Match'] || null;
    if (lastIfNoneMatch === '"r1-1:18"') {
      return { ok: true, status: 304, headers: new Map([['etag', '"r1-1:18"']]) };
    }
    return {
      ok: true,
      status: 200,
      headers: new Map([['etag', '"r1-1:18"']]),
      json: async () => ({ available: true, revision: 1, switchToken: '1:18', status: 'live', targetChannelId: '18' })
    };
  };

  const client = createLiveSportsClient({
    EventSourceImpl: FakeEventSource,
    fetchImpl: fakeFetch,
    pollIntervalMs: 60000,
    sseRetryIntervalMs: 60000,
    maxSseErrors: 2,
    onState: (s) => received.push(s),
    onConnectionChange: ({ transport }) => transports.push(transport)
  });

  client.start();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(pollCalls, 1);

  // SSE opens and pushes revision 2 in real time
  esInstance.onopen();
  esInstance.emit('state', { available: true, revision: 2, switchToken: '2:18', status: 'live', targetChannelId: '18' });
  assert.equal(client.getTransport(), 'sse');
  assert.equal(received.at(-1).revision, 2);

  // Persistent SSE errors fall back cleanly to ETag polling
  esInstance.onerror();
  esInstance.onerror();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(esInstance.closed, true);
  assert.equal(client.getTransport(), 'polling');
  assert.equal(lastIfNoneMatch, '"r1-1:18"');

  // Control mutations immediately update state + ETag
  const ctrlRes = await client.sendControl({ action: 'select_stream', gameId: 'nfl:den', channelId: '1' });
  assert.equal(ctrlRes.revision, 3);
  assert.equal(received.at(-1).targetChannelId, '1');

  client.stop();
});
