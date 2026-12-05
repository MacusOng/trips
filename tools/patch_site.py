"""Post-export patch: make the exported Shinylive site work offline and look right on a phone.
Usage: python3 tools/patch_site.py <export dir>   (run after `shinylive export`)

Shinylive registers its own service worker (shinylive-sw.js) with caching turned off.
We prepend a fetch handler that runs first and:
  - serves index.html / app.json network-first, falling back to the saved copy (so updates still arrive),
  - serves the versioned runtime (shinylive/, Pyodide CDN) cache-first,
  - keeps map tiles you have viewed (capped).
App-internal requests (app_*/ and the socket shim) are left to Shinylive.
Cache names start with Shinylive's own prefix so its cleanup step keeps them."""
import pathlib, sys

OFFLINE = r"""// ---- trip app offline layer (added by tools/patch_site.py) ----
const tripCache = (k) => version + cacheName + "-trip-" + k;
const TILE_MAX = 800;
async function tripCacheFirst(req, name) {
  const cache = await caches.open(tripCache(name));
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") {
    cache.put(req, res.clone());
    if (name === "tiles") cache.keys().then(ks => { if (ks.length > TILE_MAX) ks.slice(0, ks.length - TILE_MAX).forEach(k => cache.delete(k)); });
  }
  return res;
}
async function tripNetworkFirst(req) {
  const cache = await caches.open(tripCache("shell"));
  try {
    const res = await Promise.race([fetch(req, { cache: "no-cache" }), new Promise((_, no) => setTimeout(() => no(new Error("slow")), 5000))]);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (e) {
    const hit = await cache.match(req, { ignoreSearch: true });
    return hit || new Response("Offline, and this page is not saved yet. Open the app once with signal.", { status: 503 });
  }
}
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    const base = self.location.pathname.replace(/[^/]*$/, "");
    if (!url.pathname.startsWith(base) || /\/app_[^/]+\//.test(url.pathname) ||
        url.pathname.endsWith("/shinylive-inject-socket.js") || url.pathname === "/esbuild") return;
    if (url.searchParams.get("coi") === "1" || req.referrer.includes("coi=1")) return;
    event.stopImmediatePropagation();
    event.respondWith(url.pathname.startsWith(base + "shinylive/") || url.pathname.startsWith(base + "ocr/") ? tripCacheFirst(req, "runtime") : tripNetworkFirst(req));
  } else if ((url.hostname === "server.arcgisonline.com" || url.hostname.endsWith("tile.openstreetmap.org"))) {
    event.stopImmediatePropagation();
    event.respondWith(tripCacheFirst(req, "tiles"));
  } else if (url.hostname === "cdn.jsdelivr.net" && url.pathname.startsWith("/pyodide/")) {
    event.stopImmediatePropagation();
    event.respondWith(tripCacheFirst(req, "runtime"));
  }
});
// ---- end trip app offline layer ----
"""

HEAD = """<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Trips">
<meta name="theme-color" content="#070C16">
<script>try{var t=localStorage.getItem("tripapp_theme")||"midnight",c={midnight:"#0B1220",desert:"#F3E9D8",forest:"#0F1A14",contrast:"#000",light:"#FBFAF6"}[t]||"#0B1220";document.documentElement.style.background=c;}catch(e){}</script>
"""

site = pathlib.Path(sys.argv[1])
sw = site / "shinylive-sw.js"
s = sw.read_text()
if "trip app offline layer" not in s:
    # Listeners fire in registration order, so ours must be registered before Shinylive's fetch listener.
    i = s.index('self.addEventListener("fetch"')
    sw.write_text(s[:i] + OFFLINE + s[i:])
idx = site / "index.html"
h = idx.read_text()
if "apple-mobile-web-app-capable" not in h:
    h = h.replace("<head>", "<head>\n" + HEAD, 1)
    h = h.replace("<title>Shiny App</title>", "<title>Trips</title>")
    idx.write_text(h)
print("patched", site)
