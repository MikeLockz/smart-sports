const STAKES_LABELS = {
  regular: 'Regular Season',
  in_season_cup: 'In-Season Cup',
  rivalry_or_conf_champ: 'Rivalry / Conf Champ',
  playoffs_early: 'Playoffs',
  march_madness: 'March Madness',
  conf_finals: 'Conference Finals',
  championship: 'Championship',
  qualifying: 'Qualifying'
};

export function formatStakesLabel(tier) {
  if (!tier) return 'Regular Season';
  return STAKES_LABELS[tier] || String(tier).replaceAll('_', ' ');
}

export function formatCountdown(isoTarget, nowMs = Date.now()) {
  if (!isoTarget) return '';
  const targetMs = Date.parse(isoTarget);
  if (!Number.isFinite(targetMs)) return '';
  const remSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const mins = Math.floor(remSec / 60);
  const secs = remSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatRelativeAgo(isoTime, nowMs = Date.now()) {
  if (!isoTime) return '';
  const ts = Date.parse(isoTime);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  const remMin = diffMin % 60;
  if (hrs < 24) return remMin > 0 ? `${hrs}h ${remMin}m ago` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function getDayBucket(isoTime, nowMs = Date.now()) {
  if (!isoTime) return 'week';
  const dt = new Date(isoTime);
  if (Number.isNaN(dt.getTime())) return 'week';
  const now = new Date(nowMs);
  if (dt.toDateString() === now.toDateString()) return 'today';
  const tomorrow = new Date(nowMs + 86400000);
  if (dt.toDateString() === tomorrow.toDateString()) return 'tomorrow';
  return 'week';
}

export function formatDayGroupHeader(isoTime, nowMs = Date.now()) {
  if (!isoTime) return 'Upcoming';
  const dt = new Date(isoTime);
  if (Number.isNaN(dt.getTime())) return 'Upcoming';
  const dayStr = dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const bucket = getDayBucket(isoTime, nowMs);
  if (bucket === 'today') return `Today · ${dayStr}`;
  if (bucket === 'tomorrow') return `Tomorrow · ${dayStr}`;
  return dayStr;
}

export function formatUpcomingStart(isoTime, nowMs = Date.now()) {
  if (!isoTime) return 'UPCOMING';
  const dt = new Date(isoTime);
  if (Number.isNaN(dt.getTime())) return 'UPCOMING';
  const now = new Date(nowMs);
  const sameDay = dt.toDateString() === now.toDateString();
  const tomorrow = new Date(nowMs + 86400000).toDateString() === dt.toDateString();
  const timeStr = dt.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (sameDay) return `TODAY · ${timeStr}`;
  if (tomorrow) return `TOMORROW · ${timeStr}`;
  const dayStr = dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return `${dayStr} · ${timeStr}`;
}

function parseFallbackTeams(raw) {
  const shortName = String(raw.shortName || raw.name || 'TBD');
  const scoreText = String(raw.scoreText || '');
  const scoreMatch = /^([A-Z0-9]+)\s+(\d+)\s*-\s*([A-Z0-9]+)\s+(\d+)$/i.exec(scoreText.trim());
  if (scoreMatch) {
    return {
      away: { abbr: scoreMatch[1].toUpperCase(), name: scoreMatch[1].toUpperCase(), score: Number(scoreMatch[2]), record: '', rank: null, isFav: false },
      home: { abbr: scoreMatch[3].toUpperCase(), name: scoreMatch[3].toUpperCase(), score: Number(scoreMatch[4]), record: '', rank: null, isFav: false }
    };
  }
  const split = shortName.split(/\s+(?:@|at|vs\.?)\s+/i);
  if (split.length >= 2) {
    return {
      away: { abbr: split[0].slice(0, 5).toUpperCase(), name: split[0], score: 0, record: '', rank: null, isFav: false },
      home: { abbr: split[1].slice(0, 5).toUpperCase(), name: split[1], score: 0, record: '', rank: null, isFav: false }
    };
  }
  return {
    away: { abbr: String(raw.sport || 'LIVE').toUpperCase(), name: shortName, score: 0, record: '', rank: null, isFav: false },
    home: { abbr: '', name: '', score: 0, record: '', rank: null, isFav: false }
  };
}

function normalizeTeam(team, fallback) {
  if (!team || typeof team !== 'object') return fallback;
  return {
    abbr: String(team.abbr || fallback.abbr || ''),
    name: String(team.name || team.shortName || fallback.name || ''),
    shortName: String(team.shortName || team.name || fallback.name || ''),
    score: typeof team.score === 'number' ? team.score : fallback.score,
    record: String(team.record || ''),
    rank: typeof team.rank === 'number' ? team.rank : null,
    isFav: Boolean(team.isFav)
  };
}

function normalizeStreams(raw) {
  if (Array.isArray(raw.streams) && raw.streams.length > 0) {
    return raw.streams.map((s) => ({
      id: String(s.id),
      name: String(s.name || s.id),
      tier: s.tier === 'raw' ? 'raw' : 'curated',
      healthy: typeof s.healthy === 'boolean' ? s.healthy : null,
      quality: String(s.quality || 'HD'),
      note: String(s.note || (s.tier === 'raw' ? 'Tier 2 Raw PPV' : 'Curated Linear')),
      rawGroup: s.rawGroup || null
    }));
  }
  const id = String(raw.selectedStreamId || raw.channelId || raw.channelName || 'default');
  return [
    {
      id,
      name: String(raw.channelName || 'Live Feed'),
      tier: raw.isRaw ? 'raw' : 'curated',
      healthy: null,
      quality: 'HD',
      note: raw.isRaw ? `Tier 2 Raw${raw.rawGroup ? ` · ${raw.rawGroup}` : ''}` : 'Curated Linear',
      rawGroup: raw.rawGroup || null
    }
  ];
}

export function normalizeGame(raw, { skippedIds = new Set(), pinnedGameId = null, nowMs = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.gameId || raw.id || '');
  if (!id) return null;
  const fallbackTeams = parseFallbackTeams(raw);
  const away = normalizeTeam(raw.away, fallbackTeams.away);
  const home = normalizeTeam(raw.home, fallbackTeams.home);
  const b = raw.breakdown || {};
  const breakdown = {
    base: Number(b.sport ?? b.base ?? 0),
    fav: Number(b.favorite ?? b.fav ?? 0),
    conf: Number(b.conference ?? b.conf ?? 0),
    stakes: Number(b.stakes ?? 0),
    quality: Number(b.matchup ?? b.quality ?? 0),
    crunch: Number(b.crunch ?? 0),
    blowout: Number(b.blowout ?? 0),
    buzz: Number(b.buzz ?? 0),
    pregame: Number(b.pregame ?? 0)
  };
  const total = typeof raw.score === 'number'
    ? Math.round(raw.score * 10) / 10
    : Math.round((breakdown.base + breakdown.fav + breakdown.conf + breakdown.stakes + breakdown.quality + breakdown.crunch + breakdown.blowout + breakdown.buzz + breakdown.pregame) * 10) / 10;

  const uiState = raw.state || (raw.isPregame ? 'pre' : 'in');
  const streams = normalizeStreams(raw);
  const selectedStreamId = String(raw.selectedStreamId || raw.channelId || streams[0].id);
  const favLabel = String(b.favoriteLabel || '');
  const isFavorite = Boolean(favLabel || breakdown.fav > 0 || away.isFav || home.isFav);
  const clock = uiState === 'upcoming'
    ? formatUpcomingStart(raw.startTime, nowMs)
    : uiState === 'post'
      ? (raw.statusDetail || 'FINAL')
      : (raw.statusDetail || (uiState === 'pre' ? 'PREGAME' : 'LIVE'));

  return {
    id,
    sport: String(raw.sport || 'nfl'),
    sportTier: raw.sportTier === 'tier2' ? 'tier2' : 'prime',
    state: uiState,
    name: String(raw.name || raw.shortName || `${away.name} at ${home.name}`),
    shortName: String(raw.shortName || `${away.abbr} @ ${home.abbr}`),
    startTime: raw.startTime || null,
    endTime: raw.endTime || null,
    inBreak: Boolean(raw.inBreak),
    breakKind: String(raw.breakKind || ''),
    resumeAt: raw.resumeAt || null,
    breakLeft: raw.resumeAt ? formatCountdown(raw.resumeAt, nowMs) : '',
    isFinalGrace: Boolean(raw.isFinalGrace),
    isFavorite,
    favLabel,
    away,
    home,
    clock,
    gameProgress: typeof raw.gameProgress === 'number' ? raw.gameProgress : (uiState === 'post' ? 100 : 0),
    htReturnMin: typeof raw.htReturnMin === 'number' ? raw.htReturnMin : 0,
    note: String(raw.note || raw.channelName || ''),
    stakes: formatStakesLabel(b.stakesTier),
    tier: String(b.matchupTier || 'good'),
    redditComments: typeof raw.redditComments === 'number' ? raw.redditComments : 0,
    breakdown,
    total,
    selectedStreamId,
    streams,
    isSkipped: skippedIds.has(id),
    isPinned: Boolean(raw.isPinned || (pinnedGameId && pinnedGameId === id))
  };
}

export function normalizeDirectorState(raw, nowMs = Date.now()) {
  if (!raw || raw.available === false) {
    return {
      available: false,
      revision: 0,
      status: 'unavailable',
      tier2Active: false,
      tier2HiddenCount: 0,
      switchToken: raw?.switchToken || '0:unavailable',
      pinnedGameId: null,
      hysteresisHeld: false,
      channelsKnown: 0,
      rawStreamsKnown: 0,
      active: null,
      pausedPrimary: null,
      runnerUp: null,
      nextUpcoming: null,
      games: [],
      completedGames: [],
      skippedIds: new Set(),
      filteredGames: [],
      feedHistory: [],
      updatedAt: raw?.updatedAt || null
    };
  }

  const skippedIds = new Set((raw.skippedGames || []).map((g) => String(g.gameId || g.id)).filter(Boolean));
  const pinnedGameId = raw.pinnedGameId ? String(raw.pinnedGameId) : null;
  const ctx = { skippedIds, pinnedGameId, nowMs };

  const active = normalizeGame(raw.activeGame, ctx);
  const pausedPrimary = normalizeGame(raw.pausedPrimary, ctx);

  const byId = new Map();
  for (const list of [raw.topGames || [], raw.skippedGames || [], raw.upcomingGames || []]) {
    for (const item of list) {
      const norm = normalizeGame(item, ctx);
      if (norm && !byId.has(norm.id)) {
        byId.set(norm.id, norm);
      }
    }
  }
  if (active && !byId.has(active.id)) {
    byId.set(active.id, active);
  }
  const games = Array.from(byId.values());

  const completedById = new Map();
  for (const item of raw.completedGames || []) {
    const norm = normalizeGame({ ...item, state: 'post' }, ctx);
    if (norm && !byId.has(norm.id) && !completedById.has(norm.id)) {
      completedById.set(norm.id, norm);
    }
  }
  const completedGames = Array.from(completedById.values());

  const eligibleLive = games
    .filter((g) => (g.state === 'in' || g.state === 'pre') && !g.isSkipped)
    .sort((a, b) => b.total - a.total);
  const runnerUp = active
    ? (eligibleLive.find((g) => g.id !== active.id && !g.inBreak) || eligibleLive.find((g) => g.id !== active.id) || null)
    : null;

  const status = raw.status === 'off_air'
    ? 'off_air'
    : raw.status === 'halftime_jump'
      ? 'halftime_jump'
      : (pinnedGameId && active && active.id === pinnedGameId)
        ? 'pinned'
        : raw.status || 'live';

  const filteredGames = (raw.excludedGames || [])
    .filter((x) => x && x.reasonCode !== 'upcoming')
    .map((x, idx) => ({
      id: String(x.gameId || `excl-${idx}`),
      sport: String(x.sport || 'nfl'),
      matchup: `${x.scoreText || x.shortName || x.name || 'Game'}${x.statusDetail ? ` (${x.statusDetail})` : ''}`,
      reason: String(x.reasonText || x.reasonCode || 'Filtered out')
    }));

  const feedHistory = (raw.switchHistory || []).map((h, idx) => {
    const showPrev = Boolean(h.prevMatchup || h.prevGameId);
    return {
      id: `hist-${h.at || idx}-${idx}`,
      at: h.at || null,
      gameId: showPrev ? (h.prevGameId || h.gameId || '') : (h.gameId || ''),
      sport: showPrev ? (h.prevSport || h.sport || 'nfl') : (h.sport || 'nfl'),
      matchup: showPrev ? (h.prevMatchup || h.game || 'Off-Air') : (h.game || 'Off-Air'),
      channel: showPrev ? (h.prevChannel || h.fromChannel || 'Off-Air') : (h.toChannel || 'Off-Air'),
      agoText: formatRelativeAgo(h.at, nowMs),
      streamedMin: typeof h.streamedMin === 'number' ? h.streamedMin : 0,
      tag: h.tag || (h.status === 'halftime_jump' ? 'Halftime Jump' : 'Auto-Director'),
      tagType: h.tagType || 'neutral',
      reason: h.reason || `${h.fromChannel || 'Off-Air'} → ${h.toChannel || 'Off-Air'}`
    };
  });

  return {
    available: true,
    revision: typeof raw.revision === 'number' ? raw.revision : 0,
    status,
    tier2Active: Boolean(raw.tier2Active),
    tier2HiddenCount: Number(raw.tier2HiddenCount || 0),
    switchToken: String(raw.switchToken || '0:off_air'),
    pinnedGameId,
    hysteresisHeld: Boolean(raw.hysteresisHeld),
    channelsKnown: Number(raw.channelsKnown || 0),
    rawStreamsKnown: Number(raw.rawStreamsKnown || 0),
    active,
    pausedPrimary,
    runnerUp,
    nextUpcoming: raw.nextUpcoming || null,
    games,
    completedGames,
    skippedIds,
    filteredGames,
    feedHistory,
    updatedAt: raw.updatedAt || null
  };
}

export function createLiveSportsClient({
  eventsUrl = '/api/sports/events',
  stateUrl = '/api/sports/state',
  scheduleUrl = '/api/sports/state?view=schedule',
  controlUrl = '/api/sports/control',
  pollIntervalMs = 10000,
  hiddenPollIntervalMs = 30000,
  sseRetryIntervalMs = 60000,
  maxSseErrors = 3,
  onState = () => {},
  onConnectionChange = () => {},
  EventSourceImpl = globalThis.EventSource,
  fetchImpl = globalThis.fetch
} = {}) {
  let es = null;
  let pollTimer = null;
  let sseRetryTimer = null;
  let stopped = false;
  let sseErrorCount = 0;
  let transport = 'connecting';
  let lastEtag = '';
  let lastRev = -1;
  let lastToken = '';
  let lastRawPayload = null;
  let cachedScheduleUpcoming = [];
  let cachedScheduleCompleted = [];
  let lastScheduleRev = -1;
  let lastScheduleEtag = '';
  let scheduleInFlight = false;

  function setTransport(next, detail = '') {
    if (transport === next && !detail) return;
    transport = next;
    onConnectionChange({ transport: next, detail });
  }

  function mergeSchedule(raw) {
    if (!raw || typeof raw !== 'object') return raw;
    if (!raw.upcomingPartial || (cachedScheduleUpcoming.length === 0 && cachedScheduleCompleted.length === 0)) {
      return raw;
    }
    const seen = new Set();
    const mergedUpcoming = [];
    for (const list of [raw.upcomingGames || [], cachedScheduleUpcoming]) {
      for (const item of list) {
        const gid = String(item?.gameId || item?.id || '');
        if (gid && !seen.has(gid)) {
          seen.add(gid);
          mergedUpcoming.push(item);
        }
      }
    }
    const seenComp = new Set();
    const mergedCompleted = [];
    for (const list of [raw.completedGames || [], cachedScheduleCompleted]) {
      for (const item of list) {
        const gid = String(item?.gameId || item?.id || '');
        if (gid && !seenComp.has(gid)) {
          seenComp.add(gid);
          mergedCompleted.push(item);
        }
      }
    }
    return {
      ...raw,
      upcomingGames: mergedUpcoming,
      completedGames: mergedCompleted,
      upcomingPartial: false,
      upcomingCount: mergedUpcoming.length,
      completedCount: mergedCompleted.length
    };
  }

  async function fetchScheduleIfNeeded(targetRev) {
    if (stopped || scheduleInFlight || typeof fetchImpl !== 'function' || !scheduleUrl) return;
    if (
      (cachedScheduleUpcoming.length > 0 || cachedScheduleCompleted.length > 0)
      && typeof targetRev === 'number'
      && targetRev > 0
      && targetRev === lastScheduleRev
    ) {
      return;
    }
    scheduleInFlight = true;
    try {
      const headers = lastScheduleEtag ? { 'If-None-Match': lastScheduleEtag } : {};
      const res = await fetchImpl(scheduleUrl, { cache: 'no-store', headers });
      if (res.status === 304) {
        if (typeof targetRev === 'number' && targetRev > 0) lastScheduleRev = targetRev;
        return;
      }
      if (!res.ok) return;
      const etag = res.headers?.get?.('etag') || res.headers?.get?.('ETag') || '';
      if (etag) lastScheduleEtag = etag;
      const sched = await res.json();
      if (sched && (Array.isArray(sched.upcomingGames) || Array.isArray(sched.completedGames))) {
        const incomingRev = typeof sched.scheduleRevision === 'number' ? sched.scheduleRevision : -1;
        if (incomingRev >= 0 && lastScheduleRev >= 0 && incomingRev < lastScheduleRev) {
          return;
        }
        if (Array.isArray(sched.upcomingGames)) cachedScheduleUpcoming = sched.upcomingGames;
        if (Array.isArray(sched.completedGames)) cachedScheduleCompleted = sched.completedGames;
        if (incomingRev >= 0) {
          lastScheduleRev = incomingRev;
        } else if (typeof targetRev === 'number' && targetRev > 0) {
          lastScheduleRev = targetRev;
        }
        if (lastRawPayload && !stopped) {
          onState(mergeSchedule(lastRawPayload));
        }
      }
    } catch (_) {
      // Keep existing cached schedule if background refresh fails transiently
    } finally {
      scheduleInFlight = false;
    }
  }

  function deliverRaw(raw) {
    if (!raw || typeof raw !== 'object') return;
    const rev = typeof raw.revision === 'number' ? raw.revision : -1;
    const token = String(raw.switchToken || '');
    // Ignore out-of-order stale payloads while allowing initial/updated states through
    if (rev >= 0 && lastRev >= 0 && rev < lastRev) return;
    if (rev >= 0) lastRev = rev;
    lastToken = token;
    lastRawPayload = raw;

    const srev = typeof raw.scheduleRevision === 'number' ? raw.scheduleRevision : -1;
    if (!raw.upcomingPartial && (Array.isArray(raw.upcomingGames) || Array.isArray(raw.completedGames))) {
      if (Array.isArray(raw.upcomingGames)) cachedScheduleUpcoming = raw.upcomingGames;
      if (Array.isArray(raw.completedGames)) cachedScheduleCompleted = raw.completedGames;
      if (srev >= 0) lastScheduleRev = srev;
    } else if (
      raw.upcomingPartial
      && ((cachedScheduleUpcoming.length === 0 && cachedScheduleCompleted.length === 0)
        || (srev > 0 && srev !== lastScheduleRev))
    ) {
      fetchScheduleIfNeeded(srev);
    }
    onState(mergeSchedule(raw));
  }

  function closeSse() {
    if (es) {
      try { es.close(); } catch (_) {}
      es = null;
    }
  }

  function stopPolling() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (sseRetryTimer) {
      clearTimeout(sseRetryTimer);
      sseRetryTimer = null;
    }
  }

  async function pollOnce() {
    if (stopped || typeof fetchImpl !== 'function') return false;
    try {
      const headers = lastEtag ? { 'If-None-Match': lastEtag } : {};
      const res = await fetchImpl(stateUrl, { cache: 'no-store', headers });
      if (res.status === 304) {
        if (transport !== 'sse') setTransport('polling');
        return true;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const etag = res.headers?.get?.('etag') || res.headers?.get?.('ETag') || '';
      if (etag) lastEtag = etag;
      const data = await res.json();
      if (transport !== 'sse') setTransport('polling');
      deliverRaw(data);
      return true;
    } catch (err) {
      if (transport !== 'sse') setTransport('offline', err?.message || 'Connection failed');
      return false;
    }
  }

  function scheduleNextPoll() {
    if (stopped || transport === 'sse') return;
    if (pollTimer) clearTimeout(pollTimer);
    const hidden = typeof document !== 'undefined' && document.hidden;
    const delay = hidden ? hiddenPollIntervalMs : pollIntervalMs;
    pollTimer = setTimeout(async () => {
      await pollOnce();
      scheduleNextPoll();
    }, delay);
  }

  function enterPollingFallback() {
    closeSse();
    setTransport('polling');
    pollOnce().finally(scheduleNextPoll);
    if (typeof EventSourceImpl === 'function' && !sseRetryTimer) {
      sseRetryTimer = setTimeout(() => {
        sseRetryTimer = null;
        if (!stopped && transport !== 'sse') {
          sseErrorCount = 0;
          connectSse();
        }
      }, sseRetryIntervalMs);
    }
  }

  function connectSse() {
    if (stopped) return;
    if (typeof EventSourceImpl !== 'function') {
      enterPollingFallback();
      return;
    }
    closeSse();
    try {
      es = new EventSourceImpl(eventsUrl);
    } catch (_) {
      enterPollingFallback();
      return;
    }

    const handleMessage = (ev) => {
      if (stopped) return;
      sseErrorCount = 0;
      stopPolling();
      setTransport('sse');
      try {
        const parsed = JSON.parse(ev.data);
        deliverRaw(parsed);
      } catch (_) {}
    };

    es.addEventListener('state', handleMessage);
    es.onmessage = handleMessage;
    es.onopen = () => {
      if (stopped) return;
      sseErrorCount = 0;
      stopPolling();
      setTransport('sse');
    };
    es.onerror = () => {
      if (stopped) return;
      sseErrorCount += 1;
      if (sseErrorCount >= maxSseErrors) {
        enterPollingFallback();
      } else {
        setTransport('connecting', 'Reconnecting stream…');
      }
    };
  }

  async function sendControl(payload) {
    if (typeof fetchImpl !== 'function') throw new Error('Fetch unavailable');
    const res = await fetchImpl(controlUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || `Control request failed (${res.status})`);
    }
    const etag = res.headers?.get?.('etag') || res.headers?.get?.('ETag') || '';
    if (etag) lastEtag = etag;
    deliverRaw(data);
    return data;
  }

  const handleVisibility = () => {
    if (stopped) return;
    if (typeof document !== 'undefined' && !document.hidden) {
      if (transport === 'polling' || transport === 'offline') {
        sseErrorCount = 0;
        connectSse();
        pollOnce();
      }
    }
  };

  const handleOnline = () => {
    if (stopped) return;
    sseErrorCount = 0;
    connectSse();
  };

  function start() {
    stopped = false;
    setTransport('connecting');
    // Fetch initial snapshot immediately in parallel with opening SSE so first paint is instant
    pollOnce();
    connectSse();
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', handleVisibility);
    }
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('online', handleOnline);
    }
  }

  function stop() {
    stopped = true;
    closeSse();
    stopPolling();
    if (typeof document !== 'undefined' && document.removeEventListener) {
      document.removeEventListener('visibilitychange', handleVisibility);
    }
    if (typeof window !== 'undefined' && window.removeEventListener) {
      window.removeEventListener('online', handleOnline);
    }
  }

  return {
    start,
    stop,
    pollOnce,
    sendControl,
    getTransport: () => transport,
    getLastToken: () => lastToken
  };
}
