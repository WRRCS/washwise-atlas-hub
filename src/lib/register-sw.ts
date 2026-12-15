// Guarded service worker registration wrapper.
// Registers /sw.js only in production non-preview contexts. In dev/preview/iframe or ?sw=off,
// it unregisters any existing /sw.js so stale workers don't survive.
// Leaves /push-sw.js (web push messaging worker) untouched.

const APP_SW_PATH = "/sw.js";

function isRefusedContext(): boolean {
  if (!import.meta.env.PROD) return true;
  if (typeof window === "undefined") return true;
  try {
    if (window.top !== window.self) return true;
  } catch {
    return true;
  }
  const host = window.location.hostname.toLowerCase();
  const label=host.split('.')[0] ?? '';
  if (/\.(lovable\.app|gpt-eng\.com|gptengineer\.run)$/.test(host) && /^(?:id-preview|preview)(?:-[a-z0-9]+)?--.+$/.test(label)) return true;
  if (/^project--.+-dev\.(lovable\.app|gpt-eng\.com|gptengineer\.run)$/.test(host)) return true;
  if (host === "lovableproject.com" || host.endsWith(".lovableproject.com")) return true;
  if (host === "lovableproject-dev.com" || host.endsWith(".lovableproject-dev.com")) return true;
  if (host === "beta.lovable.dev" || host.endsWith(".beta.lovable.dev")) return true;
  if (new URLSearchParams(window.location.search).get("sw") === "off") return true;
  return false;
}

async function unregisterAppSW() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.allSettled(
      regs
        .filter((r) => {
          const url = r.active?.scriptURL || r.installing?.scriptURL || r.waiting?.scriptURL || "";
          return url.endsWith(APP_SW_PATH);
        })
        .map((r) => r.unregister()),
    );
  } catch {
    /* ignore */
  }
}

export async function registerAppSW() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (isRefusedContext()) {
    await unregisterAppSW();
    return;
  }
  try {
    const registration = await navigator.serviceWorker.register(APP_SW_PATH, { scope: "/" });
    if (!window.location.pathname.startsWith('/~oauth') && !window.location.pathname.startsWith('/api/')) {
      const cache = await caches.open(`workbox-runtime-${registration.scope}`);
      if (!(await cache.match(window.location.pathname))) await cache.add(window.location.pathname).catch(() => {});
    }
  } catch {
    /* ignore */
  }
}
