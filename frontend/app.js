import { SPORTS, MOCK_GAMES, MOCK_FILTERED_GAMES, INITIAL_FEED_HISTORY } from './mock-data.js';
import { calcTotal, getActiveStream, getRankedLiveGames, evaluateDirector, filterUniverse, countLiveBySport } from './director.js';

const state = {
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
  muted: false,
  playing: true,
  activeSinceMin: 18,
  feedHistory: INITIAL_FEED_HISTORY.map((item) => ({ ...item }))
};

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
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

function pushPreviousToHistory(prevGame, tag, tagType, reason) {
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

function pinGame(gameId) {
  const game = MOCK_GAMES.find((g) => g.id === gameId);
  if (!game) return;
  if (game.state === 'upcoming') {
    showToast(`Auto-tune armed: will switch to ${game.away.abbr} @ ${game.home.abbr} when pregame opens`);
    return;
  }
  const prev = evaluateDirector(MOCK_GAMES, state).active;
  state.skippedIds.delete(gameId);
  state.pinnedGameId = gameId;
  const nextStream = getActiveStream(game, state.selectedStreamByGame);
  if (prev && prev.id !== gameId) {
    pushPreviousToHistory(prev, 'Manual Pin', 'primary', `Switched to ${game.away.abbr} @ ${game.home.abbr} via ${nextStream.name}`);
  }
  showToast(`Tuned Smart Sports → ${game.away.abbr} @ ${game.home.abbr} (${nextStream.name})`);
  render();
}

function toggleSkip(gameId) {
  const game = MOCK_GAMES.find((g) => g.id === gameId);
  if (!game) return;
  const prev = evaluateDirector(MOCK_GAMES, state).active;
  if (state.skippedIds.has(gameId)) {
    state.skippedIds.delete(gameId);
    showToast(`Restored ${game.away.abbr} @ ${game.home.abbr} to Auto-Director`);
  } else {
    state.skippedIds.add(gameId);
    if (state.pinnedGameId === gameId) state.pinnedGameId = null;
    if (prev && prev.id === gameId) {
      pushPreviousToHistory(prev, 'Skipped', 'error', `Excluded ${game.away.abbr} @ ${game.home.abbr} until final; Auto-Director advanced`);
    }
    showToast(`Skipped ${game.away.abbr} @ ${game.home.abbr} — advancing to next game`);
  }
  render();
}

function selectStream(gameId, streamId) {
  state.selectedStreamByGame[gameId] = streamId;
  const game = MOCK_GAMES.find((g) => g.id === gameId);
  const stream = game?.streams.find((s) => s.id === streamId);
  if (game && stream) showToast(`Source switched → ${stream.name} (${stream.quality})`);
  render();
}

function resetToAuto() {
  const prev = evaluateDirector(MOCK_GAMES, state).active;
  const wasOverridden = Boolean(state.pinnedGameId || state.skippedIds.size || state.simHalftimeOnTop);
  state.pinnedGameId = null;
  state.skippedIds.clear();
  state.simHalftimeOnTop = false;
  const next = evaluateDirector(MOCK_GAMES, state).active;
  if (wasOverridden && prev && next && prev.id !== next.id) {
    pushPreviousToHistory(prev, 'Resumed Auto', 'success', `Returned control to Auto-Director → ${next.away.abbr} @ ${next.home.abbr}`);
  }
  showToast('Auto-Director active');
  render();
}

function toggleSimHalftime() {
  const prev = evaluateDirector(MOCK_GAMES, state).active;
  state.simHalftimeOnTop = !state.simHalftimeOnTop;
  const next = evaluateDirector(MOCK_GAMES, state).active;
  if (state.simHalftimeOnTop && prev && next && prev.id !== next.id) {
    pushPreviousToHistory(prev, 'Halftime Jump', 'warning', `DEN @ KC hit halftime → jumped to ${next.away.abbr} @ ${next.home.abbr} (11m return timer)`);
    showToast('Halftime Jump triggered on DEN @ KC — jumped to #2 with 11m return timer');
  } else {
    if (prev && next && prev.id !== next.id) {
      pushPreviousToHistory(prev, 'Timer Return', 'success', 'NFL 11m return timer expired → returned to #1 DEN @ KC');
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
  if (game.inBreak) return `<span class="badge tint-warning">⏸ ${esc(game.clock)} · ${esc(game.breakLeft || '11:00')}</span>`;
  return `<span class="text-error fw-600" style="display:inline-flex;align-items:center;gap:6px;font-size:12px"><span class="dot dot-error live-dot"></span>${esc(game.clock)}</span>`;
}

function historyTagClass(type) {
  if (type === 'warning') return 'tint-warning';
  if (type === 'primary') return 'tint-primary';
  if (type === 'success') return 'tint-success';
  if (type === 'error') return 'tint-error';
  return 'pill-muted';
}

function openXray(gameId) {
  const ranked = getRankedLiveGames(MOCK_GAMES, state);
  const g = ranked.find((x) => x.id === gameId) || MOCK_GAMES.find((x) => x.id === gameId);
  if (!g) return;
  const total = calcTotal(g);
  const b = g.breakdown;
  const rows = [
    { label: `Sport Base (${g.sport.toUpperCase()})`, val: b.base, color: 'var(--chart-1)' },
    { label: `Favorite Team (${g.favLabel || 'None'})`, val: b.fav, color: 'var(--warning)' },
    { label: 'Conference Nudge (AFC West / Big Ten)', val: b.conf, color: 'var(--chart-5)' },
    { label: `Stakes (${g.stakes})`, val: b.stakes, color: 'var(--chart-3)' },
    { label: `Matchup Quality (${g.tier})`, val: b.quality, color: 'var(--chart-2)' },
    { label: 'Crunch Time Leverage', val: b.crunch, color: 'var(--error)' },
    { label: `Broadcast + Reddit Buzz (${g.redditComments.toLocaleString()} comments)`, val: b.buzz, color: 'var(--primary)' },
    { label: g.isFavorite ? 'Blowout Penalty (Waived for My Team)' : 'Blowout / Pregame Adjustment', val: b.blowout + b.pregame, color: 'var(--muted)' }
  ];
  const stream = getActiveStream(g, state.selectedStreamByGame);
  const dlg = document.getElementById('xray-dialog');
  document.getElementById('xray-content').innerHTML = `
    <div class="xray-head">
      <div style="display:flex;align-items:center;gap:8px;min-width:0">
        ${sportBadge(g.sport)}
        <h2 class="section-title truncate">${esc(g.away.abbr)} @ ${esc(g.home.abbr)} — Score X-Ray</h2>
      </div>
      <button id="close-xray" type="button" class="btn btn-sm">Close</button>
    </div>
    <div class="xray-body">
      <div class="row-between" style="padding:12px;border-radius:10px;background:var(--content);border:1px solid var(--card-border)">
        <div class="min-w-0">
          <div class="muted truncate" style="font-size:12px">${esc(g.note)}</div>
          <div class="fw-700" style="margin-top:2px">${esc(g.away.name)} ${g.away.score} — ${g.home.score} ${esc(g.home.name)}</div>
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
        <div class="muted fw-600" style="font-size:12px;text-transform:uppercase;letter-spacing:0.04em">Verified Streams (Curated Tier 1 + Raw PPV Tier 2)</div>
        ${g.streams.map((s) => `
          <div class="row-between" style="padding:10px;border-radius:8px;background:var(--content);border:1px solid ${s.id === stream.id ? 'var(--primary)' : 'var(--card-border)'};font-size:12px">
            <div class="min-w-0">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap" class="fw-600">
                <span class="dot dot-success"></span>
                <span>${esc(s.name)}</span>
                <span class="badge ${s.tier === 'raw' ? 'sport-cbb' : 'tint-success'}">${s.tier === 'raw' ? 'Raw PPV' : 'Curated'}</span>
                <span class="muted">${esc(s.quality)} · ${esc(s.bitrate)}</span>
              </div>
              <div class="muted" style="margin-top:2px">${esc(s.note)}</div>
            </div>
            <button data-xray-select="${esc(g.id)}|${esc(s.id)}" type="button" class="btn btn-sm shrink-0 ${s.id === stream.id ? 'btn-primary' : ''}">
              ${s.id === stream.id ? 'Active' : 'Use'}
            </button>
          </div>
        `).join('')}
      </div>

      <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:10px;border-top:1px solid var(--border)">
        <button data-xray-skip="${esc(g.id)}" type="button" class="btn btn-secondary">${state.skippedIds.has(g.id) ? 'Restore Game' : 'Skip Until Final'}</button>
        <button data-xray-pin="${esc(g.id)}" type="button" class="btn btn-primary">Watch / Pin on Smart Sports</button>
      </div>
    </div>
  `;
  dlg.showModal();
}

function renderHeroTheaterCard(decision) {
  const g = decision.active;
  if (!g) {
    return `
      <section class="card hero-header">
        <div class="hero-meta">
          <div class="muted fw-600" style="font-size:12px;text-transform:uppercase">Now Playing on Smart Sports</div>
          <h1 class="hero-title">Off-Air — All Live Games Skipped</h1>
          <p class="hero-sub">Stream idle (0% VA-API CPU)</p>
        </div>
        <button data-action="reset" type="button" class="btn btn-primary">Resume Auto-Director</button>
      </section>
    `;
  }
  const stream = getActiveStream(g, state.selectedStreamByGame);
  const isJump = decision.status === 'halftime_jump';
  const isPinned = decision.status === 'pinned';

  return `
    <section class="card">
      <div class="hero-header">
        <div class="hero-meta">
          <div class="hero-badges">
            <span class="pill pill-error"><span class="dot dot-error live-dot"></span>NOW PLAYING</span>
            ${sportBadge(g.sport)}
            ${g.isFavorite ? favBadge(g.favLabel) : ''}
            ${isPinned
              ? '<span class="pill pill-primary">Pinned Manually</span>'
              : isJump
                ? '<span class="pill pill-warning">Halftime Jump</span>'
                : `<span class="pill pill-muted">Auto-Director #1 · ${g.total} pts</span>`}
          </div>

          <div class="hero-headline-row">
            <h1 class="hero-title">
              ${g.away.rank ? `#${g.away.rank} ` : ''}${esc(g.away.name)}
              <span class="mono text-primary" style="margin-inline:5px">${g.state === 'pre' ? 'at' : `${g.away.score} — ${g.home.score}`}</span>
              ${g.home.rank ? `#${g.home.rank} ` : ''}${esc(g.home.name)}
            </h1>
            <span>${statusChip(g)}</span>
          </div>

          <p class="hero-sub truncate">
            ${esc(g.note)} · <strong style="color:var(--fg)">${esc(stream.name)}</strong> (${esc(stream.quality)} · ${esc(stream.bitrate)}) · <span class="text-success">1/1 IPTV Slot Shared (Apple TV + Web)</span>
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

      ${isJump && decision.pausedPrimary ? `
        <div class="halftime-ribbon tint-warning">
          <div>
            <strong class="text-warning">⏸ HALFTIME JUMP:</strong>
            Paused #1 <strong>${esc(decision.pausedPrimary.away.abbr)} @ ${esc(decision.pausedPrimary.home.abbr)}</strong>
            · Auto-returning in <strong class="mono">${esc(decision.pausedPrimary.breakLeft || '10:54')}</strong>
          </div>
          <button id="btn-end-ht-inline" type="button" class="btn btn-sm">Return Now</button>
        </div>
      ` : ''}

      <div class="video-canvas">
        <svg class="video-field-svg" viewBox="0 0 800 450" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect x="40" y="35" width="720" height="380" rx="14" fill="none" stroke="currentColor" stroke-width="2" />
          <line x1="400" y1="35" x2="400" y2="415" stroke="currentColor" stroke-width="2" />
          <circle cx="400" cy="225" r="56" fill="none" stroke="currentColor" stroke-width="2" />
          <rect x="40" y="135" width="90" height="180" fill="none" stroke="currentColor" stroke-width="2" />
          <rect x="670" y="135" width="90" height="180" fill="none" stroke="currentColor" stroke-width="2" />
        </svg>

        <div class="video-top-row">
          <span class="hud-chip mono">VA-API HD 530 · Seamless Hub</span>
        </div>

        <div class="video-center">
          <button id="btn-play-toggle-center" type="button" class="play-circle" aria-label="${state.playing ? 'Pause stream' : 'Resume live stream'}">
            ${state.playing ? '⏸' : '▶'}
          </button>
          <span class="hud-chip">${state.playing ? 'Mock Live Video Feed · Click to Pause' : 'Stream Paused · Live DVR Buffer Active'}</span>
        </div>

        <div class="video-transport">
          <div class="bar-track thin"><div class="bar-fill" style="width:${Math.max(8, g.gameProgress)}%;background:var(--primary)"></div></div>
          <div class="transport-row">
            <div style="display:flex;align-items:center;gap:8px">
              <button id="btn-play-toggle" type="button" class="btn btn-sm">${state.playing ? '⏸ Pause' : '▶ Live'}</button>
              <button id="btn-mute-toggle" type="button" class="btn btn-sm">${state.muted ? '🔇 Unmute' : '🔊 Mute'}</button>
              <span class="muted hide-sm">Latency -2.4s · ${g.gameProgress}% elapsed</span>
            </div>
            <span class="muted">📺 Synced: Living Room Apple TV</span>
          </div>
        </div>
      </div>

      <div class="source-bar">
        <div class="source-chips">
          <span class="muted fw-600">Stream Sources:</span>
          ${g.streams.map((s) => {
            const isSel = s.id === stream.id;
            return `
              <button data-stream-game="${esc(g.id)}" data-stream-id="${esc(s.id)}" type="button" class="btn btn-sm ${isSel ? 'btn-primary' : ''}">
                <span class="dot ${isSel ? 'dot-white' : 'dot-success'}"></span>
                <span>${esc(s.name)}</span>
                <span style="opacity:0.78">${s.tier === 'raw' ? 'Raw PPV' : esc(s.quality)}</span>
              </button>
            `;
          }).join('')}
        </div>
        <span class="muted">${esc(stream.note)}</span>
      </div>
    </section>
  `;
}

function renderBrainAndHistory(decision) {
  const active = decision.active;
  const runnerUp = decision.runnerUp;
  const b = active ? active.breakdown : null;
  const total = active ? active.total : 1;

  const segments = active ? [
    { label: 'Fav Team', val: b.fav, color: 'var(--warning)' },
    { label: 'Sport', val: b.base, color: 'var(--chart-1)' },
    { label: 'Quality', val: b.quality, color: 'var(--chart-2)' },
    { label: 'Stakes', val: b.stakes, color: 'var(--chart-3)' },
    { label: 'Crunch', val: b.crunch, color: 'var(--error)' },
    { label: 'Buzz/Conf', val: b.buzz + b.conf, color: 'var(--primary)' }
  ].filter((s) => s.val > 0) : [];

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
                <div class="fw-600 truncate" style="margin-top:2px">${esc(runnerUp.away.abbr)} ${runnerUp.away.score}-${runnerUp.home.score} ${esc(runnerUp.home.abbr)} · ${runnerUp.total} pts</div>
              </div>
              <button data-pin="${esc(runnerUp.id)}" type="button" class="btn btn-sm btn-secondary shrink-0">Switch</button>
            </div>
          ` : ''}

          <div class="brain-footer">
            <span>${active.isFavorite ? '✓ Blowout penalty waived (My Team)' : 'Blowout guard: -30 pts'}</span>
            <span>HT Return: ${active.htReturnMin || 0}m · Poll 30s</span>
          </div>
        ` : '<div class="muted" style="font-size:12px">Waiting for an eligible game.</div>'}
      </section>

      <section class="card card-pad">
        <div class="section-head">
          <div>
            <h2 class="section-title">Previously on the Feed</h2>
            <p class="section-sub">What played earlier on Smart Sports</p>
          </div>
          <span class="pill pill-muted">${state.feedHistory.length}</span>
        </div>

        <div class="history-list">
          ${state.feedHistory.map((h) => {
            const liveGame = MOCK_GAMES.find((x) => x.id === h.gameId && (x.state === 'in' || x.state === 'pre'));
            const isNow = active && active.id === h.gameId;
            return `
              <div class="history-item">
                <div class="row-between">
                  <div style="display:flex;align-items:center;gap:6px;min-width:0">
                    ${sportBadge(h.sport)}
                    <span class="fw-600 truncate">${esc(h.matchup)}</span>
                  </div>
                  <span class="muted fw-600 shrink-0">${esc(h.agoText)}</span>
                </div>
                <div class="row-between">
                  <span class="badge ${historyTagClass(h.tagType)}">${esc(h.tag)}</span>
                  <span class="muted truncate">Streamed for <strong class="mono" style="color:var(--fg)">${h.streamedMin} min</strong> · ${esc(h.channel)}</span>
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
      </section>
    </div>
  `;
}

function renderSportsurgeList(decision, universe) {
  const active = decision.active;
  const maxScore = Math.max(480, ...MOCK_GAMES.map(calcTotal));

  return `
    <section style="display:flex;flex-direction:column;gap:12px">
      <div class="matchboard-controls">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <h2 class="section-title" style="font-size:15px">Live Universe Matchboard</h2>
          <span class="muted" style="font-size:12px">${universe.length} games · Click any row to view alternate streams</span>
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
          <input id="universe-search" type="search" value="${esc(state.search)}" placeholder="Search team, sport, channel…" class="input input-search" />
        </div>
      </div>

      <div class="sport-strip" role="tablist" aria-label="Filter by sport">
        ${SPORTS.map((s) => {
          const count = countLiveBySport(MOCK_GAMES, s.id);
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

        ${universe.length === 0 ? '<div style="padding:32px;text-align:center;font-size:12px" class="muted">No games match the current sport or search filter.</div>' : universe.map((g, idx) => {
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
                    <span>${g.away.rank ? `#${g.away.rank} ` : ''}${esc(g.away.name)}</span>
                    <span class="mono text-primary">${g.state === 'upcoming' || g.state === 'pre' ? '@' : `${g.away.score} - ${g.home.score}`}</span>
                    <span>${g.home.rank ? `#${g.home.rank} ` : ''}${esc(g.home.name)}</span>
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
                  <span class="dot dot-success"></span>
                  <span class="truncate" title="${esc(stream.name)}">${esc(stream.name)}</span>
                </div>

                <div style="display:flex;align-items:center;justify-content:flex-end;gap:6px">
                  <button data-xray="${esc(g.id)}" type="button" class="btn btn-sm btn-secondary">X-Ray</button>
                  <button data-pin="${esc(g.id)}" type="button" class="btn btn-sm ${isOn ? 'btn-success' : 'btn-primary'}">
                    ${isOn ? 'On Air' : g.state === 'upcoming' ? 'Remind' : 'Watch'}
                  </button>
                </div>
              </div>

              ${isExpanded ? `
                <div class="match-expand">
                  <div style="display:flex;flex-direction:column;gap:6px;min-width:0">
                    <div class="muted fw-600">Verified Streams (${g.streams.length}) — click to pick source:</div>
                    <div class="source-chips">
                      ${g.streams.map((s) => {
                        const isSel = s.id === stream.id;
                        return `
                          <button data-stream-game="${esc(g.id)}" data-stream-id="${esc(s.id)}" type="button" class="btn btn-sm ${isSel ? 'btn-primary' : ''}">
                            <span class="dot ${isSel ? 'dot-white' : 'dot-success'}"></span>
                            <span class="fw-600">${esc(s.name)}</span>
                            <span style="opacity:0.8">· ${esc(s.quality)} · ${s.tier === 'raw' ? 'Raw PPV' : 'Curated'}</span>
                          </button>
                        `;
                      }).join('')}
                    </div>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
                    <button data-skip="${esc(g.id)}" type="button" class="btn btn-danger-ghost">${g.isSkipped ? 'Undo Skip' : 'Skip Until Final'}</button>
                    <button data-pin="${esc(g.id)}" type="button" class="btn btn-primary">Watch Here + Apple TV</button>
                  </div>
                </div>
              ` : ''}
            </div>
          `;
        }).join('')}
      </div>

      <div class="filtered-footer">
        <button id="toggle-filtered" type="button" class="link-btn">
          ${state.showFiltered ? 'Hide' : 'Show'} ${MOCK_FILTERED_GAMES.length} filtered-out games with exact skip reasons
        </button>
        <span>sports-director mock slate · 159 curated channels + 1,420 raw PPV streams indexed</span>
      </div>

      ${state.showFiltered ? `
        <div class="card card-pad" style="display:flex;flex-direction:column;gap:8px;font-size:12px">
          ${MOCK_FILTERED_GAMES.map((f) => `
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

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = document.getElementById('btn-theme');
  if (btn) btn.textContent = theme === 'dark' ? 'Light' : 'Dark';
  try { localStorage.setItem('smart-sports-theme', theme); } catch (_) {}
}

function render() {
  const decision = evaluateDirector(MOCK_GAMES, state);
  const universe = filterUniverse(MOCK_GAMES, state);

  const pill = document.getElementById('nav-mode-pill');
  if (pill) {
    if (decision.status === 'pinned') {
      pill.className = 'pill pill-primary';
      pill.innerHTML = `<span class="dot dot-primary"></span>Pinned: ${esc(decision.active.away.abbr)}@${esc(decision.active.home.abbr)}`;
    } else if (decision.status === 'halftime_jump') {
      pill.className = 'pill pill-warning';
      pill.innerHTML = '<span class="dot dot-warning live-dot"></span>Halftime Jump';
    } else {
      pill.className = 'pill pill-success';
      pill.innerHTML = '<span class="dot dot-success live-dot"></span>Auto-Director';
    }
  }

  const simBtn = document.getElementById('btn-sim-ht');
  if (simBtn) simBtn.textContent = state.simHalftimeOnTop ? 'End Broncos Halftime' : 'Simulate Halftime';
  const wideBtn = document.getElementById('btn-theater-wide');
  if (wideBtn) wideBtn.textContent = state.theaterWide ? 'Split Rail View' : 'Theater Wide';

  document.getElementById('app-root').innerHTML = `
    <div class="theater-grid ${state.theaterWide ? 'wide' : ''}">
      <div class="min-w-0">${renderHeroTheaterCard(decision)}</div>
      <aside class="min-w-0">${renderBrainAndHistory(decision)}</aside>
    </div>
    ${renderSportsurgeList(decision, universe)}
  `;
}

document.addEventListener('click', (e) => {
  const target = e.target;
  if (target.id === 'btn-sim-ht' || target.id === 'btn-end-ht-inline') { toggleSimHalftime(); return; }
  if (target.id === 'btn-reset-auto') { resetToAuto(); return; }
  if (target.id === 'btn-theater-wide') { state.theaterWide = !state.theaterWide; render(); return; }
  if (target.id === 'btn-play-toggle' || target.id === 'btn-play-toggle-center') { state.playing = !state.playing; render(); return; }
  if (target.id === 'btn-mute-toggle') { state.muted = !state.muted; render(); return; }
  if (target.id === 'toggle-filtered') { state.showFiltered = !state.showFiltered; render(); return; }
  if (target.id === 'close-xray') { document.getElementById('xray-dialog').close(); return; }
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
    openXray(gid);
    return;
  }

  const xrayPin = target.closest('[data-xray-pin]');
  if (xrayPin) { document.getElementById('xray-dialog').close(); pinGame(xrayPin.dataset.xrayPin); return; }

  const xraySkip = target.closest('[data-xray-skip]');
  if (xraySkip) { document.getElementById('xray-dialog').close(); toggleSkip(xraySkip.dataset.xraySkip); return; }

  const pinBtn = target.closest('[data-pin]');
  if (pinBtn) { e.stopPropagation(); pinGame(pinBtn.dataset.pin); return; }

  const skipBtn = target.closest('[data-skip]');
  if (skipBtn) { e.stopPropagation(); toggleSkip(skipBtn.dataset.skip); return; }

  const actionBtn = target.closest('[data-action]');
  if (actionBtn) {
    e.stopPropagation();
    if (actionBtn.dataset.action === 'unpin') { state.pinnedGameId = null; showToast('Resumed Auto-Director'); render(); }
    if (actionBtn.dataset.action === 'reset') { resetToAuto(); }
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
  if (e.target === e.currentTarget) e.currentTarget.close();
});

let initialTheme = 'dark';
try {
  const saved = localStorage.getItem('smart-sports-theme');
  if (saved === 'light' || saved === 'dark') initialTheme = saved;
} catch (_) {}
applyTheme(initialTheme);
render();
