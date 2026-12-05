// Trip app browser helpers: decrypt vault (WebCrypto), local storage state, Leaflet maps.
(function () {
  const PASS_KEY = "tripapp_pass", STATE_KEY = "tripapp_state", THEME_KEY = "tripapp_theme";
  let VAULT = null, TRIPS = {}, maps = {}, pending = {};
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };
  function state() { try { return JSON.parse(ls.get(STATE_KEY)) || {}; } catch (e) { return {}; } }
  function save(s) { ls.set(STATE_KEY, JSON.stringify(s)); Shiny.setInputValue("state", JSON.stringify(s), { priority: "event" }); }

  async function decryptOne(pass, e) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: b64(e.salt), iterations: e.iter, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(e.iv) }, key, b64(e.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }

  async function open(pass, remember, quiet) {
    const msg = document.getElementById("unlock_msg");
    try {
      const out = {};
      for (const [k, e] of Object.entries(VAULT)) { const t = await decryptOne(pass, e); out[t.id] = t; }
      TRIPS = out;
      if (remember) ls.set(PASS_KEY, pass);
      document.body.classList.add("unlocked");
      const d = new Date(), iso = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      Shiny.setInputValue("today", iso);
      Shiny.setInputValue("state", JSON.stringify(state()));
      Shiny.setInputValue("trips_json", JSON.stringify(out));
    } catch (err) {
      if (!quiet && msg) msg.textContent = "Wrong passphrase — try again.";
      ls.del(PASS_KEY);
    }
  }

  // ---------- themes
  const THEMES = { midnight: ["dark", "#070C16"], desert: ["light", "#6B3E26"], forest: ["dark", "#0A120D"],
                   contrast: ["dark", "#000000"], light: ["light", "#1F2A30"] };
  function applyTheme(t) {
    if (!THEMES[t]) t = "midnight";
    const h = document.documentElement;
    h.dataset.theme = t; h.setAttribute("data-bs-theme", THEMES[t][0]);
    ls.set(THEME_KEY, t);
    const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = THEMES[t][1];
    const sel = document.getElementById("theme_pick"); if (sel) sel.value = t;
    try { parent.document.documentElement.style.background = THEMES[t][1]; parent.document.body.style.background = THEMES[t][1]; } catch (e) {}
  }
  applyTheme(ls.get(THEME_KEY));
  document.addEventListener("DOMContentLoaded", () => {
    applyTheme(ls.get(THEME_KEY));
    const off = () => document.body.classList.toggle("offline", !navigator.onLine);
    window.addEventListener("online", off); window.addEventListener("offline", off); off();
  });

  // ---------- weather + daylight (Open-Meteo, no key; last result saved for offline)
  const WX = [[0, "☀️", "Clear"], [1, "🌤", "Mostly clear"], [2, "⛅", "Partly cloudy"], [3, "☁️", "Cloudy"],
    [45, "🌫", "Fog"], [51, "🌦", "Drizzle"], [56, "🧊", "Freezing drizzle"], [61, "🌧", "Rain"], [66, "🧊", "Freezing rain"],
    [71, "🌨", "Snow"], [80, "🌦", "Showers"], [85, "🌨", "Snow showers"], [95, "⛈", "Thunder"]];
  const wxOf = c => { let r = WX[0]; for (const w of WX) if (c >= w[0]) r = w; return r; };
  const hm = iso => iso.slice(11, 16);
  async function weather(m) {
    const el = document.getElementById("wx"); if (!el) return;
    if (!m || !m.city) { el.innerHTML = ""; return; }
    const key = "tripapp_wx_" + m.city;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${m.lat}&longitude=${m.lon}` +
      "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m" +
      "&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,daylight_duration,precipitation_probability_max" +
      "&timezone=auto&forecast_days=4";
    let data = null, savedAt = null, prev = null;
    try { prev = JSON.parse(ls.get(key)); } catch (e) {}
    if (prev && Date.now() - prev.at < 30 * 60000) data = prev.data;  // fresh enough: skip the network
    if (!data) try { const r = await fetch(url); if (r.ok) { data = await r.json(); ls.set(key, JSON.stringify({ at: Date.now(), data })); } } catch (e) {}
    if (!data) { try { const s = JSON.parse(ls.get(key)); data = s.data; savedAt = s.at; } catch (e) {} }
    if (!data) { el.innerHTML = `<div class="wx muted">🌐 Weather for ${m.city} loads when you have signal.</div>`; return; }
    const c = data.current, d = data.daily, [, ic, lab] = wxOf(c.weather_code);
    const dl = d.daylight_duration[0], dh = Math.floor(dl / 3600), dm = Math.round(dl % 3600 / 60);
    const days = d.time.slice(1, 4).map((t, i) => {
      const [, di] = wxOf(d.weather_code[i + 1]);
      const wd = new Date(t + "T12:00").toLocaleDateString("en-GB", { weekday: "short" });
      return `<div><span>${wd}</span>${di}<b>${Math.round(d.temperature_2m_max[i + 1])}°</b><small>${Math.round(d.temperature_2m_min[i + 1])}° · ${d.precipitation_probability_max[i + 1] ?? 0}%</small></div>`;
    }).join("");
    const stamp = savedAt ? `<div class="ms">Saved ${new Date(savedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} — no signal now</div>` : "";
    el.innerHTML = `<div class="wx"><div class="wn"><div class="wi">${ic}</div><div><div class="wt">${Math.round(c.temperature_2m)}° <small>feels ${Math.round(c.apparent_temperature)}°</small></div>` +
      `<div class="muted">${m.city} · ${lab} · wind ${Math.round(c.wind_speed_10m)} km/h</div></div></div>` +
      `<div class="sun">🌅 ${hm(d.sunrise[0])} → 🌇 ${hm(d.sunset[0])} · <b>${dh}h ${dm}m</b> of daylight</div>` +
      `<div class="w3">${days}</div>${stamp}</div>`;
  }

  // ---------- receipts: photo -> on-device OCR (Tesseract, loaded on first use) -> prefill the form
  const CITY_CUR = { "Reykjavík": "ISK", "Amsterdam": "EUR", "Berlin": "EUR", "Potsdam": "EUR", "Vancouver": "CAD", "Penang": "MYR" };
  const CAT_HINTS = [[/bónus|krónan|albert heijn|\bah\b|jumbo|lidl|aldi|rewe|edeka|netto|penny|kaufland|spar|bäcker|bakker|café|cafe|restaurant|imbiss|kebab|pizza|coffee|kaffi|glühwein|starbucks|burger|mcdonald|kfc|subway|tim hortons|wendy|domino|döner|falafel|snack|frites|bakery|bistro|grill|sushi|ramen|noodle|kopitiam|mamak/i, "Food"],
    [/\bns\b|gvb|bvg|\bdb\b|deutsche bahn|strætó|flybus|ov-?chip|ticket|fahrkarte|taxi|uber|bolt/i, "Transit"],
    [/museum|museu|eintritt|entree|admission|zoo|artis|palace|schloss|tour/i, "Entry"],
    [/souvenir|gift|jellycat|ampelmann|kadewe|book|buch|boek|penninn/i, "Souvenir"]];
  let ocrWorker = null, pendingRid = "";
  const ocrBase = () => { try { return new URL("ocr/", parent.location.href).href; } catch (e) { return new URL("../ocr/", location.href).href; } };
  function loadScript(src) { return new Promise((ok, no) => { const t = document.createElement("script"); t.src = src; t.onload = ok; t.onerror = no; document.head.appendChild(t); }); }
  async function getOcr(msg) {
    if (ocrWorker) return ocrWorker;
    const base = ocrBase();
    if (!window.Tesseract) await loadScript(base + "tesseract.min.js");
    ocrWorker = await Tesseract.createWorker("eng", 1, {
      workerPath: base + "worker.min.js", corePath: base, langPath: base, workerBlobURL: true,
      logger: m => { if (m.status && m.progress != null) msg(`${m.status.replace("recognizing text", "Reading receipt")} ${Math.round(m.progress * 100)}%`); } });
    return ocrWorker;
  }
  function idb() { return new Promise((ok, no) => { const r = indexedDB.open("tripapp", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("receipts"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
  async function idbDo(mode, fn) { const db = await idb(); return new Promise((ok, no) => {
    const tx = db.transaction("receipts", mode), st = tx.objectStore("receipts"), q = fn(st);
    tx.oncomplete = () => ok(q && q.result); tx.onerror = () => no(tx.error); }); }
  function shrink(img, max, gray) {
    const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement("canvas");
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const x = c.getContext("2d"); if (gray) x.filter = "grayscale(1) contrast(1.4)"; x.drawImage(img, 0, 0, c.width, c.height); return c;
  }
  const num = s => parseFloat(s.replace(/\s/g, "").replace(/[.,](?=\d{3}\b)/g, "").replace(",", "."));
  function parseReceipt(text) {
    const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
    const money = /(\d{1,3}(?:[ .,]\d{3})*[.,]\d{2}|\d{1,7}[.,]\d{2})(?!\d)/g;
    const KEY = /(total|summe|gesamt|totaal|te betalen|zu zahlen|samtals|alls|grand|amount due|betrag|subtotal)/i;
    let best = null;
    for (const l of lines) if (KEY.test(l)) { const m = [...l.matchAll(money)]; if (m.length) { const v = num(m[m.length - 1][1]);
      if (!/subtotal/i.test(l) || !best) best = v; } }
    let isk = null;  // Icelandic receipts often have no decimals: "Samtals 4.590"
    if (best == null) for (const l of lines) if (KEY.test(l)) { const m = l.match(/(\d{1,3}(?:[.,]\d{3})+|\d{3,6})\s*(kr|isk)?\s*$/i); if (m) { isk = num(m[1].replace(/[.,]/g, "")); break; } }
    if (best == null && isk == null) { const all = [...text.matchAll(money)].map(m => num(m[1])).filter(v => v < 5000); if (all.length) best = Math.max(...all); }
    const merchant = (lines.find(l => /[A-Za-zÀ-ÿ]{3,}/.test(l) && !/^(rechnung|receipt|kassenbon|bon|kvittun|invoice)/i.test(l)) || "").replace(/[^\p{L}\p{N} &'.\-]/gu, "").trim().slice(0, 40);
    let cat = "Other"; for (const [re, c] of CAT_HINTS) if (re.test(text)) { cat = c; break; }
    return { total: best ?? isk, merchant, cat };
  }
  const setField = (id, v) => { const el = document.getElementById(id); if (el && v != null) $(el).val(v).trigger("change"); };
  const sBox = () => document.getElementById("scan_box"), sMsg = t => { const m = document.getElementById("scan_msg"); if (m) m.textContent = t; };

  // ---------- alert / SMS / Wallet text -> form
  const CUR_RE = [[/€|\beur\b|euro/i, "EUR"], [/\bisk\b|\bkr\.?(?=\s|\d|$)/i, "ISK"], [/\bmyr\b|\brm\s?\d/i, "MYR"],
                  [/\busd\b|us\$/i, "USD"], [/\bcad\b|c\$|ca\$|\$/i, "CAD"]];
  function parseAlert(t) {
    const amt = t.match(/(?:€|\$|kr\.?|rm|eur|isk|cad|usd|myr)\s?(\d{1,3}(?:[ ,.]\d{3})*(?:[.,]\d{2})?|\d+(?:[.,]\d{2})?)|(\d{1,3}(?:[ ,.]\d{3})*(?:[.,]\d{2})|\d+[.,]\d{2}|\d{1,3}(?:[.,]\d{3})+|\d+)\s?(?:€|eur|isk|kr|cad|usd|myr)/i);
    let cur = null; for (const [re, c] of CUR_RE) if (re.test(t)) { cur = c; break; }
    let v = null;
    if (amt) { const raw = amt[1] || amt[2]; v = /[.,]\d{2}$/.test(raw) ? num(raw) : parseFloat(raw.replace(/[ ,.]/g, "")); }
    const m = t.match(/\b(?:at|bei|hjá|bij|to|merchant:?)\s+([A-Za-zÀ-ÿ0-9&'.\- ]{2,40}?)(?=\s+(?:on|was|for|with|using|am|op|með)\b|[.,;\n]|$)/i);
    let cat = "Other"; for (const [re, c] of CAT_HINTS) if (re.test(t)) { cat = c; break; }
    return { amt: v, cur, merchant: m ? m[1].trim() : "", cat, card: /3604|5033|card|karte|kort|visa|mastercard|apple pay|google pay/i.test(t) };
  }

  window.TripApp = {
    fromText() {
      const t = (document.getElementById("alert_txt").value || "").trim(), msg = document.getElementById("paste_msg");
      if (!t) return;
      const r = parseAlert(t);
      if (r.amt != null) setField("amt", r.amt);
      setField("cur", r.cur || (window.__city && CITY_CUR[window.__city]) || "EUR");
      setField("cat", r.cat); if (r.merchant) setField("note", r.merchant); setField("pay", r.card ? "Card" : "Cash");
      msg.textContent = r.amt != null ? `Found ${r.amt} ${r.cur || ""}${r.merchant ? " at " + r.merchant : ""} — check, then Add.` : "No amount found — type it in.";
    },
    sendLog() {
      const s = state(), tid = window.__tid, ex = (s.expenses || {})[tid] || [], todo = ex.filter(e => !e.sent);
      if (!todo.length || !window.__logmail) return;
      const clean = v => String(v ?? "").replace(/[|\n\r]/g, " ");
      const lines = todo.map(e => ["TRIPLOG", e.id, e.date, e.amt, e.cur, e.cat, e.pay || "", clean(e.note), e.rid ? "photo" : ""].join("|"));
      const body = "Trip app log — leave the lines below as they are.\n\n" + lines.join("\n") + "\n";
      const subj = `[Trip log] ${todo.length} expense${todo.length > 1 ? "s" : ""} · ${todo[0].date}`;
      todo.forEach(e => e.sent = true); save(s);
      const url = `mailto:${window.__logmail}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(body)}`;
      const a = document.createElement("a"); a.href = url; a.target = "_top"; document.body.appendChild(a); a.click(); a.remove();
    },
    async scan(input) {
      const f = input.files && input.files[0]; input.value = ""; if (!f) return;
      const img = await createImageBitmap(f, { imageOrientation: "from-image" });
      const keep = shrink(img, 1000, false), blob = await new Promise(r => keep.toBlob(r, "image/jpeg", .6));
      pendingRid = "r" + Date.now(); await idbDo("readwrite", st => st.put(blob, pendingRid));
      Shiny.setInputValue("rid", pendingRid);
      document.getElementById("scan_prev").src = URL.createObjectURL(blob); sBox().classList.add("on");
      sMsg("Loading the receipt reader… (first time ~11 MB, then saved)");
      try {
        const w = await getOcr(sMsg); sMsg("Reading receipt…");
        const { data } = await w.recognize(shrink(img, 1800, true));
        const r = parseReceipt(data.text);
        if (r.total != null) setField("amt", r.total);
        if (window.__city && CITY_CUR[window.__city]) setField("cur", CITY_CUR[window.__city]);
        setField("cat", r.cat); if (r.merchant) setField("note", r.merchant);
        sMsg(r.total != null ? `Found ${r.total}${r.merchant ? " at " + r.merchant : ""} — check it, then tap Add.` : "Couldn't find the total — type it in, the photo is kept.");
      } catch (e) { console.error("receipt OCR failed", e); sMsg("Couldn't read it here (no signal on first use?). Type the amount — the photo is kept."); }
    },
    clearScan() {
      if (pendingRid) idbDo("readwrite", st => st.delete(pendingRid));
      pendingRid = ""; Shiny.setInputValue("rid", ""); sBox().classList.remove("on"); sMsg("");
    },
    async showReceipt(rid) {
      const blob = await idbDo("readonly", st => st.get(rid));
      if (!blob) { alert("That photo isn't on this phone."); return; }
      const o = document.createElement("div"); o.className = "rcview"; o.onclick = () => o.remove();
      o.innerHTML = `<img src="${URL.createObjectURL(blob)}"><div>Tap to close</div>`; document.body.appendChild(o);
    },
    setTheme(t) { applyTheme(t); retile(); },
    day(d) { if (d) Shiny.setInputValue("day", d, { priority: "event" }); },
    lang(code) { Shiny.setInputValue("goto_lang", code, { priority: "event" }); },
    unlock() {
      const p = document.getElementById("pass").value;
      if (p) open(p, document.getElementById("remember").checked, false);
    },
    lock() { ls.del(PASS_KEY); location.reload(); },
    toggle(kind, id, on) {
      const s = state(), tid = window.__tid;
      s[kind] = s[kind] || {}; s[kind][tid] = s[kind][tid] || {}; s[kind][tid][id] = on; save(s);
    },
    habit(day, i, on) {
      const s = state(), tid = window.__tid;
      s.habits = s.habits || {}; s.habits[tid] = s.habits[tid] || {}; s.habits[tid][day] = s.habits[tid][day] || {};
      s.habits[tid][day][i] = on; save(s);
    },
    delExpense(i) {
      if (!confirm("Delete this expense?")) return;
      const s = state(), tid = window.__tid, gone = (s.expenses[tid] || []).splice(i, 1)[0]; save(s);
      if (gone && gone.rid) idbDo("readwrite", st => st.delete(gone.rid));
    },
    exportCSV() {
      const s = state(), rows = [["trip", "date", "amount", "currency", "category", "paid", "note", "receipt"]];
      for (const [tid, ex] of Object.entries(s.expenses || {})) for (const e of ex)
        rows.push([tid, e.date, e.amt, e.cur, e.cat, e.pay || "", (e.note || "").replace(/"/g, "'"), e.rid ? "photo on phone" : ""]);
      const csv = rows.map(r => r.map(v => `"${v}"`).join(",")).join("\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      a.download = "trip_spend_" + new Date().toISOString().slice(0, 10) + ".csv"; a.click();
    },
  };

  // Esri basemaps (no key); dark themes get Dark Gray + labels. Any tile error falls back to OpenStreetMap.
  const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/";
  const isDark = () => document.documentElement.getAttribute("data-bs-theme") === "dark";
  const OSM = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  const MODE_KEY = "tripapp_mapmode";
  function setTiles(mp) {
    [mp._base, mp._ref, mp._ref2].forEach(l => l && mp.removeLayer(l)); mp._ref = mp._ref2 = null;
    const sat = ls.get(MODE_KEY) === "sat", dark = isDark(), o = { crossOrigin: true, maxZoom: 19 };
    let url, native = 19, attr = "Tiles © Esri";
    if (mp._fallback) { url = OSM; attr = "© OpenStreetMap"; }
    else if (sat) url = ESRI + "World_Imagery/MapServer/tile/{z}/{y}/{x}";
    else { url = ESRI + (dark ? "Canvas/World_Dark_Gray_Base" : "World_Street_Map") + "/MapServer/tile/{z}/{y}/{x}"; native = dark ? 16 : 19; }
    mp._base = L.tileLayer(url, { ...o, maxNativeZoom: native, attribution: attr }).addTo(mp);
    let errs = 0;
    mp._base.on("tileerror", () => { if (!mp._fallback && ++errs >= 3) { mp._fallback = true; setTiles(mp); } });
    if (mp._fallback) return;
    if (sat) {
      mp._ref = L.tileLayer(ESRI + "Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", { ...o, pane: "overlayPane" }).addTo(mp);
      mp._ref2 = L.tileLayer(ESRI + "Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}", { ...o, pane: "overlayPane", opacity: .7 }).addTo(mp);
    } else if (dark) mp._ref = L.tileLayer(ESRI + "Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { ...o, maxNativeZoom: 16, pane: "overlayPane" }).addTo(mp);
    if (mp._btn) mp._btn.textContent = sat ? "🗺 Map" : "🛰 Satellite";
  }
  function addModeButton(mp) {
    const C = L.Control.extend({ options: { position: "topright" }, onAdd() {
      const b = L.DomUtil.create("button", "mapmode"); b.type = "button";
      L.DomEvent.disableClickPropagation(b);
      b.onclick = () => { ls.set(MODE_KEY, ls.get(MODE_KEY) === "sat" ? "map" : "sat"); retile(); };
      mp._btn = b; return b; } });
    new C().addTo(mp);
  }
  function retile() { Object.values(maps).forEach(setTiles); }

  // live clocks — "here" follows the phone's time zone, which updates with your location
  const CLOCKS = [["Vancouver", "America/Vancouver"], ["Kuala Lumpur", "Asia/Kuala_Lumpur"], ["Berlin", "Europe/Berlin"]];
  const offMin = (tz, d) => {
    const s = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(d)
      .find(p => p.type === "timeZoneName").value.replace("GMT", "");
    if (!s) return 0;
    const [h, mm] = s.split(":"); return parseInt(h) * 60 + Math.sign(parseInt(h) || 1) * (parseInt(mm) || 0);
  };
  function tick() {
    const el = document.getElementById("clocks"); if (!el) return;
    const now = new Date(), here = Intl.DateTimeFormat().resolvedOptions().timeZone, hOff = offMin(here, now);
    const ymd = tz => now.toLocaleDateString("en-CA", { timeZone: tz });
    const cell = (name, tz, isHere) => {
      const t = now.toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
      const dd = ymd(tz) > ymd(here) ? " · tmrw" : ymd(tz) < ymd(here) ? " · yday" : "";
      const diff = (offMin(tz, now) - hOff) / 60;
      const rel = isHere ? "you" : diff === 0 ? "same" : (diff > 0 ? "+" : "−") + Math.abs(diff) + "h";
      return `<div class="clk${isHere ? " here" : ""}"><span>${isHere ? "📍 " : ""}${name}</span><b>${t}</b><small>${rel}${dd}</small></div>`;
    };
    const known = CLOCKS.some(c => c[1] === here);
    const cells = CLOCKS.map(c => cell(c[0], c[1], c[1] === here));
    if (!known) cells.unshift(cell(here.split("/").pop().replace(/_/g, " "), here, true));
    el.innerHTML = cells.join("");
  }
  document.addEventListener("DOMContentLoaded", () => { tick(); setInterval(tick, 1000); });

  function drawMap(m) {
    const el = document.getElementById(m.div);
    if (!el || !window.L) { pending[m.div] = m; return; }
    if (!m.pts.length) { el.style.display = "none"; return; }
    el.style.display = "block";
    if (!maps[m.div]) {
      maps[m.div] = L.map(el, { zoomControl: true });
      addModeButton(maps[m.div]); setTiles(maps[m.div]);
      maps[m.div]._lay = L.layerGroup().addTo(maps[m.div]);
    }
    const map = maps[m.div], lay = map._lay; lay.clearLayers();
    const ll = [], seen = {};
    m.pts.forEach((p, i) => {
      const k = p.lat + "," + p.lon; ll.push([p.lat, p.lon]);
      const n = seen[k] ? seen[k] : (seen[k] = Object.keys(seen).length + 1);
      L.marker([p.lat, p.lon], { icon: L.divIcon({ className: "pin", html: `<span style="background:${m.color}">${n}</span>`, iconSize: [24, 24] }) })
        .bindPopup(`<b>${p.place}</b><br>${p.label}`).addTo(lay);
    });
    L.polyline(ll, { color: m.color, weight: 3, opacity: .6, dashArray: "6 6" }).addTo(lay);
    setTimeout(() => { map.invalidateSize(); map.fitBounds(L.latLngBounds(ll).pad(0.2), { maxZoom: 15 }); }, 60);
  }

  document.addEventListener("shown.bs.tab", () => {
    Object.values(maps).forEach(mp => setTimeout(() => mp.invalidateSize(), 50));
    Object.values(pending).forEach(drawMap); pending = {};
  });

  $(document).on("shiny:connected", () => {
    Shiny.addCustomMessageHandler("enc", v => {
      VAULT = v;
      const p = ls.get(PASS_KEY);
      if (p) open(p, true, true);
    });
    Shiny.setInputValue("ready", Date.now());
    Shiny.addCustomMessageHandler("map", drawMap);
    Shiny.addCustomMessageHandler("wx", weather);
    Shiny.addCustomMessageHandler("city", c => { window.__city = c; });
    Shiny.addCustomMessageHandler("tid", t => { window.__tid = t; });
    Shiny.addCustomMessageHandler("logmail", m => { window.__logmail = m; });
    Shiny.addCustomMessageHandler("add_expense", e => {
      const s = state(), tid = window.__tid;
      e.id = e.id || ("e" + Date.now().toString(36)); e.at = new Date().toISOString().slice(11, 16);
      s.expenses = s.expenses || {}; s.expenses[tid] = s.expenses[tid] || []; s.expenses[tid].push(e); save(s);
      const a = document.getElementById("amt"); if (a) a.value = "";
      if (e.rid) { pendingRid = ""; Shiny.setInputValue("rid", ""); const b = sBox(); if (b) b.classList.remove("on"); sMsg(""); }
    });
  });
  // next-up nudge on Today (a reminder, not a strict schedule)
  function nextUp() {
    const box = document.getElementById("nextup"); if (!box) return;
    const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
    const items = [...document.querySelectorAll("#today .stops li")].map(li => {
      const m = (li.dataset.t || "").match(/(\d{1,2}):(\d{2})/);
      return m ? { t: +m[1] * 60 + +m[2], hm: m[0], txt: li.dataset.txt, done: li.classList.contains("done") } : null;
    }).filter(Boolean);
    const nxt = items.find(x => !x.done);
    const fmt = d => d >= 60 ? `${Math.floor(d / 60)} h ${d % 60} min` : `${d} min`;
    let html = "", cls = "nextup";
    if (!items.length) { box.style.display = "none"; return; }
    if (!nxt) { html = "✅ All timed stops done — enjoy the rest of the day."; cls += " ok"; }
    else if (nxt.t > mins) {
      const d = nxt.t - mins;
      html = `⏭ <b>Next: ${nxt.hm}</b> ${nxt.txt} — in ${fmt(d)}`;
      if (d <= 20) { html += " · <b>time to start moving</b>"; cls += " soon"; }
    } else if (mins - nxt.t <= 30) { html = `📍 <b>Now: ${nxt.hm}</b> ${nxt.txt} — tick it off when you're done.`; cls += " now"; }
    else { html = `⏰ <b>Running behind</b> — ${nxt.txt} was at ${nxt.hm}. Move on, or tick it off / skip it.`; cls += " late"; }
    box.className = cls; box.style.display = "block"; box.innerHTML = html;
  }
  setInterval(nextUp, 30000);
  $(document).on("shiny:value", e => { if (e.name === "today") setTimeout(nextUp, 30); });

  // packing: remember which sections are open across re-renders
  const packOpen = {};
  document.addEventListener("toggle", e => { if (e.target.classList && e.target.classList.contains("psec")) packOpen[e.target.id] = e.target.open; }, true);
  $(document).on("shiny:value", e => {
    if (e.name === "packing") setTimeout(() => { for (const [id, o] of Object.entries(packOpen)) { const d = document.getElementById(id); if (d) d.open = o; } }, 0);
  });

  // date strip: keep the picked day in view; swipe the day's plan to move a day
  $(document).on("shiny:value", e => {
    if (e.name === "day_picker") setTimeout(() => {
      const strip = document.getElementById("daystrip"), on = strip && strip.querySelector(".dchip.on");
      if (on) strip.scrollTo({ left: on.offsetLeft - strip.clientWidth / 2 + on.clientWidth / 2, behavior: "smooth" });
    }, 30);
  });
  let sx = null, sy = null;
  document.addEventListener("touchstart", e => { if (e.target.closest("#day_swipe")) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; } else sx = null; }, { passive: true });
  document.addEventListener("touchend", e => {
    if (sx === null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
    if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.6) return;
    const strip = document.getElementById("daystrip"); if (!strip) return;
    window.TripApp.day(dx < 0 ? strip.dataset.next : strip.dataset.prev);
  }, { passive: true });
  document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.id === "pass") window.TripApp.unlock(); });
})();
