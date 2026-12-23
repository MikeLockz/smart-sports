import { SPORTS, isTier2Sport } from './sports-meta.js';
import {
  calcTotal,
  getActiveStream,
  filterUniverse,
  filterGamesByDay,
  countGamesBySport,
  getQuickFlipGames,
  getLocalDayKey,
  getScheduleDays,
  buildHourlySchedule
} from './director.js';
import {
  createLiveSportsClient,
  normalizeDirectorState,
  formatCountdown,
  formatRelativeAgo,
  formatUpcomingStart,
  formatDayGroupHeader
} from './live-client.js';
import { mountLivePlayer } from './player.js';
import {
  initTelemetry,
  tracedFetch,
  withSpan,
  trackEvent,
  logBrowserEvent
} from './telemetry.js';
import {
  STYLE_STORAGE_KEY,
  resolveInitialStyle,
  buildStyleUrl
} from './style-variant.js';

const state = {
  transport: 'connecting',
  transportDetail: '',
  controlBusy: false,
  rawLiveState: null,
  liveModel: null,
  sportFilter: 'all',
  dayFilter: 'schedule',
  scheduleDayKey: null,
  expandedScheduleHour: null,
  search: '',
  sortBy: 'priority',
  streamFilter: 'all',
  selectedStreamByGame: {},
  hasStreamOverride: false,
  expandedRowId: null,
  showFiltered: false,
  theaterWide: false,
  styleVariant: 'default'
};

let liveClient = null;
let livePlayer = null;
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
  if (!state.liveModel) {
    return {
      available: false,
      loading: state.transport === 'connecting',
      status: 'loading',
      tier2Active: false,
      tier2HiddenCount: 0,
      active: null,
      pausedPrimary: null,
      runnerUp: null,
      nextUpcoming: null,
      games: [],
      completedGames: [],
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

async function runLiveControl(payload, successMsg) {
  if (!liveClient || state.controlBusy) return false;
  state.controlBusy = true;
  try {
    return await withSpan(
      `ui.director_control.${payload?.action || 'unknown'}`,
      {
        'smart_sports.action': payload?.action || '',
        'smart_sports.game_id': payload?.gameId || '',
        'smart_sports.channel_id': payload?.channelId || ''
      },
      async (span) => {
        try {
          await liveClient.sendControl(payload);
          trackEvent('director_control', {
            action: payload?.action || '',
            gameId: payload?.gameId || '',
            channelId: payload?.channelId || '',
            ok: true
          }, { traceId: span.traceId });
          if (successMsg) showToast(successMsg);
          return true;
        } catch (err) {
          const msg = err?.message || 'Director control failed';
          logBrowserEvent('ERROR', 'director_control_failed', {
            action: payload?.action || '',
            gameId: payload?.gameId || '',
            error: msg
          }, span);
          trackEvent('director_control', {
            action: payload?.action || '',
            gameId: payload?.gameId || '',
            ok: false,
            error: msg.slice(0, 80)
          }, { traceId: span.traceId });
          showToast(msg);
          throw err;
        }
      }
    );
  } catch (_) {
    return false;
  } finally {
    state.controlBusy = false;
  }
}

async function pinGame(gameId) {
  const vm = getViewModel();
  const game = vm.games.find((g) => g.id === gameId);
  if (!game || game.state === 'upcoming') return;

  const chosenId = state.selectedStreamByGame[gameId] || game.selectedStreamId;
  const stream = getActiveStream(game, state.selectedStreamByGame);
  const payload = { action: 'pin', gameId };
  if (chosenId && game.streams.some((s) => s.id === chosenId)) {
    payload.channelId = chosenId;
  }
  const ok = await runLiveControl(
    payload,
    `Tuned Smart Sports → ${game.away.abbr} @ ${game.home.abbr} (${stream?.name || 'Live'})`
  );
  if (ok) {
    livePlayer?.ensureSmartSportsTuned({ delayMs: 250 });
  }
}

async function toggleSkip(gameId) {
  const vm = getViewModel();
  const game = vm.games.find((g) => g.id === gameId);
  if (!game || game.state === 'upcoming') return;

  const isSkipped = vm.skippedIds.has(gameId);
  await runLiveControl(
    { action: isSkipped ? 'unskip' : 'skip', gameId },
    isSkipped
      ? `Restored ${game.away.abbr} @ ${game.home.abbr} to Auto-Director`
      : `Skipped ${game.away.abbr} @ ${game.home.abbr} — advancing to next game`
  );
}

async function selectStream(gameId, streamId) {
  const vm = getViewModel();
  const game = vm.games.find((g) => g.id === gameId);
  if (!game) return;
  const current = getActiveStream(game, state.selectedStreamByGame);
  if (current && current.id === streamId) return;

  const stream = game.streams.find((s) => s.id === streamId);
  if (!stream) return;

  state.selectedStreamByGame[gameId] = streamId;
  state.hasStreamOverride = true;
  render();
  const ok = await runLiveControl(
    { action: 'select_stream', gameId, channelId: streamId },
    `Source switched → ${stream.name} (${stream.quality})`
  );
  if (!ok) {
    if (game.selectedStreamId) {
      state.selectedStreamByGame[gameId] = game.selectedStreamId;
    } else {
      delete state.selectedStreamByGame[gameId];
    }
    render();
  }
}

async function unpinGame() {
  await runLiveControl({ action: 'unpin' }, 'Resumed Auto-Director');
}

async function resetToAuto() {
  state.selectedStreamByGame = {};
  state.hasStreamOverride = false;
  await runLiveControl({ action: 'reset' }, 'Auto-Director active (all overrides cleared)');
}

async function refreshLiveSlate() {
  await runLiveControl({ action: 'refresh' }, 'Refreshed live ESPN & channel slate');
}

function sportBadge(sportId) {
  const m = getSportMeta(sportId);
  return `<span class="badge sport-${esc(sportId)}">${esc(m.short)}</span>`;
}

function favBadge(label) {
  return `<span class="badge tint-warning">★ ${esc(label)}</span>`;
}

function statusChip(game) {
  if (game.state === 'post') return `<span class="badge pill-muted">${esc(game.clock || 'Final')}</span>`;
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

function renderTeamSide(team, { showScore = false, statusClass = '' } = {}) {
  const rank = team.rank ? `<span class="team-rank">#${team.rank}</span>` : '';
  const score = showScore ? `<span class="team-score mono">${esc(team.score)}</span>` : '';
  return `
    <span class="matchup-side ${statusClass}">
      ${rank}<span class="team-name">${esc(team.name)}</span>${score}
    </span>
  `;
}

function formatMatchup(g, variant = 'row') {
  if (!g.home?.name) {
    return `<span class="matchup matchup-${variant}"><span class="matchup-side"><span class="team-name">${esc(g.away?.name || g.name)}</span></span></span>`;
  }
  const hasScore = g.state !== 'pre' && g.state !== 'upcoming';
  if (!hasScore) {
    return `
      <span class="matchup matchup-${variant} is-scheduled">
        ${renderTeamSide(g.away)}
        <span class="matchup-at" aria-label="at">at</span>
        ${renderTeamSide(g.home)}
      </span>
    `;
  }
  const awayScore = Number(g.away.score ?? 0);
  const homeScore = Number(g.home.score ?? 0);
  const awayState = awayScore > homeScore ? 'is-leading' : awayScore < homeScore ? 'is-trailing' : 'is-tied';
  const homeState = homeScore > awayScore ? 'is-leading' : homeScore < awayScore ? 'is-trailing' : 'is-tied';
  return `
    <span class="matchup matchup-${variant}">
      ${renderTeamSide(g.away, { showScore: true, statusClass: awayState })}
      ${renderTeamSide(g.home, { showScore: true, statusClass: homeState })}
    </span>
  `;
}

function formatHeadlineMatchup(g) {
  return formatMatchup(g, 'headline');
}

function formatRowMatchup(g) {
  return formatMatchup(g, 'row');
}

function openXray(gameId) {
  const vm = getViewModel();
  const g = vm.games.find((x) => x.id === gameId)
    || (vm.completedGames || []).find((x) => x.id === gameId)
    || (vm.active?.id === gameId ? vm.active : null);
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
  const multiStream = g.streams.length > 1;
  const dlg = document.getElementById('xray-dialog');
  document.getElementById('xray-content').innerHTML = `
    <div class="xray-head">
      <div style="display:flex;align-items:center;gap:8px;min-width:0">
        ${sportBadge(g.sport)}
        <h2 id="xray-title" class="section-title truncate">${esc(g.shortName || `${g.away.abbr} @ ${g.home.abbr}`)} — Score X-Ray</h2>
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
        <div class="muted fw-600" style="font-size:12px;text-transform:uppercase;letter-spacing:0.04em">Available Streams (${g.streams.length})</div>
        ${g.streams.map((s) => {
          const isSel = s.id === stream.id;
          return `
            <div class="row-between" style="padding:10px;border-radius:8px;background:var(--content);border:1px solid ${isSel ? 'var(--primary)' : 'var(--card-border)'};font-size:12px">
              <div class="min-w-0">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap" class="fw-600">
                  <span class="dot ${s.healthy === false ? 'dot-error' : 'dot-success'}"></span>
                  <span>${esc(s.name)}</span>
                  <span class="badge ${s.tier === 'raw' ? 'sport-cbb' : 'tint-success'}">${s.tier === 'raw' ? 'Raw PPV' : 'Curated'}</span>
                  <span class="muted">${esc(s.quality)}</span>
                </div>
                <div class="muted" style="margin-top:2px">${esc(s.note)}</div>
              </div>
              ${g.state === 'post'
                ? (isSel ? '<span class="badge pill-muted shrink-0">Primary</span>' : '')
                : multiStream
                  ? `<button data-xray-select="${esc(g.id)}|${esc(s.id)}" type="button" ${isSel ? 'disabled' : ''} aria-pressed="${isSel}" class="btn btn-sm shrink-0 ${isSel ? 'btn-primary' : ''}">${isSel ? 'Active' : 'Use'}</button>`
                  : '<span class="badge tint-primary shrink-0">Active</span>'}
            </div>
          `;
        }).join('')}
      </div>

      <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:10px;border-top:1px solid var(--border)">
        ${g.state === 'post'
          ? '<span class="muted" style="font-size:12px">Game Final · Historical Director Score</span>'
          : g.state !== 'upcoming' ? `
            <button data-xray-skip="${esc(g.id)}" type="button" class="btn btn-secondary">${vm.skippedIds.has(g.id) ? 'Restore Game' : 'Skip Until Final'}</button>
            <button data-xray-pin="${esc(g.id)}" type="button" class="btn btn-primary">Watch / Pin on Smart Sports</button>
          ` : '<span class="muted" style="font-size:12px">Auto-enters Smart Sports 10–15m before start</span>'}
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
          <div class="muted fw-600" style="font-size:12px;text-transform:uppercase">Smart Sports</div>
          <h1 class="hero-title">Connecting…</h1>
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
              ? `Next: <strong style="color:var(--fg)">${esc(nxt.name || nxt.shortName)}</strong> · ${esc(formatUpcomingStart(nxt.startTime))} · <strong style="color:var(--fg)">${esc(nxt.channelName || 'TBD')}</strong>`
              : 'No live games'}
          </p>
        </div>
        ${allSkipped
          ? '<div class="hero-actions"><button data-action="reset" type="button" class="btn btn-primary">Resume Auto-Director</button></div>'
          : ''}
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
          <span class="pill hero-pill-now ${isPregame ? 'pill-primary' : 'pill-error'}"><span class="dot ${isPregame ? 'dot-primary' : 'dot-error'} live-dot"></span>${isPregame ? 'PREGAME' : 'NOW PLAYING'}</span>
          ${sportBadge(g.sport)}
          ${g.sportTier === 'tier2' ? '<span class="pill pill-primary hero-pill-tier2">Tier 2</span>' : ''}
          ${g.isFavorite ? favBadge(g.favLabel) : ''}
          ${isPinned
            ? '<span class="pill pill-primary hero-pill-state">Pinned Manually</span>'
            : isJump
              ? '<span class="pill pill-warning hero-pill-state">Halftime Jump</span>'
              : `<span class="pill pill-muted hero-pill-director">Auto-Director #1 · ${g.total} pts</span>`}
          ${vm.hysteresisHeld ? '<span class="pill pill-muted hero-pill-director">Hysteresis Hold</span>' : ''}
        </div>

        <div class="hero-headline-row">
          <h1 class="hero-title">${formatHeadlineMatchup(g)}</h1>
          <span>${statusChip(g)}</span>
        </div>

        <p class="hero-sub hero-sub-live truncate">
          ${esc(g.note)} · <strong style="color:var(--fg)">${esc(stream.name)}</strong> (${esc(stream.quality)}) · <span class="text-success">1/1 IPTV Slot Shared (Apple TV + Web)</span>
        </p>
      </div>

      <div class="hero-actions">
        <button data-xray="${esc(g.id)}" type="button" class="btn btn-content">Score X-Ray</button>
        ${isPinned
          ? `<button data-action="unpin" type="button" class="btn btn-primary">${state.styleVariant === 'minimal' ? 'Auto' : 'Resume Auto'}</button>`
          : `<button data-pin="${esc(g.id)}" type="button" class="btn btn-content">${state.styleVariant === 'minimal' ? 'Pin' : 'Lock / Pin'}</button>`}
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
        <button data-pin="${esc(vm.pausedPrimary.id)}" type="button" class="btn btn-sm">Pin Back Now</button>
      </div>
    ` : ''}
  `;
}

function renderSourceBar(vm) {
  const g = vm.active;
  if (!g) return '';
  const stream = getActiveStream(g, state.selectedStreamByGame);
  const multiStream = g.streams.length > 1;
  return `
    <div class="source-bar ${multiStream ? 'source-bar-multi' : 'source-bar-single'}">
      <div class="source-chips">
        <span class="muted fw-600 source-bar-label">${multiStream ? `Stream Sources (${g.streams.length}):` : 'Stream Source:'}</span>
        ${multiStream
          ? g.streams.map((s) => {
              const isSel = s.id === stream.id;
              return `
                <button data-stream-game="${esc(g.id)}" data-stream-id="${esc(s.id)}" type="button" ${isSel ? 'disabled' : ''} aria-pressed="${isSel}" class="btn btn-sm ${isSel ? 'btn-primary' : ''}">
                  <span class="dot ${isSel ? 'dot-white' : 'dot-success'}"></span>
                  <span>${esc(s.name)}</span>
                  <span class="source-quality" style="opacity:0.78">${s.tier === 'raw' ? 'Raw PPV' : esc(s.quality)}</span>
                </button>
              `;
            }).join('')
          : `<span class="badge tint-primary"><span class="dot dot-primary"></span>${esc(stream.name)} · ${stream.tier === 'raw' ? 'Raw PPV' : esc(stream.quality)}</span>`}
      </div>
      <span class="muted source-bar-note">${esc(stream.note)}</span>
    </div>
  `;
}

function renderQuickFlipTicker(vm) {
  const picks = getQuickFlipGames(vm.games, {
    pinnedGameId: vm.pinnedGameId,
    skippedIds: vm.skippedIds
  }, 4);
  if (picks.length < 2) return '';
  const activeId = vm.active?.id || null;
  return `
    <div class="quick-flip-ticker" role="region" aria-label="Live quick-flip scoreboard">
      <div class="quick-flip-label">
        <span class="dot dot-success live-dot"></span>
        <span>Quick Flip</span>
      </div>
      <div class="quick-flip-cards">
        ${picks.map((g) => {
          const isOn = activeId === g.id;
          const matchup = g.home?.abbr
            ? `${g.away.abbr} ${g.state === 'in' ? g.away.score : ''} – ${g.home.abbr} ${g.state === 'in' ? g.home.score : ''}`.replace(/\s+/g, ' ').trim()
            : (g.shortName || g.name);
          return `
            <button
              type="button"
              ${isOn ? 'disabled aria-current="true"' : `data-pin="${esc(g.id)}"`}
              class="quick-flip-card ${isOn ? 'is-on' : ''} ${g.isCrunch ? 'is-crunch' : ''}"
              title="${isOn ? 'Currently on air' : `Flip Smart Sports to ${g.name}`}"
            >
              <div class="quick-flip-top">
                ${sportBadge(g.sport)}
                <span class="quick-flip-clock">${g.isCrunch ? '🔥 ' : ''}${esc(g.clock)}</span>
              </div>
              <div class="quick-flip-matchup truncate">${esc(matchup)}</div>
              <div class="quick-flip-meta">
                <span class="mono">${g.total} pts</span>
                <span class="${isOn ? 'text-success fw-600' : 'muted'}">${isOn ? 'On Air' : 'Flip →'}</span>
              </div>
            </button>
          `;
        }).join('')}
      </div>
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
            <p class="section-sub">Hysteresis +12 pts</p>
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
            <span>${active.htReturnMin > 0 ? `HT Return: ${active.htReturnMin}m · ` : ''}${esc(updatedLabel)}</span>
          </div>
        ` : `<div class="muted" style="font-size:12px">${vm.nextUpcoming ? `Waiting for ${esc(vm.nextUpcoming.shortName)} · ${esc(updatedLabel)}` : `Waiting for an eligible game · ${esc(updatedLabel)}`}</div>`}
      </section>

      <section class="card card-pad">
        <div class="section-head">
          <div>
            <h2 class="section-title">Previously on the Feed</h2>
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

function formatHourLabel(hour) {
  const h = ((Number(hour) % 24) + 24) % 24;
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

function formatClockTime(ms) {
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function renderScheduleLiveCard(vm, g, idx) {
  const active = vm.active;
  const isOn = Boolean(active && active.id === g.id);
  const isPinned = Boolean(vm.pinnedGameId && vm.pinnedGameId === g.id);
  const isExpanded = state.expandedRowId === g.id;
  const stream = getActiveStream(g, state.selectedStreamByGame);
  const multiStream = g.streams.length > 1;

  return `
    <div class="sched-live-card ${isOn ? 'is-live-now' : ''} ${g.isFavorite ? 'is-fav' : ''} ${g.isSkipped ? 'is-skipped' : ''}">
      <div data-expand="${esc(g.id)}" class="sched-live-row">
        <div class="sched-pick-main">
          <div class="sched-pick-badges">
            <span class="mono muted sched-live-rank">#${idx + 1}</span>
            ${isOn
              ? (g.state === 'pre'
                ? '<span class="pill pill-primary sched-status-pill"><span class="dot dot-primary live-dot"></span>Pregame · On Air</span>'
                : '<span class="pill pill-error sched-status-pill"><span class="dot dot-error live-dot"></span>On Air Now</span>')
              : g.isSkipped
                ? '<span class="badge pill-muted sched-status-pill">Skipped</span>'
                : '<span class="badge tint-error sched-status-pill">Live Now</span>'}
            ${isPinned ? '<span class="badge tint-primary sched-status-pill">Pinned</span>' : ''}
            ${sportBadge(g.sport)}
            <span class="mono sched-pts-pill">${g.total} pts</span>
            ${g.isFavorite ? `<span class="text-warning" title="${esc(g.favLabel)}">★</span>` : ''}
          </div>

          <div class="sched-pick-title">
            ${formatRowMatchup(g)}
          </div>

          <div class="sched-live-status-line">
            <span>${statusChip(g)}</span>
            ${g.state === 'in' ? `
              <div class="sched-live-progress">
                <div class="bar-track thin" style="flex:1"><div class="bar-fill" style="width:${g.gameProgress}%;background:var(--muted);opacity:0.65"></div></div>
                <span class="mono muted" style="font-size:11px">${g.gameProgress}%</span>
              </div>
            ` : ''}
          </div>

          <div class="sched-pick-meta muted">
            <span class="sched-feed-inline">
              <span class="dot ${stream.tier === 'raw' ? 'dot-warning' : 'dot-success'}"></span>
              <span class="truncate">${esc(stream.name)}</span>
              ${multiStream ? `<span>+${g.streams.length - 1} streams</span>` : ''}
            </span>
            ${g.note ? `<span>· ${esc(g.note)}</span>` : ''}
            ${g.redditComments >= 1500 ? `<span>· 🔥 ${(g.redditComments / 1000).toFixed(1)}k Reddit</span>` : ''}
          </div>
        </div>

        <div class="sched-pick-actions sched-live-actions">
          ${multiStream
            ? `<button data-expand="${esc(g.id)}" type="button" aria-expanded="${isExpanded}" class="btn btn-sm btn-content">${isExpanded ? 'Hide Streams' : `Streams (${g.streams.length})`}</button>`
            : ''}
          <button data-xray="${esc(g.id)}" type="button" class="btn btn-sm btn-secondary" title="Inspect Director score (${g.total} pts)">X-Ray</button>
          <button data-skip="${esc(g.id)}" type="button" class="btn btn-sm btn-danger-ghost">${g.isSkipped ? 'Undo Skip' : 'Skip'}</button>
          ${isPinned
            ? '<button data-action="unpin" type="button" class="btn btn-sm btn-secondary">Auto</button>'
            : ''}
          ${isOn
            ? '<span class="badge tint-success">On Air</span>'
            : `<button data-pin="${esc(g.id)}" type="button" class="btn btn-sm btn-primary">Watch</button>`}
        </div>
      </div>

      ${isExpanded ? `
        <div class="match-expand sched-live-expand">
          <div style="display:flex;flex-direction:column;gap:6px;min-width:0">
            <div class="muted fw-600">${multiStream ? `Stream Sources (${g.streams.length})` : 'Stream Source'}</div>
            <div class="source-chips">
              ${multiStream
                ? g.streams.map((s) => {
                    const isSel = s.id === stream.id;
                    return `
                      <button data-stream-game="${esc(g.id)}" data-stream-id="${esc(s.id)}" type="button" ${isSel ? 'disabled' : ''} aria-pressed="${isSel}" class="btn btn-sm ${isSel ? 'btn-primary' : ''}">
                        <span class="dot ${isSel ? 'dot-white' : 'dot-success'}"></span>
                        <span class="fw-600">${esc(s.name)}</span>
                        <span style="opacity:0.8">· ${esc(s.quality)} · ${s.tier === 'raw' ? 'Raw PPV' : 'Curated'}</span>
                      </button>
                    `;
                  }).join('')
                : `<span class="badge tint-primary"><span class="dot dot-primary"></span>${esc(stream.name)} · ${esc(stream.quality)} · ${stream.tier === 'raw' ? 'Raw PPV' : 'Curated'}</span>`}
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
            <button data-skip="${esc(g.id)}" type="button" class="btn btn-danger-ghost">${g.isSkipped ? 'Undo Skip' : 'Skip Until Final'}</button>
            ${!isOn ? `<button data-pin="${esc(g.id)}" type="button" class="btn btn-primary">Watch Here + Apple TV</button>` : ''}
          </div>
        </div>
      ` : ''}
    </div>
  `;
}

function renderScheduleView(vm, scheduleModel, scheduleDays, nowMs = Date.now()) {
  const active = vm.active;
  const hasFilters = state.sportFilter !== 'all' || state.streamFilter !== 'all' || Boolean(state.search.trim());
  const peak = scheduleModel.peakGame;

  return `
    <div class="schedule-shell">
      <div class="sched-day-bar" role="tablist" aria-label="Select schedule day">
        ${scheduleDays.map((d) => {
          const selected = d.key === scheduleModel.dayKey;
          return `
            <button data-sched-day="${esc(d.key)}" type="button" role="tab" aria-selected="${selected}" class="sched-day-btn ${selected ? 'active' : ''}">
              <span class="sched-day-main">${esc(d.shortLabel)}</span>
              <span class="sched-day-sub">${esc(d.dateLabel)}</span>
              <span class="sched-day-count">${d.count}</span>
            </button>
          `;
        }).join('')}
      </div>

      <div class="sched-summary">
        <div class="sched-summary-info">
          <strong class="sched-summary-date">${esc(scheduleModel.dayLabel)}</strong>
          <span class="muted">·</span>
          <span class="muted">${scheduleModel.totalGames} ${scheduleModel.totalGames === 1 ? 'game' : 'games'}</span>
          <span class="muted">·</span>
          <span class="muted">${scheduleModel.activeHours}h on air</span>
          ${peak ? `<span class="muted hide-sm">· Top pick: <strong style="color:var(--fg)">${esc(peak.shortName || peak.name)}</strong> <span class="mono">(${peak.total} pts)</span></span>` : ''}
          ${hasFilters ? '<button data-clear-filters="1" type="button" class="link-btn">Clear filters</button>' : ''}
        </div>
        ${scheduleModel.isToday && scheduleModel.currentHour >= 0
          ? '<button data-scroll-now="1" type="button" class="btn btn-sm btn-secondary shrink-0">Jump to Now</button>'
          : ''}
      </div>

      <div class="card schedule-timeline" role="region" aria-label="Full-day hourly schedule">
        <div class="sched-timeline-head">
          <span>Full-Day Hourly Timeline · Past &amp; Expected on Smart Sports (CH 990001)</span>
          <span class="muted hide-sm">Historical picks &amp; upcoming forecast by Director priority</span>
        </div>

        ${scheduleModel.hours.map((slot) => {
          const hourLabel = formatHourLabel(slot.hour);
          const nowAnchor = slot.isCurrentHour ? 'id="sched-hour-now"' : '';
          const liveGames = slot.isCurrentHour ? (slot.liveGames || []) : [];
          const hasContent = slot.segments.length > 0 || liveGames.length > 0;
          const stateClasses = [
            'sched-hour',
            hasContent ? 'has-games' : 'is-off-air',
            slot.isCurrentHour ? 'is-now' : '',
            slot.isPastHour ? 'is-past' : ''
          ].filter(Boolean).join(' ');

          if (!hasContent) {
            return `
              <div ${nowAnchor} class="${stateClasses}">
                <div class="sched-gutter">
                  <span class="sched-hour-label mono">${esc(hourLabel)}</span>
                  ${slot.isCurrentHour ? '<span class="sched-now-tag">NOW</span>' : ''}
                </div>
                <div class="sched-off-air-cell">
                  <span class="sched-off-air-label">${hasFilters
                    ? 'No matching games'
                    : slot.isPastHour
                      ? 'Off-Air · No games aired'
                      : 'Off-Air · No scheduled games'}</span>
                </div>
              </div>
            `;
          }

          const liveIds = new Set(liveGames.map((g) => g.id));
          const remainingCurrentSegments = slot.isCurrentHour && liveGames.length > 0
            ? slot.segments.filter((seg) => seg.game && !liveIds.has(seg.game.id))
            : slot.segments;
          const renderedSegments = remainingCurrentSegments.some((seg) => seg.game)
            ? remainingCurrentSegments
            : [];
          const hasEarlierCurrentSeg = renderedSegments.some((seg) => seg.game && seg.endMs <= nowMs);
          const hasSpanningOrFutureSeg = renderedSegments.some((seg) => seg.game && seg.endMs > nowMs);
          const currentSegLabel = hasEarlierCurrentSeg && hasSpanningOrFutureSeg
            ? 'Earlier & later this hour'
            : hasEarlierCurrentSeg
              ? 'Earlier this hour'
              : renderedSegments.some((seg) => seg.game && seg.startMs <= nowMs)
                ? 'Also scheduled this hour'
                : 'Later this hour';
          const gameSegCount = renderedSegments.filter((s) => s.game).length;
          const isExpanded = state.expandedScheduleHour === slot.slotIndex;
          const visibleBackups = isExpanded ? slot.backups : slot.backups.slice(0, 3);
          const hiddenBackupCount = Math.max(0, slot.backups.length - visibleBackups.length);

          return `
            <div ${nowAnchor} class="${stateClasses}">
              <div class="sched-gutter">
                <span class="sched-hour-label mono">${esc(hourLabel)}</span>
                ${slot.isCurrentHour ? '<span class="sched-now-tag">NOW</span>' : ''}
                ${liveGames.length > 0
                  ? `<span class="sched-overlap-count text-error fw-600">${liveGames.length} live</span>`
                  : slot.games.length > 1
                    ? `<span class="sched-overlap-count muted">${slot.games.length} games</span>`
                    : ''}
              </div>

              <div class="sched-hour-body">
                ${liveGames.length > 0 ? `
                  <div class="sched-live-group">
                    <div class="sched-live-group-head">
                      <span class="text-error fw-600" style="display:inline-flex;align-items:center;gap:6px">
                        <span class="dot dot-error live-dot"></span>
                        Live Now (${liveGames.length})
                      </span>
                      <span class="muted">Click any game to switch streams · Watch, Skip, or X-Ray</span>
                    </div>
                    <div class="sched-live-list">
                      ${liveGames.map((g, idx) => renderScheduleLiveCard(vm, g, idx)).join('')}
                    </div>
                  </div>
                ` : ''}

                ${renderedSegments.length > 0 ? `
                  ${slot.isCurrentHour && liveGames.length > 0
                    ? `<div class="sched-later-label muted">${esc(currentSegLabel)}</div>`
                    : ''}
                  <div class="sched-segments">
                    ${renderedSegments.map((seg) => {
                      if (!seg.game) {
                        return `
                          <div class="sched-gap-row">
                            <span class="mono muted">${esc(formatClockTime(seg.startMs))} – ${esc(formatClockTime(seg.endMs))}</span>
                            <span class="muted">Off-Air</span>
                          </div>
                        `;
                      }
                      const g = seg.game;
                      const stream = getActiveStream(g, state.selectedStreamByGame);
                      const isPastSeg = Boolean(seg.isPast || slot.isPastHour || g.state === 'post');
                      const isCurrentlyActive = Boolean(active && active.id === g.id);
                      const isLiveInSeg = Boolean(!isPastSeg && isCurrentlyActive && seg.startMs <= nowMs && nowMs < seg.endMs);
                      const isSubHour = gameSegCount > 1 || seg.startMs > slot.hourStartMs || seg.endMs < slot.hourEndMs;
                      const windowText = seg.gameStartMs && seg.gameEndMs
                        ? `${formatClockTime(seg.gameStartMs)} – ${formatClockTime(seg.gameEndMs)}`
                        : g.clock;
                      const segTimeText = `${formatClockTime(seg.startMs)} – ${formatClockTime(seg.endMs)}`;
                      const canWatch = !isPastSeg && (g.state === 'in' || g.state === 'pre');

                      return `
                        <div class="sched-pick ${isLiveInSeg ? 'is-live-now' : ''} ${isPastSeg ? 'is-past-pick' : ''} ${g.isFavorite ? 'is-fav' : ''}">
                          <div class="sched-pick-main">
                            <div class="sched-pick-badges">
                              ${isLiveInSeg
                                ? '<span class="pill pill-error sched-status-pill"><span class="dot dot-error live-dot"></span>On Air Now</span>'
                                : isPastSeg
                                  ? (!seg.isChannelPick
                                    ? `<span class="badge pill-muted sched-status-pill">${isSubHour ? `${esc(segTimeText)} · Alt` : 'Played (Alt)'}</span>`
                                    : `<span class="badge sched-past-pill sched-status-pill">${isSubHour ? `${esc(segTimeText)} · Would Have Played` : 'Would Have Played'}</span>`)
                                  : !seg.isChannelPick
                                    ? `<span class="badge pill-muted sched-status-pill">${isSubHour ? esc(segTimeText) : 'Scheduled (Alt)'}</span>`
                                    : isSubHour
                                      ? `<span class="badge tint-primary sched-status-pill">${esc(segTimeText)}</span>`
                                      : '<span class="badge tint-success sched-status-pill">Expected</span>'}
                              ${sportBadge(g.sport)}
                              <span class="mono sched-pts-pill">${g.total} pts</span>
                              ${g.state === 'post' ? `<span class="badge pill-muted sched-status-pill">${esc(g.clock || 'Final')}</span>` : ''}
                              ${g.isFavorite ? `<span class="text-warning" title="${esc(g.favLabel)}">★</span>` : ''}
                            </div>

                            <div class="sched-pick-title">
                              ${formatRowMatchup(g)}
                            </div>

                            <div class="sched-pick-meta muted">
                              <span class="mono">${esc(windowText)}</span>
                              <span>·</span>
                              <span class="sched-feed-inline">
                                <span class="dot ${stream.tier === 'raw' ? 'dot-warning' : 'dot-success'}"></span>
                                <span class="truncate">${esc(stream.name)}</span>
                                ${g.streams.length > 1 ? `<span>+${g.streams.length - 1}</span>` : ''}
                              </span>
                              ${g.note ? `<span class="hide-sm">· ${esc(g.note)}</span>` : ''}
                            </div>
                          </div>

                          <div class="sched-pick-actions">
                            <button data-xray="${esc(g.id)}" type="button" class="btn btn-sm btn-secondary" title="Inspect Director score (${g.total} pts)">X-Ray</button>
                            ${canWatch ? `<button data-skip="${esc(g.id)}" type="button" class="btn btn-sm btn-danger-ghost">${g.isSkipped ? 'Undo Skip' : 'Skip'}</button>` : ''}
                            ${isLiveInSeg
                              ? '<span class="badge tint-success">On Air</span>'
                              : canWatch && !isCurrentlyActive
                                ? `<button data-pin="${esc(g.id)}" type="button" class="btn btn-sm btn-primary">Watch</button>`
                                : ''}
                          </div>
                        </div>
                      `;
                    }).join('')}
                  </div>
                ` : ''}

                ${slot.backups.length > 0 ? `
                  <div class="sched-backups">
                    <span class="sched-backups-label muted">${slot.isPastHour ? 'Also played' : 'Also playing'} (${slot.backups.length}):</span>
                    <div class="sched-backup-chips">
                      ${visibleBackups.map((b) => `
                        <button data-xray="${esc(b.id)}" type="button" class="sched-backup-chip" title="Inspect ${esc(b.name)} (${b.total} pts)">
                          ${sportBadge(b.sport)}
                          <span class="truncate sched-backup-name">${esc(b.shortName || b.name)}</span>
                          <span class="mono muted">${b.total}p</span>
                        </button>
                      `).join('')}
                      ${hiddenBackupCount > 0
                        ? `<button data-sched-expand-hour="${slot.slotIndex}" type="button" class="btn btn-sm btn-secondary sched-more-btn">+${hiddenBackupCount} more</button>`
                        : isExpanded && slot.backups.length > 3
                          ? `<button data-sched-expand-hour="${slot.slotIndex}" type="button" class="btn btn-sm btn-secondary sched-more-btn">Show less</button>`
                          : ''}
                    </div>
                  </div>
                ` : ''}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function renderSportsurgeList(vm, universe) {
  const active = vm.active;
  const hasFiltered = vm.filteredGames.length > 0;
  if (!hasFiltered && state.showFiltered) {
    state.showFiltered = false;
  }

  const nowMs = Date.now();
  const isScheduleView = state.dayFilter === 'schedule';
  const baseFilterState = {
    ...state,
    pinnedGameId: vm.pinnedGameId,
    skippedIds: vm.skippedIds
  };
  const liveCount = filterUniverse(vm.games, { ...baseFilterState, dayFilter: 'live' }, nowMs).length;
  const todayCount = filterUniverse(vm.games, { ...baseFilterState, dayFilter: 'today' }, nowMs).length;
  const tomorrowCount = filterUniverse(vm.games, { ...baseFilterState, dayFilter: 'tomorrow' }, nowMs).length;
  const weekCount = filterUniverse(vm.games, { ...baseFilterState, dayFilter: 'week' }, nowMs).length;

  let scheduleDays = [];
  let scheduleModel = null;
  let sportCountGames = [];

  if (isScheduleView) {
    const activeIds = new Set(vm.games.map((g) => g.id));
    const schedulePool = [
      ...vm.games,
      ...(vm.completedGames || []).filter((g) => !activeIds.has(g.id))
    ];
    const hasUiFilter = state.sportFilter !== 'all' || state.streamFilter !== 'all' || Boolean(state.search.trim());
    const filteredForSchedule = filterUniverse(schedulePool, {
      ...baseFilterState,
      dayFilter: 'all'
    }, nowMs);
    const visibleGameIds = hasUiFilter ? filteredForSchedule.map((g) => g.id) : null;
    const unfilteredScheduleDays = getScheduleDays(schedulePool, nowMs);
    const activeDayKey = unfilteredScheduleDays.some((d) => d.key === state.scheduleDayKey)
      ? state.scheduleDayKey
      : (unfilteredScheduleDays[0]?.key || getLocalDayKey(nowMs));
    scheduleDays = getScheduleDays(hasUiFilter ? filteredForSchedule : schedulePool, nowMs);
    scheduleModel = buildHourlySchedule(schedulePool, {
      dayKey: activeDayKey,
      nowMs,
      activeGameId: vm.active?.id || null,
      pinnedGameId: vm.pinnedGameId || null,
      visibleGameIds
    });
    const dayBaseline = buildHourlySchedule(schedulePool, {
      dayKey: activeDayKey,
      nowMs,
      activeGameId: vm.active?.id || null,
      pinnedGameId: vm.pinnedGameId || null
    });
    const dayGameById = new Map();
    for (const slot of dayBaseline.hours) {
      for (const g of slot.games) {
        if (!dayGameById.has(g.id)) dayGameById.set(g.id, g);
      }
    }
    sportCountGames = Array.from(dayGameById.values());
  } else {
    sportCountGames = filterGamesByDay(vm.games, state.dayFilter, nowMs);
  }

  const countHintText = isScheduleView
    ? `${scheduleModel.totalGames} ${scheduleModel.totalGames === 1 ? 'game' : 'games'} · ${scheduleModel.activeHours}h on air`
    : `${universe.length} ${universe.length === 1 ? 'game' : 'games'}`;

  return `
    <section class="matchboard-section">
      <div class="matchboard-controls">
        <div class="matchboard-heading">
          <h2 class="section-title matchboard-title">${state.styleVariant === 'minimal' ? 'Games' : 'Live Universe Matchboard'}</h2>
          ${vm.tier2Active ? '<span class="badge tint-primary matchboard-tier2-badge">Tier 2 Active</span>' : ''}
          <span class="muted matchboard-hint" style="font-size:12px">${esc(countHintText)}</span>
        </div>

        <div class="filter-inputs">
          ${!isScheduleView ? `
            <select id="sort-select" aria-label="Sort matchups" class="input filter-select-advanced">
              <option value="priority" ${state.sortBy === 'priority' ? 'selected' : ''}>Sort: Director Priority</option>
              <option value="soonest" ${state.sortBy === 'soonest' ? 'selected' : ''}>Sort: Soonest First</option>
              <option value="my" ${state.sortBy === 'my' ? 'selected' : ''}>Sort: My Teams First</option>
              <option value="progress" ${state.sortBy === 'progress' ? 'selected' : ''}>Sort: Furthest Along</option>
            </select>
          ` : ''}
          <select id="stream-filter-select" aria-label="Filter stream tier" class="input filter-select-advanced">
            <option value="all" ${state.streamFilter === 'all' ? 'selected' : ''}>Sources: Curated + Raw PPV</option>
            <option value="curated" ${state.streamFilter === 'curated' ? 'selected' : ''}>Sources: Curated Only</option>
            <option value="raw" ${state.streamFilter === 'raw' ? 'selected' : ''}>Sources: Has Raw PPV</option>
          </select>
          <input id="universe-search" type="search" aria-label="Search matchups" value="${esc(state.search)}" placeholder="${state.styleVariant === 'minimal' ? 'Filter…' : 'Search team, sport, channel…'}" class="input input-search" />
        </div>
      </div>

      <div class="day-strip" role="tablist" aria-label="Filter by time window">
        ${[
          { id: 'schedule', label: 'Schedule', count: null },
          { id: 'live', label: 'Live Now', count: liveCount },
          { id: 'today', label: 'Today', count: todayCount },
          { id: 'tomorrow', label: 'Tomorrow', count: tomorrowCount },
          { id: 'week', label: 'Week', count: weekCount }
        ].map((d) => {
          const selected = state.dayFilter === d.id;
          return `
            <button data-day="${esc(d.id)}" type="button" role="tab" aria-selected="${selected}" class="day-tab ${selected ? 'active' : ''}">
              <span>${esc(d.label)}</span>
              ${d.count !== null ? `<span class="day-tab-count">${d.count}</span>` : ''}
            </button>
          `;
        }).join('')}
      </div>

      <div class="sport-strip" role="group" aria-label="Filter by sport">
        ${SPORTS.filter((s) => {
          if (s.id === 'all') return false;
          if (s.tier !== 'tier2') return true;
          return countGamesBySport(sportCountGames, s.id) > 0 || state.sportFilter === s.id;
        }).map((s) => {
          const count = countGamesBySport(sportCountGames, s.id);
          const selected = state.sportFilter === s.id;
          return `
            <button data-sport="${esc(s.id)}" data-count="${count}" type="button" aria-pressed="${selected}" class="sport-tab ${selected ? 'active' : ''}" title="${selected ? `Clear ${s.name} filter` : `Filter by ${s.name}`}">
              <span>${esc(s.name)}</span>
              <span class="sport-count">${count}</span>
              ${selected ? '<span class="sport-clear" aria-hidden="true">×</span>' : ''}
            </button>
          `;
        }).join('')}
      </div>

      ${isScheduleView
        ? renderScheduleView(vm, scheduleModel, scheduleDays, nowMs)
        : `
          <div class="card match-table">
            <div class="match-head">
              <div>Rank</div>
              <div>Matchup &amp; Context</div>
              <div>Status / Progress</div>
              <div>Best Feed</div>
              <div style="text-align:right">Action</div>
            </div>

            ${universe.length === 0
              ? `
                <div class="match-empty">
                  <div class="muted">${state.dayFilter === 'live'
                    ? (state.sportFilter !== 'all' || state.search.trim()
                      ? 'No currently playing games match your filters.'
                      : 'No games currently playing live right now.')
                    : (vm.games.length === 0 ? 'No games scheduled' : 'No matching games')}</div>
                  ${state.dayFilter === 'live' ? `
                    <div class="match-empty-actions">
                      <button data-day="today" type="button" class="btn btn-sm btn-secondary">View Today (${todayCount})</button>
                      <button data-day="schedule" type="button" class="btn btn-sm btn-primary">Open Hourly Schedule</button>
                    </div>
                  ` : ''}
                </div>
              `
              : (() => {
                  const showDayHeaders = state.sortBy === 'soonest';
                  let lastDayHeading = '';
                  return universe.map((g, idx) => {
                  const isExpanded = state.expandedRowId === g.id;
                  const isOn = active && active.id === g.id;
                  const stream = getActiveStream(g, state.selectedStreamByGame);
                  const multiStream = g.streams.length > 1;
                  let dayHeaderHtml = '';
                  if (showDayHeaders && g.startTime) {
                    const heading = formatDayGroupHeader(g.startTime);
                    if (heading !== lastDayHeading) {
                      lastDayHeading = heading;
                      dayHeaderHtml = `<div class="match-day-divider" role="heading" aria-level="3">${esc(heading)}</div>`;
                    }
                  }

                  return `
                    ${dayHeaderHtml}
                    <div class="match-row-wrap ${isOn ? 'is-on' : ''} ${g.isSkipped ? 'is-skipped' : ''} ${g.state === 'upcoming' ? 'is-upcoming' : ''}">
                      <div data-expand="${esc(g.id)}" class="match-row">
                        <div class="row-between match-col-rank">
                          <div class="match-rank-group">
                            <span class="mono muted match-rank-num">#${idx + 1}</span>
                            ${sportBadge(g.sport)}
                            <span class="mono muted match-pts" title="Director priority score">${g.total} pts</span>
                          </div>
                          <span class="hide-lg">${statusChip(g)}</span>
                        </div>

                        <div class="min-w-0 match-col-matchup">
                          <div class="fw-600 match-teams" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                            ${formatRowMatchup(g)}
                            ${g.isFavorite ? `<span class="text-warning match-fav-star" title="${esc(g.favLabel)}">★</span>` : ''}
                          </div>
                          <div class="muted truncate match-note" style="font-size:12px;margin-top:2px">
                            ${esc(g.note)}${g.redditComments >= 1500 ? ` · 🔥 ${(g.redditComments / 1000).toFixed(1)}k Reddit` : ''}
                          </div>
                        </div>

                        <div class="show-lg match-col-status" style="flex-direction:column;gap:5px">
                          <div>${statusChip(g)}</div>
                          ${g.state === 'in' ? `
                            <div class="match-progress">
                              <div class="bar-track thin" style="flex:1"><div class="bar-fill" style="width:${g.gameProgress}%;background:var(--muted);opacity:0.65"></div></div>
                              <span class="mono muted" style="font-size:12px">${g.gameProgress}%</span>
                            </div>
                          ` : ''}
                        </div>

                        <div class="match-col-feed">
                          <span class="dot ${stream.tier === 'raw' ? 'dot-warning' : 'dot-success'}"></span>
                          <span class="truncate" title="${esc(stream.name)}">${esc(stream.name)}</span>
                          ${g.streams.length > 1 ? `<span class="muted shrink-0">+${g.streams.length - 1}</span>` : ''}
                        </div>

                        <div class="match-col-action" style="display:flex;align-items:center;justify-content:flex-end;gap:6px">
                          <button data-xray="${esc(g.id)}" type="button" class="btn btn-sm btn-secondary" title="Inspect Director score (${g.total} pts)">X-Ray</button>
                          ${isOn
                            ? `<span class="badge tint-success">${state.styleVariant === 'minimal' ? 'Playing' : 'On Air'}</span>`
                            : g.state === 'upcoming'
                              ? '<span class="badge pill-muted match-scheduled-badge">Scheduled</span>'
                              : `<button data-pin="${esc(g.id)}" type="button" class="btn btn-sm btn-primary">Watch</button>`}
                        </div>
                      </div>

                      ${isExpanded ? `
                        <div class="match-expand">
                          <div style="display:flex;flex-direction:column;gap:6px;min-width:0">
                            <div class="muted fw-600">${multiStream ? `Streams (${g.streams.length})` : 'Stream'}</div>
                            <div class="source-chips">
                              ${multiStream
                                ? g.streams.map((s) => {
                                    const isSel = s.id === stream.id;
                                    return `
                                      <button data-stream-game="${esc(g.id)}" data-stream-id="${esc(s.id)}" type="button" ${isSel ? 'disabled' : ''} aria-pressed="${isSel}" class="btn btn-sm ${isSel ? 'btn-primary' : ''}">
                                        <span class="dot ${isSel ? 'dot-white' : 'dot-success'}"></span>
                                        <span class="fw-600">${esc(s.name)}</span>
                                        <span style="opacity:0.8">· ${esc(s.quality)} · ${s.tier === 'raw' ? 'Raw PPV' : 'Curated'}</span>
                                      </button>
                                    `;
                                  }).join('')
                                : `<span class="badge tint-primary"><span class="dot dot-primary"></span>${esc(stream.name)} · ${esc(stream.quality)} · ${stream.tier === 'raw' ? 'Raw PPV' : 'Curated'}</span>`}
                            </div>
                          </div>
                          ${g.state !== 'upcoming' ? `
                            <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
                              <button data-skip="${esc(g.id)}" type="button" class="btn btn-danger-ghost">${g.isSkipped ? 'Undo Skip' : 'Skip Until Final'}</button>
                              ${!isOn ? `<button data-pin="${esc(g.id)}" type="button" class="btn btn-primary">Watch Here + Apple TV</button>` : ''}
                            </div>
                          ` : '<span class="muted">Auto-enters Smart Sports 10–15m before start</span>'}
                        </div>
                      ` : ''}
                    </div>
                  `;
                }).join('');
                })()}
          </div>
        `}

      <div class="filtered-footer">
        ${hasFiltered
          ? `<button id="toggle-filtered" type="button" class="link-btn">${state.showFiltered ? 'Hide' : 'Show'} ${vm.filteredGames.length} filtered</button>`
          : '<span>0 filtered</span>'}
        <span>sports-director live · ${vm.channelsKnown.toLocaleString()} curated channels + ${vm.rawStreamsKnown.toLocaleString()} raw PPV streams indexed</span>
      </div>

      ${hasFiltered && state.showFiltered ? `
        <div class="card card-pad filtered-list-card">
          ${vm.filteredGames.map((f) => `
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

function applyStyle(style, { persist = true, syncUrl = false, track = false } = {}) {
  const next = style === 'minimal' ? 'minimal' : 'default';
  state.styleVariant = next;
  if (next === 'minimal') {
    state.streamFilter = 'all';
    state.dayFilter = 'all';
    state.sortBy = 'priority';
    state.expandedRowId = null;
  } else if (state.dayFilter === 'all') {
    state.dayFilter = 'schedule';
  }
  document.documentElement.setAttribute('data-style', next);
  const btn = document.getElementById('btn-style');
  if (btn) {
    btn.textContent = next === 'minimal' ? 'Full' : 'Minimal';
    btn.setAttribute('aria-pressed', String(next === 'minimal'));
    btn.title = next === 'minimal'
      ? 'Switch back to full director dashboard'
      : 'Switch to minimalist essentials-only view';
  }
  if (persist) {
    try { localStorage.setItem(STYLE_STORAGE_KEY, next); } catch (_) {}
  }
  if (syncUrl && typeof window !== 'undefined' && window.history?.replaceState) {
    const nextUrl = buildStyleUrl(window.location.href, next);
    if (nextUrl) {
      try { window.history.replaceState(null, '', nextUrl); } catch (_) {}
    }
  }
  if (track) {
    trackEvent('style_variant_change', { style: next });
  }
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
        <div id="quick-flip-slot"></div>
      </div>
      <aside id="rail-slot" class="min-w-0"></aside>
    </div>
    <div id="matchboard-slot"></div>
  `;
  livePlayer = mountLivePlayer(document.getElementById('live-player-slot'));
  layoutReady = true;
}

function render() {
  ensureLayout();
  const vm = getViewModel();
  if (
    !vm.tier2Active
    && isTier2Sport(state.sportFilter)
    && countGamesBySport(vm.games, state.sportFilter) === 0
    && countGamesBySport(vm.completedGames || [], state.sportFilter) === 0
  ) {
    state.sportFilter = 'all';
  }
  const filterState = {
    ...state,
    pinnedGameId: vm.pinnedGameId,
    skippedIds: vm.skippedIds
  };
  const universe = state.dayFilter === 'schedule' ? [] : filterUniverse(vm.games, filterState);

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

  const resetBtn = document.getElementById('btn-reset-auto');
  if (resetBtn) {
    const hasOverrides = vm.available && (Boolean(vm.pinnedGameId) || vm.skippedIds.size > 0 || state.hasStreamOverride);
    resetBtn.hidden = !hasOverrides;
  }

  const wideBtn = document.getElementById('btn-theater-wide');
  if (wideBtn) wideBtn.textContent = state.theaterWide ? 'Split Rail View' : 'Theater Wide';

  const appRoot = document.getElementById('app-root');
  if (appRoot) appRoot.dataset.status = vm.status || 'loading';

  const grid = document.getElementById('theater-grid');
  if (grid) grid.className = `theater-grid ${state.theaterWide ? 'wide' : ''}`;
  document.getElementById('hero-header-slot').innerHTML = renderHeroHeader(vm);
  document.getElementById('source-bar-slot').innerHTML = renderSourceBar(vm);
  document.getElementById('quick-flip-slot').innerHTML = renderQuickFlipTicker(vm);
  document.getElementById('rail-slot').innerHTML = renderBrainAndHistory(vm);
  document.getElementById('matchboard-slot').innerHTML = renderSportsurgeList(vm, universe);

  const dlg = document.getElementById('xray-dialog');
  if (dlg?.open && openXrayGameId) {
    openXray(openXrayGameId);
  }
}

document.addEventListener('click', (e) => {
  const target = e.target;
  if (target.id === 'btn-refresh-slate') { refreshLiveSlate(); return; }
  if (target.id === 'btn-reset-auto') { resetToAuto(); return; }
  if (target.id === 'btn-theater-wide') { state.theaterWide = !state.theaterWide; render(); return; }
  if (target.id === 'toggle-filtered') { state.showFiltered = !state.showFiltered; render(); return; }
  if (target.id === 'close-xray') { openXrayGameId = null; document.getElementById('xray-dialog').close(); return; }
  if (target.id === 'btn-style') {
    const next = state.styleVariant === 'minimal' ? 'default' : 'minimal';
    applyStyle(next, { persist: true, syncUrl: true, track: true });
    render();
    return;
  }
  if (target.id === 'btn-theme') {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    return;
  }

  const dayBtn = target.closest('[data-day]');
  if (dayBtn) {
    state.dayFilter = dayBtn.dataset.day;
    state.expandedScheduleHour = null;
    if (state.dayFilter === 'schedule' && !state.scheduleDayKey) {
      state.scheduleDayKey = getLocalDayKey(Date.now());
    }
    render();
    const sel = document.querySelector(`[data-day="${CSS.escape ? CSS.escape(state.dayFilter) : state.dayFilter}"]`);
    sel?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    return;
  }

  const schedDayBtn = target.closest('[data-sched-day]');
  if (schedDayBtn) {
    state.scheduleDayKey = schedDayBtn.dataset.schedDay;
    state.expandedScheduleHour = null;
    render();
    const sel = document.querySelector(`[data-sched-day="${CSS.escape ? CSS.escape(state.scheduleDayKey) : state.scheduleDayKey}"]`);
    sel?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    return;
  }

  const schedExpandBtn = target.closest('[data-sched-expand-hour]');
  if (schedExpandBtn) {
    const hr = Number(schedExpandBtn.dataset.schedExpandHour);
    state.expandedScheduleHour = state.expandedScheduleHour === hr ? null : hr;
    render();
    return;
  }

  const scrollNowBtn = target.closest('[data-scroll-now]');
  if (scrollNowBtn) {
    const el = document.getElementById('sched-hour-now');
    el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    return;
  }

  const clearFiltersBtn = target.closest('[data-clear-filters]');
  if (clearFiltersBtn) {
    state.sportFilter = 'all';
    state.streamFilter = 'all';
    state.search = '';
    render();
    return;
  }

  const sportBtn = target.closest('[data-sport]');
  if (sportBtn) {
    const nextSport = sportBtn.dataset.sport;
    state.sportFilter = state.sportFilter === nextSport ? 'all' : nextSport;
    render();
    if (state.sportFilter !== 'all') {
      const sel = document.querySelector(`[data-sport="${CSS.escape ? CSS.escape(state.sportFilter) : state.sportFilter}"]`);
      sel?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    return;
  }

  const streamBtn = target.closest('[data-stream-game]');
  if (streamBtn) {
    e.stopPropagation();
    if (!streamBtn.disabled) {
      selectStream(streamBtn.dataset.streamGame, streamBtn.dataset.streamId);
    }
    return;
  }

  const xrayBtn = target.closest('[data-xray]');
  if (xrayBtn) { e.stopPropagation(); openXray(xrayBtn.dataset.xray); return; }

  const xraySel = target.closest('[data-xray-select]');
  if (xraySel) {
    if (!xraySel.disabled) {
      const [gid, sid] = xraySel.dataset.xraySelect.split('|');
      selectStream(gid, sid);
    }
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
    if (state.styleVariant === 'minimal') {
      const vm = getViewModel();
      const g = vm.games.find((x) => x.id === id);
      if (g && g.state !== 'upcoming' && vm.active?.id !== id) {
        pinGame(id);
      }
      return;
    }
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

const xrayDialog = document.getElementById('xray-dialog');
xrayDialog.addEventListener('click', (e) => {
  if (e.target === e.currentTarget) {
    openXrayGameId = null;
    e.currentTarget.close();
  }
});
xrayDialog.addEventListener('close', () => {
  openXrayGameId = null;
});

let initialTheme = 'dark';
let savedStyle = '';
try {
  const saved = localStorage.getItem('smart-sports-theme');
  if (saved === 'light' || saved === 'dark') initialTheme = saved;
  savedStyle = localStorage.getItem(STYLE_STORAGE_KEY) || '';
} catch (_) {}
const initialStyle = resolveInitialStyle({
  search: typeof window !== 'undefined' ? window.location.search : '',
  saved: savedStyle
});
initTelemetry();
applyTheme(initialTheme);
applyStyle(initialStyle, { persist: false, syncUrl: false, track: false });
render();

liveClient = createLiveSportsClient({
  fetchImpl: tracedFetch,
  onState: (raw) => {
    state.rawLiveState = raw;
    state.liveModel = normalizeDirectorState(raw);
    const syncedStreams = {};
    for (const g of state.liveModel.games) {
      if (g.selectedStreamId) syncedStreams[g.id] = g.selectedStreamId;
    }
    state.selectedStreamByGame = syncedStreams;
    livePlayer?.syncSportsState(raw);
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

// Keep halftime return countdowns (1s) and relative timestamps (30s) fresh
let tickCount = 0;
setInterval(() => {
  if (!state.rawLiveState) return;
  tickCount += 1;
  const hasBreakCountdown = Boolean(state.liveModel?.pausedPrimary?.resumeAt) || Boolean(state.liveModel?.games?.some((g) => g.inBreak && g.resumeAt));
  if (hasBreakCountdown || tickCount % 30 === 0) {
    state.liveModel = normalizeDirectorState(state.rawLiveState);
    render();
  }
}, 1000);

window.addEventListener('pagehide', () => liveClient?.stop());
