export function calcTotal(game) {
  const b = game.breakdown;
  return b.base + b.fav + b.conf + b.stakes + b.quality + b.crunch + b.blowout + b.buzz + b.pregame;
}

export function getActiveStream(game, selectedStreamByGame = {}) {
  const chosenId = selectedStreamByGame[game.id] || game.selectedStreamId;
  return game.streams.find((s) => s.id === chosenId) || game.streams[0];
}

export function getRankedLiveGames(games, state) {
  return games
    .filter((g) => g.state === 'in' || g.state === 'pre')
    .map((g) => ({
      ...g,
      total: typeof g.total === 'number' ? g.total : calcTotal(g),
      isSkipped: Boolean(g.isSkipped || state.skippedIds.has(g.id)),
      isPinned: Boolean(g.isPinned || state.pinnedGameId === g.id)
    }))
    .sort((a, b) => b.total - a.total);
}

export function evaluateDirector(games, state) {
  const ranked = getRankedLiveGames(games, state);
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

export function filterUniverse(games, state, nowMs = Date.now()) {
  const rankedMap = new Map(getRankedLiveGames(games, state).map((g) => [g.id, g]));
  let list = games.map((g) => rankedMap.get(g.id) || {
    ...g,
    total: typeof g.total === 'number' ? g.total : calcTotal(g),
    isSkipped: Boolean(g.isSkipped || state.skippedIds.has(g.id)),
    isPinned: Boolean(g.isPinned || state.pinnedGameId === g.id)
  });

  const dayFilter = state.dayFilter || 'all';
  const todayStr = new Date(nowMs).toDateString();
  const tomorrowStr = new Date(nowMs + 86400000).toDateString();

  const q = (state.search || '').trim().toLowerCase();
  list = list.filter((g) => {
    if (state.sportFilter === 'my' && !g.isFavorite) return false;
    if (state.sportFilter !== 'all' && state.sportFilter !== 'my' && g.sport !== state.sportFilter) return false;
    if (state.streamFilter === 'curated' && !g.streams.some((s) => s.tier === 'curated')) return false;
    if (state.streamFilter === 'raw' && !g.streams.some((s) => s.tier === 'raw')) return false;
    if (dayFilter !== 'all') {
      const isLiveOrPre = g.state === 'in' || g.state === 'pre';
      if (dayFilter === 'live' && !isLiveOrPre) return false;
      if (dayFilter === 'today') {
        if (!isLiveOrPre) {
          const dt = g.startTime ? new Date(g.startTime) : null;
          if (!dt || Number.isNaN(dt.getTime()) || dt.toDateString() !== todayStr) return false;
        }
      } else if (dayFilter === 'tomorrow') {
        if (isLiveOrPre) return false;
        const dt = g.startTime ? new Date(g.startTime) : null;
        if (!dt || Number.isNaN(dt.getTime()) || dt.toDateString() !== tomorrowStr) return false;
      } else if (dayFilter === 'week') {
        if (isLiveOrPre) return false;
      }
    }
    if (q) {
      const hay = `${g.away.name} ${g.home.name} ${g.away.abbr} ${g.home.abbr} ${g.sport} ${g.note} ${g.streams.map((s) => s.name).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const stateOrder = { in: 0, pre: 1, upcoming: 2 };
  list.sort((a, b) => {
    if (stateOrder[a.state] !== stateOrder[b.state]) return stateOrder[a.state] - stateOrder[b.state];
    if (state.sortBy === 'soonest' && a.state === 'upcoming' && b.state === 'upcoming') {
      const ta = a.startTime ? Date.parse(a.startTime) : Number.MAX_SAFE_INTEGER;
      const tb = b.startTime ? Date.parse(b.startTime) : Number.MAX_SAFE_INTEGER;
      if (ta !== tb) return ta - tb;
      return b.total - a.total;
    }
    if (state.sortBy === 'my' && a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
    if (state.sortBy === 'progress' && b.gameProgress !== a.gameProgress) return b.gameProgress - a.gameProgress;
    return b.total - a.total;
  });
  return list;
}

export function getQuickFlipGames(games, state, limit = 4) {
  const ranked = getRankedLiveGames(games, state).filter((g) => !g.isSkipped);
  return ranked.slice(0, Math.max(1, limit)).map((g) => ({
    ...g,
    isCrunch: g.state === 'in' && !g.inBreak && Number(g.breakdown?.crunch || 0) >= 20
  }));
}

export function countLiveBySport(games, sportId) {
  return games.filter((g) => (g.state === 'in' || g.state === 'pre') && (
    sportId === 'all' ? true : sportId === 'my' ? g.isFavorite : g.sport === sportId
  )).length;
}

export function countGamesBySport(games, sportId) {
  return games.filter((g) => (
    sportId === 'all' ? true : sportId === 'my' ? g.isFavorite : g.sport === sportId
  )).length;
}
