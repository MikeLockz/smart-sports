import {
  tracedFetch,
  startSpan,
  trackEvent,
  logBrowserEvent,
  flushTelemetry
} from './telemetry.js';

export const SMART_SPORTS_CHANNEL_ID = '990001';
export const MAX_RECONNECT_ATTEMPTS = 24;
export const PLAYBACK_MODE_STORAGE_KEY = 'smart_sports_playback_mode';
export const DEFAULT_PLAYBACK_MODE = 'direct';

const PREFERRED_FALLBACK_NAMES = [
  'ESPN',
  'ESPN2',
  'FS1',
  'NFL Network',
  'NBA TV',
  'NHL Network',
  'MLB Network',
  'CBS Sports Network',
  'CBS 4 Denver',
  'FOX 31 Denver',
  'NBC 9 Denver',
  'ABC 7 Denver'
];

export function normalizePlaybackMode(mode) {
  return String(mode || '').trim().toLowerCase() === 'seamless' ? 'seamless' : 'direct';
}

export function buildStreamUrl(channelId, { playbackMode = 'seamless' } = {}) {
  const id = String(channelId ?? '').trim();
  if (!/^\d{1,12}$/.test(id)) return null;
  if (id === SMART_SPORTS_CHANNEL_ID && playbackMode === 'direct') {
    return `/live/lockdev/managed/${id}-direct.ts`;
  }
  return `/live/lockdev/managed/${id}.ts`;
}

export function resolveStreamUrl(channelId, baseOrigin = globalThis.location?.origin, opts = {}) {
  const path = buildStreamUrl(channelId, opts);
  if (!path) return null;
  if (baseOrigin && /^https?:\/\//i.test(baseOrigin)) {
    return `${baseOrigin.replace(/\/+$/, '')}${path}`;
  }
  return path;
}

export function shouldFallbackToSeamless({
  playbackMode = 'direct',
  channelId = SMART_SPORTS_CHANNEL_ID,
  errorType = '',
  errorDetail = ''
} = {}) {
  if (playbackMode !== 'direct' || String(channelId) !== SMART_SPORTS_CHANNEL_ID) return false;
  const t = String(errorType || '');
  const d = String(errorDetail || '');
  return t === 'MediaError' || /codec|mse|unsupported|media_mse_error|format/i.test(`${t} ${d}`);
}

export function pickInitialChannel({ sportsState, channels = [] } = {}) {
  if (sportsState && sportsState.available && sportsState.status !== 'off_air') {
    const label = sportsState.activeGame?.shortName
      ? `Smart Sports · ${sportsState.activeGame.shortName}`
      : 'Smart Sports';
    return {
      id: SMART_SPORTS_CHANNEL_ID,
      name: label,
      isSmartSports: true,
      reason: 'smart_sports_live'
    };
  }

  const playable = (Array.isArray(channels) ? channels : []).filter(
    (c) => c && String(c.stream_id) !== SMART_SPORTS_CHANNEL_ID && /^\d{1,12}$/.test(String(c.stream_id))
  );

  for (const preferred of PREFERRED_FALLBACK_NAMES) {
    const match = playable.find((c) => String(c.name || '').trim().toLowerCase() === preferred.toLowerCase());
    if (match) {
      return {
        id: String(match.stream_id),
        name: String(match.name),
        isSmartSports: false,
        reason: 'smart_sports_off_air_fallback'
      };
    }
  }

  if (playable.length > 0) {
    return {
      id: String(playable[0].stream_id),
      name: String(playable[0].name || `Channel ${playable[0].stream_id}`),
      isSmartSports: false,
      reason: 'smart_sports_off_air_fallback'
    };
  }

  return {
    id: SMART_SPORTS_CHANNEL_ID,
    name: 'Smart Sports',
    isSmartSports: true,
    reason: 'default'
  };
}

export function describeStreamError({ statusCode, channelId, sportsState } = {}) {
  const code = Number(statusCode || 0);
  if (code === 404 && String(channelId) === SMART_SPORTS_CHANNEL_ID) {
    const next = sportsState?.nextUpcoming?.shortName;
    return next ? `Off-air · Next: ${next}` : 'Off-air';
  }
  if (code === 401 || code === 403) {
    return 'Session expired';
  }
  if (code === 409) {
    return 'Stream slot in use';
  }
  if (code === 502 || code === 503 || code === 504) {
    return 'Upstream unavailable';
  }
  return 'Stream interrupted';
}

export function classifyReconnect({
  reason = 'error',
  statusCode = 0,
  channelId = SMART_SPORTS_CHANNEL_ID,
  errorType = ''
} = {}) {
  const code = Number(statusCode || 0);
  if (code === 404 && String(channelId) === SMART_SPORTS_CHANNEL_ID) {
    return { shouldRetry: false, reason: 'off_air', baseDelayMs: 0 };
  }
  if (code === 401 || code === 403) {
    return { shouldRetry: false, reason: 'auth_required', baseDelayMs: 0 };
  }
  if (code === 409) {
    return { shouldRetry: false, reason: 'slot_busy', baseDelayMs: 0 };
  }
  if (code === 429) {
    return { shouldRetry: true, reason: 'rate_limited', baseDelayMs: 5000 };
  }
  if (reason === 'eof' || reason === 'ended' || reason === 'stall_timeout' || reason === 'tune_timeout') {
    return { shouldRetry: true, reason, baseDelayMs: 1500 };
  }
  return {
    shouldRetry: true,
    reason: errorType ? String(errorType) : String(reason || 'error'),
    baseDelayMs: 1500
  };
}

export function computeReconnectDelayMs(
  attempt,
  { baseDelayMs = 1500, maxDelayMs = 30000, jitterRatio = 0.2, random = Math.random } = {}
) {
  const n = Math.max(1, Number(attempt || 1));
  const base = Math.max(250, Number(baseDelayMs || 1500));
  const cap = Math.max(base, Number(maxDelayMs || 30000));
  const exp = Math.min(cap, Math.round(base * Math.pow(1.75, n - 1)));
  const r = Number(random());
  const clampedRandom = Number.isFinite(r) ? Math.max(0, Math.min(1, r)) : 0;
  const jitter = Math.round(exp * Math.max(0, Number(jitterRatio || 0)) * clampedRandom);
  return Math.min(cap, exp + jitter);
}

export function isPlaybackStalled({
  hasPlayed = false,
  paused = false,
  autoplayBlocked = false,
  hidden = false,
  startedAt = 0,
  lastProgressAt = 0,
  now = Date.now(),
  tuneTimeoutMs = 15000,
  stallTimeoutMs = 12000,
  hiddenStallTimeoutMs = 30000
} = {}) {
  if (!hasPlayed) {
    if (autoplayBlocked) return null;
    if (startedAt > 0 && now - startedAt >= tuneTimeoutMs) {
      return 'tune_timeout';
    }
    return null;
  }
  if (paused) return null;
  const limit = hidden ? hiddenStallTimeoutMs : stallTimeoutMs;
  if (lastProgressAt > 0 && now - lastProgressAt >= limit) {
    return 'stall_timeout';
  }
  return null;
}

export function classifyVisibilityResume({
  hasPlayed = false,
  paused = false,
  hiddenAt = 0,
  lastProgressAt = 0,
  now = Date.now(),
  resumeReconnectMs = 15000
} = {}) {
  if (!hasPlayed || paused) return 'ignore';
  const hiddenMs = hiddenAt > 0 ? Math.max(0, now - hiddenAt) : 0;
  if (hiddenMs >= resumeReconnectMs && (lastProgressAt <= 0 || lastProgressAt <= hiddenAt + 5000)) {
    return 'resume_reconnect';
  }
  return 'reset_progress';
}

export function isBurstFrameDrop({
  droppedDelta = 0,
  totalDelta = 0,
  minDropped = 20,
  minDropRatio = 0.05
} = {}) {
  const dropped = Number(droppedDelta || 0);
  const total = Number(totalDelta || 0);
  if (!Number.isFinite(dropped) || dropped < minDropped) return false;
  if (!Number.isFinite(total) || total <= 0) return true;
  return dropped / total >= minDropRatio;
}

function createEl(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'className') el.className = v;
    else if (k === 'text') el.textContent = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return el;
}

export function buildPlayerConfig({ workerSupported = typeof Worker === 'function' } = {}) {
  return {
    enableWorker: Boolean(workerSupported),
    enableStashBuffer: true,
    stashInitialSize: 1024 * 1024,
    lazyLoad: false,
    autoCleanupSourceBuffer: true,
    autoCleanupMaxBackwardDuration: 30,
    autoCleanupMinBackwardDuration: 15,
    liveBufferLatencyChasing: true,
    liveBufferLatencyChasingOnPaused: false,
    liveBufferLatencyMaxLatency: 7.0,
    liveBufferLatencyMinRemain: 2.0,
    liveSync: false
  };
}

export function computeBufferAhead(buffered, currentTime) {
  if (!buffered || typeof buffered.length !== 'number' || buffered.length === 0) return 0;
  const t = Number(currentTime || 0);
  for (let i = 0; i < buffered.length; i++) {
    const start = buffered.start(i);
    const end = buffered.end(i);
    if (t >= start - 0.25 && t <= end + 0.25) {
      return Math.max(0, Math.round((end - t) * 100) / 100);
    }
  }
  const lastEnd = buffered.end(buffered.length - 1);
  return Math.max(0, Math.round((lastEnd - t) * 100) / 100);
}

export function formatStatsSummary(stats = {}) {
  const kbps = Number.isFinite(stats.speedKbps) ? `${Math.round(stats.speedKbps)} kbps` : '—';
  const buf = Number.isFinite(stats.bufferSec) ? `${stats.bufferSec.toFixed(2)}s` : '—';
  const dropped = Number(stats.droppedFrames || 0);
  const total = Number(stats.totalFrames || 0);
  const stalls = Number(stats.stallCount || 0);
  const res = stats.resolution || '—';
  const codecs = [stats.videoCodec, stats.audioCodec].filter(Boolean).join(' / ') || '—';
  return {
    bitrate: kbps,
    buffer: buf,
    frames: total > 0 ? `${dropped} / ${total}` : `${dropped}`,
    stalls: `${stalls}${stats.lastStallMs ? ` (last ${Math.round(stats.lastStallMs)}ms)` : ''}`,
    media: `${res} · ${codecs}`
  };
}

export function mountLivePlayer(mountEl) {
  if (!mountEl) return null;

  let mpegtsPlayer = null;
  let channels = [];
  let sportsState = null;
  let lastSwitchToken = null;
  let activeChannelId = SMART_SPORTS_CHANNEL_ID;
  let activeChannelName = 'Smart Sports';
  let switchTimer = null;
  let telemetryTimer = null;
  let hudTimer = null;
  let reconnectTimer = null;
  let reconnectResetTimer = null;
  let reconnectAttempts = 0;
  let waitingForReconnect = false;
  let autoplayBlocked = false;
  let bootstrapped = false;
  let terminalErrorCode = 0;
  let lastProgressAt = 0;
  let lastHudTickAt = 0;
  let hiddenAt = 0;
  let lastVideoTime = -1;
  let lastTotalFrames = -1;
  let isStopped = false;
  let loadSeq = 0;
  let statsVisible = false;
  let preferredPlaybackMode = DEFAULT_PLAYBACK_MODE;
  let sessionFallbackSeamless = false;
  try {
    const savedMode = globalThis.localStorage?.getItem(PLAYBACK_MODE_STORAGE_KEY);
    if (savedMode) preferredPlaybackMode = normalizePlaybackMode(savedMode);
  } catch {}
  const effectivePlaybackMode = () => (sessionFallbackSeamless ? 'seamless' : preferredPlaybackMode);

  const diag = {
    startedAt: 0,
    hasPlayed: false,
    speedKbps: 0,
    bufferSec: 0,
    droppedFrames: 0,
    lastReportedDropped: 0,
    totalFrames: 0,
    lastReportedTotalFrames: 0,
    stallCount: 0,
    stallStartedAt: 0,
    lastStallMs: 0,
    recoverCount: 0,
    videoCodec: '',
    audioCodec: '',
    resolution: '',
    lastEvent: 'init'
  };

  function resetDiag() {
    diag.startedAt = Date.now();
    diag.hasPlayed = false;
    diag.speedKbps = 0;
    diag.bufferSec = 0;
    diag.droppedFrames = 0;
    diag.lastReportedDropped = 0;
    diag.totalFrames = 0;
    diag.lastReportedTotalFrames = 0;
    diag.stallCount = 0;
    diag.stallStartedAt = 0;
    diag.lastStallMs = 0;
    diag.recoverCount = 0;
    diag.videoCodec = '';
    diag.audioCodec = '';
    diag.resolution = '';
    diag.lastEvent = 'tuning';
  }

  const video = createEl('video', {
    id: 'live-video',
    className: 'live-video',
    width: '1280',
    height: '720',
    controls: true,
    playsinline: true,
    muted: true,
    'aria-label': 'Live sports video stream'
  });

  const statusDot = createEl('span', { className: 'dot dot-warning', 'aria-hidden': 'true' });
  const statusText = createEl('span', { text: 'Connecting to live TV…' });
  const statusChip = createEl('div', { className: 'live-status-chip', role: 'status', 'aria-live': 'polite' }, statusDot, statusText);

  const unmuteBtn = createEl(
    'button',
    {
      type: 'button',
      className: 'btn btn-sm btn-primary live-unmute-btn'
    },
    createEl('span', { className: 'btn-icon', 'aria-hidden': 'true', text: '🔇' }),
    ' Unmute'
  );

  const stopPlayBtn = createEl('button', {
    type: 'button',
    className: 'btn btn-sm live-stop-btn',
    text: '■ Stop'
  });

  const retryBtn = createEl('button', {
    type: 'button',
    className: 'btn btn-sm live-retry-btn',
    text: '↻ Reconnect'
  });

  const modeBtn = createEl('button', {
    type: 'button',
    className: 'btn btn-sm live-mode-btn',
    title: 'Toggle Direct (original 4K/HD passthrough) vs Seamless (1080p60 continuous switcher)',
    text: '⚡ Direct'
  });

  const statsBtn = createEl('button', {
    type: 'button',
    className: 'btn btn-sm live-stats-btn',
    'aria-pressed': 'false',
    text: 'Stats'
  });

  const channelLabel = createEl('label', {
    for: 'live-channel-select',
    className: 'visually-hidden',
    text: 'Live TV channel'
  });
  const channelSelect = createEl('select', {
    id: 'live-channel-select',
    className: 'input live-channel-select'
  }, createEl('option', { value: SMART_SPORTS_CHANNEL_ID, text: 'Smart Sports (Auto · CH 990001)' }));

  const overlayTitle = createEl('div', { className: 'live-overlay-title', text: 'Connecting…' });
  const overlaySub = createEl('div', { className: 'live-overlay-sub', text: '' });
  const overlayBtn = createEl('button', {
    type: 'button',
    className: 'btn btn-primary',
    text: 'Retry'
  });
  overlayBtn.hidden = true;

  const overlay = createEl(
    'div',
    { className: 'live-overlay' },
    overlayTitle,
    overlaySub,
    overlayBtn
  );

  const statsHud = createEl('div', { className: 'live-stats-hud', 'aria-live': 'off' });
  statsHud.hidden = true;

  const stage = createEl('div', { className: 'live-video-stage' }, video, statsHud, overlay);
  const controlBar = createEl(
    'div',
    { className: 'live-control-bar' },
    createEl('div', { className: 'live-control-group live-control-status' }, statusChip, channelLabel, channelSelect),
    createEl('div', { className: 'live-control-group live-control-playback' }, unmuteBtn, stopPlayBtn, retryBtn, modeBtn, statsBtn)
  );

  const wrapper = createEl(
    'div',
    {
      className: 'live-player-shell',
      'data-player-state': 'loading',
      'data-player-channel': 'smart_sports',
      'data-muted': 'true'
    },
    stage,
    controlBar
  );
  mountEl.replaceChildren(wrapper);

  function setStatus(kind, label) {
    wrapper.dataset.playerState = kind;
    statusDot.className = `dot ${kind === 'live' ? 'dot-success live-dot' : kind === 'error' ? 'dot-error' : kind === 'idle' ? 'dot-primary' : 'dot-warning'}`;
    statusText.textContent = label;
  }

  function showOverlay(title, sub, { showRetry = false } = {}) {
    overlayTitle.textContent = title;
    overlaySub.textContent = sub || '';
    overlayBtn.hidden = !showRetry;
    overlay.hidden = false;
  }

  function hideOverlay() {
    overlay.hidden = true;
  }

  function syncAudioUi() {
    const isMuted = Boolean(video.muted || video.volume === 0);
    wrapper.dataset.muted = String(isMuted);
    if (isMuted) {
      unmuteBtn.replaceChildren(
        createEl('span', { className: 'btn-icon', 'aria-hidden': 'true', text: '🔇' }),
        ' Unmute'
      );
      unmuteBtn.className = 'btn btn-sm btn-primary live-unmute-btn';
    } else {
      unmuteBtn.replaceChildren(
        createEl('span', { className: 'btn-icon', 'aria-hidden': 'true', text: '🔊' }),
        ' Mute'
      );
      unmuteBtn.className = 'btn btn-sm live-unmute-btn';
    }
  }

  function syncStopPlayUi() {
    stopPlayBtn.textContent = isStopped ? '▶ Watch Live' : '■ Stop';
  }

  function syncModeUi() {
    const isSs = activeChannelId === SMART_SPORTS_CHANNEL_ID;
    modeBtn.hidden = !isSs;
    if (!isSs) return;
    const mode = effectivePlaybackMode();
    modeBtn.textContent = mode === 'direct' ? '⚡ Direct' : (sessionFallbackSeamless ? 'Seamless (Auto)' : 'Seamless');
    modeBtn.setAttribute('aria-pressed', mode === 'direct' ? 'true' : 'false');
    wrapper.dataset.playbackMode = mode;
  }

  function sampleVideoQuality() {
    diag.bufferSec = computeBufferAhead(video.buffered, video.currentTime);
    if (typeof video.getVideoPlaybackQuality === 'function') {
      const q = video.getVideoPlaybackQuality();
      if (q) {
        if (Number.isFinite(q.droppedVideoFrames)) diag.droppedFrames = q.droppedVideoFrames;
        if (Number.isFinite(q.totalVideoFrames)) diag.totalFrames = q.totalVideoFrames;
      }
    }
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      diag.resolution = `${video.videoWidth}x${video.videoHeight}`;
    }
  }

  function renderStatsHud() {
    if (!statsVisible) return;
    sampleVideoQuality();
    const s = formatStatsSummary(diag);
    statsHud.replaceChildren(
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Channel' }), createEl('strong', { text: `${activeChannelName} (#${activeChannelId})` })),
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Mode' }), createEl('strong', { text: activeChannelId === SMART_SPORTS_CHANNEL_ID ? (effectivePlaybackMode() === 'direct' ? 'Direct (Original)' : 'Seamless (1080p)') : 'Direct' })),
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Bitrate' }), createEl('strong', { text: s.bitrate })),
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Buffer' }), createEl('strong', { text: s.buffer })),
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Dropped' }), createEl('strong', { text: s.frames })),
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Stalls' }), createEl('strong', { text: s.stalls })),
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Media' }), createEl('strong', { text: s.media })),
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Event' }), createEl('strong', { text: diag.lastEvent }))
    );
  }

  function getActiveMatchupMeta() {
    if (activeChannelId === SMART_SPORTS_CHANNEL_ID && sportsState?.activeGame) {
      return {
        matchup: sportsState.activeGame.shortName || sportsState.activeGame.name || '',
        sport: sportsState.activeGame.sport || ''
      };
    }
    return { matchup: '', sport: '' };
  }

  let activeTuneSpan = null;
  let periodicTicks = 0;

  function endActiveTuneSpan(extraAttrs = {}, opts = {}) {
    if (!activeTuneSpan) return;
    const span = activeTuneSpan;
    activeTuneSpan = null;
    span.end(extraAttrs, opts);
  }

  function sendTelemetry(event, extra = {}) {
    sampleVideoQuality();
    diag.lastEvent = event;
    const droppedDelta = Math.max(0, diag.droppedFrames - diag.lastReportedDropped);
    diag.lastReportedDropped = diag.droppedFrames;
    diag.lastReportedTotalFrames = diag.totalFrames;
    const watchSec = diag.startedAt ? Math.round((Date.now() - diag.startedAt) / 100) / 10 : 0;
    const meta = getActiveMatchupMeta();
    const payload = {
      event,
      client: 'smart-sports',
      channelId: activeChannelId,
      speedKbps: Math.round(diag.speedKbps || 0),
      bufferSec: diag.bufferSec,
      droppedFrames: diag.droppedFrames,
      droppedFramesDelta: droppedDelta,
      totalFrames: diag.totalFrames,
      stallCount: diag.stallCount,
      uptimeSec: watchSec,
      videoCodec: diag.videoCodec || undefined,
      audioCodec: diag.audioCodec || undefined,
      resolution: diag.resolution || undefined,
      ...extra
    };
    try {
      tracedFetch('/api/playback/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true
      }, { spanName: `playback.telemetry.${event}` }).catch(() => {});
    } catch (_) {}

    const traceId = activeTuneSpan?.traceId || '';
    if (event === 'playing') {
      const ttfbMs = diag.startedAt ? Math.max(0, Date.now() - diag.startedAt) : 0;
      const spanCtx = activeTuneSpan;
      endActiveTuneSpan({
        'smart_sports.ttfb_ms': ttfbMs,
        'smart_sports.resolution': diag.resolution || '',
        'smart_sports.video_codec': diag.videoCodec || '',
        'smart_sports.audio_codec': diag.audioCodec || ''
      });
      logBrowserEvent('INFO', 'stream_playing', {
        channelId: activeChannelId,
        channel: activeChannelName,
        ...meta,
        ttfbMs,
        resolution: diag.resolution || ''
      }, spanCtx);
      trackEvent('stream_playing', {
        channelId: activeChannelId,
        channel: activeChannelName,
        ...meta,
        ttfbMs
      }, { traceId: spanCtx?.traceId || '' });
    } else if (event === 'periodic') {
      if (!extra.burstDrop) {
        periodicTicks += 1;
        if (periodicTicks % 2 === 0) {
          const dropPct =
            diag.totalFrames > 0 ? Math.round((diag.droppedFrames / diag.totalFrames) * 1000) / 10 : 0;
          trackEvent('stream_heartbeat', {
            channelId: activeChannelId,
            channel: activeChannelName,
            ...meta,
            watchSec: Math.round(watchSec),
            speedKbps: payload.speedKbps,
            droppedFrames: diag.droppedFrames,
            dropPct
          });
        }
      }
    } else if (event === 'resume_reconnect') {
      logBrowserEvent('INFO', 'stream_resume', {
        channelId: activeChannelId,
        channel: activeChannelName,
        ...meta,
        hiddenMs: extra.hiddenMs || 0
      });
      trackEvent('stream_resume', {
        channelId: activeChannelId,
        channel: activeChannelName,
        ...meta,
        hiddenMs: extra.hiddenMs || 0
      }, { traceId });
    } else if (event === 'stall' || event === 'stall_reconnect') {
      logBrowserEvent('WARN', `stream_${event}`, {
        channelId: activeChannelId,
        channel: activeChannelName,
        ...meta,
        stallMs: extra.stallMs || 0,
        errorType: extra.errorType || '',
        stallCount: diag.stallCount
      });
      trackEvent(event === 'stall_reconnect' ? 'stream_stall_reconnect' : 'stream_stall', {
        channelId: activeChannelId,
        channel: activeChannelName,
        ...meta,
        stallMs: extra.stallMs || 0,
        errorType: extra.errorType || ''
      }, { traceId });
    } else if (event === 'error' || event === 'mse_unsupported') {
      const spanCtx = activeTuneSpan;
      const errMsg = extra.errorDetail || extra.errorType || event;
      endActiveTuneSpan({ 'http.response.status_code': extra.statusCode || 0 }, { error: errMsg });
      logBrowserEvent('ERROR', `stream_${event}`, {
        channelId: activeChannelId,
        channel: activeChannelName,
        ...meta,
        statusCode: extra.statusCode || 0,
        errorType: extra.errorType || event,
        errorDetail: extra.errorDetail || ''
      }, spanCtx);
      trackEvent(event === 'mse_unsupported' ? 'mse_unsupported' : 'stream_error', {
        channelId: activeChannelId,
        channel: activeChannelName,
        ...meta,
        statusCode: extra.statusCode || 0,
        errorType: extra.errorType || event
      }, { traceId: spanCtx?.traceId || '' });
    } else if (event === 'stop') {
      endActiveTuneSpan({ 'smart_sports.stopped_before_play': !diag.hasPlayed });
      logBrowserEvent('INFO', 'stream_stop', {
        channelId: activeChannelId,
        channel: activeChannelName,
        ...meta,
        watchSec: Math.round(watchSec),
        stallCount: diag.stallCount,
        droppedFrames: diag.droppedFrames
      });
      trackEvent('stream_stop', {
        channelId: activeChannelId,
        channel: activeChannelName,
        ...meta,
        watchSec: Math.round(watchSec),
        stallCount: diag.stallCount,
        droppedFrames: diag.droppedFrames
      });
      flushTelemetry({ keepalive: true });
    }

    renderStatsHud();
  }

  function clearReconnectTimers() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (reconnectResetTimer) {
      clearTimeout(reconnectResetTimer);
      reconnectResetTimer = null;
    }
  }

  function destroyEngine() {
    if (switchTimer) {
      clearTimeout(switchTimer);
      switchTimer = null;
    }
    if (telemetryTimer) {
      clearInterval(telemetryTimer);
      telemetryTimer = null;
    }
    if (hudTimer) {
      clearInterval(hudTimer);
      hudTimer = null;
    }
    if (reconnectResetTimer) {
      clearTimeout(reconnectResetTimer);
      reconnectResetTimer = null;
    }
    if (mpegtsPlayer) {
      try {
        mpegtsPlayer.pause();
        mpegtsPlayer.unload();
        mpegtsPlayer.detachMediaElement();
        mpegtsPlayer.destroy();
      } catch (_) {}
      mpegtsPlayer = null;
    }
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch (_) {}
  }

  function scheduleReconnect({ reason = 'error', statusCode = 0, errorType = '' } = {}) {
    if (isStopped) return;

    const policy = classifyReconnect({
      reason,
      statusCode,
      channelId: activeChannelId,
      errorType,
      sportsState
    });

    if (!policy.shouldRetry) {
      waitingForReconnect = false;
      terminalErrorCode = statusCode === 404 ? 0 : Number(statusCode || 1);
      clearReconnectTimers();
      destroyEngine();
      const statusLabel = statusCode === 404
        ? 'Off-Air'
        : statusCode === 409
          ? 'Slot Busy'
          : (statusCode === 401 || statusCode === 403)
            ? 'Sign-In Required'
            : 'Stream Error';
      setStatus('error', statusLabel);
      showOverlay(
        activeChannelName,
        describeStreamError({ statusCode, channelId: activeChannelId, sportsState }),
        { showRetry: true }
      );
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      waitingForReconnect = true;
      clearReconnectTimers();
      destroyEngine();
      setStatus('loading', 'Offline · waiting for network…');
      showOverlay(
        `${activeChannelName} paused`,
        'Network offline',
        { showRetry: true }
      );
      return;
    }

    reconnectAttempts += 1;
    if (reconnectAttempts > MAX_RECONNECT_ATTEMPTS) {
      waitingForReconnect = true;
      clearReconnectTimers();
      destroyEngine();
      setStatus('error', 'Stream Error');
      showOverlay(
        activeChannelName,
        describeStreamError({ statusCode, channelId: activeChannelId, sportsState }),
        { showRetry: true }
      );
      return;
    }

    const delayMs = computeReconnectDelayMs(reconnectAttempts, { baseDelayMs: policy.baseDelayMs });
    waitingForReconnect = true;
    clearReconnectTimers();
    destroyEngine();

    const secs = Math.max(1, Math.round(delayMs / 1000));
    setStatus('loading', `Reconnecting ${activeChannelName}… (${reconnectAttempts})`);
    showOverlay(
      `Reconnecting ${activeChannelName}…`,
      `Retrying in ${secs}s`,
      { showRetry: true }
    );

    const expectedSeq = loadSeq;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (isStopped || expectedSeq !== loadSeq) return;
      startStream(activeChannelId, { isAutoReconnect: true });
    }, delayMs);
  }

  function populateChannels() {
    const prevValue = activeChannelId;
    channelSelect.replaceChildren();

    const ssLive = sportsState?.available && sportsState.status !== 'off_air';
    const ssSuffix = ssLive
      ? (sportsState.activeGame?.shortName ? `LIVE · ${sportsState.activeGame.shortName}` : 'LIVE')
      : 'Off-Air';
    channelSelect.appendChild(createEl('option', {
      value: SMART_SPORTS_CHANNEL_ID,
      text: `Smart Sports (${ssSuffix})`
    }));

    const seen = new Set([SMART_SPORTS_CHANNEL_ID]);
    for (const ch of channels) {
      const id = String(ch?.stream_id ?? '');
      if (!/^\d{1,12}$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      channelSelect.appendChild(createEl('option', {
        value: id,
        text: String(ch.name || `Channel ${id}`)
      }));
    }

    if (seen.has(prevValue)) {
      channelSelect.value = prevValue;
    }
  }

  function lookupChannelName(id) {
    if (String(id) === SMART_SPORTS_CHANNEL_ID) {
      return sportsState?.activeGame?.shortName
        ? `Smart Sports · ${sportsState.activeGame.shortName}`
        : 'Smart Sports';
    }
    const found = channels.find((c) => String(c.stream_id) === String(id));
    return found ? String(found.name) : `Channel ${id}`;
  }

  function startStream(channelId, { delayMs = 0, isAutoReconnect = false, switchingTo = '' } = {}) {
    const mode = effectivePlaybackMode();
    const url = resolveStreamUrl(channelId, globalThis.location?.origin, { playbackMode: mode });
    if (!url) return;

    const seq = ++loadSeq;
    isStopped = false;
    waitingForReconnect = false;
    autoplayBlocked = false;
    terminalErrorCode = 0;
    if (!isAutoReconnect) {
      reconnectAttempts = 0;
    }
    lastProgressAt = 0;
    lastVideoTime = -1;
    lastTotalFrames = -1;
    activeChannelId = String(channelId);
    activeChannelName = lookupChannelName(activeChannelId);
    wrapper.dataset.playerChannel = activeChannelId === SMART_SPORTS_CHANNEL_ID ? 'smart_sports' : 'fallback';
    if (channelSelect.querySelector(`option[value="${activeChannelId}"]`)) {
      channelSelect.value = activeChannelId;
    }
    syncStopPlayUi();
    syncModeUi();
    clearReconnectTimers();
    destroyEngine();

    const mpegts = globalThis.mpegts;
    periodicTicks = 0;
    endActiveTuneSpan({ 'smart_sports.superseded': true });
    const meta = getActiveMatchupMeta();
    activeTuneSpan = startSpan('browser.stream_tune', {
      'smart_sports.channel_id': activeChannelId,
      'smart_sports.channel_name': activeChannelName,
      'smart_sports.matchup': meta.matchup,
      'smart_sports.sport': meta.sport
    });
    trackEvent('stream_start', {
      channelId: activeChannelId,
      channel: activeChannelName,
      ...meta
    }, { traceId: activeTuneSpan.traceId });

    if (!mpegts || !mpegts.isSupported()) {
      sendTelemetry('mse_unsupported', { errorType: 'MSEUnsupported' });
      setStatus('error', 'Browser MSE unsupported');
      showOverlay(
        'MPEG-TS playback not supported in this browser',
        'Use Chrome, Firefox, Edge, Android, or macOS Safari (iPhone Safari requires HLS/Jellyfin).',
        { showRetry: false }
      );
      return;
    }

    const modeLabel = activeChannelId === SMART_SPORTS_CHANNEL_ID
      ? (mode === 'direct' ? 'Direct original-quality passthrough' : 'Seamless 1080p60 continuous pipeline')
      : 'LockDev live TV pipeline';
    const titleLabel = switchingTo ? `Switching to ${switchingTo}…` : `Tuning ${activeChannelName}…`;
    setStatus('loading', titleLabel);
    showOverlay(titleLabel, modeLabel);

    const launch = () => {
      if (seq !== loadSeq || isStopped) return;
      resetDiag();
      try {
        const playerCfg = buildPlayerConfig();
        if (activeTuneSpan?.traceparent) {
          playerCfg.headers = { ...(playerCfg.headers || {}), traceparent: activeTuneSpan.traceparent };
        }
        mpegtsPlayer = mpegts.createPlayer(
          {
            type: 'mpegts',
            isLive: true,
            cors: false,
            withCredentials: true,
            url
          },
          playerCfg
        );

        mpegtsPlayer.on(mpegts.Events.MEDIA_INFO, (info) => {
          if (seq !== loadSeq || isStopped || !info) return;
          diag.videoCodec = String(info.videoCodec || '').slice(0, 32);
          diag.audioCodec = String(info.audioCodec || '').slice(0, 32);
          if (info.width && info.height) diag.resolution = `${info.width}x${info.height}`;
          sendTelemetry('media_info');
        });

        mpegtsPlayer.on(mpegts.Events.STATISTICS_INFO, (info) => {
          if (seq !== loadSeq || isStopped || !info) return;
          if (Number.isFinite(info.speed)) {
            diag.speedKbps = Math.round(info.speed * 8);
          }
          if (Number.isFinite(info.droppedFrames) && info.droppedFrames > diag.droppedFrames) {
            diag.droppedFrames = info.droppedFrames;
          }
        });

        if (mpegts.Events.RECOVERED_EARLY_EOF) {
          mpegtsPlayer.on(mpegts.Events.RECOVERED_EARLY_EOF, () => {
            if (seq !== loadSeq || isStopped) return;
            diag.recoverCount++;
            sendTelemetry('recover');
          });
        }

        if (mpegts.Events.LOADING_COMPLETE) {
          mpegtsPlayer.on(mpegts.Events.LOADING_COMPLETE, () => {
            if (seq !== loadSeq || isStopped) return;
            sendTelemetry('eof');
            scheduleReconnect({ reason: 'eof' });
          });
        }

        mpegtsPlayer.on(mpegts.Events.ERROR, (errorType, errorDetail, errorInfo) => {
          if (seq !== loadSeq || isStopped) return;
          const statusCode = errorInfo?.code || errorDetail?.code || 0;
          const errTypeStr = String(errorType || 'Error').slice(0, 48);
          const errDetailStr = String(typeof errorDetail === 'string' ? errorDetail : (errorInfo?.msg || 'unknown')).slice(0, 64);
          sendTelemetry('error', {
            statusCode,
            errorType: errTypeStr,
            errorDetail: errDetailStr
          });
          if (
            !sessionFallbackSeamless &&
            shouldFallbackToSeamless({
              playbackMode: effectivePlaybackMode(),
              channelId: activeChannelId,
              errorType: errTypeStr,
              errorDetail: errDetailStr
            })
          ) {
            sessionFallbackSeamless = true;
            syncModeUi();
            sendTelemetry('direct_fallback', { errorType: errTypeStr, errorDetail: errDetailStr });
            setStatus('loading', 'Codec unsupported in browser · switching to Seamless 1080p…');
            showOverlay('Switching to Seamless 1080p…', 'Browser cannot decode this direct codec natively');
            startStream(activeChannelId, { delayMs: 400, isAutoReconnect: true });
            return;
          }
          scheduleReconnect({ reason: 'error', statusCode, errorType });
        });

        telemetryTimer = setInterval(() => {
          if (seq !== loadSeq || isStopped || !diag.hasPlayed) return;
          sendTelemetry('periodic');
        }, 30000);

        lastHudTickAt = Date.now();
        hudTimer = setInterval(() => {
          if (seq !== loadSeq || isStopped) return;
          sampleVideoQuality();
          renderStatsHud();
          const now = Date.now();
          const timerGapMs = lastHudTickAt > 0 ? now - lastHudTickAt : 0;
          lastHudTickAt = now;
          if (timerGapMs > 5000 && diag.hasPlayed) {
            // OS suspended JS timers (screen lock / sleep); avoid logging sleep duration as a stall
            lastProgressAt = now;
          }
          if (
            video.currentTime > lastVideoTime + 0.01 ||
            (lastTotalFrames >= 0 && diag.totalFrames > lastTotalFrames)
          ) {
            lastVideoTime = video.currentTime;
            lastTotalFrames = diag.totalFrames;
            lastProgressAt = now;
          }
          const stallReason = isPlaybackStalled({
            hasPlayed: diag.hasPlayed,
            paused: video.paused,
            autoplayBlocked,
            hidden: typeof document !== 'undefined' && document.hidden,
            startedAt: diag.startedAt,
            lastProgressAt,
            now
          });
          if (stallReason) {
            sendTelemetry('stall_reconnect', {
              errorType: stallReason,
              stallMs: now - (lastProgressAt || diag.startedAt)
            });
            scheduleReconnect({ reason: stallReason });
            return;
          }
          if (
            diag.hasPlayed &&
            isBurstFrameDrop({
              droppedDelta: diag.droppedFrames - diag.lastReportedDropped,
              totalDelta: diag.totalFrames - diag.lastReportedTotalFrames
            })
          ) {
            sendTelemetry('periodic', { burstDrop: true });
          }
        }, 1000);

        mpegtsPlayer.attachMediaElement(video);
        mpegtsPlayer.load();
        const playPromise = mpegtsPlayer.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            if (seq !== loadSeq || isStopped) return;
            video.muted = true;
            syncAudioUi();
            video.play().catch(() => {
              if (seq !== loadSeq || isStopped) return;
              autoplayBlocked = true;
              showOverlay(activeChannelName, '', { showRetry: true });
            });
          });
        }
      } catch (_) {
        destroyEngine();
        setStatus('error', 'Player error');
        showOverlay(activeChannelName, 'Could not initialize MPEG-TS player.', { showRetry: true });
      }
    };

    if (delayMs > 0) {
      switchTimer = setTimeout(launch, delayMs);
    } else {
      launch();
    }
  }

  video.addEventListener('playing', () => {
    if (isStopped) return;
    waitingForReconnect = false;
    autoplayBlocked = false;
    lastProgressAt = Date.now();
    lastVideoTime = video.currentTime;
    sampleVideoQuality();
    lastTotalFrames = diag.totalFrames;
    hideOverlay();
    const prefix = activeChannelId === SMART_SPORTS_CHANNEL_ID ? 'LIVE' : 'LIVE';
    setStatus('live', `${prefix} · ${activeChannelName}`);
    syncAudioUi();
    if (reconnectAttempts > 0 && !reconnectResetTimer) {
      const stableSeq = loadSeq;
      reconnectResetTimer = setTimeout(() => {
        reconnectResetTimer = null;
        if (!isStopped && stableSeq === loadSeq && diag.hasPlayed) {
          reconnectAttempts = 0;
        }
      }, 10000);
    }
    if (!diag.hasPlayed) {
      diag.hasPlayed = true;
      diag.stallStartedAt = 0;
      sendTelemetry('playing');
    } else if (diag.stallStartedAt > 0) {
      const stallMs = Date.now() - diag.stallStartedAt;
      diag.stallStartedAt = 0;
      diag.lastStallMs = stallMs;
      if (stallMs >= 300) {
        sendTelemetry('stall', { stallMs });
      }
    }
  });

  video.addEventListener('ended', () => {
    if (isStopped || !mpegtsPlayer) return;
    sendTelemetry('ended');
    scheduleReconnect({ reason: 'ended' });
  });

  video.addEventListener('waiting', () => {
    if (isStopped || !mpegtsPlayer) return;
    setStatus('loading', `Buffering ${activeChannelName}…`);
    if (diag.hasPlayed && diag.stallStartedAt === 0) {
      diag.stallStartedAt = Date.now();
      diag.stallCount++;
    }
  });

  video.addEventListener('stalled', () => {
    if (isStopped || !mpegtsPlayer || !diag.hasPlayed) return;
    if (diag.stallStartedAt === 0) {
      diag.stallStartedAt = Date.now();
      diag.stallCount++;
    }
  });

  video.addEventListener('volumechange', syncAudioUi);

  modeBtn.addEventListener('click', () => {
    const nextMode = effectivePlaybackMode() === 'direct' ? 'seamless' : 'direct';
    preferredPlaybackMode = nextMode;
    sessionFallbackSeamless = false;
    try {
      globalThis.localStorage?.setItem(PLAYBACK_MODE_STORAGE_KEY, nextMode);
    } catch {}
    syncModeUi();
    if (!isStopped && activeChannelId === SMART_SPORTS_CHANNEL_ID) {
      startStream(activeChannelId, { delayMs: 250 });
    }
  });

  statsBtn.addEventListener('click', () => {
    statsVisible = !statsVisible;
    statsHud.hidden = !statsVisible;
    statsBtn.setAttribute('aria-pressed', statsVisible ? 'true' : 'false');
    statsBtn.className = statsVisible ? 'btn btn-sm btn-primary' : 'btn btn-sm';
    renderStatsHud();
  });

  unmuteBtn.addEventListener('click', () => {
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) video.volume = 1;
    syncAudioUi();
  });

  stopPlayBtn.addEventListener('click', () => {
    if (isStopped) {
      startStream(activeChannelId);
    } else {
      if (diag.hasPlayed) sendTelemetry('stop');
      isStopped = true;
      waitingForReconnect = false;
      reconnectAttempts = 0;
      loadSeq++;
      clearReconnectTimers();
      destroyEngine();
      setStatus('idle', 'Stopped (slot released)');
      showOverlay('Stream stopped', '', { showRetry: false });
      syncStopPlayUi();
    }
  });

  retryBtn.addEventListener('click', () => {
    startStream(activeChannelId, { delayMs: 250 });
  });

  overlayBtn.addEventListener('click', () => {
    startStream(activeChannelId, { delayMs: 250 });
  });

  channelSelect.addEventListener('change', () => {
    const nextId = channelSelect.value;
    startStream(nextId, { delayMs: 250 });
  });

  const handleOnline = () => {
    if (isStopped || !waitingForReconnect) return;
    reconnectAttempts = 0;
    startStream(activeChannelId, { delayMs: 500, isAutoReconnect: true });
  };

  const handleVisibilityChange = () => {
    if (isStopped) return;
    const now = Date.now();
    if (typeof document !== 'undefined' && document.hidden) {
      hiddenAt = now;
      return;
    }
    const prevHiddenAt = hiddenAt;
    hiddenAt = 0;
    lastHudTickAt = now;
    if (waitingForReconnect) {
      reconnectAttempts = 0;
      startStream(activeChannelId, { delayMs: 400, isAutoReconnect: true });
      return;
    }
    if (mpegtsPlayer && !video.paused) {
      const action = classifyVisibilityResume({
        hasPlayed: diag.hasPlayed,
        paused: video.paused,
        hiddenAt: prevHiddenAt,
        lastProgressAt,
        now
      });
      if (action === 'resume_reconnect') {
        const hiddenMs = prevHiddenAt > 0 ? Math.max(0, now - prevHiddenAt) : 0;
        lastProgressAt = now;
        sendTelemetry('resume_reconnect', { hiddenMs });
        reconnectAttempts = 0;
        startStream(activeChannelId, { delayMs: 250, isAutoReconnect: true });
        return;
      }
      if (action === 'reset_progress') {
        lastProgressAt = now;
        return;
      }
      const stallReason = isPlaybackStalled({
        hasPlayed: diag.hasPlayed,
        paused: video.paused,
        autoplayBlocked,
        hidden: false,
        startedAt: diag.startedAt,
        lastProgressAt,
        now
      });
      if (stallReason) {
        sendTelemetry('stall_reconnect', {
          errorType: stallReason,
          stallMs: now - (lastProgressAt || diag.startedAt)
        });
        scheduleReconnect({ reason: stallReason });
      }
    }
  };

  let pageHideHandled = false;
  const handlePageHide = () => {
    if (pageHideHandled) return;
    pageHideHandled = true;
    if (diag.hasPlayed && !isStopped) {
      sendTelemetry('stop');
    } else {
      flushTelemetry({ keepalive: true });
    }
    isStopped = true;
    waitingForReconnect = false;
    loadSeq++;
    clearReconnectTimers();
    destroyEngine();
    window.removeEventListener('online', handleOnline);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  };
  window.addEventListener('online', handleOnline);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('beforeunload', handlePageHide);

  async function bootstrap() {
    const [stateRes, channelsRes] = await Promise.allSettled([
      tracedFetch('/api/sports/state', { cache: 'no-store' }, { spanName: 'bootstrap.sports_state' })
        .then((r) => (r.ok ? r.json() : null)),
      tracedFetch('/api/xtream?targetId=lockdev-dispatcharr&action=get_live_streams', { cache: 'no-store' }, { spanName: 'bootstrap.xtream_channels' })
        .then((r) => (r.ok ? r.json() : null))
    ]);

    if (stateRes.status === 'fulfilled' && stateRes.value) {
      sportsState = stateRes.value;
      lastSwitchToken = sportsState.switchToken || null;
    }
    if (channelsRes.status === 'fulfilled' && Array.isArray(channelsRes.value?.payload)) {
      channels = channelsRes.value.payload;
    }

    populateChannels();
    const initial = pickInitialChannel({ sportsState, channels });
    activeChannelId = initial.id;
    activeChannelName = initial.name;
    if (channelSelect.querySelector(`option[value="${activeChannelId}"]`)) {
      channelSelect.value = activeChannelId;
    }

    bootstrapped = true;
    startStream(activeChannelId);
  }

  function syncSportsState(nextState) {
    if (!nextState || typeof nextState !== 'object') return;
    const prevToken = lastSwitchToken;
    const nextToken = nextState.switchToken || null;
    sportsState = nextState;
    lastSwitchToken = nextToken;
    populateChannels();
    activeChannelName = lookupChannelName(activeChannelId);

    if (activeChannelId !== SMART_SPORTS_CHANNEL_ID || isStopped) return;

    if (prevToken && nextToken && nextToken !== prevToken) {
      if (nextState.status === 'off_air') {
        waitingForReconnect = false;
        terminalErrorCode = 0;
        reconnectAttempts = 0;
        clearReconnectTimers();
        destroyEngine();
        setStatus('idle', 'Smart Sports Off-Air');
        showOverlay(
          'Smart Sports is Off-Air',
          describeStreamError({ statusCode: 404, channelId: SMART_SPORTS_CHANNEL_ID, sportsState }),
          { showRetry: false }
        );
      } else {
        sessionFallbackSeamless = false;
        const nextLabel = nextState.activeGame?.shortName || nextState.targetChannelName || 'next game';
        startStream(SMART_SPORTS_CHANNEL_ID, { delayMs: 1200, switchingTo: nextLabel });
      }
      return;
    }

    if (
      bootstrapped &&
      nextState.status !== 'off_air' &&
      !mpegtsPlayer &&
      !reconnectTimer &&
      !switchTimer &&
      terminalErrorCode === 0
    ) {
      startStream(SMART_SPORTS_CHANNEL_ID, { delayMs: 500, isAutoReconnect: true });
      return;
    }

    if (diag.hasPlayed) {
      setStatus('live', `LIVE · ${activeChannelName}`);
    }
  }

  function ensureSmartSportsTuned({ delayMs = 250 } = {}) {
    if (activeChannelId !== SMART_SPORTS_CHANNEL_ID || isStopped || !mpegtsPlayer) {
      startStream(SMART_SPORTS_CHANNEL_ID, { delayMs });
    }
  }

  syncAudioUi();
  syncStopPlayUi();
  syncModeUi();
  bootstrap();

  return {
    destroy: handlePageHide,
    tune: (channelId, opts = { delayMs: 250 }) => startStream(channelId, opts),
    syncSportsState,
    ensureSmartSportsTuned
  };
}
