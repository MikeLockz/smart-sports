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

export function mountLivePlayer(mountEl) {
  if (!mountEl) return null;

  let mpegtsPlayer = null;
  let channels = [];
  let sportsState = null;
  let activeChannelId = SMART_SPORTS_CHANNEL_ID;
  let activeChannelName = 'Smart Sports';
  let switchTimer = null;
  let isStopped = false;
  let loadSeq = 0;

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

  const stage = createEl('div', { className: 'live-video-stage' }, video, overlay);
  const controlBar = createEl(
    'div',
    { className: 'live-control-bar' },
    createEl('div', { className: 'live-control-group' }, statusChip, channelLabel, channelSelect),
    createEl('div', { className: 'live-control-group' }, unmuteBtn, stopPlayBtn, retryBtn)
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

  function destroyEngine() {
    if (switchTimer) {
      clearTimeout(switchTimer);
      switchTimer = null;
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
    const url = buildStreamUrl(channelId);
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
      try {
        mpegtsPlayer = mpegts.createPlayer(
          {
            type: 'mpegts',
            isLive: true,
            url
          },
          {
            enableWorker: false,
            enableStashBuffer: false,
            lazyLoad: false,
            liveBufferLatencyChasing: true,
            liveBufferLatencyMaxLatency: 3.5,
            liveBufferLatencyMinRemain: 0.8
          }
        );

        mpegtsPlayer.on(mpegts.Events.ERROR, (errorType, errorDetail, errorInfo) => {
          if (seq !== loadSeq || isStopped) return;
          const statusCode = errorInfo?.code || errorDetail?.code || 0;
          const msg = describeStreamError({
            statusCode,
            channelId: activeChannelId,
            sportsState
          });
          destroyEngine();
          setStatus('error', statusCode === 404 ? 'Off-Air' : statusCode === 409 ? 'Slot Busy' : 'Stream Error');
          showOverlay(activeChannelName, msg, { showRetry: true });
        });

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
  });

  video.addEventListener('waiting', () => {
    if (isStopped || !mpegtsPlayer) return;
    setStatus('loading', `Buffering ${activeChannelName}…`);
  });

  video.addEventListener('volumechange', syncAudioUi);

  unmuteBtn.addEventListener('click', () => {
    video.muted = !video.muted;
    if (!video.muted && video.volume === 0) video.volume = 1;
    syncAudioUi();
  });

  stopPlayBtn.addEventListener('click', () => {
    if (isStopped) {
      startStream(activeChannelId);
    } else {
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

  syncAudioUi();
  syncStopPlayUi();
  bootstrap();

  return {
    destroy: handlePageHide,
    tune: (channelId) => startStream(channelId, { delayMs: 250 })
  };
}
