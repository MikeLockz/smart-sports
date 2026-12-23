import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { SPORTS, isTier2Sport } from '../frontend/sports-meta.js';
import {
  calcTotal,
  evaluateDirector,
  filterUniverse,
  filterGamesByDay,
  countLiveBySport,
  countGamesBySport,
  getQuickFlipGames,
  isStalePregameGame,
  getLocalDayKey,
  getScheduleDays,
  buildHourlySchedule
} from '../frontend/director.js';
import {
  SMART_SPORTS_CHANNEL_ID,
  MAX_RECONNECT_ATTEMPTS,
  buildStreamUrl,
  resolveStreamUrl,
  normalizePlaybackMode,
  shouldFallbackToSeamless,
  pickInitialChannel,
  describeStreamError,
  classifyReconnect,
  computeReconnectDelayMs,
  isPlaybackStalled,
  classifyVisibilityResume,
  isBurstFrameDrop,
  buildPlayerConfig,
  computeBufferAhead,
  formatStatsSummary
} from '../frontend/player.js';
import {
  normalizeDirectorState,
  createLiveSportsClient,
  formatCountdown,
  formatRelativeAgo,
  getDayBucket,
  formatDayGroupHeader
} from '../frontend/live-client.js';
import {
  UMAMI_WEBSITE_ID,
  SERVICE_NAME,
  generateHexId,
  formatTraceparent,
  buildOtlpTracePayload,
  buildOtlpLogPayload,
  setUserContext,
  getUserContext,
  identifyCurrentUser,
  trackEvent,
  tracedFetch,
  withSpan
} from '../frontend/telemetry.js';
import {
  STYLE_STORAGE_KEY,
  normalizeStyleVariant,
  resolveInitialStyle,
  buildStyleUrl
} from '../frontend/style-variant.js';
import {
  buildDebugConfigModel,
  filterDebugModel,
  formatRulesJson
} from '../frontend/debug.js';

const FIXTURE_GAMES = [
  {
    id: 'nfl-den-kc',
    sport: 'nfl',
    state: 'in',
    inBreak: false,
    isFavorite: true,
    favLabel: 'Denver Broncos',
    away: { abbr: 'DEN', name: 'Denver Broncos', score: 24, record: '9-4', rank: null, isFav: true },
    home: { abbr: 'KC', name: 'Kansas City Chiefs', score: 21, record: '11-2', rank: null, isFav: false },
    clock: 'Q3 · 6:42',
    gameProgress: 64,
    htReturnMin: 11,
    note: 'Monday Night Football',
    stakes: 'Rivalry',
    tier: 'marquee',
    redditComments: 6420,
    breakdown: { base: 100, fav: 250, conf: 10, stakes: 30, quality: 40, crunch: 28, blowout: 0, buzz: 15, pregame: 0 },
    streams: [
      { id: '18', name: 'ESPN', quality: '1080p60', tier: 'curated', note: 'Primary Linear' },
      { id: 'raw:101', name: 'US| NFL Network Alt', quality: '1080p60', tier: 'raw', note: 'Tier 2 Raw PPV' }
    ]
  },
  {
    id: 'cbb-pur-msu',
    sport: 'cbb',
    state: 'in',
    inBreak: false,
    isFavorite: true,
    favLabel: 'Purdue Basketball',
    away: { abbr: 'PUR', name: 'Purdue Boilermakers', score: 68, record: '9-1', rank: 4, isFav: true },
    home: { abbr: 'MSU', name: 'Michigan State', score: 66, record: '8-2', rank: 11, isFav: false },
    clock: '2ND · 3:18',
    gameProgress: 92,
    htReturnMin: 13,
    note: 'Top-15 Big Ten Clash',
    stakes: 'Rivalry',
    tier: 'marquee',
    redditComments: 2710,
    breakdown: { base: 60, fav: 200, conf: 8, stakes: 30, quality: 40, crunch: 31, blowout: 0, buzz: 10, pregame: 0 },
    streams: [
      { id: '44', name: 'Big Ten Network', quality: '1080p60', tier: 'curated', note: 'Curated Linear' }
    ]
  },
  {
    id: 'f1-abu-dhabi',
    sport: 'f1',
    state: 'in',
    inBreak: false,
    isFavorite: false,
    favLabel: '',
    away: { abbr: 'VER', name: 'M. Verstappen', score: 1, record: '', rank: 1, isFav: false },
    home: { abbr: 'NOR', name: 'L. Norris', score: 2, record: '', rank: 2, isFav: false },
    clock: 'Q3 · 04:18',
    gameProgress: 78,
    htReturnMin: 0,
    note: 'Abu Dhabi GP Qualifying',
    stakes: 'Qualifying',
    tier: 'good',
    redditComments: 2950,
    breakdown: { base: 30, fav: 0, conf: 0, stakes: 30, quality: 25, crunch: 22, blowout: 0, buzz: 9, pregame: 0 },
    streams: [
      { id: '77', name: 'Sky Sports F1', quality: 'HD', tier: 'curated', note: 'Curated Linear' }
    ]
  },
  {
    id: 'cfb-pur-iu',
    sport: 'cfb',
    state: 'upcoming',
    inBreak: false,
    isFavorite: true,
    favLabel: 'Purdue Football',
    away: { abbr: 'PUR', name: 'Purdue Boilermakers', score: 0, record: '6-6', rank: null, isFav: true },
    home: { abbr: 'IU', name: 'Indiana Hoosiers', score: 0, record: '10-2', rank: 9, isFav: false },
    clock: 'TOMORROW · 1:30 PM',
    gameProgress: 0,
    htReturnMin: 18,
    note: 'Old Oaken Bucket',
    stakes: 'Rivalry',
    tier: 'good',
    redditComments: 0,
    breakdown: { base: 70, fav: 175, conf: 8, stakes: 30, quality: 25, crunch: 0, blowout: 0, buzz: 5, pregame: 0 },
    streams: [
      { id: '44', name: 'Big Ten Network', quality: 'HD', tier: 'curated', note: 'Curated Linear' }
    ]
  }
];

function baseState(overrides = {}) {
  return {
    sportFilter: 'all',
    search: '',
    sortBy: 'priority',
    streamFilter: 'all',
    pinnedGameId: null,
    skippedIds: new Set(),
    ...overrides
  };
}

test('auto-director selects highest priority live favorite game', () => {
  const decision = evaluateDirector(FIXTURE_GAMES, baseState());
  assert.equal(decision.status, 'live');
  assert.equal(decision.active.id, 'nfl-den-kc');
  assert.equal(decision.active.total, 473);
  assert.equal(calcTotal(FIXTURE_GAMES[0]), 473);
});

test('halftime jump switches off #1 game when inBreak is true and exposes paused primary', () => {
  const withBreak = FIXTURE_GAMES.map((g) => (g.id === 'nfl-den-kc' ? { ...g, inBreak: true, clock: 'HALFTIME' } : g));
  const decision = evaluateDirector(withBreak, baseState());
  assert.equal(decision.status, 'halftime_jump');
  assert.equal(decision.pausedPrimary.id, 'nfl-den-kc');
  assert.notEqual(decision.active.id, 'nfl-den-kc');
  assert.equal(decision.active.inBreak, false);
});

test('manual pin overrides auto-director and skip excludes game', () => {
  const pinned = evaluateDirector(FIXTURE_GAMES, baseState({ pinnedGameId: 'cbb-pur-msu' }));
  assert.equal(pinned.status, 'pinned');
  assert.equal(pinned.active.id, 'cbb-pur-msu');

  const skipped = evaluateDirector(FIXTURE_GAMES, baseState({ skippedIds: new Set(['nfl-den-kc']) }));
  assert.notEqual(skipped.active.id, 'nfl-den-kc');
});

test('universe filters by my teams, sport, stream tier, and search query', () => {
  const myOnly = filterUniverse(FIXTURE_GAMES, baseState({ sportFilter: 'my' }));
  assert.equal(myOnly.length, 3);
  assert.ok(myOnly.every((g) => g.isFavorite));

  const rawOnly = filterUniverse(FIXTURE_GAMES, baseState({ streamFilter: 'raw' }));
  assert.equal(rawOnly.length, 1);
  assert.ok(rawOnly.every((g) => g.streams.some((s) => s.tier === 'raw')));

  const search = filterUniverse(FIXTURE_GAMES, baseState({ search: 'verstappen' }));
  assert.equal(search.length, 1);
  assert.equal(search[0].id, 'f1-abu-dhabi');

  assert.equal(SPORTS.length, 29);
  assert.equal(SPORTS.filter((s) => s.tier === 'prime').length, 8);
  assert.equal(SPORTS.filter((s) => s.tier === 'tier2').length, 19);
  assert.equal(countLiveBySport(FIXTURE_GAMES, 'all'), 3);
  assert.equal(countGamesBySport(FIXTURE_GAMES, 'all'), 4);
  assert.equal(countGamesBySport(FIXTURE_GAMES, 'cfb'), 1);
});

test('production frontend excludes test and placebo UI elements', () => {
  const html = fs.readFileSync(new URL('../frontend/index.html', import.meta.url), 'utf8');
  const appJs = fs.readFileSync(new URL('../frontend/app.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../frontend/styles.css', import.meta.url), 'utf8');

  assert.doesNotMatch(html, /btn-sim-ht|Simulate Halftime/i);
  assert.doesNotMatch(appJs, /MOCK_MODE|mock-data\.js|simHalftimeOnTop|toggleSimHalftime|Priority Meter/);
  assert.match(css, /\[hidden\]/);
  assert.equal(fs.existsSync(new URL('../frontend/mock-data.js', import.meta.url)), false);
});

test('player URL builder validates numeric channel IDs only', () => {
  assert.equal(buildStreamUrl('990001'), '/live/lockdev/managed/990001.ts');
  assert.equal(buildStreamUrl('990001', { playbackMode: 'direct' }), '/live/lockdev/managed/990001-direct.ts');
  assert.equal(buildStreamUrl('990001', { playbackMode: 'seamless' }), '/live/lockdev/managed/990001.ts');
  assert.equal(buildStreamUrl(18, { playbackMode: 'direct' }), '/live/lockdev/managed/18.ts');
  assert.equal(buildStreamUrl(18), '/live/lockdev/managed/18.ts');
  assert.equal(resolveStreamUrl('990001', 'https://sports.lockdev.com'), 'https://sports.lockdev.com/live/lockdev/managed/990001.ts');
  assert.equal(resolveStreamUrl('990001', 'https://sports.lockdev.com', { playbackMode: 'direct' }), 'https://sports.lockdev.com/live/lockdev/managed/990001-direct.ts');
  assert.equal(resolveStreamUrl('990001', 'https://sports.lockdev.com/'), 'https://sports.lockdev.com/live/lockdev/managed/990001.ts');
  assert.equal(resolveStreamUrl('990001', null), '/live/lockdev/managed/990001.ts');
  assert.equal(buildStreamUrl('../etc/passwd'), null);
  assert.equal(buildStreamUrl(''), null);

  assert.equal(normalizePlaybackMode('direct'), 'direct');
  assert.equal(normalizePlaybackMode('seamless'), 'seamless');
  assert.equal(normalizePlaybackMode('unknown'), 'direct');

  assert.equal(shouldFallbackToSeamless({ playbackMode: 'direct', channelId: '990001', errorType: 'MediaError', errorDetail: 'CodecUnsupported' }), true);
  assert.equal(shouldFallbackToSeamless({ playbackMode: 'direct', channelId: '990001', errorType: 'NetworkError', errorDetail: 'UnrecoverableEarlyEof' }), false);
  assert.equal(shouldFallbackToSeamless({ playbackMode: 'seamless', channelId: '990001', errorType: 'MediaError', errorDetail: 'CodecUnsupported' }), false);
  assert.equal(shouldFallbackToSeamless({ playbackMode: 'direct', channelId: '18', errorType: 'MediaError', errorDetail: 'CodecUnsupported' }), false);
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

  const auth = describeStreamError({ statusCode: 401, channelId: SMART_SPORTS_CHANNEL_ID });
  assert.match(auth, /session expired/i);
});

test('player reconnect policy retries transient drops/EOFs and skips off-air, auth, and busy errors', () => {
  assert.equal(classifyReconnect({ reason: 'eof' }).shouldRetry, true);
  assert.equal(classifyReconnect({ reason: 'ended' }).shouldRetry, true);
  assert.equal(classifyReconnect({ reason: 'stall_timeout' }).shouldRetry, true);
  assert.equal(classifyReconnect({ reason: 'error', statusCode: 0, errorType: 'NetworkError' }).shouldRetry, true);
  assert.equal(classifyReconnect({ reason: 'error', statusCode: 502 }).shouldRetry, true);
  assert.equal(classifyReconnect({ reason: 'error', statusCode: 503 }).shouldRetry, true);

  const rateLimited = classifyReconnect({ reason: 'error', statusCode: 429 });
  assert.equal(rateLimited.shouldRetry, true);
  assert.ok(rateLimited.baseDelayMs >= 5000);

  assert.equal(classifyReconnect({ statusCode: 404, channelId: SMART_SPORTS_CHANNEL_ID }).shouldRetry, false);
  assert.equal(classifyReconnect({ statusCode: 401, channelId: SMART_SPORTS_CHANNEL_ID }).shouldRetry, false);
  assert.equal(classifyReconnect({ statusCode: 403, channelId: SMART_SPORTS_CHANNEL_ID }).shouldRetry, false);
  assert.equal(classifyReconnect({ statusCode: 409, channelId: '18' }).shouldRetry, false);

  assert.ok(MAX_RECONNECT_ATTEMPTS >= 10);
  const d1 = computeReconnectDelayMs(1, { baseDelayMs: 1500, maxDelayMs: 30000, random: () => 0 });
  const d2 = computeReconnectDelayMs(2, { baseDelayMs: 1500, maxDelayMs: 30000, random: () => 0 });
  const d1Jitter = computeReconnectDelayMs(1, { baseDelayMs: 1500, maxDelayMs: 30000, jitterRatio: 0.2, random: () => 1 });
  const dCap = computeReconnectDelayMs(20, { baseDelayMs: 1500, maxDelayMs: 30000, random: () => 1 });
  assert.equal(d1, 1500);
  assert.ok(d2 > d1);
  assert.equal(d1Jitter, 1800);
  assert.equal(dCap, 30000);
});

test('player stall watchdog catches frozen video and hung tunes without interrupting paused or autoplay-blocked state', () => {
  assert.equal(isPlaybackStalled({ hasPlayed: false, paused: true, startedAt: 1000, now: 17000 }), 'tune_timeout');
  assert.equal(isPlaybackStalled({ hasPlayed: false, paused: true, autoplayBlocked: true, startedAt: 1000, now: 30000 }), null);
  assert.equal(isPlaybackStalled({ hasPlayed: true, paused: true, lastProgressAt: 1000, now: 60000 }), null);
  assert.equal(isPlaybackStalled({ hasPlayed: true, paused: false, hidden: false, lastProgressAt: 1000, now: 12500 }), null);
  assert.equal(isPlaybackStalled({ hasPlayed: true, paused: false, hidden: false, lastProgressAt: 1000, now: 13500 }), 'stall_timeout');
  assert.equal(isPlaybackStalled({ hasPlayed: true, paused: false, hidden: true, lastProgressAt: 1000, now: 20000 }), null);
  assert.equal(isPlaybackStalled({ hasPlayed: true, paused: false, hidden: true, lastProgressAt: 1000, now: 32000 }), 'stall_timeout');

  const playerJs = fs.readFileSync(new URL('../frontend/player.js', import.meta.url), 'utf8');
  assert.match(playerJs, /LOADING_COMPLETE/);
  assert.match(playerJs, /addEventListener\('ended'/);
  assert.match(playerJs, /addEventListener\('online'/);
  assert.match(playerJs, /addEventListener\('visibilitychange'/);
});

test('player config enables worker/stash jitter buffer and relaxes live latency chasing', () => {
  const cfg = buildPlayerConfig({ workerSupported: true });
  assert.equal(cfg.enableWorker, true);
  assert.equal(cfg.enableStashBuffer, true);
  assert.ok(cfg.stashInitialSize >= 1024 * 1024);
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

test('Tier 2 sports metadata and normalizeDirectorState expose tier2Active and sportTier', () => {
  const tier2Ids = SPORTS.filter((s) => s.tier === 'tier2').map((s) => s.id);
  for (const id of ['soccer', 'rugby', 'cricket', 'tennis', 'golf', 'afl', 'wbball', 'motorsport', 'cbase', 'csoft', 'altfb', 'lax', 'chockey', 'vball']) {
    assert.ok(tier2Ids.includes(id), `Expected Tier 2 sport ${id}`);
    assert.equal(isTier2Sport(id), true);
  }
  assert.equal(isTier2Sport('nfl'), false);

  const vm = normalizeDirectorState({
    available: true,
    revision: 5,
    status: 'live',
    tier2Active: true,
    tier2HiddenCount: 0,
    switchToken: '5:32',
    activeGame: {
      gameId: 'soccer:epl1',
      sport: 'soccer',
      sportTier: 'tier2',
      state: 'in',
      shortName: 'BRE @ FUL',
      channelId: '32',
      channelName: 'USA Network',
      score: 45,
      breakdown: { sport: 15, matchup: 25, buzz: 5 }
    },
    topGames: [
      {
        gameId: 'soccer:epl1',
        sport: 'soccer',
        sportTier: 'tier2',
        state: 'in',
        shortName: 'BRE @ FUL',
        channelId: '32',
        channelName: 'USA Network',
        score: 45,
        breakdown: { sport: 15, matchup: 25, buzz: 5 }
      }
    ],
    skippedGames: [],
    upcomingGames: [],
    excludedGames: []
  });
  assert.equal(vm.tier2Active, true);
  assert.equal(vm.active.sport, 'soccer');
  assert.equal(vm.active.sportTier, 'tier2');
});

test('telemetry helpers generate valid W3C traceparent and OTLP JSON spans/logs', () => {
  const traceId = generateHexId(16);
  const spanId = generateHexId(8);
  assert.match(traceId, /^[0-9a-f]{32}$/);
  assert.match(spanId, /^[0-9a-f]{16}$/);
  assert.equal(formatTraceparent(traceId, spanId, true), `00-${traceId}-${spanId}-01`);

  setUserContext({ user: 'michael', name: 'Michael', groups: 'admins,family', ingress: 'lan' });
  assert.equal(getUserContext().user, 'michael');
  assert.equal(getUserContext().ingress, 'lan');

  const tracePayload = buildOtlpTracePayload([
    {
      traceId,
      spanId,
      name: 'browser.stream_tune',
      kind: 1,
      startMs: 1700000000000,
      endMs: 1700000001250,
      attributes: { 'smart_sports.channel_id': '990001', 'smart_sports.ttfb_ms': 1250 },
      statusCode: 1
    }
  ]);
  const rSpan = tracePayload.resourceSpans[0];
  const rAttrs = Object.fromEntries(rSpan.resource.attributes.map((a) => [a.key, Object.values(a.value)[0]]));
  assert.equal(rAttrs['service.name'], SERVICE_NAME);
  assert.equal(rAttrs['enduser.id'], 'michael');
  assert.equal(rAttrs['lockdev.ingress'], 'lan');
  const s = rSpan.scopeSpans[0].spans[0];
  assert.equal(s.traceId, traceId);
  assert.equal(s.spanId, spanId);
  assert.equal(s.name, 'browser.stream_tune');

  const logPayload = buildOtlpLogPayload([
    {
      timeMs: 1700000001250,
      severity: 'ERROR',
      traceId,
      spanId,
      body: { event: 'stream_error', statusCode: 502 },
      attributes: { 'event.name': 'stream_error' }
    }
  ]);
  const rec = logPayload.resourceLogs[0].scopeLogs[0].logRecords[0];
  assert.equal(rec.severityText, 'ERROR');
  assert.equal(rec.severityNumber, 17);
  assert.equal(rec.traceId, traceId);
  assert.equal(rec.spanId, spanId);
});

test('tracedFetch injects W3C traceparent inheriting active parent span context', async () => {
  let capturedTraceparent = '';
  const fakeFetch = async (_url, init) => {
    capturedTraceparent = init.headers.get('traceparent') || '';
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  let parentTraceId = '';
  await withSpan('ui.director_control.pin', { 'smart_sports.action': 'pin' }, async (span) => {
    parentTraceId = span.traceId;
    const res = await tracedFetch('/api/sports/control', { method: 'POST', body: '{}' }, { fetchImpl: fakeFetch });
    assert.equal(res.status, 200);
  });

  assert.match(capturedTraceparent, new RegExp(`^00-${parentTraceId}-[0-9a-f]{16}-01$`));
});

test('index.html and nginx.conf wire same-origin Umami v3 tracker and /api/me safely', () => {
  const html = fs.readFileSync(new URL('../frontend/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('src="/a/script.js"'));
  assert.ok(html.includes(`data-website-id="${UMAMI_WEBSITE_ID}"`));
  assert.ok(html.includes('data-host-url="/a"'));
  assert.ok(html.includes('data-auto-track="false"'));
  assert.ok(html.includes('data-performance="true"'));

  const nginx = fs.readFileSync(new URL('../deployment/nginx.conf', import.meta.url), 'utf8');
  assert.ok(nginx.includes('location = /api/me'));
  assert.ok(nginx.includes('$safe_remote_user'));
  assert.ok(nginx.includes('$lockdev_ingress'));
  assert.ok(nginx.includes('Cache-Control "no-store"'));
});

test('visibility resume separates mobile sleep from playback stalls and avoids burst-drop false positives', () => {
  // 16-minute iOS sleep with no playback progress triggers clean resume_reconnect instead of stall_timeout
  assert.equal(
    classifyVisibilityResume({
      hasPlayed: true,
      paused: false,
      hiddenAt: 10000,
      lastProgressAt: 10500,
      now: 10000 + 966944
    }),
    'resume_reconnect'
  );
  // Desktop tab that kept making progress while hidden only resets progress anchor
  assert.equal(
    classifyVisibilityResume({
      hasPlayed: true,
      paused: false,
      hiddenAt: 10000,
      lastProgressAt: 950000,
      now: 960000
    }),
    'reset_progress'
  );
  // Short app switch (< 15s) resets progress anchor without tearing down playback
  assert.equal(
    classifyVisibilityResume({
      hasPlayed: true,
      paused: false,
      hiddenAt: 10000,
      lastProgressAt: 10000,
      now: 18000
    }),
    'reset_progress'
  );
  assert.equal(classifyVisibilityResume({ hasPlayed: true, paused: true, hiddenAt: 10000, now: 90000 }), 'ignore');
  assert.equal(classifyVisibilityResume({ hasPlayed: false, paused: false, hiddenAt: 10000, now: 90000 }), 'ignore');

  // Smooth ~1.6% mobile compositor pacing (24 dropped / 1500 frames) is NOT a burst glitch
  assert.equal(isBurstFrameDrop({ droppedDelta: 24, totalDelta: 1500 }), false);
  assert.equal(isBurstFrameDrop({ droppedDelta: 19, totalDelta: 100 }), false);
  // Real decode burst (25 dropped / 180 frames = 13.9%) IS a burst glitch
  assert.equal(isBurstFrameDrop({ droppedDelta: 25, totalDelta: 180 }), true);
});

test('identifyCurrentUser identifies viewer before firing initial Umami pageview and queued events', async () => {
  const calls = [];
  const prevWindow = globalThis.window;
  globalThis.window = {
    umami: {
      identify: async (id, data) => {
        calls.push(['identify', id, data]);
      },
      track: (name, props) => {
        calls.push(name ? ['track', name, props] : ['pageview']);
      }
    }
  };
  try {
    let resolveFetch;
    const fetchPromise = new Promise((resolve) => {
      resolveFetch = resolve;
    });
    const pending = identifyCurrentUser({
      fetchImpl: () => fetchPromise,
      fallbackTimeoutMs: 500
    });
    // Event fired before /api/me resolves must wait for identify + pageview
    trackEvent('stream_start', { channelId: '990001' });
    assert.equal(calls.length, 0);

    resolveFetch({
      ok: true,
      json: async () => ({ user: 'michael', name: 'Michael', groups: 'admins,family', ingress: 'lan' })
    });
    await pending;
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(calls.length, 3);
    assert.equal(calls[0][0], 'identify');
    assert.equal(calls[0][1], 'michael');
    assert.equal(calls[1][0], 'pageview');
    assert.equal(calls[2][0], 'track');
    assert.equal(calls[2][1], 'stream_start');
    assert.equal(calls[2][2].ingress, 'lan');
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('minimal style variant resolves query params, saved preference, and clean toggle URLs', () => {
  assert.equal(STYLE_STORAGE_KEY, 'smart-sports-style');
  assert.equal(normalizeStyleVariant('minimal'), 'minimal');
  assert.equal(normalizeStyleVariant('ESSENTIALS'), 'minimal');
  assert.equal(normalizeStyleVariant('full'), 'default');
  assert.equal(normalizeStyleVariant('classic'), 'default');
  assert.equal(normalizeStyleVariant('unknown'), null);

  assert.equal(resolveInitialStyle({ search: '', saved: '' }), 'default');
  assert.equal(resolveInitialStyle({ search: '', saved: 'minimal' }), 'minimal');
  assert.equal(resolveInitialStyle({ search: '?style=minimal', saved: 'default' }), 'minimal');
  assert.equal(resolveInitialStyle({ search: '?view=minimal', saved: '' }), 'minimal');
  assert.equal(resolveInitialStyle({ search: '?minimal=1', saved: '' }), 'minimal');
  assert.equal(resolveInitialStyle({ search: '?style=full', saved: 'minimal' }), 'default');

  assert.equal(
    buildStyleUrl('https://sports.lockdev.com/?foo=1#top', 'minimal'),
    '/?foo=1&style=minimal#top'
  );
  assert.equal(
    buildStyleUrl('https://sports.lockdev.com/?style=minimal&view=minimal&minimal=1', 'default'),
    '/'
  );
  assert.equal(
    buildStyleUrl('https://sports.lockdev.com/?foo=1&style=minimal', 'default'),
    '/?foo=1'
  );
});

test('minimal style variant wires toggle button, monochrome tokens, and hides non-essential dashboard panels', () => {
  const html = fs.readFileSync(new URL('../frontend/index.html', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../frontend/styles.css', import.meta.url), 'utf8');
  const appJs = fs.readFileSync(new URL('../frontend/app.js', import.meta.url), 'utf8');

  assert.match(html, /data-style="default"/);
  assert.match(html, /id="btn-style"/);
  assert.match(appJs, /applyStyle\(/);
  assert.match(appJs, /btn-style/);

  assert.match(css, /:root\[data-style="minimal"\]\[data-theme="dark"\]/);
  assert.match(css, /:root\[data-style="minimal"\]\[data-theme="light"\]/);
  assert.match(css, /#rail-slot/);
  assert.match(css, /\.hero-badges/);
  assert.match(css, /\.hero-actions/);
  assert.match(css, /\.source-bar/);
  assert.match(css, /\.filter-select-advanced/);
  assert.match(css, /\.sport-tab\[data-count="0"\]/);
  assert.match(css, /\.sport-count/);
  assert.match(css, /\.live-stop-btn/);
  assert.match(css, /\.live-retry-btn/);
  assert.match(css, /\.live-stats-btn/);
  assert.match(css, /\.match-col-feed/);
  assert.match(css, /\.match-expand/);
  assert.match(css, /\.filtered-footer/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /forced-colors:\s*active/);
});

test('day filters, soonest sorting, quick-flip ticker, and split schedule SSE merge', async () => {
  const nowMs = Date.parse('2026-12-10T20:00:00Z');
  const games = [
    {
      ...FIXTURE_GAMES[0],
      id: 'live-1',
      state: 'in',
      total: 190,
      breakdown: { ...FIXTURE_GAMES[0].breakdown, crunch: 30 }
    },
    {
      ...FIXTURE_GAMES[1],
      id: 'up-today',
      state: 'upcoming',
      startTime: '2026-12-10T23:00:00Z',
      total: 120
    },
    {
      ...FIXTURE_GAMES[2],
      id: 'up-tomorrow',
      state: 'upcoming',
      startTime: '2026-12-11T22:00:00Z',
      total: 360
    },
    {
      ...FIXTURE_GAMES[3],
      id: 'up-week',
      state: 'upcoming',
      startTime: '2026-12-13T18:00:00Z',
      total: 400
    }
  ];

  assert.equal(getDayBucket('2026-12-10T23:00:00Z', nowMs), 'today');
  assert.equal(getDayBucket('2026-12-11T22:00:00Z', nowMs), 'tomorrow');
  assert.equal(getDayBucket('2026-12-13T18:00:00Z', nowMs), 'week');
  assert.match(formatDayGroupHeader('2026-12-10T23:00:00Z', nowMs), /^Today · /);
  assert.match(formatDayGroupHeader('2026-12-11T22:00:00Z', nowMs), /^Tomorrow · /);

  const liveOnly = filterUniverse(games, baseState({ dayFilter: 'live' }), nowMs);
  assert.deepEqual(liveOnly.map((g) => g.id), ['live-1']);

  const tomorrowOnly = filterUniverse(games, baseState({ dayFilter: 'tomorrow' }), nowMs);
  assert.deepEqual(tomorrowOnly.map((g) => g.id), ['up-tomorrow']);

  const weekByPriority = filterUniverse(games, baseState({ dayFilter: 'week', sortBy: 'priority' }), nowMs);
  assert.deepEqual(weekByPriority.map((g) => g.id), ['up-week', 'up-tomorrow', 'live-1', 'up-today']);

  const weekSoonest = filterUniverse(games, baseState({ dayFilter: 'week', sortBy: 'soonest' }), nowMs);
  assert.deepEqual(weekSoonest.map((g) => g.id), ['live-1', 'up-today', 'up-tomorrow', 'up-week']);

  const quick = getQuickFlipGames(games, baseState(), 4);
  assert.equal(quick.length, 1);
  assert.equal(quick[0].isCrunch, true);

  let sseInstance = null;
  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.listeners = {};
      sseInstance = this;
    }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    close() {}
  }
  const seenStates = [];
  const fetchedUrls = [];
  const client = createLiveSportsClient({
    EventSourceImpl: MockEventSource,
    fetchImpl: async (url) => {
      fetchedUrls.push(url);
      if (url.includes('view=schedule')) {
        return {
          ok: true,
          status: 200,
          headers: new Map([['etag', '"s2"']]),
          json: async () => ({
            revision: 5,
            scheduleRevision: 2,
            upcomingGames: [{ gameId: 'nfl:sun', sport: 'nfl', state: 'upcoming', startTime: '2026-12-13T18:00:00Z' }]
          })
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Map([['etag', '"r4-1:19"']]),
        json: async () => ({
          revision: 4,
          scheduleRevision: 1,
          switchToken: '1:19',
          status: 'live',
          topGames: [],
          upcomingGames: []
        })
      };
    },
    onState: (raw) => seenStates.push(raw)
  });
  client.start();
  await new Promise((r) => setTimeout(r, 15));
  sseInstance.listeners.state({
    data: JSON.stringify({
      revision: 5,
      scheduleRevision: 2,
      switchToken: '1:19',
      status: 'live',
      topGames: [],
      upcomingGames: [],
      upcomingPartial: true
    })
  });
  await new Promise((r) => setTimeout(r, 25));
  client.stop();

  assert.ok(fetchedUrls.some((u) => u.includes('view=schedule')));
  const latest = seenStates[seenStates.length - 1];
  assert.equal(latest.upcomingGames.length, 1);
  assert.equal(latest.upcomingGames[0].gameId, 'nfl:sun');
});

test('/debug config model normalizes Tier 1, Tier 2, favorite teams, conference nudges, and filters', () => {
  const payload = {
    rulesUpdatedAt: '2026-12-10T18:00:00Z',
    status: 'live',
    tier2Active: false,
    tier2HiddenCount: 6,
    channelsKnown: 159,
    rawStreamsKnown: 420,
    rules: {
      poll_interval_seconds: 30,
      hysteresis_margin: 12,
      pregame_penalty: 20,
      sport_tiers: { prime: ['nfl', 'nba'], tier2: ['soccer', 'rugby'] },
      sport_base_scores: { nfl: 100, nba: 80, soccer: 15, rugby: 15 },
      pregame_buffer_minutes: { nfl: 15, nba: 10, soccer: 10, rugby: 10 },
      halftime_return_minutes: { nfl: 11, nba: 13, soccer: 14, rugby: 11 },
      favorite_teams: [
        { label: 'Colorado Rockies', sport: 'mlb', abbreviations: ['COL'], names: ['Rockies'], bonus: 120, waive_blowout_penalty: true, preferred_channels: ['Colorado Rockies'] },
        { label: 'Denver Broncos', sport: 'nfl', abbreviations: ['DEN'], names: ['Denver Broncos'], bonus: 250, waive_blowout_penalty: true, preferred_channels: ['CBS 4 Denver'] }
      ],
      conference_nudges: {
        nfl: { bonus: 10, abbreviations: ['KC', 'BUF'] },
        cfb: { bonus: 8, abbreviations: ['OSU', 'MICH'] }
      }
    },
    engineDefaults: {
      closeScale: { nfl: 14, soccer: 2 },
      blowoutMargin: { nfl: 21, soccer: 3 },
      tier2BigSoccerClubs: ['arsenal', 'liverpool'],
      tier2MajorCricketTeams: ['india', 'australia'],
      primeFeedCount: 8,
      tier2FeedCount: 70
    }
  };

  const model = buildDebugConfigModel(payload);
  assert.ok(model);
  assert.deepEqual(model.tier1Sports.map((s) => s.id), ['nfl', 'nba']);
  assert.deepEqual(model.tier2Sports.map((s) => s.id), ['soccer', 'rugby']);
  assert.equal(model.tier1Sports[0].baseScore, 100);
  assert.equal(model.tier1Sports[0].closeScale, 14);
  assert.equal(model.favoriteTeams[0].label, 'Denver Broncos');
  assert.equal(model.favoriteTeams[1].label, 'Colorado Rockies');
  assert.equal(model.conferenceNudges[0].sport, 'nfl');
  assert.match(formatRulesJson(payload.rules), /"Denver Broncos"/);

  const filtered = filterDebugModel(model, 'broncos');
  assert.equal(filtered.favoriteTeams.length, 1);
  assert.equal(filtered.favoriteTeams[0].label, 'Denver Broncos');
  assert.equal(filtered.tier1Sports.length, 0);

  const debugHtml = fs.readFileSync(new URL('../frontend/debug.html', import.meta.url), 'utf8');
  const nginxConf = fs.readFileSync(new URL('../deployment/nginx.conf', import.meta.url), 'utf8');
  assert.match(debugHtml, /\/debug\.js/);
  assert.match(nginxConf, /location = \/debug \{/);
  assert.match(nginxConf, /\/api\/sports\/state\$is_args\$args/);
});

test('Live Now shows currently playing only, drops stale pregame, and Today/Tomorrow/Week sort strictly by points rank', () => {
  const now = new Date(2026, 11, 23, 10, 0, 0, 0);
  const nowMs = now.getTime();
  const isoAt = (dayOffset, hour, min = 0) => new Date(2026, 11, 23 + dayOffset, hour, min, 0, 0).toISOString();

  const games = [
    {
      ...FIXTURE_GAMES[0],
      id: 'live-darts',
      sport: 'ppv',
      sportTier: 'tier2',
      state: 'in',
      startTime: isoAt(0, 9, 0),
      total: 21
    },
    {
      ...FIXTURE_GAMES[2],
      id: 'stale-nascar',
      sport: 'motorsport',
      sportTier: 'tier2',
      state: 'pre',
      clock: '11/6 - 7:30 PM EST',
      startTime: new Date(2026, 10, 6, 17, 30, 0, 0).toISOString(),
      total: 25
    },
    {
      ...FIXTURE_GAMES[1],
      id: 'fresh-pregame-today',
      sport: 'cbb',
      sportTier: 'prime',
      state: 'pre',
      clock: '10:10 AM',
      startTime: isoAt(0, 10, 10),
      total: 180
    },
    {
      ...FIXTURE_GAMES[0],
      id: 'today-high-pts',
      sport: 'nfl',
      sportTier: 'prime',
      state: 'upcoming',
      startTime: isoAt(0, 18, 0),
      total: 420
    },
    {
      ...FIXTURE_GAMES[1],
      id: 'tomorrow-top',
      sport: 'nba',
      sportTier: 'prime',
      state: 'upcoming',
      startTime: isoAt(1, 20, 0),
      total: 390
    },
    {
      ...FIXTURE_GAMES[3],
      id: 'tomorrow-low',
      sport: 'cbb',
      sportTier: 'prime',
      state: 'upcoming',
      startTime: isoAt(1, 14, 0),
      total: 95
    },
    {
      ...FIXTURE_GAMES[0],
      id: 'week-crown',
      sport: 'nfl',
      sportTier: 'prime',
      state: 'upcoming',
      startTime: isoAt(3, 14, 30),
      total: 460
    }
  ];

  // Stale NASCAR pregame from 46 days ago is rejected everywhere
  assert.equal(isStalePregameGame(games[1], nowMs), true);
  assert.equal(isStalePregameGame(games[2], nowMs), false);

  // Live Now shows currently playing ('in') ONLY — no pregame, no stale NASCAR, no upcoming
  const live = filterUniverse(games, baseState({ dayFilter: 'live' }), nowMs);
  assert.deepEqual(live.map((g) => g.id), ['live-darts']);

  // Today includes all sports playing today sorted strictly by points rank (420 -> 180 -> 21)
  const today = filterUniverse(games, baseState({ dayFilter: 'today' }), nowMs);
  assert.deepEqual(today.map((g) => g.id), ['today-high-pts', 'fresh-pregame-today', 'live-darts']);

  // Tomorrow sorts strictly by points rank (390 -> 95), not chronological
  const tomorrow = filterUniverse(games, baseState({ dayFilter: 'tomorrow' }), nowMs);
  assert.deepEqual(tomorrow.map((g) => g.id), ['tomorrow-top', 'tomorrow-low']);

  // Week includes all 7-day games sorted strictly by points rank, excluding stale pregame
  const week = filterUniverse(games, baseState({ dayFilter: 'week' }), nowMs);
  assert.deepEqual(week.map((g) => g.id), [
    'week-crown',
    'today-high-pts',
    'tomorrow-top',
    'fresh-pregame-today',
    'tomorrow-low',
    'live-darts'
  ]);

  // UI omits the All day tab and All Sports sport-strip tab, defaulting to Schedule
  const appJs = fs.readFileSync(new URL('../frontend/app.js', import.meta.url), 'utf8');
  assert.match(appJs, /dayFilter:\s*'schedule'/);
  assert.doesNotMatch(appJs, /\{\s*id:\s*'all',\s*label:\s*'All'\s*\}/);
  assert.match(appJs, /if \(s\.id === 'all'\) return false;/);
  assert.match(appJs, /id:\s*'schedule',\s*label:\s*'Schedule'/);
  assert.match(appJs, /renderScheduleLiveCard/);
  assert.equal(filterGamesByDay(games, 'live', nowMs).length, 1);
});

test('buildHourlySchedule projects full 24-hour day, mid-hour priority handoffs, and backup games', () => {
  const now = new Date(2026, 11, 25, 13, 15, 0, 0);
  const nowMs = now.getTime();
  const dayKey = getLocalDayKey(now);
  const isoAt = (dayOffset, hour, min = 0) => new Date(2026, 11, 25 + dayOffset, hour, min, 0, 0).toISOString();

  const games = [
    {
      ...FIXTURE_GAMES[1],
      id: 'cbb-early',
      sport: 'cbb',
      sportTier: 'prime',
      state: 'in',
      startTime: isoAt(0, 13, 0), // 1:00 PM – 3:00 PM (120m)
      gameProgress: 10,
      total: 160
    },
    {
      ...FIXTURE_GAMES[0],
      id: 'nfl-broncos',
      sport: 'nfl',
      sportTier: 'prime',
      state: 'upcoming',
      startTime: isoAt(0, 14, 30), // 2:30 PM – 5:45 PM (195m)
      total: 420
    },
    {
      ...FIXTURE_GAMES[2],
      id: 'nba-late',
      sport: 'nba',
      sportTier: 'prime',
      state: 'upcoming',
      startTime: isoAt(0, 14, 0), // 2:00 PM – 4:30 PM (150m)
      total: 240
    },
    {
      ...FIXTURE_GAMES[3],
      id: 'ppv-gap',
      sport: 'ppv',
      sportTier: 'tier2',
      state: 'upcoming',
      startTime: isoAt(0, 13, 0),
      total: 300 // Gap-filler loses to live Prime sport
    },
    {
      ...FIXTURE_GAMES[3],
      id: 'tomorrow-game',
      sport: 'nhl',
      sportTier: 'prime',
      state: 'upcoming',
      startTime: isoAt(1, 19, 0),
      total: 200
    }
  ];

  const days = getScheduleDays(games, nowMs, 7);
  assert.equal(days.length, 7);
  assert.equal(days[0].key, dayKey);
  assert.equal(days[0].count, 4);
  assert.equal(days[1].count, 1);

  const sched = buildHourlySchedule(games, { dayKey, nowMs, activeGameId: 'cbb-early' });
  assert.equal(sched.hours.length, 24);
  assert.equal(sched.isToday, true);
  assert.equal(sched.currentHour, 13);
  assert.equal(sched.peakGame.id, 'nfl-broncos');

  // 4 AM is Off-Air
  assert.equal(sched.hours[4].segments.length, 0);
  assert.equal(sched.hours[4].primaryGame, null);

  // 1 PM (current hour): Prime CBB wins over Tier 2 gap-filler PPV and exposes liveGames in the current time block
  const hr13 = sched.hours[13];
  assert.equal(hr13.isCurrentHour, true);
  assert.equal(hr13.segments.length, 1);
  assert.equal(hr13.segments[0].game.id, 'cbb-early');
  assert.deepEqual(hr13.liveGames.map((g) => g.id), ['cbb-early']);
  assert.deepEqual(hr13.backups.map((g) => g.id), ['ppv-gap']);

  // Multiple live games (including skipped) all appear in current hour's liveGames (active first, non-skipped before skipped)
  const multiLiveSched = buildHourlySchedule(
    [
      { ...games[0], id: 'live-a', state: 'in', total: 160, isSkipped: false },
      { ...games[1], id: 'live-b', state: 'in', startTime: isoAt(0, 13, 0), total: 280, isSkipped: false },
      { ...games[2], id: 'live-c', state: 'in', startTime: isoAt(0, 13, 0), total: 350, isSkipped: true }
    ],
    { dayKey, nowMs, activeGameId: 'live-a' }
  );
  assert.deepEqual(multiLiveSched.hours[13].liveGames.map((g) => g.id), ['live-a', 'live-b', 'live-c']);
  assert.equal(multiLiveSched.hours[13].backups.length, 0);
  // Future hours do not carry liveGames
  assert.equal(multiLiveSched.hours[14].liveGames.length, 0);

  // Active pregame game whose scheduled start is still in the future stays out of liveGames until kickoff
  const preActiveSched = buildHourlySchedule(
    [{ ...games[0], id: 'pre-soon', state: 'pre', startTime: isoAt(0, 13, 30), total: 200 }],
    { dayKey, nowMs, activeGameId: 'pre-soon' }
  );
  assert.equal(preActiveSched.hours[13].liveGames.length, 0);
  assert.equal(preActiveSched.hours[13].segments.some((s) => s.game?.id === 'pre-soon'), true);

  // 2 PM hour: NBA (240 pts) wins 2:00–2:30 PM, then NFL Broncos (420 pts) takes over 2:30–3:00 PM!
  const hr14 = sched.hours[14];
  assert.equal(hr14.segments.length, 2);
  assert.equal(hr14.segments[0].game.id, 'nba-late');
  assert.equal(hr14.segments[1].game.id, 'nfl-broncos');
  assert.equal(new Date(hr14.segments[1].startMs).getMinutes(), 30);
  assert.equal(hr14.primaryGame.id, 'nfl-broncos');
  assert.ok(hr14.backups.some((g) => g.id === 'cbb-early'));

  // 5 PM hour: Broncos end at 5:45 PM, leaving 5:45–6:00 PM Off-Air
  const hr17 = sched.hours[17];
  assert.equal(hr17.segments.length, 2);
  assert.equal(hr17.segments[0].game.id, 'nfl-broncos');
  assert.equal(hr17.segments[1].game, null);

  // Skipped-only hours forecast Off-Air rather than surfacing a skipped game as on-air
  const skippedSched = buildHourlySchedule(
    [{ ...games[0], isSkipped: true }],
    { dayKey, nowMs }
  );
  assert.equal(skippedSched.hours[13].segments.length, 0);
  assert.equal(skippedSched.hours[13].primaryGame, null);

  // Pinned lower-scoring game keeps precedence across later hours until it finishes
  const pinnedSched = buildHourlySchedule(games, { dayKey, nowMs, pinnedGameId: 'cbb-early' });
  assert.equal(pinnedSched.hours[14].segments[0].game.id, 'cbb-early');

  // Filtering to NBA preserves true Smart Sports channel forecast (isChannelPick=false during Broncos takeover)
  const filteredSched = buildHourlySchedule(games, { dayKey, nowMs, visibleGameIds: ['nba-late'] });
  const filtHr14 = filteredSched.hours[14];
  assert.equal(filtHr14.segments.length, 2);
  assert.equal(filtHr14.segments[0].game.id, 'nba-late');
  assert.equal(filtHr14.segments[0].isChannelPick, true);
  assert.equal(filtHr14.segments[1].game.id, 'nba-late');
  assert.equal(filtHr14.segments[1].isChannelPick, false);

  // Historical completed ('post') games populate earlier hours of Today with Would Have Played segments
  const histGames = [
    {
      ...FIXTURE_GAMES[0],
      id: 'hist-morning-nba',
      sport: 'nba',
      sportTier: 'prime',
      state: 'post',
      clock: 'Final',
      startTime: isoAt(0, 8, 0), // 8:00 AM – 10:30 AM (150m)
      total: 320
    },
    {
      ...FIXTURE_GAMES[1],
      id: 'hist-morning-cbb',
      sport: 'cbb',
      sportTier: 'prime',
      state: 'post',
      clock: 'Final',
      startTime: isoAt(0, 8, 0), // 8:00 AM – 10:00 AM (120m)
      total: 190
    }
  ];
  const histSched = buildHourlySchedule([...games, ...histGames], { dayKey, nowMs, activeGameId: 'cbb-early' });
  assert.equal(histSched.hours[8].isPastHour, true);
  assert.equal(histSched.hours[8].segments.length, 1);
  assert.equal(histSched.hours[8].segments[0].game.id, 'hist-morning-nba');
  assert.equal(histSched.hours[8].segments[0].isPast, true);
  assert.equal(histSched.hours[8].segments[0].isChannelPick, true);
  assert.deepEqual(histSched.hours[8].backups.map((g) => g.id), ['hist-morning-cbb']);
  // Completed games never spill into liveGames or future hours
  assert.equal(histSched.hours[13].liveGames.some((g) => g.id === 'hist-morning-nba'), false);

  // normalizeDirectorState keeps completedGames separate from active/upcoming games
  const normVm = normalizeDirectorState({
    available: true,
    revision: 9,
    status: 'off_air',
    switchToken: '9:off_air',
    topGames: [],
    skippedGames: [],
    upcomingGames: [],
    completedGames: [
      {
        gameId: 'nba:hist-1',
        sport: 'nba',
        state: 'post',
        shortName: 'DAL @ GS',
        startTime: isoAt(0, 8, 0),
        statusDetail: 'Final',
        score: 210,
        channelId: '18',
        channelName: 'ESPN'
      }
    ]
  }, nowMs);
  assert.equal(normVm.games.length, 0);
  assert.equal(normVm.completedGames.length, 1);
  assert.equal(normVm.completedGames[0].state, 'post');
  assert.equal(normVm.completedGames[0].gameProgress, 100);
});
