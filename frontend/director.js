export const ESTIMATED_DURATION_MIN = {
  nfl: 195,
  cfb: 210,
  nba: 150,
  cbb: 120,
  nhl: 150,
  mlb: 170,
  f1: 120,
  mma: 180,
  soccer: 120,
  rugby: 110,
  cricket: 210,
  tennis: 150,
  golf: 240,
  afl: 150,
  wbball: 120,
  motorsport: 150,
  cbase: 180,
  csoft: 120,
  altfb: 180,
  lax: 120,
  chockey: 150,
  vball: 120,
  gleague: 135,
  milb: 165,
  fhockey: 100,
  wpolo: 90,
  ppv: 120
};

const TIER2_GAP_FILLER_SPORTS = new Set([
  'cbase',
  'csoft',
  'altfb',
  'lax',
  'chockey',
  'vball',
  'gleague',
  'milb',
  'fhockey',
  'wpolo',
  'ppv'
]);

const STALE_PREGAME_MS = 90 * 60 * 1000;
const STALE_DELAY_PREGAME_MS = 360 * 60 * 1000;

export function calcTotal(game) {
  const b = game.breakdown;
  return b.base + b.fav + b.conf + b.stakes + b.quality + b.crunch + b.blowout + b.buzz + b.pregame;
}

export function getActiveStream(game, selectedStreamByGame = {}) {
  const chosenId = selectedStreamByGame[game.id] || game.selectedStreamId;
  return game.streams.find((s) => s.id === chosenId) || game.streams[0];
}

export function getLocalDayStart(nowMs = Date.now(), dayOffset = 0) {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + dayOffset, 0, 0, 0, 0);
}

export function getLocalDayKey(dateLike) {
  if (dateLike === null || dateLike === undefined || dateLike === '') return '';
  const d = dateLike instanceof Date ? dateLike : new Date(dateLike);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseLocalDayKey(dayKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey || ''));
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  return new Date(year, month, day, 0, 0, 0, 0);
}

export function isStalePregameGame(game, nowMs = Date.now()) {
  if (!game || game.state !== 'pre' || !game.startTime) return false;
  const startMs = Date.parse(game.startTime);
  if (!Number.isFinite(startMs)) return false;
  const clock = String(game.clock || '').toLowerCase();
  const maxAge = clock.includes('delay') ? STALE_DELAY_PREGAME_MS : STALE_PREGAME_MS;
  return nowMs - startMs > maxAge;
}

export function getRankedLiveGames(games, state, nowMs = Date.now()) {
  return games
    .filter((g) => (g.state === 'in' || g.state === 'pre') && !isStalePregameGame(g, nowMs))
    .map((g) => ({
      ...g,
      total: typeof g.total === 'number' ? g.total : calcTotal(g),
      isSkipped: Boolean(g.isSkipped || state.skippedIds.has(g.id)),
      isPinned: Boolean(g.isPinned || state.pinnedGameId === g.id)
    }))
    .sort((a, b) => b.total - a.total);
}

export function evaluateDirector(games, state, nowMs = Date.now()) {
  const ranked = getRankedLiveGames(games, state, nowMs);
  const eligible = ranked.filter((g) => !g.isSkipped);
  let active = null;
  let pausedPrimary = null;
  let status = 'live';

  if (state.pinnedGameId) {
    const pinned = eligible.find((g) => g.id === state.pinnedGameId);
    if (pinned) {
      if (pinned.inBreak) {
        pausedPrimary = pinned;
        active = eligible.find((g) => !g.inBreak && g.id !== pinned.id) || pinned;
        status = 'halftime_jump';
      } else {
        active = pinned;
        status = 'pinned';
      }
    }
  }

  if (!active) {
    const top = eligible[0];
    if (!top) {
      return { status: 'off_air', active: null, pausedPrimary: null, ranked, runnerUp: null };
    }
    if (top.inBreak) {
      pausedPrimary = top;
      active = eligible.find((g) => !g.inBreak && g.id !== top.id) || top;
      status = 'halftime_jump';
    } else {
      active = top;
      pausedPrimary = eligible.find((g) => g.inBreak && g.isFavorite) || null;
      status = 'live';
    }
  }

  const runnerUp = eligible.find((g) => g.id !== active.id && !g.inBreak) || eligible[1] || null;
  return { status, active, pausedPrimary, ranked, runnerUp };
}

function getGameStartMs(game, nowMs = Date.now()) {
  if (!game?.startTime) {
    return game?.state === 'in' ? nowMs : Number.MAX_SAFE_INTEGER;
  }
  const ts = Date.parse(game.startTime);
  return Number.isFinite(ts) ? ts : (game?.state === 'in' ? nowMs : Number.MAX_SAFE_INTEGER);
}

export function filterGamesByDay(games, dayFilter = 'live', nowMs = Date.now()) {
  const todayStart = getLocalDayStart(nowMs, 0);
  const tomorrowStart = getLocalDayStart(nowMs, 1);
  const weekEnd = getLocalDayStart(nowMs, 7);
  const todayKey = getLocalDayKey(todayStart);
  const tomorrowKey = getLocalDayKey(tomorrowStart);
  const todayStartMs = todayStart.getTime();
  const weekEndMs = weekEnd.getTime();

  return games.filter((g) => {
    if (isStalePregameGame(g, nowMs)) return false;

    if (dayFilter === 'live') {
      return g.state === 'in';
    }
    if (dayFilter === 'today') {
      if (g.state === 'in' || g.state === 'pre') {
        if (!g.startTime) return g.state === 'in';
        const gKey = getLocalDayKey(g.startTime);
        return !gKey || gKey === todayKey || Date.parse(g.startTime) <= nowMs;
      }
      if (!g.startTime) return false;
      return getLocalDayKey(g.startTime) === todayKey;
    }
    if (dayFilter === 'tomorrow') {
      if (!g.startTime) return false;
      return getLocalDayKey(g.startTime) === tomorrowKey;
    }
    if (dayFilter === 'week') {
      if (g.state === 'in') return true;
      const startMs = getGameStartMs(g, nowMs);
      if (startMs === Number.MAX_SAFE_INTEGER) return false;
      if (g.state === 'pre' && startMs <= nowMs) return true;
      return startMs >= todayStartMs && startMs < weekEndMs;
    }
    return true;
  });
}

export function filterUniverse(games, state, nowMs = Date.now()) {
  const rankedMap = new Map(getRankedLiveGames(games, state, nowMs).map((g) => [g.id, g]));
  const dayFilter = state.dayFilter || 'all';

  let list = filterGamesByDay(games, dayFilter, nowMs).map((g) => rankedMap.get(g.id) || {
    ...g,
    total: typeof g.total === 'number' ? g.total : calcTotal(g),
    isSkipped: Boolean(g.isSkipped || state.skippedIds.has(g.id)),
    isPinned: Boolean(g.isPinned || state.pinnedGameId === g.id)
  });

  const q = (state.search || '').trim().toLowerCase();
  list = list.filter((g) => {
    if (state.sportFilter === 'my' && !g.isFavorite) return false;
    if (state.sportFilter && state.sportFilter !== 'all' && state.sportFilter !== 'my' && g.sport !== state.sportFilter) return false;
    if (state.streamFilter === 'curated' && !g.streams.some((s) => s.tier === 'curated')) return false;
    if (state.streamFilter === 'raw' && !g.streams.some((s) => s.tier === 'raw')) return false;
    if (q) {
      const hay = `${g.away.name} ${g.home.name} ${g.away.abbr} ${g.home.abbr} ${g.sport} ${g.note} ${g.streams.map((s) => s.name).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const stateOrder = { in: 0, pre: 1, upcoming: 2, post: 3 };
  const strictPointsDay = dayFilter === 'today' || dayFilter === 'tomorrow' || dayFilter === 'week';

  list.sort((a, b) => {
    if (state.sortBy === 'soonest') {
      const ta = getGameStartMs(a, nowMs);
      const tb = getGameStartMs(b, nowMs);
      if (ta !== tb) return ta - tb;
      return b.total - a.total;
    }
    if (state.sortBy === 'my' && a.isFavorite !== b.isFavorite) {
      return a.isFavorite ? -1 : 1;
    }
    if (state.sortBy === 'progress' && b.gameProgress !== a.gameProgress) {
      return b.gameProgress - a.gameProgress;
    }
    if (!strictPointsDay && stateOrder[a.state] !== stateOrder[b.state]) {
      return stateOrder[a.state] - stateOrder[b.state];
    }
    if (b.total !== a.total) return b.total - a.total;
    const ta = getGameStartMs(a, nowMs);
    const tb = getGameStartMs(b, nowMs);
    if (ta !== tb) return ta - tb;
    return String(a.id).localeCompare(String(b.id));
  });
  return list;
}

export function getQuickFlipGames(games, state, limit = 4, nowMs = Date.now()) {
  const ranked = getRankedLiveGames(games, state, nowMs).filter((g) => !g.isSkipped);
  return ranked.slice(0, Math.max(1, limit)).map((g) => ({
    ...g,
    isCrunch: g.state === 'in' && !g.inBreak && Number(g.breakdown?.crunch || 0) >= 20
  }));
}

export function countLiveBySport(games, sportId, nowMs = Date.now()) {
  return games.filter((g) => g.state === 'in' && !isStalePregameGame(g, nowMs) && (
    sportId === 'all' ? true : sportId === 'my' ? g.isFavorite : g.sport === sportId
  )).length;
}

export function countGamesBySport(games, sportId) {
  return games.filter((g) => (
    sportId === 'all' ? true : sportId === 'my' ? g.isFavorite : g.sport === sportId
  )).length;
}

export function getEstimatedGameWindow(game, nowMs = Date.now()) {
  if (!game || isStalePregameGame(game, nowMs)) return null;
  const durationMin = ESTIMATED_DURATION_MIN[game.sport] || 150;
  const durationMs = durationMin * 60 * 1000;
  const parsedStart = game.startTime ? Date.parse(game.startTime) : NaN;

  if (Number.isFinite(parsedStart)) {
    let startMs = parsedStart;
    let endMs = parsedStart + durationMs;
    if (game.state === 'post') {
      const parsedEnd = game.endTime ? Date.parse(game.endTime) : NaN;
      if (Number.isFinite(parsedEnd) && parsedEnd > startMs) {
        endMs = Math.min(parsedEnd, nowMs);
      } else {
        endMs = Math.min(endMs, nowMs);
      }
      if (endMs <= startMs) {
        endMs = Math.min(nowMs, startMs + 60000);
        if (endMs <= startMs) return null;
      }
      return { startMs, endMs, durationMin };
    }
    if (game.state === 'in') {
      const progress = typeof game.gameProgress === 'number' ? game.gameProgress : 0;
      if (progress > 0 && progress < 100) {
        const remMin = Math.max(15, Math.round(durationMin * (1 - progress / 100)));
        endMs = Math.max(endMs, nowMs + remMin * 60 * 1000);
      }
      if (endMs <= nowMs) {
        endMs = nowMs + 30 * 60 * 1000;
      }
      if (startMs > nowMs) {
        startMs = nowMs;
      }
    }
    return { startMs, endMs, durationMin };
  }

  if (game.state === 'in') {
    return {
      startMs: nowMs - 30 * 60 * 1000,
      endMs: nowMs + 90 * 60 * 1000,
      durationMin: 120
    };
  }
  return null;
}

function compareDirectorPriority(a, b) {
  const totalA = typeof a.total === 'number' ? a.total : calcTotal(a);
  const totalB = typeof b.total === 'number' ? b.total : calcTotal(b);
  if (totalB !== totalA) return totalB - totalA;
  if (Boolean(a.isFavorite) !== Boolean(b.isFavorite)) return a.isFavorite ? -1 : 1;
  const ta = getGameStartMs(a);
  const tb = getGameStartMs(b);
  if (ta !== tb) return ta - tb;
  return String(a.id).localeCompare(String(b.id));
}

export function pickDirectorWinner(candidates, { pinnedGameId = null, applyBreakJump = false, ignoreSkipped = false } = {}) {
  if (!candidates || candidates.length === 0) return null;
  const eligible = ignoreSkipped ? candidates : candidates.filter((g) => !g.isSkipped);
  if (eligible.length === 0) return null;

  const nonBreak = applyBreakJump ? eligible.filter((g) => !g.inBreak) : eligible;

  if (pinnedGameId) {
    const pinned = eligible.find((g) => g.id === pinnedGameId);
    if (pinned) {
      if (applyBreakJump && pinned.inBreak && nonBreak.length > 0) {
        return pickDirectorWinner(nonBreak.filter((g) => g.id !== pinned.id), { applyBreakJump: false }) || pinned;
      }
      return pinned;
    }
  }

  let pool = (applyBreakJump && nonBreak.length > 0) ? nonBreak : eligible;
  const hasPrime = pool.some((g) => g.sportTier !== 'tier2');
  if (hasPrime) {
    const nonGap = pool.filter((g) => !TIER2_GAP_FILLER_SPORTS.has(g.sport));
    if (nonGap.length > 0) pool = nonGap;
  }
  return [...pool].sort(compareDirectorPriority)[0] || null;
}

export function getScheduleDays(games, nowMs = Date.now(), numDays = 7) {
  const windowed = [];
  for (const g of games) {
    const win = getEstimatedGameWindow(g, nowMs);
    if (win) windowed.push({ game: g, ...win });
  }

  const days = [];
  for (let offset = 0; offset < numDays; offset += 1) {
    const dayStart = getLocalDayStart(nowMs, offset);
    const dayEnd = getLocalDayStart(nowMs, offset + 1);
    const startMs = dayStart.getTime();
    const endMs = dayEnd.getTime();
    const key = getLocalDayKey(dayStart);
    const count = windowed.filter((item) => item.startMs < endMs && item.endMs > startMs).length;
    const weekday = dayStart.toLocaleDateString(undefined, { weekday: 'short' });
    const dateLabel = dayStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const shortLabel = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : weekday;
    const fullLabel = offset === 0
      ? `Today · ${weekday}, ${dateLabel}`
      : offset === 1
        ? `Tomorrow · ${weekday}, ${dateLabel}`
        : `${weekday}, ${dateLabel}`;
    days.push({
      key,
      offset,
      dateMs: startMs,
      shortLabel,
      dateLabel,
      fullLabel,
      count
    });
  }
  return days;
}

export function buildHourlySchedule(
  games,
  {
    dayKey = null,
    nowMs = Date.now(),
    activeGameId = null,
    pinnedGameId = null,
    visibleGameIds = null
  } = {}
) {
  const todayStart = getLocalDayStart(nowMs, 0);
  const todayKey = getLocalDayKey(todayStart);
  const targetStart = parseLocalDayKey(dayKey) || todayStart;
  const resolvedDayKey = getLocalDayKey(targetStart);
  const year = targetStart.getFullYear();
  const month = targetStart.getMonth();
  const day = targetStart.getDate();
  const dayStartMs = targetStart.getTime();
  const dayEndMs = new Date(year, month, day + 1, 0, 0, 0, 0).getTime();
  const visibleSet = visibleGameIds ? new Set(visibleGameIds) : null;

  const items = [];
  for (const g of games) {
    const win = getEstimatedGameWindow(g, nowMs);
    if (!win) continue;
    if (win.startMs < dayEndMs && win.endMs > dayStartMs) {
      items.push({
        game: {
          ...g,
          total: typeof g.total === 'number' ? g.total : calcTotal(g)
        },
        startMs: win.startMs,
        endMs: win.endMs,
        durationMin: win.durationMin
      });
    }
  }

  const hours = [];
  let activeHours = 0;
  let peakGame = null;
  let currentHour = -1;
  let slotIndex = 0;

  for (let hourStartMs = dayStartMs; hourStartMs < dayEndMs; hourStartMs += 3600000) {
    const hourEndMs = Math.min(dayEndMs, hourStartMs + 3600000);
    const h = new Date(hourStartMs).getHours();
    const isCurrentHour = nowMs >= hourStartMs && nowMs < hourEndMs;
    const isPastHour = hourEndMs <= nowMs;
    if (isCurrentHour) currentHour = slotIndex;

    const overlappingAll = items
      .filter((it) => it.startMs < hourEndMs && it.endMs > hourStartMs)
      .sort((a, b) => compareDirectorPriority(a.game, b.game));

    const overlappingVisible = visibleSet
      ? overlappingAll.filter((it) => visibleSet.has(it.game.id))
      : overlappingAll;

    if (overlappingVisible.length === 0) {
      hours.push({
        slotIndex,
        hour: h,
        hourStartMs,
        hourEndMs,
        isCurrentHour,
        isPastHour,
        primaryGame: null,
        liveGames: [],
        segments: [],
        games: [],
        backups: []
      });
      slotIndex += 1;
      continue;
    }

    const boundSet = new Set([hourStartMs, hourEndMs]);
    for (const it of overlappingAll) {
      if (it.startMs > hourStartMs && it.startMs < hourEndMs) boundSet.add(it.startMs);
      if (it.endMs > hourStartMs && it.endMs < hourEndMs) boundSet.add(it.endMs);
      if (it.game.inBreak && it.game.resumeAt) {
        const resumeMs = Date.parse(it.game.resumeAt);
        if (Number.isFinite(resumeMs) && resumeMs > hourStartMs && resumeMs < hourEndMs) {
          boundSet.add(resumeMs);
        }
      }
    }
    if (isCurrentHour && nowMs > hourStartMs && nowMs < hourEndMs) {
      boundSet.add(nowMs);
    }
    const bounds = Array.from(boundSet).sort((a, b) => a - b);

    const rawSegments = [];
    for (let i = 0; i < bounds.length - 1; i += 1) {
      const segStart = bounds[i];
      const segEnd = bounds[i + 1];
      if (segEnd <= segStart) continue;
      const segActiveAll = overlappingAll.filter((it) => it.startMs <= segStart && it.endMs >= segEnd);
      const isLiveSegment = segStart <= nowMs && nowMs < segEnd;
      const isPastSeg = segEnd <= nowMs;
      const isHistoricalSeg = isPastHour || (isPastSeg && !segActiveAll.some((it) => it.game.state === 'in'));

      // Always compute the true Smart Sports channel winner from the unfiltered pool
      let channelWinnerItem = null;
      if (segActiveAll.length > 0) {
        if (isLiveSegment && activeGameId) {
          channelWinnerItem = segActiveAll.find((it) => it.game.id === activeGameId) || null;
        }
        if (!channelWinnerItem) {
          const breakApplies = !isHistoricalSeg && (isLiveSegment || segActiveAll.some((it) => {
            if (!it.game.inBreak) return false;
            if (!it.game.resumeAt) return isCurrentHour && segStart >= nowMs;
            const resumeMs = Date.parse(it.game.resumeAt);
            return Number.isFinite(resumeMs) && segStart < resumeMs && segStart >= nowMs;
          }));
          const winnerGame = pickDirectorWinner(
            segActiveAll.map((it) => it.game),
            isHistoricalSeg
              ? { pinnedGameId: null, applyBreakJump: false, ignoreSkipped: true }
              : { pinnedGameId, applyBreakJump: breakApplies }
          );
          channelWinnerItem = winnerGame
            ? (segActiveAll.find((it) => it.game.id === winnerGame.id) || null)
            : null;
        }
      }

      // If a UI filter is active, only display segments matching the filter while preserving true on-air status
      let displayItem = channelWinnerItem;
      let isChannelPick = Boolean(channelWinnerItem);
      if (visibleSet) {
        const segActiveVisible = segActiveAll.filter((it) => visibleSet.has(it.game.id));
        if (channelWinnerItem && visibleSet.has(channelWinnerItem.game.id)) {
          displayItem = channelWinnerItem;
          isChannelPick = true;
        } else if (segActiveVisible.length > 0) {
          displayItem = segActiveVisible[0];
          isChannelPick = false;
        } else {
          displayItem = null;
          isChannelPick = false;
        }
      }

      const prev = rawSegments[rawSegments.length - 1];
      const winnerId = displayItem ? displayItem.game.id : null;
      const prevId = prev?.game ? prev.game.id : null;
      if (prev && prevId === winnerId && prev.isChannelPick === isChannelPick) {
        prev.endMs = segEnd;
        prev.isPast = prev.endMs <= nowMs;
      } else {
        rawSegments.push({
          startMs: segStart,
          endMs: segEnd,
          game: displayItem ? displayItem.game : null,
          isChannelPick,
          isPast: segEnd <= nowMs,
          gameStartMs: displayItem ? displayItem.startMs : null,
          gameEndMs: displayItem ? displayItem.endMs : null
        });
      }
    }

    const activeSegments = rawSegments.filter((s) => s.game !== null);
    if (activeSegments.length > 0) activeHours += 1;

    const segmentWinnerIds = new Set(activeSegments.map((s) => s.game.id));
    const primaryGame = activeSegments.length > 0
      ? [...activeSegments].map((s) => s.game).sort(compareDirectorPriority)[0]
      : null;

    if (primaryGame && (!peakGame || compareDirectorPriority(primaryGame, peakGame) < 0)) {
      peakGame = primaryGame;
    }

    const liveGames = isCurrentHour
      ? overlappingVisible
          .filter((it) => (
            it.game.state === 'in'
            || (activeGameId && it.game.id === activeGameId && it.startMs <= nowMs && it.endMs > nowMs)
          ))
          .map((it) => ({
            ...it.game,
            windowStartMs: it.startMs,
            windowEndMs: it.endMs
          }))
          .sort((a, b) => {
            const aActive = activeGameId && a.id === activeGameId ? 0 : 1;
            const bActive = activeGameId && b.id === activeGameId ? 0 : 1;
            if (aActive !== bActive) return aActive - bActive;
            if (Boolean(a.isSkipped) !== Boolean(b.isSkipped)) return a.isSkipped ? 1 : -1;
            return compareDirectorPriority(a, b);
          })
      : [];
    const liveGameIds = new Set(liveGames.map((g) => g.id));

    const backups = overlappingVisible
      .filter((it) => !segmentWinnerIds.has(it.game.id) && !liveGameIds.has(it.game.id))
      .map((it) => ({
        ...it.game,
        windowStartMs: it.startMs,
        windowEndMs: it.endMs
      }));

    hours.push({
      slotIndex,
      hour: h,
      hourStartMs,
      hourEndMs,
      isCurrentHour,
      isPastHour,
      primaryGame,
      liveGames,
      segments: activeSegments.length > 0 ? rawSegments : [],
      games: overlappingVisible.map((it) => ({
        ...it.game,
        windowStartMs: it.startMs,
        windowEndMs: it.endMs
      })),
      backups
    });
    slotIndex += 1;
  }

  const weekday = targetStart.toLocaleDateString(undefined, { weekday: 'short' });
  const dateLabel = targetStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const isToday = resolvedDayKey === todayKey;
  const tomorrowKey = getLocalDayKey(getLocalDayStart(nowMs, 1));
  const dayLabel = isToday
    ? `Today · ${weekday}, ${dateLabel}`
    : resolvedDayKey === tomorrowKey
      ? `Tomorrow · ${weekday}, ${dateLabel}`
      : `${weekday}, ${dateLabel}`;

  const totalVisibleGames = visibleSet
    ? items.filter((it) => visibleSet.has(it.game.id)).length
    : items.length;

  return {
    dayKey: resolvedDayKey,
    dayLabel,
    isToday,
    totalGames: totalVisibleGames,
    activeHours,
    peakGame,
    currentHour,
    hours
  };
}
