export const STYLE_STORAGE_KEY = 'smart-sports-style';
export const STYLE_VARIANTS = ['default', 'minimal'];

export function normalizeStyleVariant(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (v === 'minimal' || v === 'min' || v === 'compact' || v === 'essentials' || v === '1' || v === 'true') {
    return 'minimal';
  }
  if (v === 'default' || v === 'full' || v === 'classic' || v === 'studio' || v === '0' || v === 'false') {
    return 'default';
  }
  return null;
}

export function resolveInitialStyle({ search = '', saved = '' } = {}) {
  if (search) {
    try {
      const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
      const fromQuery =
        normalizeStyleVariant(params.get('style')) ||
        normalizeStyleVariant(params.get('view')) ||
        normalizeStyleVariant(params.get('minimal'));
      if (fromQuery) return fromQuery;
    } catch (_) {}
  }
  return normalizeStyleVariant(saved) || 'default';
}

export function buildStyleUrl(href, style) {
  if (!href) return null;
  try {
    const url = new URL(href);
    url.searchParams.delete('view');
    url.searchParams.delete('minimal');
    if (style === 'minimal') {
      url.searchParams.set('style', 'minimal');
    } else {
      url.searchParams.delete('style');
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch (_) {
    return null;
  }
}
