import { SPORTS } from './sports-meta.js';

const DEFAULT_PRIME_ORDER = ['nfl', 'nba', 'cfb', 'cbb', 'nhl', 'mlb', 'f1', 'mma'];

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getSportMeta(id) {
  const found = SPORTS.find((s) => s.id === id);
  if (found) return found;
  return { id, name: String(id || '').toUpperCase(), short: String(id || '').toUpperCase(), tier: 'tier2' };
}

function sportBadge(sportId) {
  const m = getSportMeta(sportId);
  return `<span class="badge sport-${esc(sportId)}">${esc(m.short)}</span>`;
}

export function formatRulesJson(rules) {
  if (!rules || typeof rules !== 'object') return '{}';
  return JSON.stringify(rules, null, 2);
}

function buildSportRow(id, tier, rules, engineDefaults) {
  const meta = getSportMeta(id);
  const baseScores = rules.sport_base_scores || {};
  const pregame = rules.pregame_buffer_minutes || {};
  const halftime = rules.halftime_return_minutes || {};
  const closeScale = engineDefaults.closeScale || {};
  const blowoutMargin = engineDefaults.blowoutMargin || {};
  return {
    id,
    name: meta.name,
    short: meta.short,
    tier,
    baseScore: Number(baseScores[id] ?? (tier === 'prime' ? 20 : 15)),
    pregameMin: Number(pregame[id] ?? 10),
    halftimeReturnMin: Number(halftime[id] ?? 0),
    closeScale: typeof closeScale[id] === 'number' ? closeScale[id] : null,
    blowoutMargin: typeof blowoutMargin[id] === 'number' ? blowoutMargin[id] : null
  };
}

export function buildDebugConfigModel(payload) {
  if (!payload || typeof payload !== 'object' || !payload.rules || typeof payload.rules !== 'object') {
    return null;
  }
  const rules = payload.rules;
  const engineDefaults = payload.engineDefaults || {};
  const tiers = rules.sport_tiers || {};
  const primeIds = Array.isArray(tiers.prime) && tiers.prime.length > 0 ? tiers.prime : DEFAULT_PRIME_ORDER;
  const tier2Ids = Array.isArray(tiers.tier2) ? tiers.tier2 : [];

  const tier1Sports = primeIds.map((id) => buildSportRow(String(id), 'prime', rules, engineDefaults));
  const tier2Sports = tier2Ids.map((id) => buildSportRow(String(id), 'tier2', rules, engineDefaults));

  const favoriteTeams = (Array.isArray(rules.favorite_teams) ? rules.favorite_teams : [])
    .map((team) => ({
      label: String(team.label || ''),
      sport: String(team.sport || ''),
      abbreviations: Array.isArray(team.abbreviations) ? team.abbreviations.map(String) : [],
      names: Array.isArray(team.names) ? team.names.map(String) : [],
      bonus: Number(team.bonus ?? 0),
      waiveBlowout: team.waive_blowout_penalty !== false,
      preferredChannels: Array.isArray(team.preferred_channels) ? team.preferred_channels.map(String) : []
    }))
    .sort((a, b) => b.bonus - a.bonus || a.label.localeCompare(b.label));

  const conferenceNudges = Object.entries(rules.conference_nudges || {})
    .map(([sport, cfg]) => ({
      sport,
      bonus: Number(cfg?.bonus ?? 0),
      abbreviations: Array.isArray(cfg?.abbreviations) ? cfg.abbreviations.map(String) : []
    }))
    .sort((a, b) => b.bonus - a.bonus || a.sport.localeCompare(b.sport));

  const scoringWeights = {
    pollIntervalSeconds: Number(rules.poll_interval_seconds ?? 30),
    hysteresisMargin: Number(rules.hysteresis_margin ?? 12),
    pregamePenalty: Number(rules.pregame_penalty ?? 20),
    finalGraceSeconds: Number(rules.final_grace_seconds ?? 180),
    breakJumpDelaySeconds: Number(rules.break_jump_delay_seconds ?? 90),
    stakesBonuses: rules.stakes_bonuses || {},
    matchupQuality: rules.matchup_quality || {},
    crunchTime: rules.crunch_time || {},
    buzz: rules.buzz || {}
  };

  return {
    rulesUpdatedAt: payload.rulesUpdatedAt || null,
    status: String(payload.status || 'unknown'),
    tier2Active: Boolean(payload.tier2Active),
    tier2HiddenCount: Number(payload.tier2HiddenCount || 0),
    channelsKnown: Number(payload.channelsKnown || 0),
    rawStreamsKnown: Number(payload.rawStreamsKnown || 0),
    virtualChannel: rules.virtual_channel || {},
    tier1Sports,
    tier2Sports,
    favoriteTeams,
    conferenceNudges,
    scoringWeights,
    tier2BigSoccerClubs: Array.isArray(engineDefaults.tier2BigSoccerClubs) ? engineDefaults.tier2BigSoccerClubs : [],
    tier2MajorCricketTeams: Array.isArray(engineDefaults.tier2MajorCricketTeams) ? engineDefaults.tier2MajorCricketTeams : [],
    primeFeedCount: Number(engineDefaults.primeFeedCount || 0),
    tier2FeedCount: Number(engineDefaults.tier2FeedCount || 0),
    rawJson: formatRulesJson(rules),
    rules
  };
}

export function filterDebugModel(model, query) {
  if (!model) return null;
  const q = String(query || '').trim().toLowerCase();
  if (!q) return model;

  const matchSport = (s) => `${s.id} ${s.name} ${s.short} ${s.tier}`.toLowerCase().includes(q);
  const matchTeam = (t) => (
    `${t.label} ${t.sport} ${t.abbreviations.join(' ')} ${t.names.join(' ')} ${t.preferredChannels.join(' ')}`
      .toLowerCase()
      .includes(q)
  );
  const matchConf = (c) => `${c.sport} ${c.abbreviations.join(' ')}`.toLowerCase().includes(q);

  return {
    ...model,
    tier1Sports: model.tier1Sports.filter(matchSport),
    tier2Sports: model.tier2Sports.filter(matchSport),
    favoriteTeams: model.favoriteTeams.filter(matchTeam),
    conferenceNudges: model.conferenceNudges.filter(matchConf)
  };
}

function formatIsoLocal(iso) {
  if (!iso) return 'Unknown';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return String(iso);
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function renderSportsTable(captionId, title, subtitle, rows, emptyText) {
  return `
    <section class="card card-pad debug-panel-card">
      <div class="section-head">
        <div>
          <h2 id="${esc(captionId)}" class="section-title">${esc(title)}</h2>
          <p class="section-sub">${esc(subtitle)}</p>
        </div>
        <span class="pill pill-muted mono">${rows.length}</span>
      </div>
      ${rows.length === 0
        ? `<div class="muted debug-empty">${esc(emptyText)}</div>`
        : `
          <div tabindex="0" role="region" aria-labelledby="${esc(captionId)}" class="table-wrapper">
            <table class="debug-table debug-sports-table">
              <thead>
                <tr>
                  <th scope="col">Sport</th>
                  <th scope="col">Key</th>
                  <th scope="col">Base Score</th>
                  <th scope="col">Pregame Window</th>
                  <th scope="col">HT Return Timer</th>
                  <th scope="col">Close / Blowout</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map((row) => `
                  <tr>
                    <th scope="row">
                      <span class="debug-sport-cell">
                        ${sportBadge(row.id)}
                        <span class="fw-600">${esc(row.name)}</span>
                      </span>
                    </th>
                    <td class="mono muted">${esc(row.id)}</td>
                    <td class="mono fw-700 text-primary">+${row.baseScore}</td>
                    <td class="mono">${row.pregameMin}m</td>
                    <td class="mono">${row.halftimeReturnMin > 0 ? `${row.halftimeReturnMin}m` : '—'}</td>
                    <td class="mono muted">${row.closeScale != null && row.blowoutMargin != null ? `≤${row.closeScale} / ≥${row.blowoutMargin}` : '—'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
    </section>
  `;
}

function renderFavoriteTeamsSection(model) {
  return `
    <section class="card card-pad debug-panel-card">
      <div class="section-head">
        <div>
          <h2 id="fav-teams-heading" class="section-title">Favorite Priority Teams</h2>
          <p class="section-sub">High-bonus rules from <code>favorite_teams</code>; blowout penalty waived when enabled</p>
        </div>
        <span class="pill tint-warning mono">${model.favoriteTeams.length} teams</span>
      </div>
      ${model.favoriteTeams.length === 0
        ? '<div class="muted debug-empty">No favorite teams match your filter.</div>'
        : `
          <div tabindex="0" role="region" aria-labelledby="fav-teams-heading" class="table-wrapper">
            <table class="debug-table debug-teams-table">
              <thead>
                <tr>
                  <th scope="col">Team</th>
                  <th scope="col">Sport</th>
                  <th scope="col">Bonus</th>
                  <th scope="col">Blowout Guard</th>
                  <th scope="col">Match Keys</th>
                  <th scope="col">Preferred Channels</th>
                </tr>
              </thead>
              <tbody>
                ${model.favoriteTeams.map((t) => `
                  <tr>
                    <th scope="row"><span class="fw-600">★ ${esc(t.label)}</span></th>
                    <td>${sportBadge(t.sport)}</td>
                    <td class="mono fw-700 text-warning">+${t.bonus}</td>
                    <td>
                      <span class="badge ${t.waiveBlowout ? 'tint-success' : 'pill-muted'}">
                        ${t.waiveBlowout ? 'Waived' : 'Standard'}
                      </span>
                    </td>
                    <td>
                      <div class="debug-chip-list">
                        ${t.abbreviations.map((a) => `<span class="badge pill-muted mono">${esc(a)}</span>`).join('')}
                        ${t.names.map((n) => `<span class="debug-alias-chip">${esc(n)}</span>`).join('')}
                      </div>
                    </td>
                    <td>
                      <div class="debug-chip-list">
                        ${t.preferredChannels.map((c) => `<span class="debug-channel-chip">${esc(c)}</span>`).join('')}
                      </div>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
    </section>

    <section class="card card-pad debug-panel-card">
      <div class="section-head">
        <div>
          <h2 class="section-title">Conference Nudges (Neutral Games)</h2>
          <p class="section-sub">Tie-breaker bonus from <code>conference_nudges</code> when neither team is a favorite</p>
        </div>
        <span class="pill pill-muted mono">${model.conferenceNudges.length}</span>
      </div>
      ${model.conferenceNudges.length === 0
        ? '<div class="muted debug-empty">No conference nudges match your filter.</div>'
        : `
          <div class="debug-kv-grid">
            ${model.conferenceNudges.map((c) => `
              <div class="debug-subcard">
                <div class="row-between">
                  <span class="debug-sport-cell">${sportBadge(c.sport)} <span class="fw-600">${esc(getSportMeta(c.sport).name)}</span></span>
                  <span class="mono fw-700 text-primary">+${c.bonus} pts</span>
                </div>
                <div class="debug-chip-list" style="margin-top:8px">
                  ${c.abbreviations.map((abbr) => `<span class="badge pill-muted mono">${esc(abbr)}</span>`).join('')}
                </div>
              </div>
            `).join('')}
          </div>
        `}
    </section>
  `;
}

function renderScoringWeightsSection(model) {
  const w = model.scoringWeights;
  const stakesRows = Object.entries(w.stakesBonuses || {});
  const qualityRows = Object.entries(w.matchupQuality || {});
  const crunch = w.crunchTime || {};
  const buzz = w.buzz || {};
  const bcastTiers = buzz.broadcast_tier || {};

  return `
    <div class="debug-weights-grid">
      <section class="card card-pad debug-panel-card">
        <div class="section-head">
          <div>
            <h2 class="section-title">Stakes Bonuses</h2>
            <p class="section-sub"><code>stakes_bonuses</code></p>
          </div>
        </div>
        <dl class="debug-dl">
          ${stakesRows.map(([k, v]) => `
            <div class="debug-dl-row">
              <dt class="mono muted">${esc(k)}</dt>
              <dd class="mono fw-600">+${esc(v)}</dd>
            </div>
          `).join('')}
        </dl>
      </section>

      <section class="card card-pad debug-panel-card">
        <div class="section-head">
          <div>
            <h2 class="section-title">Matchup Quality &amp; Crunch Time</h2>
            <p class="section-sub"><code>matchup_quality</code> &amp; <code>crunch_time</code></p>
          </div>
        </div>
        <dl class="debug-dl">
          ${qualityRows.map(([k, v]) => `
            <div class="debug-dl-row">
              <dt class="mono muted">quality.${esc(k)}</dt>
              <dd class="mono fw-600">+${esc(v)}</dd>
            </div>
          `).join('')}
          <div class="debug-dl-row"><dt class="mono muted">crunch.max_bonus</dt><dd class="mono fw-600">+${esc(crunch.max_bonus ?? 35)}</dd></div>
          <div class="debug-dl-row"><dt class="mono muted">crunch.playoff_multiplier</dt><dd class="mono fw-600">${esc(crunch.playoff_crunch_multiplier ?? 1.25)}×</dd></div>
          <div class="debug-dl-row"><dt class="mono muted">crunch.mediocre_gate</dt><dd class="mono fw-600">${esc(crunch.mediocre_gate ?? 0.35)}×</dd></div>
          <div class="debug-dl-row"><dt class="mono muted">crunch.blowout_penalty</dt><dd class="mono fw-600 text-error">-${esc(crunch.blowout_penalty ?? 30)}</dd></div>
        </dl>
      </section>

      <section class="card card-pad debug-panel-card">
        <div class="section-head">
          <div>
            <h2 class="section-title">Buzz &amp; Broadcast Tiers</h2>
            <p class="section-sub"><code>buzz</code></p>
          </div>
        </div>
        <dl class="debug-dl">
          <div class="debug-dl-row"><dt class="mono muted">max_bonus</dt><dd class="mono fw-600">+${esc(buzz.max_bonus ?? 15)}</dd></div>
          <div class="debug-dl-row"><dt class="mono muted">broadcast.major</dt><dd class="mono fw-600">+${esc(bcastTiers.major ?? 8)}</dd></div>
          <div class="debug-dl-row"><dt class="mono muted">broadcast.cable</dt><dd class="mono fw-600">+${esc(bcastTiers.cable ?? 5)}</dd></div>
          <div class="debug-dl-row"><dt class="mono muted">broadcast.regional</dt><dd class="mono fw-600">+${esc(bcastTiers.regional ?? 1)}</dd></div>
          <div class="debug-dl-row"><dt class="mono muted">social_max_bonus</dt><dd class="mono fw-600">+${esc(buzz.social_max_bonus ?? 7)}</dd></div>
          <div class="debug-dl-row"><dt class="mono muted">reddit_enabled</dt><dd class="mono fw-600">${buzz.reddit_enabled ? 'true' : 'false'}</dd></div>
        </dl>
      </section>

      <section class="card card-pad debug-panel-card">
        <div class="section-head">
          <div>
            <h2 class="section-title">Director Timing &amp; Guards</h2>
            <p class="section-sub">Top-level scalar tuning keys</p>
          </div>
        </div>
        <dl class="debug-dl">
          <div class="debug-dl-row"><dt class="mono muted">poll_interval_seconds</dt><dd class="mono fw-600">${w.pollIntervalSeconds}s</dd></div>
          <div class="debug-dl-row"><dt class="mono muted">hysteresis_margin</dt><dd class="mono fw-600">+${w.hysteresisMargin} pts</dd></div>
          <div class="debug-dl-row"><dt class="mono muted">pregame_penalty</dt><dd class="mono fw-600 text-error">-${w.pregamePenalty} pts</dd></div>
          <div class="debug-dl-row"><dt class="mono muted">break_jump_delay_seconds</dt><dd class="mono fw-600">${w.breakJumpDelaySeconds}s</dd></div>
          <div class="debug-dl-row"><dt class="mono muted">final_grace_seconds</dt><dd class="mono fw-600">${w.finalGraceSeconds}s</dd></div>
        </dl>
      </section>
    </div>
  `;
}

function renderEngineDefaultsNote(model) {
  if (model.tier2BigSoccerClubs.length === 0 && model.tier2MajorCricketTeams.length === 0) {
    return '';
  }
  return `
    <section class="card card-pad debug-panel-card">
      <div class="section-head">
        <div>
          <h2 class="section-title">Engine Tier 2 Marquee Lists (<code>engine.py</code>)</h2>
          <p class="section-sub">Hardcoded team lists that promote Tier 2 soccer/cricket matchups to <code>marquee</code> quality</p>
        </div>
        <span class="pill pill-muted mono">${model.primeFeedCount} Prime / ${model.tier2FeedCount} Tier 2 feeds</span>
      </div>
      <div class="debug-kv-grid">
        <div class="debug-subcard">
          <div class="fw-600">Big Soccer Clubs (${model.tier2BigSoccerClubs.length})</div>
          <div class="debug-chip-list" style="margin-top:8px">
            ${model.tier2BigSoccerClubs.map((c) => `<span class="debug-alias-chip">${esc(c)}</span>`).join('')}
          </div>
        </div>
        <div class="debug-subcard">
          <div class="fw-600">Major Cricket Teams (${model.tier2MajorCricketTeams.length})</div>
          <div class="debug-chip-list" style="margin-top:8px">
            ${model.tier2MajorCricketTeams.map((c) => `<span class="debug-alias-chip">${esc(c)}</span>`).join('')}
          </div>
        </div>
      </div>
    </section>
  `;
}

// Browser controller (skipped when imported in Node unit tests)
if (typeof document !== 'undefined' && document.getElementById('debug-root')) {
  const uiState = {
    loading: true,
    error: '',
    model: null,
    activeTab: 'tiers',
    search: ''
  };

  let lastCopyMessage = '';
  const copyTimers = new WeakMap();

  function reportCopy(button, ok) {
    const tip = button.nextElementSibling;
    if (!tip) return;
    clearTimeout(copyTimers.get(button));
    button.removeAttribute('data-copied');
    button.removeAttribute('data-failed');
    let message = ok ? 'Copied' : 'Copy failed';
    if (message === lastCopyMessage) message += '\u00A0';
    lastCopyMessage = message;
    tip.textContent = '';
    void button.offsetWidth;
    button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
    requestAnimationFrame(() => { tip.textContent = message; });
    copyTimers.set(button, setTimeout(() => {
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      tip.textContent = '';
    }, 2000));
  }

  async function copyFromTarget(button, target) {
    const text = target.matches('input, textarea') ? target.value : (target.innerText || target.textContent || '').trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      reportCopy(button, true);
    } catch {
      reportCopy(button, false);
    }
  }

  if ('CommandEvent' in window) {
    document.addEventListener('command', (event) => {
      if (event.command === '--copy' && event.source && event.target) {
        copyFromTarget(event.source, event.target);
      }
    }, true);
  } else {
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      const button = event.target.closest('button[command="--copy"]');
      if (!button) return;
      const target = document.getElementById(button.getAttribute('commandfor') || '');
      if (target) copyFromTarget(button, target);
    });
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const btn = document.getElementById('btn-theme');
    if (btn) btn.textContent = theme === 'dark' ? 'Light' : 'Dark';
    try { localStorage.setItem('smart-sports-theme', theme); } catch (_) {}
  }

  function selectTab(tabId, { focus = false } = {}) {
    uiState.activeTab = tabId;
    const tabs = Array.from(document.querySelectorAll('#debug-tablist [role="tab"]'));
    for (const tab of tabs) {
      const selected = tab.dataset.debugTab === tabId;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      tab.toggleAttribute('focusgroupstart', selected);
      if (selected && focus) tab.focus();
      if (selected) {
        tab.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      }
    }
    const panels = Array.from(document.querySelectorAll('[data-debug-panel]'));
    for (const panel of panels) {
      const active = panel.dataset.debugPanel === tabId;
      if (active) {
        panel.hidden = false;
        panel.setAttribute('tabindex', '0');
      } else {
        panel.setAttribute('hidden', 'until-found');
        panel.removeAttribute('tabindex');
      }
    }
  }

  function render() {
    const root = document.getElementById('debug-root');
    const tierPill = document.getElementById('debug-tier-pill');
    if (!root) return;

    if (uiState.loading && !uiState.model) {
      if (tierPill) {
        tierPill.className = 'pill pill-muted';
        tierPill.textContent = 'Loading config…';
      }
      root.innerHTML = `
        <section class="card card-pad">
          <h1 class="hero-title">Loading sports-director rules.json…</h1>
          <p class="hero-sub">Fetching live priority config from <code>/api/sports/state?view=rules</code>.</p>
        </section>
      `;
      return;
    }

    if (uiState.error && !uiState.model) {
      if (tierPill) {
        tierPill.className = 'pill pill-error';
        tierPill.textContent = 'Config unavailable';
      }
      root.innerHTML = `
        <section class="card card-pad">
          <h1 class="hero-title">Unable to load sports-director config</h1>
          <p class="hero-sub">${esc(uiState.error)}</p>
          <div style="margin-top:12px">
            <button id="btn-retry-config" type="button" class="btn btn-primary">Retry</button>
          </div>
        </section>
      `;
      return;
    }

    const base = uiState.model;
    const filtered = filterDebugModel(base, uiState.search);

    if (tierPill) {
      if (base.tier2Active) {
        tierPill.className = 'pill pill-primary';
        tierPill.textContent = 'Tier 2 Fallthrough Active';
      } else {
        tierPill.className = 'pill pill-success';
        tierPill.textContent = 'Tier 1 Prime Mode';
      }
    }

    const tabs = [
      { id: 'tiers', label: `Tier 1 & Tier 2 Sports (${filtered.tier1Sports.length + filtered.tier2Sports.length})` },
      { id: 'teams', label: `Priority Teams & Nudges (${filtered.favoriteTeams.length})` },
      { id: 'weights', label: 'Scoring Weights' },
      { id: 'json', label: 'Raw rules.json' }
    ];

    root.innerHTML = `
      <section class="card card-pad debug-hero">
        <div class="debug-hero-top">
          <div>
            <div class="muted fw-600" style="font-size:12px;text-transform:uppercase;letter-spacing:0.04em">
              Declarative Config · <code>config/sports-director/rules.json</code>
            </div>
            <h1 class="hero-title" style="margin-top:4px">Smart Sports Priority &amp; Tier Rules</h1>
            <p class="hero-sub" style="margin-top:4px">
              Auto-reloaded every ${base.scoringWeights.pollIntervalSeconds}s · File updated ${esc(formatIsoLocal(base.rulesUpdatedAt))} ·
              ${base.channelsKnown.toLocaleString()} curated channels + ${base.rawStreamsKnown.toLocaleString()} raw PPV streams indexed
            </p>
          </div>
          <div class="debug-search-wrap">
            <label for="debug-search" class="visually-hidden">Filter sports, teams, or channels</label>
            <input id="debug-search" type="search" class="input input-search" value="${esc(uiState.search)}" placeholder="Filter sport, team, channel…" />
          </div>
        </div>

        <div class="debug-stat-grid">
          <div class="debug-stat-card">
            <div class="muted">Tier 1 (Prime)</div>
            <div class="debug-stat-val mono">${base.tier1Sports.length} sports</div>
            <div class="muted">Base ${base.tier1Sports.at(-1)?.baseScore ?? 25}–${base.tier1Sports[0]?.baseScore ?? 100} pts</div>
          </div>
          <div class="debug-stat-card">
            <div class="muted">Tier 2 (Fallthrough)</div>
            <div class="debug-stat-val mono">${base.tier2Sports.length} sports</div>
            <div class="muted">${base.tier2Active ? 'Active now' : `Standby (${base.tier2HiddenCount} hidden)`}</div>
          </div>
          <div class="debug-stat-card">
            <div class="muted">Priority Teams</div>
            <div class="debug-stat-val mono text-warning">${base.favoriteTeams.length} teams</div>
            <div class="muted">+${base.favoriteTeams.at(-1)?.bonus ?? 0} to +${base.favoriteTeams[0]?.bonus ?? 0} pts</div>
          </div>
          <div class="debug-stat-card">
            <div class="muted">Hysteresis / Pregame</div>
            <div class="debug-stat-val mono">+${base.scoringWeights.hysteresisMargin} / -${base.scoringWeights.pregamePenalty}</div>
            <div class="muted">Live status: ${esc(base.status)}</div>
          </div>
        </div>
      </section>

      <div class="debug-tabs-shell">
        <div id="debug-tablist" class="day-strip debug-tablist" role="tablist" focusgroup="tablist nomemory" aria-label="Configuration sections">
          ${tabs.map((t) => {
            const sel = uiState.activeTab === t.id;
            return `
              <button
                type="button"
                id="tab-${esc(t.id)}"
                role="tab"
                data-debug-tab="${esc(t.id)}"
                aria-selected="${sel}"
                tabindex="${sel ? '0' : '-1'}"
                ${sel ? 'focusgroupstart' : ''}
                class="day-tab"
              >${esc(t.label)}</button>
            `;
          }).join('')}
        </div>

        <div class="debug-panels">
          <div role="tabpanel" aria-labelledby="tab-tiers" data-debug-panel="tiers" ${uiState.activeTab === 'tiers' ? 'tabindex="0"' : 'hidden="until-found"'}>
            <div class="debug-panel-stack">
              ${renderSportsTable(
                'tier1-table-caption',
                'Tier 1 — Prime Sports',
                'Ordered from sport_tiers.prime with base priority scores from sport_base_scores',
                filtered.tier1Sports,
                'No Tier 1 sports match your filter.'
              )}
              ${renderSportsTable(
                'tier2-table-caption',
                'Tier 2 — Soft-Tier Fallthrough Sports',
                'Activated automatically when no Prime games are live/pregame (crown-jewel finals can also challenge regular-season Tier 1)',
                filtered.tier2Sports,
                'No Tier 2 sports match your filter.'
              )}
              ${renderEngineDefaultsNote(base)}
            </div>
          </div>

          <div role="tabpanel" aria-labelledby="tab-teams" data-debug-panel="teams" ${uiState.activeTab === 'teams' ? 'tabindex="0"' : 'hidden="until-found"'}>
            <div class="debug-panel-stack">
              ${renderFavoriteTeamsSection(filtered)}
            </div>
          </div>

          <div role="tabpanel" aria-labelledby="tab-weights" data-debug-panel="weights" ${uiState.activeTab === 'weights' ? 'tabindex="0"' : 'hidden="until-found"'}>
            <div class="debug-panel-stack">
              ${renderScoringWeightsSection(base)}
            </div>
          </div>

          <div role="tabpanel" aria-labelledby="tab-json" data-debug-panel="json" ${uiState.activeTab === 'json' ? 'tabindex="0"' : 'hidden="until-found"'}>
            <div class="debug-panel-stack">
              <section class="card card-pad debug-panel-card">
                <div class="section-head">
                  <div>
                    <h2 class="section-title">Raw <code>rules.json</code></h2>
                    <p class="section-sub">Exact declarative JSON currently loaded in <code>sports-director</code></p>
                  </div>
                  <span class="debug-copy-wrap">
                    <button type="button" class="btn btn-primary debug-copy-btn" command="--copy" commandfor="raw-rules-json">
                      Copy JSON
                    </button>
                    <span class="debug-copy-status" role="status"></span>
                  </span>
                </div>
                <pre tabindex="0" class="debug-json-pre"><code id="raw-rules-json">${esc(base.rawJson)}</code></pre>
              </section>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  async function loadConfig() {
    uiState.loading = true;
    uiState.error = '';
    if (!uiState.model) render();
    try {
      const res = await fetch('/api/sports/state?view=rules', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      const model = buildDebugConfigModel(payload);
      if (!model) throw new Error('Invalid rules payload');
      uiState.model = model;
    } catch (err) {
      uiState.error = err?.message || 'Failed to fetch rules.json';
    } finally {
      uiState.loading = false;
      render();
    }
  }

  document.addEventListener('click', (e) => {
    const target = e.target;
    if (target.id === 'btn-reload-config' || target.id === 'btn-retry-config') {
      loadConfig();
      return;
    }
    if (target.id === 'btn-theme') {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      return;
    }
    const tabBtn = target.closest('[data-debug-tab]');
    if (tabBtn) {
      selectTab(tabBtn.dataset.debugTab);
    }
  });

  document.addEventListener('keydown', (e) => {
    const tabBtn = e.target?.closest?.('#debug-tablist [role="tab"]');
    if (!tabBtn) return;
    const tabs = Array.from(document.querySelectorAll('#debug-tablist [role="tab"]'));
    const idx = tabs.indexOf(tabBtn);
    if (idx < 0) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      selectTab(tabs[nextIdx].dataset.debugTab, { focus: true });
    }
  });

  // Sync active tab when browser Find-in-Page reveals a hidden="until-found" panel
  document.addEventListener('beforematch', (e) => {
    const panel = e.target?.closest?.('[data-debug-panel]');
    if (panel?.dataset?.debugPanel) {
      selectTab(panel.dataset.debugPanel);
    }
  }, true);

  document.addEventListener('input', (e) => {
    if (e.target.id === 'debug-search') {
      const pos = e.target.selectionStart;
      uiState.search = e.target.value;
      render();
      const next = document.getElementById('debug-search');
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    }
  });

  let initialTheme = 'dark';
  try {
    const saved = localStorage.getItem('smart-sports-theme');
    if (saved === 'light' || saved === 'dark') initialTheme = saved;
  } catch (_) {}
  applyTheme(initialTheme);
  loadConfig();
}
