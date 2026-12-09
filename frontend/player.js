export const SMART_SPORTS_CHANNEL_ID = '990001';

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

export function buildStreamUrl(channelId) {
  const id = String(channelId ?? '').trim();
  if (!/^\d{1,12}$/.test(id)) return null;
  return `/live/lockdev/managed/${id}.ts`;
}

export function resolveStreamUrl(channelId, baseOrigin = globalThis.location?.origin) {
  const path = buildStreamUrl(channelId);
  if (!path) return null;
  if (baseOrigin && /^https?:\/\//i.test(baseOrigin)) {
    return `${baseOrigin.replace(/\/+$/, '')}${path}`;
  }
  return path;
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
    return next
      ? `Smart Sports is off-air (next: ${next}). Pick a live channel below.`
      : 'Smart Sports is off-air (no live games). Pick a live channel below.';
  }
  if (code === 409) {
    return 'Stream slot is in use by another player. Click Retry once free.';
  }
  if (code === 502 || code === 503 || code === 504) {
    return 'Live TV upstream is temporarily unavailable. Click Retry.';
  }
  return 'Live stream interrupted. Click Retry or switch channels.';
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
    stashInitialSize: 384 * 1024,
    lazyLoad: false,
    autoCleanupSourceBuffer: true,
    autoCleanupMaxBackwardDuration: 30,
    autoCleanupMinBackwardDuration: 15,
    liveBufferLatencyChasing: true,
    liveBufferLatencyChasingOnPaused: false,
    liveBufferLatencyMaxLatency: 6.0,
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
  let isStopped = false;
  let loadSeq = 0;
  let statsVisible = false;

  const diag = {
    startedAt: 0,
    hasPlayed: false,
    speedKbps: 0,
    bufferSec: 0,
    droppedFrames: 0,
    lastReportedDropped: 0,
    totalFrames: 0,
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

  const unmuteBtn = createEl('button', {
    type: 'button',
    className: 'btn btn-sm btn-primary',
    text: '🔇 Unmute'
  });

  const stopPlayBtn = createEl('button', {
    type: 'button',
    className: 'btn btn-sm',
    text: '■ Stop'
  });

  const retryBtn = createEl('button', {
    type: 'button',
    className: 'btn btn-sm',
    text: '↻ Reconnect'
  });

  const statsBtn = createEl('button', {
    type: 'button',
    className: 'btn btn-sm',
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

  const overlayTitle = createEl('div', { className: 'live-overlay-title', text: 'Connecting to live stream…' });
  const overlaySub = createEl('div', { className: 'live-overlay-sub', text: 'Checking Smart Sports & live channels' });
  const overlayBtn = createEl('button', {
    type: 'button',
    className: 'btn btn-primary',
    text: 'Retry Stream'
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
    createEl('div', { className: 'live-control-group' }, statusChip, channelLabel, channelSelect),
    createEl('div', { className: 'live-control-group' }, unmuteBtn, stopPlayBtn, retryBtn, statsBtn)
  );

  const wrapper = createEl('div', { className: 'live-player-shell' }, stage, controlBar);
  mountEl.replaceChildren(wrapper);

  function setStatus(kind, label) {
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
    if (video.muted || video.volume === 0) {
      unmuteBtn.textContent = '🔇 Unmute';
      unmuteBtn.className = 'btn btn-sm btn-primary';
    } else {
      unmuteBtn.textContent = '🔊 Mute';
      unmuteBtn.className = 'btn btn-sm';
    }
  }

  function syncStopPlayUi() {
    stopPlayBtn.textContent = isStopped ? '▶ Watch Live' : '■ Stop';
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
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Bitrate' }), createEl('strong', { text: s.bitrate })),
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Buffer' }), createEl('strong', { text: s.buffer })),
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Dropped' }), createEl('strong', { text: s.frames })),
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Stalls' }), createEl('strong', { text: s.stalls })),
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Media' }), createEl('strong', { text: s.media })),
      createEl('div', { className: 'live-stats-row' }, createEl('span', { text: 'Event' }), createEl('strong', { text: diag.lastEvent }))
    );
  }

  function sendTelemetry(event, extra = {}) {
    sampleVideoQuality();
    diag.lastEvent = event;
    const droppedDelta = Math.max(0, diag.droppedFrames - diag.lastReportedDropped);
    diag.lastReportedDropped = diag.droppedFrames;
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
      uptimeSec: diag.startedAt ? Math.round((Date.now() - diag.startedAt) / 100) / 10 : 0,
      videoCodec: diag.videoCodec || undefined,
      audioCodec: diag.audioCodec || undefined,
      resolution: diag.resolution || undefined,
      ...extra
    };
    try {
      fetch('/api/playback/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true
      }).catch(() => {});
    } catch (_) {}
    renderStatsHud();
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

  function startStream(channelId, { delayMs = 0 } = {}) {
    const url = resolveStreamUrl(channelId);
    if (!url) return;

    const seq = ++loadSeq;
    isStopped = false;
    activeChannelId = String(channelId);
    activeChannelName = lookupChannelName(activeChannelId);
    if (channelSelect.querySelector(`option[value="${activeChannelId}"]`)) {
      channelSelect.value = activeChannelId;
    }
    syncStopPlayUi();
    destroyEngine();

    const mpegts = globalThis.mpegts;
    if (!mpegts || !mpegts.isSupported()) {
      setStatus('error', 'Browser MSE unsupported');
      showOverlay(
        'MPEG-TS playback not supported in this browser',
        'Use Chrome, Firefox, Edge, Android, or macOS Safari (iPhone Safari requires HLS/Jellyfin).',
        { showRetry: false }
      );
      return;
    }

    setStatus('loading', `Tuning ${activeChannelName}…`);
    showOverlay(`Tuning ${activeChannelName}…`, 'Connecting via LockDev live TV pipeline');

    const launch = () => {
      if (seq !== loadSeq || isStopped) return;
      resetDiag();
      try {
        mpegtsPlayer = mpegts.createPlayer(
          {
            type: 'mpegts',
            isLive: true,
            cors: false,
            withCredentials: true,
            url
          },
          buildPlayerConfig()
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

        mpegtsPlayer.on(mpegts.Events.ERROR, (errorType, errorDetail, errorInfo) => {
          if (seq !== loadSeq || isStopped) return;
          const statusCode = errorInfo?.code || errorDetail?.code || 0;
          sendTelemetry('error', {
            statusCode,
            errorType: String(errorType || 'Error').slice(0, 48),
            errorDetail: String(typeof errorDetail === 'string' ? errorDetail : (errorInfo?.msg || 'unknown')).slice(0, 64)
          });
          const msg = describeStreamError({
            statusCode,
            channelId: activeChannelId,
            sportsState
          });
          destroyEngine();
          setStatus('error', statusCode === 404 ? 'Off-Air' : statusCode === 409 ? 'Slot Busy' : 'Stream Error');
          showOverlay(activeChannelName, msg, { showRetry: true });
        });

        telemetryTimer = setInterval(() => {
          if (seq !== loadSeq || isStopped || !diag.hasPlayed) return;
          sendTelemetry('periodic');
        }, 30000);

        hudTimer = setInterval(() => {
          if (seq !== loadSeq || isStopped) return;
          sampleVideoQuality();
          renderStatsHud();
          if (diag.hasPlayed && (diag.droppedFrames - diag.lastReportedDropped) >= 20) {
            sendTelemetry('periodic');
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
              showOverlay(`Ready: ${activeChannelName}`, 'Click Retry Stream or press Play to start.', { showRetry: true });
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
    hideOverlay();
    const prefix = activeChannelId === SMART_SPORTS_CHANNEL_ID ? 'LIVE' : 'LIVE';
    setStatus('live', `${prefix} · ${activeChannelName}`);
    syncAudioUi();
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
      loadSeq++;
      destroyEngine();
      setStatus('idle', 'Stopped (slot released)');
      showOverlay('Live stream stopped', 'IPTV slot released. Click Watch Live to resume.', { showRetry: false });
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

  const handlePageHide = () => {
    isStopped = true;
    loadSeq++;
    destroyEngine();
  };
  window.addEventListener('pagehide', handlePageHide);
  window.addEventListener('beforeunload', handlePageHide);

  async function bootstrap() {
    const [stateRes, channelsRes] = await Promise.allSettled([
      fetch('/api/sports/state', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/xtream?targetId=lockdev-dispatcharr&action=get_live_streams', { cache: 'no-store' })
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
        destroyEngine();
        setStatus('idle', 'Smart Sports Off-Air');
        showOverlay(
          'Smart Sports is Off-Air',
          describeStreamError({ statusCode: 404, channelId: SMART_SPORTS_CHANNEL_ID, sportsState }),
          { showRetry: false }
        );
      } else {
        startStream(SMART_SPORTS_CHANNEL_ID, { delayMs: 1200 });
      }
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
  bootstrap();

  return {
    destroy: handlePageHide,
    tune: (channelId, opts = { delayMs: 250 }) => startStream(channelId, opts),
    syncSportsState,
    ensureSmartSportsTuned
  };
}
