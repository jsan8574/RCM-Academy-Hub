// Module window: modules from approved websites open through the platform's own address
// (https://<platform>/m/<website>/...), served by the Cloudflare "module window" Worker.
// Then the platform can see a module's final screen and record completion automatically.
// The approved websites are set in Cloudflare (ALLOWED_HOSTS); this asks the Worker for them.
// Without the Worker (e.g. not set up yet) the list is empty and modules open directly, as before.

let hostsPromise = null;

export function loadWindowHosts() {
  hostsPromise ??= fetch("/m/_hosts", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : { hosts: [] }))
    .then((d) => (Array.isArray(d?.hosts) ? d.hosts : []))
    .catch(() => []);
  return hostsPromise;
}

const allowed = (hosts, host) => hosts.some((a) => (a.startsWith(".") ? host.endsWith(a) : host === a));

// The address to open a module at: through the window when its website is approved
export function viaWindow(url, hosts) {
  try {
    const u = new URL(url);
    if (u.origin === location.origin) return url;
    const host = u.hostname.toLowerCase();
    if (u.protocol !== "https:" || !allowed(hosts, host)) return url;
    return `${location.origin}/m/${host}${u.pathname}${u.search}${u.hash}`;
  } catch { return url; }
}

// Can the platform see this module's screen (same website, or through the window)?
export function canTrack(url, hosts) {
  try { return new URL(viaWindow(url, hosts)).origin === location.origin; } catch { return false; }
}
