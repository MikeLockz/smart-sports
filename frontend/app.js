import { SPORTS, MOCK_GAMES, MOCK_FILTERED_GAMES, INITIAL_FEED_HISTORY } from './mock-data.js';
import { calcTotal, getActiveStream, getRankedLiveGames, evaluateDirector, filterUniverse, countLiveBySport } from './director.js';
import {
  createLiveSportsClient,
  normalizeDirectorState,
  formatCountdown,
  formatRelativeAgo,
  formatUpcomingStart
} from './live-client.js';
import { mountLivePlayer } from './player.js';

const MOCK_MODE = new URLSearchParams(globalThis.location?.search || '').get('mock') === '1';

const state = {
  mockMode: MOCK_MODE,
  transport: MOCK_MODE ? 'mock' : 'connecting',
  transportDetail: '',
  controlBusy: false,
  rawLiveState: null,
  liveModel: null,
  sportFilter: 'all',
  search: '',
  sortBy: 'priority',
  streamFilter: 'all',
  pinnedGameId: null,
  skippedIds: new Set(),
  selectedStreamByGame: {},
  expandedRowId: null,
  showFiltered: false,
  simHalftimeOnTop: false,
  theaterWide: false,
  activeSinceMin: 18,
  feedHistory: INITIAL_FEED_HISTORY.map((item) => ({ ...item }))
};

let liveClient = null;
let openXrayGameId = null;

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getSportMeta(id) {
  return SPORTS.find((s) => s.id === id) || SPORTS[0];
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
}

function getViewModel() {
  if (state.mockMode) {
    const decision = evaluateDirector(MOCK_GAMES, state);
    return {
      available: true,
      loading: false,
      status: decision.status,
      active: decision.active,
      pausedPrimary: decision.pausedPrimary,
      runnerUp: decision.runnerUp,
      nextUpcoming: null,
      games: MOCK_GAMES,
      skippedIds: state.skippedIds,
      pinnedGameId: state.pinnedGameId,
      filteredGames: MOCK_FILTERED_GAMES,
      feedHistory: state.feedHistory,
      channelsKnown: 159,
      rawStreamsKnown: 1420,
      updatedAt: null,
      hysteresisHeld: false
    };
  }

  if (!state.liveModel) {
    return {
      available: false,
      loading: state.transport === 'connecting',
      status: 'loading',
      active: null,
      pausedPrimary: null,
      runnerUp: null,
      nextUpcoming: null,
      games: [],
      skippedIds: new Set(),
      pinnedGameId: null,
      filteredGames: [],
      feedHistory: [],
      channelsKnown: 0,
      rawStreamsKnown: 0,
      updatedAt: null,
      hysteresisHeld: false
    };
  }

  return {
    ...state.liveModel,
    loading: false
  };
}

function pushMockPreviousToHistory(prevGame, tag, tagType, reason) {
  if (!prevGame) return;
  const prevStream = getActiveStream(prevGame, state.selectedStreamByGame);
  const streamedMin = state.activeSinceMin;
  state.activeSinceMin = 1;
  state.feedHistory.unshift({
    id: 'hist-' + Date.now(),
    gameId: prevGame.id,
    sport: prevGame.sport,
    matchup: `${prevGame.away.abbr} ${prevGame.away.score} @ ${prevGame.home.abbr} ${prevGame.home.score}`,
    channel: prevStream.name,
    agoText: 'Just now',
    streamedMin,
    tag,
    tagType,
    reason
  });
  state.feedHistory = state.feedHistory.slice(0, 10);
}

async function runLiveControl(payload, successMsg) {
  if (!liveClient || state.controlBusy) return;
  state.controlBusy = true;
  try {
    await liveClient.sendControl(payload);
    if (successMsg) showToast(successMsg);
  } catch (err) {
    showToast(err?.message || 'Director control failed');
  } finally {
    state.controlBusy = false;
  }
}

async function pinGame(gameId) {
  const vm = getViewModel();
  const game = vm.games.find((g) => g.id === gameId);
  if (!game) return;

  if (game.state === 'upcoming') {
    showToast(`${game.shortName || `${game.away.abbr} @ ${game.home.abbr}`} enters Smart Sports automatically 10–15m before start`);
    return;
  }

  if (!state.mockMode) {
    const chosenId = state.selectedStreamByGame[gameId] || game.selectedStreamId;
    const stream = getActiveStream(game, state.selectedStreamByGame);
    const payload = { action: 'pin', gameId };
    if (chosenId && game.streams.some((s) => s.id === chosenId)) {
      payload.channelId = chosenId;
    }
    await runLiveControl(payload, `Tuned Smart Sports → ${game.away.abbr} @ ${game.home.abbr} (${stream?.name || 'Live'})`);
    return;
  }

  const prev = evaluateDirector(MOCK_GAMES, state).active;
  state.skippedIds.delete(gameId);
  state.pinnedGameId = gameId;
  const nextStream = getActiveStream(game, state.selectedStreamByGame);
  if (prev && prev.id !== gameId) {
    pushMockPreviousToHistory(prev, 'Manual Pin', 'primary', `Switched to ${game.away.abbr} @ ${game.home.abbr} via ${nextStream.name}`);
  }
  showToast(`Tuned Smart Sports → ${game.away.abbr} @ ${game.home.abbr} (${nextStream.name})`);
  render();
}

async function toggleSkip(gameId) {
  const vm = getViewModel();
  const game = vm.games.find((g) => g.id === gameId);
  if (!game) return;

  if (!state.mockMode) {
    const isSkipped = vm.skippedIds.has(gameId);
    await runLiveControl(
      { action: isSkipped ? 'unskip' : 'skip', gameId },
      isSkipped
        ? `Restored ${game.away.abbr} @ ${game.home.abbr} to Auto-Director`
        : `Skipped ${game.away.abbr} @ ${game.home.abbr} — advancing to next game`
    );
    return;
  }

  const prev = evaluateDirector(MOCK_GAMES, state).active;
  if (state.skippedIds.has(gameId)) {
    state.skippedIds.delete(gameId);
    showToast(`Restored ${game.away.abbr} @ ${game.home.abbr} to Auto-Director`);
  } else {
    state.skippedIds.add(gameId);
    if (state.pinnedGameId === gameId) state.pinnedGameId = null;
    if (prev && prev.id === gameId) {
      pushMockPreviousToHistory(prev, 'Skipped', 'error', `Excluded ${game.away.abbr} @ ${game.home.abbr} until final; Auto-Director advanced`);
    }
    showToast(`Skipped ${game.away.abbr} @ ${game.home.abbr} — advancing to next game`);
  }
  render();
}

async function selectStream(gameId, streamId) {
  const vm = getViewModel();
  const game = vm.games.find((g) => g.id === gameId);
  const stream = game?.streams.find((s) => s.id === streamId);

  if (!state.mockMode) {
    state.selectedStreamByGame[gameId] = streamId;
    render();
    await runLiveControl(
      { action: 'select_stream', gameId, channelId: streamId },
      stream ? `Source switched → ${stream.name} (${stream.quality})` : 'Source switched'
    );
    return;
  }

  state.selectedStreamByGame[gameId] = streamId;
  if (game && stream) showToast(`Source switched → ${stream.name} (${stream.quality})`);
  render();
}

async function unpinGame() {
  if (!state.mockMode) {
    await runLiveControl({ action: 'unpin' }, 'Resumed Auto-Director');
    return;
  }
  state.pinnedGameId = null;
  showToast('Resumed Auto-Director');
  render();
}

async function resetToAuto() {
  if (!state.mockMode) {
    state.selectedStreamByGame = {};
    await runLiveControl({ action: 'reset' }, 'Auto-Director active (all overrides cleared)');
    return;
  }

  const prev = evaluateDirector(MOCK_GAMES, state).active;
  const wasOverridden = Boolean(state.pinnedGameId || state.skippedIds.size || state.simHalftimeOnTop);
  state.pinnedGameId = null;
  state.skippedIds.clear();
  state.simHalftimeOnTop = false;
  const next = evaluateDirector(MOCK_GAMES, state).active;
  if (wasOverridden && prev && next && prev.id !== next.id) {
    pushMockPreviousToHistory(prev, 'Resumed Auto', 'success', `Returned control to Auto-Director → ${next.away.abbr} @ ${next.home.abbr}`);
  }
  showToast('Auto-Director active');
  render();
}

async function refreshLiveSlate() {
  if (state.mockMode) {
    showToast('Mock mode active');
    return;
  }
  await runLiveControl({ action: 'refresh' }, 'Refreshed live ESPN & channel slate');
}

function toggleSimHalftime() {
  if (!state.mockMode) return;
  const prev = evaluateDirector(MOCK_GAMES, state).active;
  state.simHalftimeOnTop = !state.simHalftimeOnTop;
  const next = evaluateDirector(MOCK_GAMES, state).active;
  if (state.simHalftimeOnTop && prev && next && prev.id !== next.id) {
    pushMockPreviousToHistory(prev, 'Halftime Jump', 'warning', `DEN @ KC hit halftime → jumped to ${next.away.abbr} @ ${next.home.abbr} (11m return timer)`);
    showToast('Halftime Jump triggered on DEN @ KC — jumped to #2 with 11m return timer');
  } else {
    if (prev && next && prev.id !== next.id) {
      pushMockPreviousToHistory(prev, 'Timer Return', 'success', 'NFL 11m return timer expired → returned to #1 DEN @ KC');
    }
    showToast('DEN @ KC halftime ended — returned to #1 Broncos');
  }
  render();
}

function sportBadge(sportId) {
  const m = getSportMeta(sportId);
  return `<span class="badge sport-${esc(sportId)}">${esc(m.short)}</span>`;
}

function favBadge(label) {
  return `<span class="badge tint-warning">★ ${esc(label)}</span>`;
}

function statusChip(game) {
  if (game.state === 'upcoming') return `<span class="muted fw-600" style="font-size:12px">${esc(game.clock)}</span>`;
  if (game.state === 'pre') return `<span class="badge tint-primary">${esc(game.clock)}</span>`;
  if (game.inBreak) {
    const rem = game.resumeAt ? formatCountdown(game.resumeAt) : game.breakLeft;
    return `<span class="badge tint-warning">⏸ ${esc(game.clock)}${rem ? ` · ${esc(rem)}` : ''}</span>`;
  }
  return `<span class="text-error fw-600" style="display:inline-flex;align-items:center;gap:6px;font-size:12px"><span class="dot dot-error live-dot"></span>${esc(game.clock)}</span>`;
}

function historyTagClass(type) {
  if (type === 'warning') return 'tint-warning';
  if (type === 'primary') return 'tint-primary';
  if (type === 'success') return 'tint-success';
  if (type === 'error') return 'tint-error';
  return 'pill-muted';
}

function formatHeadlineMatchup(g) {
  if (!g.home?.name) {
    return esc(g.away?.name || g.name);
  }
  const mid = g.state === 'pre' || g.state === 'upcoming'
    ? 'at'
    : `${g.away.score} — ${g.home.score}`;
  return `
    ${g.away.rank ? `#${g.away.rank} ` : ''}${esc(g.away.name)}
    <span class="mono text-primary" style="margin-inline:5px">${mid}</span>
    ${g.home.rank ? `#${g.home.rank} ` : ''}${esc(g.home.name)}
  `;
}

function formatRowMatchup(g) {
  if (!g.home?.name) {
    return `<span>${esc(g.away?.name || g.name)}</span>`;
  }
  const mid = g.state === 'upcoming' || g.state === 'pre'
    ? '@'
    : `${g.away.score} - ${g.home.score}`;
  return `
    <span>${g.away.rank ? `#${g.away.rank} ` : ''}${esc(g.away.name)}</span>
    <span class="mono text-primary">${mid}</span>
    <span>${g.home.rank ? `#${g.home.rank} ` : ''}${esc(g.home.name)}</span>
  `;
}

function openXray(gameId) {
  const vm = getViewModel();
  const g = vm.games.find((x) => x.id === gameId) || (vm.active?.id === gameId ? vm.active : null);
  if (!g) return;
  openXrayGameId = gameId;
  const total = typeof g.total === 'number' ? g.total : calcTotal(g);
  const b = g.breakdown;
  const rows = [
    { label: `Sport Base (${g.sport.toUpperCase()})`, val: b.base, color: 'var(--chart-1)' },
    { label: `Favorite Team (${g.favLabel || 'None'})`, val: b.fav, color: 'var(--warning)' },
    { label: 'Conference Nudge (AFC West / Big Ten)', val: b.conf, color: 'var(--chart-5)' },
    { label: `Stakes (${g.stakes})`, val: b.stakes, color: 'var(--chart-3)' },
    { label: `Matchup Quality (${g.tier})`, val: b.quality, color: 'var(--chart-2)' },
    { label: 'Crunch Time Leverage', val: b.crunch, color: 'var(--error)' },
    {
      label: g.redditComments > 0
        ? `Broadcast + Reddit Buzz (${g.redditComments.toLocaleString()} comments)`
        : 'Broadcast + Reddit Buzz',
      val: b.buzz,
      color: 'var(--primary)'
    },
    { label: g.isFavorite ? 'Blowout Penalty (Waived for My Team)' : 'Blowout / Pregame Adjustment', val: b.blowout + b.pregame, color: 'var(--muted)' }
  ];
  const stream = getActiveStream(g, state.selectedStreamByGame);
  const dlg = document.getElementById('xray-dialog');
  document.getElementById('xray-content').innerHTML = `
    <div class="xray-head">
      <div style="display:flex;align-items:center;gap:8px;min-width:0">
        ${sportBadge(g.sport)}
        <h2 class="section-title truncate">${esc(g.shortName || `${g.away.abbr} @ ${g.home.abbr}`)} — Score X-Ray</h2>
      </div>
      <button id="close-xray" type="button" class="btn btn-sm">Close</button>
    </div>
    <div class="xray-body">
      <div class="row-between" style="padding:12px;border-radius:10px;background:var(--content);border:1px solid var(--card-border)">
        <div class="min-w-0">
          <div class="muted truncate" style="font-size:12px">${esc(g.note)}</div>
          <div class="fw-700" style="margin-top:2px">${formatHeadlineMatchup(g)}</div>
        </div>
        <div style="text-align:right;flex-shrink:0;margin-left:12px">
          <div class="mono fw-700 text-primary" style="font-size:20px">${total} pts</div>
          <div class="muted" style="font-size:12px">Director Score</div>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:8px">
        <div class="muted fw-600" style="font-size:12px;text-transform:uppercase;letter-spacing:0.04em">rules.json Scoring Breakdown</div>
        ${rows.map((r) => {
          const pct = Math.min(100, Math.max(0, Math.abs(r.val) / 2.5));
          return `
            <div style="display:flex;flex-direction:column;gap:4px">
              <div class="row-between" style="font-size:12px">
                <span class="muted">${esc(r.label)}</span>
                <span class="mono fw-600 ${r.val < 0 ? 'text-error' : ''}">${r.val > 0 ? '+' : ''}${r.val}</span>
              </div>
              <div class="bar-track thin"><div class="bar-fill" style="width:${pct}%;background:${r.color}"></div></div>
            </div>
          `;
        }).join('')}
      </div>

      <div style="display:flex;flex-direction:column;gap:8px">
        <div class="muted fw-600" style="font-size:12px;text-transform:uppercase;letter-spacing:0.04em">Available Streams (${g.streams.length} · Curated Tier 1 + Raw PPV Tier 2)</div>
        ${g.streams.map((s) => {
          const isSel = s.id === stream.id;
          return `
            <div class="row-between" style="padding:10px;border-radius:8px;background:var(--content);border:1px solid ${isSel ? 'var(--primary)' : 'var(--card-border)'};font-size:12px">
              <div class="min-w-0">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap" class="fw-600">
                  <span class="dot ${s.healthy === false ? 'dot-error' : 'dot-success'}"></span>
                  <span>${esc(s.name)}</span>
                  <span class="badge ${s.tier === 'raw' ? 'sport-cbb' : 'tint-success'}">${s.tier === 'raw' ? 'Raw PPV' : 'Curated'}</span>
                  <span class="muted">${esc(s.quality)}${s.bitrate ? ` · ${esc(s.bitrate)}` : ''}</span>
                </div>
                <div class="muted" style="margin-top:2px">${esc(s.note)}</div>
              </div>
              <button data-xray-select="${esc(g.id)}|${esc(s.id)}" type="button" aria-pressed="${isSel}" class="btn btn-sm shrink-0 ${isSel ? 'btn-primary' : ''}">
                ${isSel ? 'Active' : 'Use'}
              </button>
            </div>
          `;
        }).join('')}
      </div>

      <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:10px;border-top:1px solid var(--border)">
        ${g.state !== 'upcoming' ? `
          <button data-xray-skip="${esc(g.id)}" type="button" class="btn btn-secondary">${vm.skippedIds.has(g.id) ? 'Restore Game' : 'Skip Until Final'}</button>
          <button data-xray-pin="${esc(g.id)}" type="button" class="btn btn-primary">Watch / Pin on Smart Sports</button>
        ` : '<span class="muted" style="font-size:12px">Auto-enters slate 10–15m before start</span>'}
      </div>
    </div>
  `;
  if (!dlg.open) dlg.showModal();
}

function renderHeroHeader(vm) {
  if (vm.loading) {
    return `
      <div class="hero-header">
        <div class="hero-meta">
          <div class="muted fw-600" style="font-size:12px;text-transform:uppercase">Smart Sports Auto-Director</div>
          <h1 class="hero-title">Connecting to Live Director…</h1>
          <p class="hero-sub">Subscribing to real-time slate from sports-director</p>
        </div>
      </div>
    `;
  }

  if (!vm.available) {
    return `
      <div class="hero-header">
        <div class="hero-meta">
          <div class="muted fw-600" style="font-size:12px;text-transform:uppercase">Smart Sports Auto-Director</div>
          <h1 class="hero-title">Director Offline</h1>
          <p class="hero-sub">Unable to reach sports-director (${esc(state.transportDetail || 'retrying automatically')})</p>
        </div>
        <button data-action="refresh" type="button" class="btn btn-primary">Retry Now</button>
      </div>
    `;
  }

  const g = vm.active;
  if (!g) {
    const allSkipped = vm.skippedIds.size > 0;
    const nxt = vm.nextUpcoming;
    return `
      <div class="hero-header">
        <div class="hero-meta">
          <div class="hero-badges">
            <span class="pill pill-muted">OFF-AIR</span>
            ${nxt?.sport ? sportBadge(nxt.sport) : ''}
          </div>
          <h1 class="hero-title">${allSkipped ? 'Off-Air — All Live Games Skipped' : 'Off-Air — No Live Games Right Now'}</h1>
          <p class="hero-sub">
            ${nxt
              ? `Next up: <strong style="color:var(--fg)">${esc(nxt.name || nxt.shortName)}</strong> · ${esc(formatUpcomingStart(nxt.startTime))} on <strong style="color:var(--fg)">${esc(nxt.channelName || 'TBD')}</strong>`
              : 'Stream idle (0% VA-API CPU) · Monitoring all 8 sports automatically'}
          </p>
        </div>
        <div class="hero-actions">
          ${allSkipped
            ? '<button data-action="reset" type="button" class="btn btn-primary">Resume Auto-Director</button>'
            : '<button data-action="refresh" type="button" class="btn btn-content">↻ Refresh Slate</button>'}
        </div>
      </div>
    `;
  }

  const stream = getActiveStream(g, state.selectedStreamByGame);
  const isJump = vm.status === 'halftime_jump';
  const isPinned = vm.status === 'pinned';
  const isPregame = vm.status === 'pregame';

  return `
    <div class="hero-header">
      <div class="hero-meta">
        <div class="hero-badges">
          <span class="pill ${isPregame ? 'pill-primary' : 'pill-error'}"><span class="dot ${isPregame ? 'dot-primary' : 'dot-error'} live-dot"></span>${isPregame ? 'PREGAME' : 'NOW PLAYING'}</span>
          ${sportBadge(g.sport)}
          ${g.isFavorite ? favBadge(g.favLabel) : ''}
          ${isPinned
            ? '<span class="pill pill-primary">Pinned Manually</span>'
            : isJump
              ? '<span class="pill pill-warning">Halftime Jump</span>'
              : `<span class="pill pill-muted">Auto-Director #1 · ${g.total} pts</span>`}
          ${vm.hysteresisHeld ? '<span class="pill pill-muted">Hysteresis Hold</span>' : ''}
        </div>

        <div class="hero-headline-row">
          <h1 class="hero-title">${formatHeadlineMatchup(g)}</h1>
          <span>${statusChip(g)}</span>
        </div>

        <p class="hero-sub truncate">
          ${esc(g.note)} · <strong style="color:var(--fg)">${esc(stream.name)}</strong> (${esc(stream.quality)}${stream.bitrate ? ` · ${esc(stream.bitrate)}` : ''}) · <span class="text-success">1/1 IPTV Slot Shared (Apple TV + Web)</span>
        </p>
      </div>

      <div class="hero-actions">
        <button data-xray="${esc(g.id)}" type="button" class="btn btn-content">Score X-Ray</button>
        ${isPinned
          ? '<button data-action="unpin" type="button" class="btn btn-primary">Resume Auto</button>'
          : `<button data-pin="${esc(g.id)}" type="button" class="btn btn-content">Lock / Pin</button>`}
        <button data-skip="${esc(g.id)}" type="button" class="btn btn-danger-ghost">Skip</button>
      </div>
    </div>

    ${isJump && vm.pausedPrimary ? `
      <div class="halftime-ribbon tint-warning">
        <div>
          <strong class="text-warning">⏸ HALFTIME JUMP:</strong>
          Paused #1 <strong>${esc(vm.pausedPrimary.shortName || `${vm.pausedPrimary.away.abbr} @ ${vm.pausedPrimary.home.abbr}`)}</strong>
          ${vm.pausedPrimary.resumeAt
            ? `· Auto-returning in <strong class="mono">${esc(formatCountdown(vm.pausedPrimary.resumeAt))}</strong>`
            : '· Waiting for live resume'}
        </div>
        ${state.mockMode
          ? '<button id="btn-end-ht-inline" type="button" class="btn btn-sm">Return Now</button>'
          : `<button data-pin="${esc(vm.pausedPrimary.id)}" type="button" class="btn btn-sm">Pin Back Now</button>`}
      </div>
    ` : ''}
  `;
}

function renderSourceBar(vm) {
  const g = vm.active;
  if (!g) return '';
  const stream = getActiveStream(g, state.selectedStreamByGame);
  return `
    <div class="source-bar">
      <div class="source-chips">
        <span class="muted fw-600">Stream Sources (${g.streams.length}):</span>
        ${g.streams.map((s) => {
          const isSel = s.id === stream.id;
          return `
            <button data-stream-game="${esc(g.id)}" data-stream-id="${esc(s.id)}" type="button" aria-pressed="${isSel}" class="btn btn-sm ${isSel ? 'btn-primary' : ''}">
              <span class="dot ${isSel ? 'dot-white' : 'dot-success'}"></span>
              <span>${esc(s.name)}</span>
              <span style="opacity:0.78">${s.tier === 'raw' ? 'Raw PPV' : esc(s.quality)}</span>
            </button>
          `;
        }).join('')}
      </div>
      <span class="muted">${esc(stream.note)}</span>
    </div>
  `;
}

function renderBrainAndHistory(vm) {
  const active = vm.active;
  const runnerUp = vm.runnerUp;
  const b = active ? active.breakdown : null;
  const total = active ? Math.max(1, active.total) : 1;

  const segments = active ? [
    { label: 'Fav Team', val: b.fav, color: 'var(--warning)' },
    { label: 'Sport', val: b.base, color: 'var(--chart-1)' },
    { label: 'Quality', val: b.quality, color: 'var(--chart-2)' },
    { label: 'Stakes', val: b.stakes, color: 'var(--chart-3)' },
    { label: 'Crunch', val: b.crunch, color: 'var(--error)' },
    { label: 'Buzz/Conf', val: b.buzz + b.conf, color: 'var(--primary)' }
  ].filter((s) => s.val > 0) : [];

  const updatedLabel = vm.updatedAt ? `Updated ${formatRelativeAgo(vm.updatedAt)}` : 'Poll 30s';

  return `
    <div class="rail-stack">
      <section class="card card-pad">
        <div class="section-head">
          <div>
            <h2 class="section-title">Auto-Director Brain</h2>
            <p class="section-sub">Why this game won · Hysteresis +12 pts</p>
          </div>
          ${active ? `<span class="mono fw-700 text-primary" style="font-size:16px">${active.total} pts</span>` : ''}
        </div>

        ${active ? `
          <div class="bar-track stacked">
            ${segments.map((seg) => `<div title="${esc(seg.label)}: +${seg.val}" style="width:${(seg.val / total) * 100}%;background:${seg.color}"></div>`).join('')}
          </div>
          <div class="factor-list">
            ${segments.map((seg) => `
              <span class="factor-chip">
                <span class="dot" style="background:${seg.color}"></span>
                <span class="muted">${esc(seg.label)}</span>
                <span class="mono fw-600">+${seg.val}</span>
              </span>
            `).join('')}
          </div>

          ${runnerUp ? `
            <div class="on-deck-box">
              <div class="min-w-0">
                <div class="muted">On Deck (Halftime Jump Target)</div>
                <div class="fw-600 truncate" style="margin-top:2px">${esc(runnerUp.shortName || `${runnerUp.away.abbr} @ ${runnerUp.home.abbr}`)} · ${runnerUp.total} pts</div>
              </div>
              <button data-pin="${esc(runnerUp.id)}" type="button" class="btn btn-sm btn-secondary shrink-0">Switch</button>
            </div>
          ` : ''}

          <div class="brain-footer">
            <span>${active.isFavorite ? '✓ Blowout penalty waived (My Team)' : 'Blowout guard: -30 pts'}</span>
            <span>HT Return: ${active.htReturnMin || 0}m · ${esc(updatedLabel)}</span>
          </div>
        ` : `<div class="muted" style="font-size:12px">${vm.nextUpcoming ? `Waiting for ${esc(vm.nextUpcoming.shortName)} · ${esc(updatedLabel)}` : `Waiting for an eligible game · ${esc(updatedLabel)}`}</div>`}
      </section>

      <section class="card card-pad">
        <div class="section-head">
          <div>
            <h2 class="section-title">Previously on the Feed</h2>
            <p class="section-sub">Recent Smart Sports switches</p>
          </div>
          <span class="pill pill-muted">${vm.feedHistory.length}</span>
        </div>

        ${vm.feedHistory.length === 0
          ? '<div class="muted" style="font-size:12px">No channel switches recorded yet in this director session.</div>'
          : `
            <div class="history-list">
              ${vm.feedHistory.map((h) => {
                const liveGame = vm.games.find((x) => x.id === h.gameId && (x.state === 'in' || x.state === 'pre'));
                const isNow = active && active.id === h.gameId;
                const ago = h.at ? formatRelativeAgo(h.at) : h.agoText;
                return `
                  <div class="history-item">
                    <div class="row-between">
                      <div style="display:flex;align-items:center;gap:6px;min-width:0">
                        ${sportBadge(h.sport)}
                        <span class="fw-600 truncate">${esc(h.matchup)}</span>
                      </div>
                      <span class="muted fw-600 shrink-0">${esc(ago)}</span>
                    </div>
                    <div class="row-between">
                      <span class="badge ${historyTagClass(h.tagType)}">${esc(h.tag)}</span>
                      <span class="muted truncate">${h.streamedMin > 0 ? `Streamed <strong class="mono" style="color:var(--fg)">${h.streamedMin}m</strong> · ` : ''}${esc(h.channel)}</span>
                    </div>
                    <div class="row-between">
                      <span class="muted truncate">${esc(h.reason)}</span>
                      ${liveGame && !isNow
                        ? `<button data-pin="${esc(h.gameId)}" type="button" class="btn btn-sm shrink-0">Re-Tune</button>`
                        : isNow ? '<span class="text-success fw-600 shrink-0">On Air</span>' : ''}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
      </section>
    </div>
  `;
}

function renderSportsurgeList(vm, universe) {
  const active = vm.active;
  const maxScore = Math.max(480, ...vm.games.map((g) => (typeof g.total === 'number' ? g.total : calcTotal(g))));

  return `
    <section style="display:flex;flex-direction:column;gap:12px">
      <div class="matchboard-controls">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <h2 class="section-title" style="font-size:15px">Live Universe Matchboard</h2>
          <span class="muted" style="font-size:12px">${universe.length} games · Click any row to pick alternate streams</span>
        </div>

        <div class="filter-inputs">
          <select id="sort-select" aria-label="Sort matchups" class="input">
            <option value="priority" ${state.sortBy === 'priority' ? 'selected' : ''}>Sort: Director Priority</option>
            <option value="my" ${state.sortBy === 'my' ? 'selected' : ''}>Sort: My Teams First</option>
            <option value="progress" ${state.sortBy === 'progress' ? 'selected' : ''}>Sort: Furthest Along</option>
          </select>
          <select id="stream-filter-select" aria-label="Filter stream tier" class="input">
            <option value="all" ${state.streamFilter === 'all' ? 'selected' : ''}>Sources: Curated + Raw PPV</option>
            <option value="curated" ${state.streamFilter === 'curated' ? 'selected' : ''}>Sources: Curated Only</option>
            <option value="raw" ${state.streamFilter === 'raw' ? 'selected' : ''}>Sources: Has Raw PPV</option>
          </select>
          <input id="universe-search" type="search" aria-label="Search matchups" value="${esc(state.search)}" placeholder="Search team, sport, channel…" class="input input-search" />
        </div>
      </div>

      <div class="sport-strip" role="tablist" aria-label="Filter by sport">
        ${SPORTS.map((s) => {
          const count = countLiveBySport(vm.games, s.id);
          const selected = state.sportFilter === s.id;
          return `
            <button data-sport="${esc(s.id)}" type="button" role="tab" aria-selected="${selected}" class="sport-tab ${selected ? 'active' : ''}">
              <span>${esc(s.name)}</span>
              <span class="sport-count">${count}</span>
            </button>
          `;
        }).join('')}
      </div>

      <div class="card match-table">
        <div class="match-head">
          <div>Rank</div>
          <div>Matchup & Context</div>
          <div>Status / Progress</div>
          <div>Priority Meter (Director)</div>
          <div>Best Feed</div>
          <div style="text-align:right">Action</div>
        </div>

        ${universe.length === 0
          ? `<div style="padding:32px;text-align:center;font-size:12px" class="muted">${vm.games.length === 0 ? 'No live or upcoming games currently on the slate.' : 'No games match the current sport or search filter.'}</div>`
          : universe.map((g, idx) => {
              const isExpanded = state.expandedRowId === g.id;
              const isOn = active && active.id === g.id;
              const stream = getActiveStream(g, state.selectedStreamByGame);
              const priorityPct = Math.min(100, Math.max(6, Math.round((g.total / maxScore) * 100)));
              const barColor = g.isFavorite
                ? 'var(--warning)'
                : g.breakdown.blowout < 0
                  ? 'var(--muted)'
                  : g.total >= 170
                    ? 'var(--primary)'
                    : 'var(--chart-2)';

              return `
                <div class="match-row-wrap ${isOn ? 'is-on' : ''} ${g.isSkipped ? 'is-skipped' : ''}">
                  <div data-expand="${esc(g.id)}" class="match-row">
                    <div class="row-between">
                      <div style="display:flex;align-items:center;gap:6px">
                        <span class="mono muted" style="font-size:12px;width:22px">#${idx + 1}</span>
                        ${sportBadge(g.sport)}
                      </div>
                      <span class="hide-lg">${statusChip(g)}</span>
                    </div>

                    <div class="min-w-0">
                      <div class="fw-600" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                        ${formatRowMatchup(g)}
                        ${g.isFavorite ? `<span class="text-warning" title="${esc(g.favLabel)}">★</span>` : ''}
                      </div>
                      <div class="muted truncate" style="font-size:12px;margin-top:2px">
                        ${esc(g.note)}${g.redditComments >= 1500 ? ` · 🔥 ${(g.redditComments / 1000).toFixed(1)}k Reddit` : ''}
                      </div>
                    </div>

                    <div class="show-lg" style="flex-direction:column;gap:5px">
                      <div>${statusChip(g)}</div>
                      ${g.state === 'in' ? `
                        <div style="display:flex;align-items:center;gap:6px">
                          <div class="bar-track thin" style="flex:1"><div class="bar-fill" style="width:${g.gameProgress}%;background:var(--muted);opacity:0.65"></div></div>
                          <span class="mono muted" style="font-size:12px">${g.gameProgress}%</span>
                        </div>
                      ` : ''}
                    </div>

                    <div style="display:flex;flex-direction:column;gap:4px">
                      <div class="row-between" style="font-size:12px">
                        <span class="mono fw-700" style="color:${barColor}">${g.total} pts</span>
                        <span class="muted">${g.isFavorite ? 'My Team' : g.breakdown.crunch >= 25 ? 'Crunch' : g.breakdown.blowout < 0 ? 'Blowout' : esc(g.tier)}</span>
                      </div>
                      <div class="bar-track"><div class="bar-fill" style="width:${priorityPct}%;background:${barColor}"></div></div>
                    </div>

                    <div style="display:flex;align-items:center;gap:6px;min-width:0;font-size:12px">
                      <span class="dot ${stream.tier === 'raw' ? 'dot-warning' : 'dot-success'}"></span>
                      <span class="truncate" title="${esc(stream.name)}">${esc(stream.name)}</span>
                      ${g.streams.length > 1 ? `<span class="muted shrink-0">+${g.streams.length - 1}</span>` : ''}
                    </div>

                    <div style="display:flex;align-items:center;justify-content:flex-end;gap:6px">
                      <button data-xray="${esc(g.id)}" type="button" class="btn btn-sm btn-secondary">X-Ray</button>
                      <button data-pin="${esc(g.id)}" type="button" class="btn btn-sm ${isOn ? 'btn-success' : 'btn-primary'}">
                        ${isOn ? 'On Air' : g.state === 'upcoming' ? 'Scheduled' : 'Watch'}
                      </button>
                    </div>
                  </div>

                  ${isExpanded ? `
                    <div class="match-expand">
                      <div style="display:flex;flex-direction:column;gap:6px;min-width:0">
                        <div class="muted fw-600">Available Streams (${g.streams.length}) — click to pick source:</div>
                        <div class="source-chips">
                          ${g.streams.map((s) => {
                            const isSel = s.id === stream.id;
                            return `
                              <button data-stream-game="${esc(g.id)}" data-stream-id="${esc(s.id)}" type="button" aria-pressed="${isSel}" class="btn btn-sm ${isSel ? 'btn-primary' : ''}">
                                <span class="dot ${isSel ? 'dot-white' : 'dot-success'}"></span>
                                <span class="fw-600">${esc(s.name)}</span>
                                <span style="opacity:0.8">· ${esc(s.quality)} · ${s.tier === 'raw' ? 'Raw PPV' : 'Curated'}</span>
                              </button>
                            `;
                          }).join('')}
                        </div>
                      </div>
                      ${g.state !== 'upcoming' ? `
                        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
                          <button data-skip="${esc(g.id)}" type="button" class="btn btn-danger-ghost">${g.isSkipped ? 'Undo Skip' : 'Skip Until Final'}</button>
                          <button data-pin="${esc(g.id)}" type="button" class="btn btn-primary">Watch Here + Apple TV</button>
                        </div>
                      ` : ''}
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
      </div>

      <div class="filtered-footer">
        <button id="toggle-filtered" type="button" class="link-btn">
          ${state.showFiltered ? 'Hide' : 'Show'} ${vm.filteredGames.length} filtered-out games with exact skip reasons
        </button>
        <span>${state.mockMode ? 'sports-director mock slate' : 'sports-director live'} · ${vm.channelsKnown.toLocaleString()} curated channels + ${vm.rawStreamsKnown.toLocaleString()} raw PPV streams indexed</span>
      </div>

      ${state.showFiltered ? `
        <div class="card card-pad" style="display:flex;flex-direction:column;gap:8px;font-size:12px">
          ${vm.filteredGames.length === 0
            ? '<div class="muted">No live games are currently filtered out.</div>'
            : vm.filteredGames.map((f) => `
              <div class="row-between" style="flex-wrap:wrap">
                <span>${sportBadge(f.sport)} <strong style="margin-left:6px">${esc(f.matchup)}</strong></span>
                <span class="muted">${esc(f.reason)}</span>
              </div>
            `).join('')}
        </div>
      ` : ''}
    </section>
  `;
}

function updateConnectionPill() {
  const conn = document.getElementById('nav-conn-pill');
  if (!conn) return;
  if (state.mockMode) {
    conn.className = 'pill pill-muted hide-sm';
    conn.innerHTML = 'Mock Data';
    return;
  }
  if (state.transport === 'sse') {
    conn.className = 'pill pill-success hide-sm';
    conn.innerHTML = '<span class="dot dot-success live-dot"></span>Live · Real-time';
  } else if (state.transport === 'polling') {
    conn.className = 'pill pill-warning hide-sm';
    conn.innerHTML = '<span class="dot dot-warning"></span>Live · Polling';
  } else if (state.transport === 'offline') {
    conn.className = 'pill pill-error hide-sm';
    conn.innerHTML = '<span class="dot dot-error"></span>Offline';
  } else {
    conn.className = 'pill pill-muted hide-sm';
    conn.innerHTML = 'Connecting…';
  }
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('btn-theme');
  if (btn) btn.textContent = theme === 'dark' ? 'Light' : 'Dark';
  try { localStorage.setItem('smart-sports-theme', theme); } catch (_) {}
}

let layoutReady = false;
function ensureLayout() {
  if (layoutReady) return;
  document.getElementById('app-root').innerHTML = `
    <div id="theater-grid" class="theater-grid">
      <div class="min-w-0">
        <section class="card">
          <div id="hero-header-slot"></div>
          <div id="live-player-slot"></div>
          <div id="source-bar-slot"></div>
        </section>
      </div>
      <aside id="rail-slot" class="min-w-0"></aside>
    </div>
    <div id="matchboard-slot"></div>
  `;
  mountLivePlayer(document.getElementById('live-player-slot'));
  layoutReady = true;
}

function render() {
  ensureLayout();
  const vm = getViewModel();
  const filterState = {
    ...state,
    pinnedGameId: vm.pinnedGameId,
    skippedIds: vm.skippedIds
  };
  const universe = filterUniverse(vm.games, filterState);

  const pill = document.getElementById('nav-mode-pill');
  if (pill) {
    if (vm.loading) {
      pill.className = 'pill pill-muted';
      pill.innerHTML = 'Syncing…';
    } else if (!vm.available) {
      pill.className = 'pill pill-error';
      pill.innerHTML = '<span class="dot dot-error"></span>Director Offline';
    } else if (vm.status === 'pinned' && vm.active) {
      pill.className = 'pill pill-primary';
      pill.innerHTML = `<span class="dot dot-primary"></span>Pinned: ${esc(vm.active.shortName || `${vm.active.away.abbr}@${vm.active.home.abbr}`)}`;
    } else if (vm.status === 'halftime_jump') {
      pill.className = 'pill pill-warning';
      pill.innerHTML = '<span class="dot dot-warning live-dot"></span>Halftime Jump';
    } else if (vm.status === 'off_air') {
      pill.className = 'pill pill-muted';
      pill.innerHTML = 'Off-Air';
    } else {
      pill.className = 'pill pill-success';
      pill.innerHTML = '<span class="dot dot-success live-dot"></span>Auto-Director';
    }
  }

  updateConnectionPill();

  const simBtn = document.getElementById('btn-sim-ht');
  if (simBtn) {
    simBtn.hidden = !state.mockMode;
    simBtn.textContent = state.simHalftimeOnTop ? 'End Broncos Halftime' : 'Simulate Halftime';
  }
  const refreshBtn = document.getElementById('btn-refresh-slate');
  if (refreshBtn) refreshBtn.hidden = state.mockMode;

  const wideBtn = document.getElementById('btn-theater-wide');
  if (wideBtn) wideBtn.textContent = state.theaterWide ? 'Split Rail View' : 'Theater Wide';

  const grid = document.getElementById('theater-grid');
  if (grid) grid.className = `theater-grid ${state.theaterWide ? 'wide' : ''}`;
  document.getElementById('hero-header-slot').innerHTML = renderHeroHeader(vm);
  document.getElementById('source-bar-slot').innerHTML = renderSourceBar(vm);
  document.getElementById('rail-slot').innerHTML = renderBrainAndHistory(vm);
  document.getElementById('matchboard-slot').innerHTML = renderSportsurgeList(vm, universe);

  const dlg = document.getElementById('xray-dialog');
  if (dlg?.open && openXrayGameId) {
    openXray(openXrayGameId);
  }
}

document.addEventListener('click', (e) => {
  const target = e.target;
  if (target.id === 'btn-sim-ht' || target.id === 'btn-end-ht-inline') { toggleSimHalftime(); return; }
  if (target.id === 'btn-refresh-slate') { refreshLiveSlate(); return; }
  if (target.id === 'btn-reset-auto') { resetToAuto(); return; }
  if (target.id === 'btn-theater-wide') { state.theaterWide = !state.theaterWide; render(); return; }
  if (target.id === 'toggle-filtered') { state.showFiltered = !state.showFiltered; render(); return; }
  if (target.id === 'close-xray') { openXrayGameId = null; document.getElementById('xray-dialog').close(); return; }
  if (target.id === 'btn-theme') {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    return;
  }

  const sportBtn = target.closest('[data-sport]');
  if (sportBtn) { state.sportFilter = sportBtn.dataset.sport; render(); return; }

  const streamBtn = target.closest('[data-stream-game]');
  if (streamBtn) {
    e.stopPropagation();
    selectStream(streamBtn.dataset.streamGame, streamBtn.dataset.streamId);
    return;
  }

  const xrayBtn = target.closest('[data-xray]');
  if (xrayBtn) { e.stopPropagation(); openXray(xrayBtn.dataset.xray); return; }

  const xraySel = target.closest('[data-xray-select]');
  if (xraySel) {
    const [gid, sid] = xraySel.dataset.xraySelect.split('|');
    selectStream(gid, sid);
    return;
  }

  const xrayPin = target.closest('[data-xray-pin]');
  if (xrayPin) { openXrayGameId = null; document.getElementById('xray-dialog').close(); pinGame(xrayPin.dataset.xrayPin); return; }

  const xraySkip = target.closest('[data-xray-skip]');
  if (xraySkip) { openXrayGameId = null; document.getElementById('xray-dialog').close(); toggleSkip(xraySkip.dataset.xraySkip); return; }

  const pinBtn = target.closest('[data-pin]');
  if (pinBtn) { e.stopPropagation(); pinGame(pinBtn.dataset.pin); return; }

  const skipBtn = target.closest('[data-skip]');
  if (skipBtn) { e.stopPropagation(); toggleSkip(skipBtn.dataset.skip); return; }

  const actionBtn = target.closest('[data-action]');
  if (actionBtn) {
    e.stopPropagation();
    if (actionBtn.dataset.action === 'unpin') { unpinGame(); }
    if (actionBtn.dataset.action === 'reset') { resetToAuto(); }
    if (actionBtn.dataset.action === 'refresh') { refreshLiveSlate(); }
    return;
  }

  const expandRow = target.closest('[data-expand]');
  if (expandRow) {
    const id = expandRow.dataset.expand;
    state.expandedRowId = state.expandedRowId === id ? null : id;
    render();
  }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'universe-search') {
    const pos = e.target.selectionStart;
    state.search = e.target.value;
    render();
    const next = document.getElementById('universe-search');
    if (next) { next.focus(); next.setSelectionRange(pos, pos); }
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'sort-select') { state.sortBy = e.target.value; render(); }
  if (e.target.id === 'stream-filter-select') { state.streamFilter = e.target.value; render(); }
});

document.getElementById('xray-dialog').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) {
    openXrayGameId = null;
    e.currentTarget.close();
  }
});

let initialTheme = 'dark';
try {
  const saved = localStorage.getItem('smart-sports-theme');
  if (saved === 'light' || saved === 'dark') initialTheme = saved;
} catch (_) {}
applyTheme(initialTheme);
render();

if (!state.mockMode) {
  liveClient = createLiveSportsClient({
    onState: (raw) => {
      state.rawLiveState = raw;
      state.liveModel = normalizeDirectorState(raw);
      // Sync local per-game stream choices from authoritative server state
      const syncedStreams = {};
      for (const g of state.liveModel.games) {
        if (g.selectedStreamId) syncedStreams[g.id] = g.selectedStreamId;
      }
      state.selectedStreamByGame = syncedStreams;
      render();
    },
    onConnectionChange: ({ transport, detail }) => {
      state.transport = transport;
      state.transportDetail = detail || '';
      updateConnectionPill();
      if (!state.liveModel && transport === 'offline') {
        render();
      }
    }
  });
  liveClient.start();

  // Lightweight timer to keep halftime return countdowns & relative timestamps fresh
  setInterval(() => {
    if (!state.rawLiveState) return;
    const hasBreakCountdown = Boolean(state.liveModel?.pausedPrimary?.resumeAt) || Boolean(state.liveModel?.games?.some((g) => g.inBreak && g.resumeAt));
    if (hasBreakCountdown) {
      state.liveModel = normalizeDirectorState(state.rawLiveState);
      render();
    }
  }, 1000);

  window.addEventListener('pagehide', () => liveClient?.stop());
}
