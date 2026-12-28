import { Capacitor } from '@capacitor/core';

const STORAGE_KEY = 'qalam_api_base_url';

export function isNativeCapacitor(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getNativeBackendUrl(): string {
  const envUrl = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  try {
    const saved = (localStorage.getItem(STORAGE_KEY) || '').trim().replace(/\/+$/, '');
    if (saved && /^https?:\/\//i.test(saved)) {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return envUrl;
  }
  return '';
}

export function setNativeBackendUrl(url: string): void {
  const clean = url.trim().replace(/\/+$/, '');
  try {
    if (!clean) {
      localStorage.removeItem(STORAGE_KEY);
    } else if (/^https?:\/\//i.test(clean)) {
      localStorage.setItem(STORAGE_KEY, clean);
    }
  } catch {
    // ignore storage errors
  }
}

export function resolveApiUrl(urlOrPath: string): string {
  if (!urlOrPath.startsWith('/api/')) return urlOrPath;
  const base = getNativeBackendUrl();
  if (base) return `${base}${urlOrPath}`;
  return urlOrPath;
}

export function getShareOrigin(): string {
  const base = getNativeBackendUrl();
  if (isNativeCapacitor() && base) {
    return base;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return base;
}

export async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

let interceptorInstalled = false;

export function installNativeApiFetchInterceptor(): void {
  if (interceptorInstalled || typeof window === 'undefined') return;
  interceptorInstalled = true;

  // Apply on both Capacitor and non-Capacitor web builds (e.g., Netlify) whenever a backend URL is configured
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const base = getNativeBackendUrl();
    if (!base) return originalFetch(input, init);
    if (typeof input === 'string' && input.startsWith('/api/')) {
      return originalFetch(resolveApiUrl(input), init);
    }
    if (input instanceof URL && input.pathname.startsWith('/api/') && input.origin === window.location.origin) {
      return originalFetch(resolveApiUrl(`${input.pathname}${input.search}`), init);
    }
    if (typeof Request !== 'undefined' && input instanceof Request) {
      try {
        const parsed = new URL(input.url, window.location.origin);
        if (parsed.pathname.startsWith('/api/') && parsed.origin === window.location.origin) {
          const rewritten = new Request(resolveApiUrl(`${parsed.pathname}${parsed.search}`), input);
          return originalFetch(rewritten, init);
        }
      } catch {
        // fallback to original
      }
    }
    return originalFetch(input, init);
  };
}
