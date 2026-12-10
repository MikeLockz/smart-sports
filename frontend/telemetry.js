export const UMAMI_WEBSITE_ID = 'cc6d40b2-5af6-4551-8df7-d07bfd28709a';
export const RUM_TRACES_URL = '/api/rum/v1/traces';
export const RUM_LOGS_URL = '/api/rum/v1/logs';
export const ME_URL = '/api/me';
export const SERVICE_NAME = 'smart-sports-web';

const MAX_QUEUE_SIZE = 40;
const FLUSH_INTERVAL_MS = 3000;

let userCtx = { user: '', name: '', groups: '', ingress: 'unknown' };
let activeParentCtx = null;
let spanQueue = [];
let logQueue = [];
let umamiQueue = [];
let flushTimer = null;
let umamiDrainTimer = null;
let umamiDraining = false;
let identifyPending = false;
let initialized = false;

export function generateHexId(byteLen) {
  const bytes = new Uint8Array(byteLen);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLen; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let nonZero = false;
  for (let i = 0; i < byteLen; i += 1) {
    if (bytes[i] !== 0) {
      nonZero = true;
      break;
    }
  }
  if (!nonZero) bytes[byteLen - 1] = 1;
  let hex = '';
  for (let i = 0; i < byteLen; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function formatTraceparent(traceId, spanId, sampled = true) {
  return `00-${traceId}-${spanId}-${sampled ? '01' : '00'}`;
}

function toOtlpValue(value) {
  if (typeof value === 'boolean') return { boolValue: value };
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  }
  return { stringValue: String(value ?? '').slice(0, 256) };
}

export function toOtlpAttributes(obj = {}) {
  const out = [];
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null || value === '') continue;
    out.push({ key, value: toOtlpValue(value) });
  }
  return out;
}

function nowUnixNano(ms = Date.now()) {
  return `${Math.round(ms)}000000`;
}

function buildResourceAttributes(extra = {}) {
  return toOtlpAttributes({
    'service.name': SERVICE_NAME,
    'service.namespace': 'lockdev',
    'enduser.id': userCtx.user || undefined,
    'enduser.role': userCtx.groups || undefined,
    'lockdev.ingress': userCtx.ingress || undefined,
    ...extra
  });
}

export function buildOtlpTracePayload(spans, resourceExtra = {}) {
  return {
    resourceSpans: [
      {
        resource: { attributes: buildResourceAttributes(resourceExtra) },
        scopeSpans: [
          {
            scope: { name: SERVICE_NAME, version: '1.0.0' },
            spans: spans.map((s) => {
              const span = {
                traceId: s.traceId,
                spanId: s.spanId,
                name: String(s.name || 'browser.span').slice(0, 128),
                kind: s.kind || 3, // SPAN_KIND_CLIENT
                startTimeUnixNano: nowUnixNano(s.startMs),
                endTimeUnixNano: nowUnixNano(s.endMs),
                attributes: toOtlpAttributes(s.attributes)
              };
              if (s.parentSpanId) span.parentSpanId = s.parentSpanId;
              if (s.statusCode) {
                span.status = {
                  code: s.statusCode,
                  ...(s.statusMessage ? { message: String(s.statusMessage).slice(0, 200) } : {})
                };
              }
              return span;
            })
          }
        ]
      }
    ]
  };
}

export function buildOtlpLogPayload(records, resourceExtra = {}) {
  const sevMap = { DEBUG: 5, INFO: 9, WARN: 13, ERROR: 17 };
  return {
    resourceLogs: [
      {
        resource: { attributes: buildResourceAttributes(resourceExtra) },
        scopeLogs: [
          {
            scope: { name: SERVICE_NAME, version: '1.0.0' },
            logRecords: records.map((r) => {
              const sev = String(r.severity || 'INFO').toUpperCase();
              const rec = {
                timeUnixNano: nowUnixNano(r.timeMs),
                severityNumber: sevMap[sev] || 9,
                severityText: sev,
                body: { stringValue: JSON.stringify(r.body) },
                attributes: toOtlpAttributes(r.attributes)
              };
              if (r.traceId) rec.traceId = r.traceId;
              if (r.spanId) rec.spanId = r.spanId;
              return rec;
            })
          }
        ]
      }
    ]
  };
}

function postOtlp(url, payload, { keepalive = false } = {}) {
  if (typeof globalThis.fetch !== 'function') return;
  try {
    globalThis.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive,
      credentials: 'same-origin'
    }).catch(() => {});
  } catch (_) {}
}

export function flushTelemetry({ keepalive = false } = {}) {
  if (spanQueue.length > 0) {
    const batch = spanQueue.splice(0, spanQueue.length);
    postOtlp(RUM_TRACES_URL, buildOtlpTracePayload(batch), { keepalive });
  }
  if (logQueue.length > 0) {
    const batch = logQueue.splice(0, logQueue.length);
    postOtlp(RUM_LOGS_URL, buildOtlpLogPayload(batch), { keepalive });
  }
}

function enqueueSpan(span) {
  spanQueue.push(span);
  if (spanQueue.length >= MAX_QUEUE_SIZE) {
    flushTelemetry();
  }
}

export function logBrowserEvent(severity, eventName, attrs = {}, traceCtx = null) {
  const sev = String(severity || 'INFO').toUpperCase();
  const body = {
    event: eventName,
    user: userCtx.user || undefined,
    ingress: userCtx.ingress || undefined,
    ...attrs
  };
  logQueue.push({
    timeMs: Date.now(),
    severity: sev,
    traceId: traceCtx?.traceId || activeParentCtx?.traceId || '',
    spanId: traceCtx?.spanId || activeParentCtx?.spanId || '',
    body,
    attributes: {
      'event.name': eventName,
      'enduser.id': userCtx.user || undefined,
      'lockdev.ingress': userCtx.ingress || undefined,
      ...attrs
    }
  });
  if (sev === 'ERROR' || logQueue.length >= MAX_QUEUE_SIZE) {
    flushTelemetry();
  }
}

export function getUserContext() {
  return { ...userCtx };
}

export function setUserContext(next) {
  if (!next || typeof next !== 'object') return;
  userCtx = {
    user: String(next.user || '').slice(0, 64),
    name: String(next.name || '').slice(0, 64),
    groups: String(next.groups || '').slice(0, 128),
    ingress: String(next.ingress || 'unknown').slice(0, 32)
  };
}

function drainUmamiQueue() {
  const umami = globalThis.window?.umami;
  if (!umami || identifyPending) return false;
  if (umamiDraining) return true;
  umamiDraining = true;

  const step = () => {
    if (identifyPending || umamiQueue.length === 0) {
      umamiDraining = false;
      return;
    }
    const item = umamiQueue.shift();
    let pending = null;
    try {
      if (item.type === 'identify' && typeof umami.identify === 'function') {
        pending = umami.identify(item.id, item.data);
      } else if (item.type === 'pageview' && typeof umami.track === 'function') {
        pending = umami.track();
      } else if (item.type === 'track' && typeof umami.track === 'function') {
        if (userCtx.ingress && (!item.props.ingress || item.props.ingress === 'unknown')) {
          item.props.ingress = userCtx.ingress;
        }
        pending = umami.track(item.name, item.props);
      }
    } catch (_) {}

    if (pending && typeof pending.then === 'function') {
      pending.then(step, step);
    } else {
      step();
    }
  };

  step();
  return true;
}

function scheduleUmamiDrain() {
  if (drainUmamiQueue()) {
    if (umamiDrainTimer) {
      clearInterval(umamiDrainTimer);
      umamiDrainTimer = null;
    }
    return;
  }
  if (umamiDrainTimer || typeof setInterval !== 'function') return;
  let attempts = 0;
  umamiDrainTimer = setInterval(() => {
    attempts += 1;
    if (drainUmamiQueue() || attempts >= 20) {
      clearInterval(umamiDrainTimer);
      umamiDrainTimer = null;
    }
  }, 500);
}

export function trackEvent(name, props = {}, { traceId = '' } = {}) {
  const cleanProps = {};
  for (const [k, v] of Object.entries(props || {})) {
    if (v !== undefined && v !== null && v !== '') cleanProps[k] = v;
  }
  if (traceId) cleanProps.trace_id = traceId;
  if (userCtx.ingress && !cleanProps.ingress) cleanProps.ingress = userCtx.ingress;
  umamiQueue.push({ type: 'track', name: String(name).slice(0, 50), props: cleanProps });
  if (umamiQueue.length > 50) umamiQueue.shift();
  scheduleUmamiDrain();
}

export function startSpan(name, attrs = {}, parentCtx = null) {
  const parent = parentCtx || activeParentCtx;
  const traceId = parent?.traceId || generateHexId(16);
  const spanId = generateHexId(8);
  const parentSpanId = parent?.spanId || '';
  const startMs = Date.now();
  const traceparent = formatTraceparent(traceId, spanId, true);
  let ended = false;

  return {
    traceId,
    spanId,
    parentSpanId,
    traceparent,
    end(extraAttrs = {}, { error = '' } = {}) {
      if (ended) return;
      ended = true;
      const endMs = Math.max(startMs, Date.now());
      enqueueSpan({
        traceId,
        spanId,
        parentSpanId,
        name,
        kind: 1, // INTERNAL
        startMs,
        endMs,
        attributes: { ...attrs, ...extraAttrs },
        statusCode: error ? 2 : 1,
        statusMessage: error || ''
      });
    }
  };
}

export async function withSpan(name, attrs, fn) {
  const span = startSpan(name, attrs);
  const prev = activeParentCtx;
  activeParentCtx = { traceId: span.traceId, spanId: span.spanId };
  try {
    const result = await fn(span);
    span.end();
    return result;
  } catch (err) {
    span.end({ 'error.type': err?.name || 'Error' }, { error: err?.message || String(err) });
    throw err;
  } finally {
    activeParentCtx = prev;
  }
}

function normalizeRoutePath(url) {
  try {
    const u = new URL(String(url), globalThis.location?.origin || 'https://sports.lockdev.com');
    return u.pathname;
  } catch (_) {
    return String(url || '').split('?')[0];
  }
}

export async function tracedFetch(url, init = {}, { spanName = '', attrs = {}, fetchImpl = globalThis.fetch } = {}) {
  const method = String(init?.method || 'GET').toUpperCase();
  const path = normalizeRoutePath(url);
  const parent = activeParentCtx;
  const traceId = parent?.traceId || generateHexId(16);
  const spanId = generateHexId(8);
  const traceparent = formatTraceparent(traceId, spanId, true);

  const headers = new Headers(init?.headers || {});
  if (!headers.has('traceparent')) {
    headers.set('traceparent', traceparent);
  }

  const startMs = Date.now();
  try {
    const res = await fetchImpl(url, { ...init, headers });
    const endMs = Math.max(startMs, Date.now());
    const status = Number(res?.status || 0);
    enqueueSpan({
      traceId,
      spanId,
      parentSpanId: parent?.spanId || '',
      name: spanName || `HTTP ${method} ${path}`,
      kind: 3, // CLIENT
      startMs,
      endMs,
      attributes: {
        'http.request.method': method,
        'url.path': path,
        'http.response.status_code': status,
        ...attrs
      },
      statusCode: status >= 500 || status === 0 ? 2 : 1,
      statusMessage: status >= 500 ? `HTTP ${status}` : ''
    });
    return res;
  } catch (err) {
    const endMs = Math.max(startMs, Date.now());
    enqueueSpan({
      traceId,
      spanId,
      parentSpanId: parent?.spanId || '',
      name: spanName || `HTTP ${method} ${path}`,
      kind: 3,
      startMs,
      endMs,
      attributes: {
        'http.request.method': method,
        'url.path': path,
        'error.type': err?.name || 'FetchError',
        ...attrs
      },
      statusCode: 2,
      statusMessage: err?.message || 'Network error'
    });
    throw err;
  }
}

export function identifyCurrentUser({ fetchImpl = globalThis.fetch, fallbackTimeoutMs = 1500 } = {}) {
  let completed = false;
  const finish = (me) => {
    if (completed) return;
    completed = true;
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    const prefix = [];
    if (me && typeof me === 'object') {
      setUserContext(me);
      if (userCtx.user) {
        prefix.push({
          type: 'identify',
          id: userCtx.user,
          data: {
            name: userCtx.name || userCtx.user,
            groups: userCtx.groups,
            ingress: userCtx.ingress
          }
        });
      }
    }
    prefix.push({ type: 'pageview' });
    umamiQueue.unshift(...prefix);
    identifyPending = false;
    scheduleUmamiDrain();
  };

  if (typeof fetchImpl !== 'function') {
    finish(null);
    return Promise.resolve();
  }

  identifyPending = true;
  let fallbackTimer =
    fallbackTimeoutMs > 0 && typeof setTimeout === 'function'
      ? setTimeout(() => finish(null), fallbackTimeoutMs)
      : null;

  return Promise.resolve()
    .then(() => fetchImpl(ME_URL, { cache: 'no-store', credentials: 'same-origin' }))
    .then((r) => (r && r.ok ? r.json() : null))
    .then((me) => finish(me))
    .catch(() => finish(null));
}

function maybeLoadReplayRecorder() {
  if (typeof globalThis.fetch !== 'function' || typeof document === 'undefined') return;
  const load = () => {
    globalThis.fetch(`/a/api/websites/${UMAMI_WEBSITE_ID}/recorder`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (!cfg?.enabled) return;
        if (document.querySelector('script[data-umami-recorder="1"]')) return;
        const s = document.createElement('script');
        s.defer = true;
        s.src = '/a/recorder.js';
        s.setAttribute('data-website-id', UMAMI_WEBSITE_ID);
        s.setAttribute('data-host-url', '/a');
        s.setAttribute('data-umami-recorder', '1');
        document.head.appendChild(s);
      })
      .catch(() => {});
  };
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(load, { timeout: 4000 });
  } else {
    setTimeout(load, 2000);
  }
}

function emitPageLoadSpan() {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return;
  const nav = performance.getEntriesByType('navigation')?.[0];
  if (!nav) return;
  const originMs = performance.timeOrigin || (Date.now() - nav.duration);
  const startMs = originMs + (nav.startTime || 0);
  const endMs = originMs + Math.max(nav.loadEventEnd || nav.domInteractive || nav.duration || 1, 1);
  enqueueSpan({
    traceId: generateHexId(16),
    spanId: generateHexId(8),
    name: 'browser.page_load',
    kind: 1,
    startMs,
    endMs,
    attributes: {
      'url.path': globalThis.location?.pathname || '/',
      'browser.ttfb_ms': Math.round(nav.responseStart - nav.requestStart),
      'browser.dom_interactive_ms': Math.round(nav.domInteractive),
      'browser.load_ms': Math.round(nav.loadEventEnd || nav.duration),
      'browser.transfer_bytes': Math.round(nav.transferSize || 0)
    },
    statusCode: 1
  });
}

export function initTelemetry() {
  if (initialized || typeof window === 'undefined' || typeof document === 'undefined') return;
  initialized = true;

  identifyCurrentUser();
  maybeLoadReplayRecorder();

  if (document.readyState === 'complete') {
    setTimeout(emitPageLoadSpan, 50);
  } else {
    window.addEventListener('load', () => setTimeout(emitPageLoadSpan, 50), { once: true });
  }

  // Delegated click tracking for Umami product analytics
  document.addEventListener('click', (ev) => {
    const target = ev.target?.closest?.('button, [role="button"], a[href]');
    if (!target) return;
    const action = target.dataset?.action || target.dataset?.sport || target.dataset?.streamFilter || '';
    const id = target.id || '';
    const label = (target.getAttribute('aria-label') || target.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 48);
    if (!id && !action && !label) return;
    trackEvent('ui_click', { id, action, label });
  }, { passive: true });

  // Global JS error capture → Loki (with trace_id) + Tempo error span + Umami
  window.addEventListener('error', (ev) => {
    const span = startSpan('browser.js_error', {
      'error.type': 'UncaughtError',
      'code.filepath': String(ev.filename || '').slice(0, 128),
      'code.lineno': Number(ev.lineno || 0)
    });
    const msg = String(ev.message || 'Uncaught browser error').slice(0, 200);
    span.end({}, { error: msg });
    logBrowserEvent('ERROR', 'js_error', { message: msg, source: ev.filename || '', line: ev.lineno || 0 }, span);
    trackEvent('js_error', { message: msg.slice(0, 100) }, { traceId: span.traceId });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const reason = ev.reason;
    const msg = String(reason?.message || reason || 'Unhandled promise rejection').slice(0, 200);
    const span = startSpan('browser.unhandled_rejection', { 'error.type': reason?.name || 'PromiseRejection' });
    span.end({}, { error: msg });
    logBrowserEvent('ERROR', 'unhandled_rejection', { message: msg }, span);
    trackEvent('js_error', { message: msg.slice(0, 100), kind: 'rejection' }, { traceId: span.traceId });
  });

  flushTimer = setInterval(() => flushTelemetry(), FLUSH_INTERVAL_MS);

  const flushOnExit = () => flushTelemetry({ keepalive: true });
  window.addEventListener('pagehide', flushOnExit);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushOnExit();
  });
}
