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
  let syncTimer = null;
  function save(s) {
    ls.set(STATE_KEY, JSON.stringify(s)); Shiny.setInputValue("state", JSON.stringify(s), { priority: "event" });
    clearTimeout(syncTimer); syncTimer = setTimeout(() => window.TripApp && window.TripApp.ghSync(false), 8000);
  }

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
    const off = () => { document.body.classList.toggle("offline", !navigator.onLine); if (navigator.onLine && window.TripApp) setTimeout(() => window.TripApp.ghSync(false), 2000); };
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
  const CAT_HINTS = [[/penninn|eymundsson|book|buch|boek|bücher|boekhandel|dussmann|athenaeum|american book|stationery|papeterie|schreibwaren/i, "Books & stationery"],
    [/hostel|clink|generator|a&o|agoda|booking\.com|hotel|airbnb|bunk/i, "Lodging"],
    [/city ?card|museumkaart|welcome ?card|museum ?pass|72 ?h|48 ?h|24 ?h pass/i, "Passes"],
    [/baggage|luggage|bag fee|atm fee|service fee|surcharge/i, "Fees / baggage"],
    [/bónus|bonus|krónan|kronan|albert heijn|\bah\b|jumbo|lidl|aldi|rewe|edeka|netto|penny|kaufland|spar|dirk|coop|10-11|1011|grocer|supermarket|supermarkt/i, "Groceries"],
    [/bäcker|bakker|café|cafe|caphe|restaurant|imbiss|kebab|pizza|coffee|kaffi|glühwein|burger|mcdonald|kfc|subway|tim hortons|wendy|domino|döner|falafel|snack|frites|bakery|bistro|grill|sushi|ramen|noodle|kopitiam|mamak|barinn|pylsur|kitchen/i, "Eating out"],
    [/\bns\b|gvb|bvg|\bdb\b|deutsche bahn|strætó|flybus|ov-?chip|fahrkarte|taxi|uber|bolt|schiphol/i, "Transit"],
    [/museum|museu|eintritt|entree|admission|zoo|artis|palace|schloss|tour|ticket/i, "Entry"],
    [/souvenir|gift|jellycat|ampelmann|kadewe|magnet|mug|t-?shirt/i, "Souvenir"]];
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
    // company = first real line at the top (skip greetings / "receipt" headers / lines that are mostly digits)
    const HEAD = /^(rechnung|receipt|kassenbon|bon|kvittun|kassakvittun|invoice|welcome|velkomin|willkommen|welkom|copy|afrit|kopie|tax invoice)\b/i;
    const mIdx = lines.findIndex(l => /[A-Za-zÀ-ÿ]{3,}/.test(l) && !HEAD.test(l) && (l.replace(/[^A-Za-zÀ-ÿ]/g, "").length >= l.replace(/\s/g, "").length / 2));
    const merchant = (mIdx >= 0 ? lines[mIdx] : "").replace(/[^\p{L}\p{N} &'.\-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 40);
    // items = priced lines between the header and the total
    const SKIP = /(total|summe|gesamt|totaal|samtals|alls|subtotal|zwischensumme|vsk|vat|mwst|btw|ust|tax|steuer|kort|card|karte|visa|mastercard|maestro|debit|change|rückgeld|wisselgeld|cash|bar|reiðufé|greitt|paid|date|datum|dags|kl\.|uhr|tel|kt\.|www|@|iban|terminal|auth|trans|beleg|kassi|kasse)/i;
    const kIdx = lines.findIndex(l => KEY.test(l));
    const items = [];
    for (let i = mIdx + 1; i < (kIdx > mIdx ? kIdx : lines.length) && items.length < 5; i++) {
      const l = lines[i]; if (SKIP.test(l)) continue;
      if (!/(\d[.,]\d{2}|\d{3,})\s*(kr|€|eur|isk|[a-z])?\s*$/i.test(l)) continue;       // must end in a price
      const name = l.replace(/(\d{1,3}(?:[ .,]\d{3})*(?:[.,]\d{2})?)\s*(kr|€|eur|isk|[a-z])?\s*$/i, "")
                    .replace(/^\s*\d+\s*[x×*]\s*/i, "").replace(/\s+\d+\s*[x×*]\s*\d.*$/i, "").replace(/[^\p{L}\p{N} &'.\-+%]/gu, " ").replace(/\s+/g, " ").trim();
      if (name.replace(/[^\p{L}]/gu, "").length >= 3) items.push(name.slice(0, 30));
    }
    // date on the receipt (day-first in Europe), only if it falls in the trip window
    let date = null;
    const dm = text.match(/\b(20\d\d)-(\d{2})-(\d{2})\b/) || text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/);
    if (dm) {
      let y, mo, d;
      if (dm[1].length === 4) [y, mo, d] = [+dm[1], +dm[2], +dm[3]]; else [d, mo, y] = [+dm[1], +dm[2], +dm[3] < 100 ? 2000 + +dm[3] : +dm[3]];
      const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && iso >= "2026-12-01" && iso <= "2027-02-28") date = iso;
    }
    let cat = "Other"; for (const [re, c] of CAT_HINTS) if (re.test(text)) { cat = c; break; }
    return { total: best ?? isk, merchant, items: items.join(", "), date, cat };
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

  // ---------- journal + souvenirs helpers

  // ---------- books: photo -> barcode/ISBN (BarcodeDetector or OCR) -> Google Books / Open Library -> prefill
  const bMsg = t => { const m = document.getElementById("b_scan"); if (m) m.textContent = t; };
  const bVal = id => ((document.getElementById(id) || {}).value || "").trim();
  const bSet = (id, v) => { const el = document.getElementById(id); if (el && v && (!el.value.trim() || el.value === el.dataset.autov)) { el.value = v; el.dataset.autov = v; } };
  function isbnOk(d) {
    if (/^97[89]\d{10}$/.test(d)) { let t = 0; for (let i = 0; i < 12; i++) t += +d[i] * (i % 2 ? 3 : 1); return (10 - t % 10) % 10 === +d[12]; }
    if (/^\d{9}[\dX]$/.test(d)) { let t = 0; for (let i = 0; i < 10; i++) t += (d[i] === "X" ? 10 : +d[i]) * (10 - i); return t % 11 === 0; }
    return false;
  }
  function findIsbn(text) {
    const t = text.toUpperCase().replace(/[OÖ](?=\d)|(?<=\d)[OÖ]/g, "0").replace(/(?<=\d)[IL|]|[IL|](?=\d)/g, "1");
    for (const m of t.matchAll(/(97[89][\d\-– ]{10,17}|\b\d[\d\-– ]{8,12}[\dX]\b)/g)) {
      const d = m[1].replace(/[^\dX]/g, ""); if (isbnOk(d)) return d;
    }
    return "";
  }
  function findPrice(text) {
    const m = text.match(/(?:€|EUR)\s?(\d{1,3}[.,]\d{2})|(\d{1,3}[.,]\d{2})\s?(?:€|EUR)/i)
      || text.match(/(?:\(D\)|\bD\b)\s?(\d{1,3}[.,]\d{2})/);
    return m ? parseFloat((m[1] || m[2]).replace(",", ".")) : null;
  }
  async function lookupBook(q) {
    try {
      const r = await fetch("https://www.googleapis.com/books/v1/volumes?maxResults=1&q=" + encodeURIComponent(q));
      const v = ((await r.json()).items || [])[0]; if (v) { const i = v.volumeInfo || {};
        return { title: [i.title, i.subtitle].filter(Boolean).join(": "), author: (i.authors || []).join(", "), year: (i.publishedDate || "").slice(0, 4) }; }
    } catch (e) {}
    const isbn = (q.match(/^isbn:(\S+)/) || [])[1]; if (!isbn) return null;
    try {
      const r = await fetch(`https://openlibrary.org/api/books?format=json&jscmd=data&bibkeys=ISBN:${isbn}`);
      const v = (await r.json())["ISBN:" + isbn]; if (v) return { title: v.title, author: (v.authors || []).map(a => a.name).join(", "), year: (v.publish_date || "").slice(-4) };
    } catch (e) {}
    return null;
  }
  function coverGuess(text) {
    const lines = text.split("\n").map(l => l.replace(/[^\p{L}\p{N}'’&:,.\- ]/gu, "").trim())
      .filter(l => (l.match(/\p{L}/gu) || []).length >= 3 && !/isbn|verlag|€|eur\b|www\.|roman$/i.test(l));
    return lines.slice(0, 3).join(" ").split(/\s+/).slice(0, 8).join(" ");
  }
  async function readBook(file) {
    const img = await createImageBitmap(file, { imageOrientation: "from-image" });
    let isbn = "", text = "";
    if ("BarcodeDetector" in window) {
      try { const bd = new BarcodeDetector({ formats: ["ean_13"] });
        for (const c of await bd.detect(shrink(img, 1600, false))) if (isbnOk(c.rawValue) && /^97[89]/.test(c.rawValue)) { isbn = c.rawValue; break; }
      } catch (e) {}
    }
    if (!isbn) {
      bMsg("Loading the reader… (first time ~11 MB, then saved)");
      const w = await getOcr(t => bMsg(t.replace("Reading receipt", "Reading book")));
      bMsg("Reading book…"); text = (await w.recognize(shrink(img, 1800, true))).data.text;
      isbn = findIsbn(text);
      const pr = findPrice(text); if (pr != null && !bVal("b_amt")) bSet("b_amt", String(pr));
    }
    let hit = null, how = "";
    if (isbn) { bMsg(`ISBN ${isbn} — looking it up…`); hit = await lookupBook("isbn:" + isbn); how = "ISBN " + isbn; }
    if (!hit && text) { const g = coverGuess(text); if (g) { bMsg("Searching for the cover text…"); hit = await lookupBook(g); how = "cover text (best guess)"; } }
    if (isbn) { const n = document.getElementById("b_note"); if (n && !/isbn/i.test(n.value)) n.value = (n.value ? n.value + " · " : "") + "ISBN " + isbn; }
    if (hit) { bSet("b_title", hit.title); bSet("b_author", hit.author);
      bMsg(`✓ Found from ${how}: ${hit.title}${hit.author ? " — " + hit.author : ""}${hit.year ? " (" + hit.year + ")" : ""}. Check it, then Save.`); }
    else if (isbn) bMsg(`ISBN ${isbn} saved, but no match online (no signal?). Type the title, or try again later.`);
    else if (text) { bSet("b_title", coverGuess(text).slice(0, 80)); bMsg("Couldn't match it online — filled what I could read. Tip: snap the barcode on the back."); }
    else bMsg("Nothing readable — type it in. Tip: snap the barcode on the back.");
  }
  let giftRid = "", bookRids = [];
  function renderBookPend() {
    const box = document.getElementById("b_pend"); if (!box) return;
    box.innerHTML = bookRids.map(r => `<span class="jth" data-rid="${r}"><img alt=""><a href="#" onclick="TripApp.dropBookPhoto('${r}');return false">✕</a></span>`).join("")
      + (bookRids.length ? `<div class="ms w-100">${bookRids.length} photo${bookRids.length > 1 ? "s" : ""} will be saved with this book.</div>` : "");
    fillThumbs();
  }
  async function savePhoto(file, max) {
    const img = await createImageBitmap(file, { imageOrientation: "from-image" });
    const c = shrink(img, max || 1280, false), blob = await new Promise(r => c.toBlob(r, "image/jpeg", .7));
    const rid = "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await idbDo("readwrite", st => st.put(blob, rid)); return rid;
  }
  // a day = { mood, photos, at, notes:[{id, at, lt, text (original, never changed), refined?, rat?, edited?, eat?}] }
  function jMigrate(e, d) {
    if (!e) return e;
    if (e.text) { e.notes = e.notes || []; if (!e.notes.some(n => n.id === "n-" + d)) e.notes.unshift({ id: "n-" + d, at: e.at || d + "T12:00:00Z", text: e.text }); }
    delete e.text; return e;
  }
  function jEntry(s, d) { const tid = window.__tid; s.journal = s.journal || {}; s.journal[tid] = s.journal[tid] || {}; return jMigrate(s.journal[tid][d] = s.journal[tid][d] || { photos: [] }, d); }
  const pickedMoods = box => (box.dataset.moods || "").split("|").filter(Boolean);
  function grabEditor(e) {   // day emoji only — note text is saved only by "Save entry"
    const md = document.querySelector(".moodbox");
    if (md && md.dataset.touched) { const m = pickedMoods(md); e.moods = m; e.mood = m.join(""); }
    e.at = new Date().toISOString();
  }
  const JDRAFT = "tripapp_jdraft", JDRAFT_PH = "tripapp_jdraft_ph"; let jFlash = "";
  const pendPh = () => { try { return JSON.parse(ls.get(JDRAFT_PH) || "[]"); } catch (e) { return []; } };
  function renderPend() {
    const box = document.getElementById("jpend"); if (!box) return;
    const ids = pendPh();
    box.innerHTML = ids.map(r => `<span class="jth" data-rid="${r}"><img alt=""><a href="#" onclick="TripApp.dropPending('${r}');return false">✕</a></span>`).join("")
      + (ids.length ? `<div class="ms w-100">${ids.length} photo${ids.length > 1 ? "s" : ""} will be saved with this note.</div>` : "");
    fillThumbs();
  }
  function nStamp(n) { return [n.eat || "", n.rat || "", n.at || "", n.askat || ""].sort().pop(); }
  function mergeNotes(a, b, dead) {
    const m = new Map();
    for (const n of [...(a || []), ...(b || [])]) { if (!n.id || dead.includes(n.id)) continue; const o = m.get(n.id); if (!o || nStamp(n) > nStamp(o)) m.set(n.id, n); }
    return [...m.values()].sort((x, y) => (x.at || "").localeCompare(y.at || ""));
  }
  async function fillThumbs() {
    for (const el of document.querySelectorAll(".jth[data-rid]")) {
      const img = el.querySelector("img"); if (!img || img.src) continue;
      try { const b = await idbDo("readonly", st => st.get(el.dataset.rid)); if (b) img.src = URL.createObjectURL(b); } catch (e) {}
      if (!el.closest(".src")) img.onclick = ev => { ev.stopPropagation(); window.TripApp.showReceipt(el.dataset.rid); };   // badges open all photos
    }
  }
  $(document).on("shiny:value", e => {
    if (e.name === "journal" || e.name === "spend") setTimeout(fillThumbs, 30);
    if (e.name === "books_ui") setTimeout(renderBookPend, 30);
    if (e.name === "journal") setTimeout(() => {
      const tx = document.getElementById("jtext"); if (tx && !tx.value) tx.value = ls.get(JDRAFT) || "";
      const m = document.getElementById("jmsg"); if (m && jFlash) { m.textContent = jFlash; jFlash = ""; }
      renderPend();
    }, 30);
  });
  function pushExpense(e) {
    const s = state(), tid = window.__tid;
    e.id = e.id || ("e" + Date.now().toString(36)); e.at = new Date().toISOString().slice(11, 16);
    s.expenses = s.expenses || {}; s.expenses[tid] = s.expenses[tid] || []; s.expenses[tid].push(e); return s;
  }
  const blobToData = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
  const escH = x => String(x ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // ---------- GitHub backup (private repo; key stays on this phone)
  const GH_KEY = "tripapp_gh", GH_SHA = "tripapp_gh_sha", GH_UP = "tripapp_gh_photos", GH_AT = "tripapp_gh_at";
  let ghBusy = false;
  const b64u = str => { const bytes = new TextEncoder().encode(str); let bin = ""; bytes.forEach(b => bin += String.fromCharCode(b)); return btoa(bin); };
  const unb64u = b => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\n/g, "")), c => c.charCodeAt(0)));
  const blobB64 = b => new Promise(r => { const f = new FileReader(); f.onload = () => r(String(f.result).split(",")[1]); f.readAsDataURL(b); });
  function ghStatus(msg) {
    const el = document.getElementById("gh_status"); if (!el) return;
    if (msg) { el.textContent = msg; return; }
    const at = ls.get(GH_AT);
    try { taskLine(); } catch (e) {}
    el.textContent = !ls.get(GH_KEY) ? "not connected" : at ? "synced " + new Date(+at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "connected";
  }
  async function gh(method, path, body) {
    const r = await fetch(`https://api.github.com/repos/${window.__ghrepo}/contents/${path}`, {
      method, cache: "no-store",
      headers: { Authorization: "Bearer " + ls.get(GH_KEY), Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      body: body ? JSON.stringify(body) : undefined });
    if (r.status === 404 && method === "GET") return null;
    if (!r.ok) throw new Error(r.status + " " + ((await r.json().catch(() => ({}))).message || ""));
    return r.json();
  }
  async function ghRaw(path) {   // file body as text (works past the 1 MB JSON limit)
    const r = await fetch(`https://api.github.com/repos/${window.__ghrepo}/contents/${path}`, { cache: "no-store",
      headers: { Authorization: "Bearer " + ls.get(GH_KEY), Accept: "application/vnd.github.raw", "X-GitHub-Api-Version": "2022-11-28" } });
    if (!r.ok) throw new Error(r.status + " raw"); return r.text();
  }
  // passes: back up the already-encrypted images + labels; the passphrase never leaves the phone
  async function ghSyncPasses(base) {
    const vf = await gh("GET", `${base}/passes/vault.json`);
    let V = vf ? JSON.parse(unb64u(vf.content)) : null;
    if (V && !ls.get(PP_CHECK)) { ls.set(PP_SALT, V.salt); ls.set(PP_CHECK, V.check); }   // fresh phone: same passphrase as the backup
    if (!ls.get(PP_CHECK)) return;
    if (V && (V.salt !== ls.get(PP_SALT) || V.check !== ls.get(PP_CHECK))) { console.warn("passes: this phone uses a different passes passphrase than the backup — not syncing passes"); return; }
    const tomb = JSON.parse(ls.get(PP_DEL) || "[]");
    const dead = new Set([...((V && V.deleted) || []), ...tomb]);
    if (!V || tomb.some(t => !(V.deleted || []).includes(t))) {
      V = { salt: ls.get(PP_SALT), check: ls.get(PP_CHECK), deleted: [...dead], note: "Encrypted on the phone (AES-GCM, PBKDF2 310k). Useless without the passes passphrase." };
      await gh("PUT", `${base}/passes/vault.json`, { message: "passes vault", content: b64u(JSON.stringify(V, null, 1)), ...(vf ? { sha: vf.sha } : {}) });
    }
    const listing = (await gh("GET", `${base}/passes`)) || [];
    const rmap = new Map((Array.isArray(listing) ? listing : []).filter(f => /^pass_.+\.json$/.test(f.name)).map(f => [f.name.slice(0, -5), f.sha]));
    const up = new Set(JSON.parse(ls.get(GH_PPUP) || "[]"));
    const local = ((await idbDo("readonly", st => st.getAllKeys())) || []).filter(k => String(k).startsWith("pass:"));
    let pulled = 0;
    for (const k of local) {
      const fn = k.replace(":", "_");
      if (dead.has(k)) { await idbDo("readwrite", st => st.delete(k)); continue; }
      if (up.has(k) && rmap.has(fn)) continue;
      const r = await idbDo("readonly", st => st.get(k)); if (!r || !r.m) continue;   // labelled the next time Passes is unlocked
      const parts = ['{"iv":"', toB64(r.iv), '","type":"', r.type || "image/jpeg", '","m":"', r.m, '","ct":"', await blobB64(new Blob([r.ct])), '"'];
      if (r.pages && r.pages.length) {   // extra pages, each encrypted on its own
        parts.push(',"pages":[');
        for (let n = 0; n < r.pages.length; n++) { const g = r.pages[n];
          parts.push((n ? "," : "") + '{"iv":"', toB64(g.iv), '","type":"', g.type || "image/jpeg", '","ct":"', await blobB64(new Blob([g.ct])), '"}'); }
        parts.push(']');
      }
      parts.push('}');
      const body = new Blob(parts);
      await gh("PUT", `${base}/passes/${fn}.json`, { message: "pass (encrypted)", content: await blobB64(body), ...(rmap.has(fn) ? { sha: rmap.get(fn) } : {}) });
      up.add(k); ls.set(GH_PPUP, JSON.stringify([...up]));
    }
    const have = new Set(local);
    for (const [fn, sha] of rmap) {
      const k = fn.replace("_", ":");
      if (dead.has(k)) { await gh("DELETE", `${base}/passes/${fn}.json`, { message: "pass deleted", sha }); continue; }
      if (have.has(k)) continue;
      const o = JSON.parse(await ghRaw(`${base}/passes/${fn}.json`));
      await idbDo("readwrite", st => st.put({ iv: b64(o.iv), ct: b64(o.ct).buffer, type: o.type, m: o.m,
        ...(o.pages ? { pages: o.pages.map(g => ({ iv: b64(g.iv), ct: b64(g.ct).buffer, type: g.type })) } : {}) }, k));
      up.add(k); pulled++;
    }
    ls.set(GH_PPUP, JSON.stringify([...up]));
    if (pulled && ppKey) renderPasses();
  }
  // merge this phone's data with the backup: nothing is lost, deletions stick, newer journal text wins
  function mergeInto(s, tid, p) {
    const del = (s.deleted = s.deleted || {})[tid] = s.deleted[tid] || { expenses: [], gifts: [] };
    const pd = p.deleted || { expenses: [], gifts: [] };
    del.expenses = [...new Set([...del.expenses, ...(pd.expenses || [])])]; del.gifts = [...new Set([...del.gifts, ...(pd.gifts || [])])];
    const byId = (loc, rem, dead) => {
      const m = new Map(); for (const x of rem || []) if (x.id) m.set(x.id, x);
      const out = []; const seen = new Set();
      for (const x of loc || []) {
        if (x.id && dead.includes(x.id)) continue;
        const r = x.id && m.get(x.id);   // an edit made on another device wins if it's newer
        out.push(r && (r.edited || "") > (x.edited || "") ? r : x); if (x.id) seen.add(x.id);
      }
      for (const [id, x] of m) if (!seen.has(id) && !dead.includes(id)) out.push(x);
      return out.sort((a, b) => (a.date + (a.at || "")).localeCompare(b.date + (b.at || "")));
    };
    s.expenses = s.expenses || {}; s.expenses[tid] = byId(s.expenses[tid], p.expenses, del.expenses);
    s.gifts = s.gifts || {}; s.gifts[tid] = byId(s.gifts[tid], p.gifts, del.gifts);
    del.books = [...new Set([...(del.books || []), ...(pd.books || [])])];
    s.books = s.books || {}; s.books[tid] = byId(s.books[tid], p.books, del.books);
    const deadN = del.notes = [...new Set([...(del.notes || []), ...(pd.notes || [])])];
    s.journal = s.journal || {}; const lj = s.journal[tid] = s.journal[tid] || {};
    for (const d of new Set([...Object.keys(lj), ...Object.keys(p.journal || {})])) {
      const a = jMigrate(lj[d] ? { ...lj[d] } : null, d), b = jMigrate(p.journal && p.journal[d] ? JSON.parse(JSON.stringify(p.journal[d])) : null, d);
      const newer = !a ? b : !b ? a : ((b.at || "") > (a.at || "") ? b : a);
      lj[d] = { ...newer, photos: [...new Set([...((a && a.photos) || []), ...((b && b.photos) || [])])],
                notes: mergeNotes(a && a.notes, b && b.notes, deadN) };
    }
    del.eatsx = [...new Set([...(del.eatsx || []), ...(pd.eatsx || [])])];
    s.eatsx = s.eatsx || {}; s.eatsx[tid] = byId(s.eatsx[tid], p.eatsx, del.eatsx);
    for (const k of ["checks", "stops", "pack", "eats", "adhoc", "moves", "order", "later", "retime", "eatnotes"]) { s[k] = s[k] || {}; s[k][tid] = { ...(p[k] || {}), ...(s[k][tid] || {}) }; }
    s.habits = s.habits || {}; const lh = s.habits[tid] = s.habits[tid] || {};
    for (const [d, h] of Object.entries(p.habits || {})) lh[d] = { ...h, ...(lh[d] || {}) };
    s.snotes = s.snotes || {}; const ln = s.snotes[tid] = s.snotes[tid] || {};   // stop comments: newest wins
    for (const [k, n] of Object.entries(p.snotes || {})) if (!ln[k] || ((n && n.at) || "") > ((ln[k] && ln[k].at) || "")) ln[k] = n;
    return s;
  }
  // what you actually did each day (ticked / skipped stops) so the nightly day story can use it
  function dayCtx(s, tid) {
    const t = TRIPS && TRIPS[tid]; if (!t) return {};
    const ticks = (s.stops || {})[tid] || {}, d0 = new Date(), today = new Date(d0.getTime() - d0.getTimezoneOffset() * 60000).toISOString().slice(0, 10), out = {};
    for (const d of t.days || []) {
      if (d.date > today) continue;
      const done = [], skipped = [], notes = [];
      (d.stops || []).forEach((st, i) => { const v = ticks[`${d.date}_${i}`], line = `${st.time || ""} ${String(st.text || "").slice(0, 110)}`.trim();
        const c = (((s.snotes || {})[tid] || {})[`${d.date}_${i}`] || {}).text, l2 = c ? `${line} — his note: ${c}` : line;
        if (v === "skip") skipped.push(l2); else if (v) done.push(l2); else if (c) notes.push(l2); });
      out[d.date] = { city: d.city, title: d.title, done, skipped, notes };
    }
    return out;
  }
  const exRids = e => (e.rids && e.rids.length ? e.rids : (e.rid ? [e.rid] : []));   // all receipt photos of an expense
  let pendingMore = [];   // extra photos for the receipt being added
  function renderMore() {
    const box = document.getElementById("scan_more"); if (!box) return;
    box.innerHTML = pendingMore.map(r => `<span class="jth" data-rid="${r}"><img alt=""><a href="#" onclick="TripApp.dropMore('${r}');return false">✕</a></span>`).join("");
    fillThumbs(); Shiny.setInputValue("rid_more", pendingMore.join(","));
  }
  function photoIds(s) {
    const ids = new Set();
    for (const t of Object.values(s.expenses || {})) for (const e of t) for (const r of exRids(e)) ids.add(r);
    for (const t of Object.values(s.gifts || {})) for (const g of t) if (g.rid) ids.add(g.rid);
    for (const t of Object.values(s.books || {})) for (const b of t) for (const r of b.rids || []) ids.add(r);
    for (const t of Object.values(s.journal || {})) for (const e of Object.values(t)) {
      for (const r of e.photos || []) ids.add(r);
      for (const n of e.notes || []) for (const r of n.photos || []) ids.add(r);
    }
    return [...ids];
  }

  // ---------- Passes: on this phone only, AES-GCM with a SECOND passphrase (never sent anywhere)
  const PP_SALT = "tripapp_pp_salt", PP_CHECK = "tripapp_pp_check", PP_META = "tripapp_passes";
  const PP_DEL = "tripapp_pp_del", GH_PPUP = "tripapp_gh_passes";   // deleted pass ids · passes already backed up
  const ppUpDrop = id => { const u = new Set(JSON.parse(ls.get(GH_PPUP) || "[]")); u.delete(id); ls.set(GH_PPUP, JSON.stringify([...u])); };
  let ppKey = null, ppFilter = null, ppTimer = null;
  const rnd = n => crypto.getRandomValues(new Uint8Array(n));
  const toB64 = u => btoa(String.fromCharCode(...new Uint8Array(u)));
  async function ppDerive(pass, salt) {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function encB(key, bytes) { const iv = rnd(12); return { iv, ct: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes) }; }
  async function decB(key, o) { return crypto.subtle.decrypt({ name: "AES-GCM", iv: o.iv }, key, o.ct); }
  async function encS(key, str) { const o = await encB(key, new TextEncoder().encode(str)); return toB64(o.iv) + "." + toB64(o.ct); }
  async function decS(key, s) { const [a, b] = s.split("."); return new TextDecoder().decode(await decB(key, { iv: b64(a), ct: b64(b) })); }
  async function ppMeta() { const m = ls.get(PP_META); return m ? JSON.parse(await decS(ppKey, m)) : []; }
  async function ppSaveMeta(list) {
    const v = await encS(ppKey, JSON.stringify(list));
    try { localStorage.setItem(PP_META, v); } catch (e) { alert("Couldn't save the passes list — this phone's browser storage is full. Tell Claude."); }
  }
  function ppArm() { clearTimeout(ppTimer); ppTimer = setTimeout(() => window.TripApp.ppLock(), 5 * 60000); }
  async function renderPasses() {
    const root = document.getElementById("passes_root"); if (!root) return;
    if (!ppKey) {
      const fresh = !ls.get(PP_CHECK);
      root.innerHTML = `<div class="card p-3 pplock"><h4>🔒 Passes</h4>
        ${fresh && ls.get(PP_META) ? '<div class="alert alert-warning small">⚠️ This phone already has saved passes, but its passphrase check is missing. Do NOT create a new passphrase — ask Claude first.</div>' : ""}
        <p class="muted small">${fresh ? "Create a second passphrase just for boarding passes and tickets. It stays on this phone and is never sent anywhere — if you forget it, the passes can't be recovered (re-add them from the airline app)." : "Enter your passes passphrase."}</p>
        <input type="password" id="pp1" class="form-control mb-2" placeholder="Passes passphrase" autocomplete="new-password">
        ${fresh ? '<input type="password" id="pp2" class="form-control mb-2" placeholder="Repeat it" autocomplete="new-password">' : ""}
        <button class="btn btn-primary w-100" onclick="TripApp.ppUnlock()">${fresh ? "Create & unlock" : "Unlock"}</button>
        <div id="ppmsg" class="text-danger small mt-2"></div></div>`;
      return;
    }
    ppArm();
    let list = await ppMeta();
    // each stored pass carries its own encrypted label (m) so the backup can rebuild the list on any phone
    let stored = [];
    try { stored = ((await idbDo("readonly", st => st.getAllKeys())) || []).filter(k => String(k).startsWith("pass:")); } catch (e) {}
    let changed = false; const byId = new Map(list.map(p => [p.id, p])), npg = {};
    for (const k of stored) {
      const r = await idbDo("readonly", st => st.get(k)); if (!r) continue;
      npg[k] = 1 + ((r.pages || []).length);
      const p = byId.get(k);
      if (p && !r.m) { r.m = await encS(ppKey, JSON.stringify({ title: p.title, date: p.date })); await idbDo("readwrite", st => st.put(r, k)); ppUpDrop(k); }
      else if (!p && r.m) { try { const m = JSON.parse(await decS(ppKey, r.m)); const np = { id: k, title: m.title, date: m.date }; list.push(np); byId.set(k, np); changed = true; } catch (e) {} }
    }
    const have = new Set(stored); const before = list.length; list = list.filter(p => have.has(p.id)); if (list.length !== before) changed = true;
    if (changed) await ppSaveMeta(list);
    list.sort((a, b) => (a.date + a.title).localeCompare(b.date + b.title));
    const known = new Set(list.map(p => p.id)), orphans = stored.filter(k => !known.has(k));
    const d = new Date(), today = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const shown = ppFilter ? list.filter(p => p.date === ppFilter) : list;
    const nice = x => new Date(x + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
    let h = `<div class="d-flex justify-content-between align-items-center mb-2"><b>🎫 Passes ${ppFilter ? "· " + nice(ppFilter) : ""}</b>
      <span>${ppFilter ? '<a href="#" onclick="TripApp.openPasses(null);return false">show all</a> · ' : ""}<a href="#" onclick="TripApp.ppLock();return false">🔒 lock</a></span></div>`;
    h += shown.length ? shown.map(p => `<div class="pass" onclick="TripApp.ppShow('${p.id}')"><div><b>${escH(p.title)}</b><div class="ms">${nice(p.date)}${npg[p.id] > 1 ? ` · ${npg[p.id]} pages` : ""}</div></div><span>Show ›</span></div>`).join("")
                      : (ppFilter && list.length
                          ? `<div class="card p-3 mb-2"><b>No passes for ${nice(ppFilter)}.</b> You have <b>${list.length}</b> pass${list.length > 1 ? "es" : ""} on other days — <a href="#" onclick="TripApp.openPasses(null);return false">show all ›</a></div>`
                          : `<p class="muted">No passes${ppFilter ? " for this day" : ""} yet.</p>`);
    if (orphans.length) h += `<div class="card p-3 mt-2 border-warning"><b>🛟 Found ${orphans.length} saved pass image${orphans.length > 1 ? "s" : ""} missing from the list</b>
      <div class="ms">They're still stored (encrypted) on this phone. Restore them — you can rename them afterwards.</div>
      <button class="btn btn-warning w-100 mt-2" onclick="TripApp.ppRecover()">Restore ${orphans.length} pass${orphans.length > 1 ? "es" : ""}</button></div>`;
    h += `<div class="ms mt-2">On this phone: ${list.length} in the list · ${stored.length} encrypted pass image${stored.length === 1 ? "" : "s"} stored</div>`;
    h += `<div class="card p-3 mt-3"><b>Add a pass</b>
      <input id="pp_title" class="form-control mt-2" placeholder="e.g. FI696 YVR→KEF boarding pass">
      <input id="pp_date" type="date" class="form-control mt-2" value="${ppFilter || today}">
      <label class="btn btn-outline-secondary w-100 mt-2">📷 Choose screenshots / photos (pick several for a multi-page pass)<input type="file" accept="image/*" multiple hidden onchange="TripApp.ppAdd(this)"></label>
      <div class="ms">Encrypted with your passes passphrase on this phone, then backed up (still encrypted) to your private GitHub repo — GitHub never sees the image or the passphrase.</div></div>`;
    root.innerHTML = h;
  }
  document.addEventListener("shown.bs.tab", e => { if (e.target && e.target.dataset && e.target.dataset.value === "passes") renderPasses(); });

  window.TripApp = {
    tm(k, v) { Shiny.setInputValue("tm_" + k, v, { priority: "event" }); },
    tmCat(c) {   // tap a treemap tile / legend row → its items (tap again to close)
      const cur = window.__tmCat || ""; const nx = c && c !== cur ? c : "";
      window.__tmCat = nx; window.__tmScroll = !!nx;
      Shiny.setInputValue("tm_cat", nx, { priority: "event" });
    },
    async ppUnlock() {
      const p1 = (document.getElementById("pp1") || {}).value || "", p2el = document.getElementById("pp2"), msg = document.getElementById("ppmsg");
      if (p1.length < 6) { msg.textContent = "Use at least 6 characters."; return; }
      try {
        if (p2el) {
          if (p1 !== p2el.value) { msg.textContent = "The two don't match."; return; }
          const salt = rnd(16); ls.set(PP_SALT, toB64(salt));
          ppKey = await ppDerive(p1, salt); ls.set(PP_CHECK, await encS(ppKey, "passes-ok"));
        } else {
          const k = await ppDerive(p1, b64(ls.get(PP_SALT)));
          if (await decS(k, ls.get(PP_CHECK)) !== "passes-ok") throw 0; ppKey = k;
        }
        renderPasses();
      } catch (e) { ppKey = null; msg.textContent = "Wrong passphrase."; }
    },
    ppLock() { ppKey = null; clearTimeout(ppTimer); const v = document.querySelector(".ppview"); if (v) v.remove(); renderPasses(); },
    openPasses(d) { ppFilter = d; const a = document.querySelector('a[data-value="passes"]'); if (a) a.click(); renderPasses(); },
    async ppAdd(input) {
      const files = [...(input.files || [])]; input.value = ""; if (!files.length || !ppKey) return;
      const f = files[0];
      const title = (document.getElementById("pp_title").value || "Pass").trim(), date = document.getElementById("pp_date").value;
      const id = "pass:" + Date.now().toString(36);
      const enc = await encB(ppKey, await f.arrayBuffer());
      const m = await encS(ppKey, JSON.stringify({ title, date }));
      const pages = [];
      for (const g of files.slice(1)) { const e2 = await encB(ppKey, await g.arrayBuffer()); pages.push({ iv: e2.iv, ct: e2.ct, type: g.type || "image/jpeg" }); }
      await idbDo("readwrite", st => st.put({ iv: enc.iv, ct: enc.ct, type: f.type || "image/jpeg", m, ...(pages.length ? { pages } : {}) }, id));
      const list = await ppMeta(); list.push({ id, title, date }); await ppSaveMeta(list); renderPasses();
      setTimeout(() => window.TripApp.ghSync(false), 1500);
    },
    async ppShow(id) {
      if (!ppKey) return; ppArm();
      const o = await idbDo("readonly", st => st.get(id)); if (!o) { alert("Pass not found on this phone."); return; }
      const urls = [URL.createObjectURL(new Blob([await decB(ppKey, o)], { type: o.type }))];
      for (const g of o.pages || []) urls.push(URL.createObjectURL(new Blob([await decB(ppKey, g)], { type: g.type })));
      const old = document.querySelector(".ppview"); if (old) old.remove();
      const v = document.createElement("div"); v.className = "ppview" + (urls.length > 1 ? " multi" : "");
      v.innerHTML = `<div class="pppages">${urls.map((u, n) => `<figure><img src="${u}">${urls.length > 1 ? `<figcaption>${n + 1} / ${urls.length}${n ? ` · <a href="#" onclick="TripApp.ppPageDel('${id}',${n - 1});return false">remove page</a>` : ""}</figcaption>` : ""}</figure>`).join("")}</div>
        <div class="ppbar"><button class="btn btn-light" onclick="this.closest('.ppview').remove()">Close</button>
        <label class="btn btn-outline-primary mb-0 bg-white">+ Page<input type="file" accept="image/*" multiple hidden onchange="TripApp.ppAddPage('${id}',this)"></label>
        <button class="btn btn-outline-light" onclick="TripApp.ppRename('${id}')">Rename</button>
        <button class="btn btn-outline-light" onclick="TripApp.ppDel('${id}')">Delete</button></div>`;
      document.body.appendChild(v);
    },
    async ppAddPage(id, input) {   // add more screenshots to an existing pass
      const files = [...(input.files || [])]; input.value = ""; if (!files.length || !ppKey) return;
      const r = await idbDo("readonly", st => st.get(id)); if (!r) return;
      r.pages = r.pages || [];
      for (const g of files) { const e2 = await encB(ppKey, await g.arrayBuffer()); r.pages.push({ iv: e2.iv, ct: e2.ct, type: g.type || "image/jpeg" }); }
      await idbDo("readwrite", st => st.put(r, id)); ppUpDrop(id);
      setTimeout(() => window.TripApp.ghSync(false), 1500);
      await this.ppShow(id); renderPasses();
    },
    async ppPageDel(id, n) {
      if (!confirm("Remove this page from the pass?")) return;
      const r = await idbDo("readonly", st => st.get(id)); if (!r || !r.pages) return;
      r.pages.splice(n, 1); if (!r.pages.length) delete r.pages;
      await idbDo("readwrite", st => st.put(r, id)); ppUpDrop(id);
      setTimeout(() => window.TripApp.ghSync(false), 1500);
      await this.ppShow(id); renderPasses();
    },
    async ppRecover() {
      if (!ppKey) return;
      const list = await ppMeta(), known = new Set(list.map(p => p.id));
      const keys = ((await idbDo("readonly", st => st.getAllKeys())) || []).filter(k => String(k).startsWith("pass:") && !known.has(k));
      let ok = 0, bad = 0;
      for (const k of keys) {
        const o = await idbDo("readonly", st => st.get(k));
        try { await decB(ppKey, o); } catch (e) { bad++; continue; }   // made with a different passphrase
        const t = parseInt(String(k).slice(5), 36), d = isNaN(t) ? new Date() : new Date(t);
        const day = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
        list.push({ id: k, title: "Recovered pass (added " + d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + ")", date: day }); ok++;
      }
      await ppSaveMeta(list); ppFilter = null; renderPasses();
      alert(`Restored ${ok} pass${ok === 1 ? "" : "es"}.` + (bad ? ` ${bad} couldn't be opened with this passphrase.` : ""));
    },
    async ppRename(id) {
      const list = await ppMeta(), p = list.find(x => x.id === id); if (!p) return;
      const t = prompt("Name this pass", p.title); if (t === null) return;
      const dd = prompt("Date (YYYY-MM-DD)", p.date); p.title = t.trim() || p.title; if (dd && /^\d{4}-\d{2}-\d{2}$/.test(dd)) p.date = dd;
      await ppSaveMeta(list);
      const r = await idbDo("readonly", st => st.get(id));
      if (r) { r.m = await encS(ppKey, JSON.stringify({ title: p.title, date: p.date })); await idbDo("readwrite", st => st.put(r, id)); ppUpDrop(id); setTimeout(() => window.TripApp.ghSync(false), 1500); } const v = document.querySelector(".ppview"); if (v) v.remove(); renderPasses();
    },
    async ppDel(id) {
      if (!confirm("Delete this pass from the phone?")) return;
      await idbDo("readwrite", st => st.delete(id)); await ppSaveMeta((await ppMeta()).filter(p => p.id !== id));
      const t = new Set(JSON.parse(ls.get(PP_DEL) || "[]")); t.add(id); ls.set(PP_DEL, JSON.stringify([...t])); ppUpDrop(id);
      setTimeout(() => window.TripApp.ghSync(false), 1500);
      const v = document.querySelector(".ppview"); if (v) v.remove(); renderPasses();
    },
    ghConnect() {
      const k = prompt("Paste your GitHub key (starts with github_pat_). It is kept only on this phone.");
      if (!k) return;
      if (!/^github_pat_|^ghp_/.test(k.trim())) { alert("That doesn't look like a GitHub key."); return; }
      ls.set(GH_KEY, k.trim()); ls.del(GH_SHA); ghStatus("connected — syncing…"); this.ghSync(true);
    },
    ghForget() { if (confirm("Remove the GitHub key from this phone? (Your backup on GitHub stays.)")) { ls.del(GH_KEY); ls.del(GH_SHA); ghStatus(); } },
    async ghSync(loud) {
      if (ghBusy || !ls.get(GH_KEY) || !window.__ghrepo || !window.__tid || !navigator.onLine) return;
      ghBusy = true; ghStatus("syncing…");
      try {
        const tid = window.__tid, base = `${tid}`;
        // 1) pull + merge, so a fresh phone never overwrites the backup
        const cur = await gh("GET", `${base}/state.json`);
        let s = state();
        if (cur) {
          s = mergeInto(s, tid, JSON.parse(unb64u(cur.content)));
          ls.set(STATE_KEY, JSON.stringify(s)); Shiny.setInputValue("state", JSON.stringify(s), { priority: "event" });
        }
        // 1b) polished journal text written overnight into refined.json (originals are never touched)
        try {
          const rf = await gh("GET", `${base}/refined.json`);
          if (rf) {
            const R = (JSON.parse(unb64u(rf.content)) || {}).notes || {}; let ch = false;
            for (const [d, e] of Object.entries((s.journal || {})[tid] || {})) if (e.text) { jMigrate(e, d); ch = true; }
            for (const e of Object.values((s.journal || {})[tid] || {})) for (const n of e.notes || []) {
              const r = R[n.id];   // a note you edited only takes a polish made after your edit (you asked the polisher)
              if (r && r.text && n.refined !== r.text && (!n.edited || (r.at || "") > (n.eat || ""))) { n.refined = r.text; n.rat = r.at || new Date().toISOString(); n.edited = false; ch = true; }
            }
            const D = (JSON.parse(unb64u(rf.content)) || {}).days;   // day story + German word of the day
            if (D && JSON.stringify(D) !== JSON.stringify((s.jdays || {})[tid] || {})) { (s.jdays = s.jdays || {})[tid] = D; ch = true; }
            if (ch) { ls.set(STATE_KEY, JSON.stringify(s)); Shiny.setInputValue("state", JSON.stringify(s), { priority: "event" }); }
          }
        } catch (e) { console.warn("refined.json", e); }
        // 1c) card charges in CA$ matched from bank alerts overnight (fx.json) — never overrides one you typed
        try {
          const fx = await gh("GET", `${base}/fx.json`);
          if (fx) {
            const F = (JSON.parse(unb64u(fx.content)) || {}).expenses || {}; let ch = false;
            for (const e of ((s.expenses || {})[tid] || [])) {
              const r = F[e.id]; if (r && r.cad && e.cadset !== "me" && e.cad !== r.cad) { e.cad = r.cad; e.cadset = "bank"; ch = true; }
            }
            if (ch) { ls.set(STATE_KEY, JSON.stringify(s)); Shiny.setInputValue("state", JSON.stringify(s), { priority: "event" }); }
          }
        } catch (e) { console.warn("fx.json", e); }
        // 2) photos: upload ours, download any we lack
        const done = new Set(JSON.parse(ls.get(GH_UP) || "[]"));
        for (const rid of photoIds(s)) {
          if (done.has(rid)) continue;
          const path = `${base}/photos/${rid}.jpg`;
          const b = await idbDo("readonly", st => st.get(rid));
          if (b) {
            const old = await gh("GET", path);
            if (!old) await gh("PUT", path, { message: `photo ${rid}`, content: await blobB64(b) });
          } else {
            const f = await gh("GET", path); if (!f) continue;
            const bytes = Uint8Array.from(atob(f.content.replace(/\n/g, "")), c => c.charCodeAt(0));
            await idbDo("readwrite", st => st.put(new Blob([bytes], { type: "image/jpeg" }), rid));
          }
          done.add(rid); ls.set(GH_UP, JSON.stringify([...done]));
        }
        // 2b) passes (already encrypted on the phone)
        try { await ghSyncPasses(base); } catch (e) { console.warn("passes sync", e); }
        // 3) push the merged state
        const payload = { saved_at: new Date().toISOString(), trip: tid, dayctx: dayCtx(s, tid),
          expenses: (s.expenses || {})[tid] || [], journal: (s.journal || {})[tid] || {}, gifts: (s.gifts || {})[tid] || [], books: (s.books || {})[tid] || [],
          checks: (s.checks || {})[tid] || {}, stops: (s.stops || {})[tid] || {}, pack: (s.pack || {})[tid] || {},
          habits: (s.habits || {})[tid] || {}, eats: (s.eats || {})[tid] || {}, adhoc: (s.adhoc || {})[tid] || {}, moves: (s.moves || {})[tid] || {}, later: (s.later || {})[tid] || {}, retime: (s.retime || {})[tid] || {}, eatnotes: (s.eatnotes || {})[tid] || {}, order: (s.order || {})[tid] || {}, eatsx: (s.eatsx || {})[tid] || [], snotes: (s.snotes || {})[tid] || {}, deleted: (s.deleted || {})[tid] || { expenses: [], gifts: [], notes: [] } };
        const res = await gh("PUT", `${base}/state.json`, { message: "trip app sync", content: b64u(JSON.stringify(payload, null, 1)), ...(cur ? { sha: cur.sha } : {}) });
        ls.set(GH_SHA, res.content.sha); ls.set(GH_AT, String(Date.now())); ghStatus();
      } catch (e) {
        console.error("GitHub sync failed", e);
        ghStatus(String(e.message).startsWith("401") ? "key rejected — reconnect" : String(e.message).startsWith("404") ? "repo not found — check key access" : "sync failed — will retry");
        if (loud) alert("GitHub sync failed: " + e.message);
      } finally { ghBusy = false; }
    },
    async ghRestore() {
      if (!ls.get(GH_KEY)) { alert("Connect your GitHub key first."); return; }
      if (!confirm("Restore from GitHub? This replaces this phone's expenses, journal, souvenirs and ticks with the backup. (Normal syncing already merges both ways — use this only to undo changes on this phone.)")) return;
      try {
        ghStatus("restoring…");
        const tid = window.__tid, cur = await gh("GET", `${tid}/state.json`);
        if (!cur) { alert("No backup found yet."); ghStatus(); return; }
        const p = JSON.parse(unb64u(cur.content)), s = state();
        for (const k of ["expenses", "journal", "gifts", "books", "checks", "stops", "pack", "habits", "eats", "adhoc", "moves", "later", "retime", "eatnotes", "order", "eatsx", "snotes", "deleted"]) { if (p[k] === undefined) continue; s[k] = s[k] || {}; s[k][tid] = p[k]; }
        const ids = photoIds(s), up = [];
        for (const rid of ids) {
          const have = await idbDo("readonly", st => st.get(rid)); if (have) { up.push(rid); continue; }
          const f = await gh("GET", `${tid}/photos/${rid}.jpg`); if (!f) continue;
          const bytes = Uint8Array.from(atob(f.content.replace(/\n/g, "")), c => c.charCodeAt(0));
          await idbDo("readwrite", st => st.put(new Blob([bytes], { type: "image/jpeg" }), rid)); up.push(rid);
        }
        ls.set(GH_UP, JSON.stringify(up)); ls.set(GH_SHA, cur.sha);
        ls.set(STATE_KEY, JSON.stringify(s)); Shiny.setInputValue("state", JSON.stringify(s), { priority: "event" });
        ghStatus(); alert("Restored ✓");
      } catch (e) { ghStatus("restore failed"); alert("Restore failed: " + e.message); }
    },
    pickMood(btn, m) {   // pick as many as you like; saved with "Save entry"
      const box = btn.closest(".moodbox"), cur = pickedMoods(box), i = cur.indexOf(m);
      if (i >= 0) cur.splice(i, 1); else cur.push(m);
      box.dataset.moods = cur.join("|"); box.dataset.touched = "1"; btn.classList.toggle("on", i < 0);
    },
    sNote(key, label) {   // a comment / remark under a planned stop ("got the 11:00 cruise instead") — also used for Deals notes
      const s = state(), tid = window.__tid; s.snotes = s.snotes || {}; const m = s.snotes[tid] = s.snotes[tid] || {};
      const v = prompt(label || "Comment for this stop (what actually happened, a tip, a change). Empty = remove.", (m[key] && m[key].text) || "");
      if (v === null) return;
      const now = new Date();
      m[key] = { text: v.trim(), at: now.toISOString(), lt: now.toTimeString().slice(0, 5) };
      save(s);
    },
    jAsk(d, id) {   // a note to the overnight polisher; it re-polishes this note at the next nightly sync
      const s = state(), n = (jEntry(s, d).notes || []).find(x => x.id === id); if (!n) return;
      const v = prompt("Note to the polisher for this entry (e.g. keep it funny · add the museum name · make it shorter). Empty = remove.", n.ask || "");
      if (v === null) return;
      const t = v.trim(), now = new Date().toISOString();
      if (t) { n.ask = t; n.askat = now; } else { delete n.ask; n.askat = now; }
      save(s);
    },
    saveJournal(d) {
      const s = state(), e = jEntry(s, d), tx = document.getElementById("jtext"), txt = tx ? tx.value.trim() : "", ph = pendPh();
      const ak = document.getElementById("jask"), ask = ak ? ak.value.trim() : "";
      grabEditor(e);
      if (txt || ph.length) {
        const now = new Date();
        (e.notes = e.notes || []).push({ id: "n" + now.getTime().toString(36) + Math.random().toString(36).slice(2, 5),
          at: now.toISOString(), lt: now.toTimeString().slice(0, 5), text: txt, ...(ph.length ? { photos: ph } : {}),
          ...(ask ? { ask, askat: now.toISOString() } : {}) });
      }
      if (tx) tx.value = ""; if (ak) ak.value = ""; ls.del(JDRAFT); ls.del(JDRAFT_PH);
      jFlash = (txt || ph.length) ? (ls.get(GH_KEY) ? "Saved ✓ — backs up to GitHub when you have signal" : "Saved ✓ on this phone") : "Day emoji saved ✓";
      save(s);
      const m = document.getElementById("jmsg"); if (m) m.textContent = jFlash;
    },
    jDraft(el) { ls.set(JDRAFT, el.value); },
    jOrig(id) { const o = document.querySelector(`.jorig[data-n="${id}"]`); if (o) o.hidden = !o.hidden; },
    jEdit(d, id) {
      const box = document.querySelector(`.jtx[data-n="${id}"]`); if (!box || box.querySelector("textarea")) return;
      const n = ((jEntry(state(), d).notes) || []).find(x => x.id === id); if (!n) return;
      box.innerHTML = `<textarea class="form-control" rows="4">${escH(n.refined || n.text)}</textarea>
        <div class="d-flex gap-2 mt-1"><button type="button" class="btn btn-sm btn-primary" onclick="TripApp.jEditSave('${d}','${id}')">Save edit</button>
        <button type="button" class="btn btn-sm btn-outline-secondary" onclick="Shiny.setInputValue('state', localStorage.getItem('tripapp_state'), {priority:'event'})">Cancel</button></div>
        <div class="ms">Your original stays saved; overnight polishing won't change this note again.</div>
        ${(n.photos || []).length ? `<div class="jthumbs mt-1">${n.photos.map(r => `<span class="jth" data-rid="${r}"><img alt=""><a href="#" onclick="TripApp.jPhotoDel('${d}','${id}','${r}');return false">✕</a></span>`).join("")}</div>` : ""}`;
      fillThumbs();
    },
    jEditSave(d, id) {
      const box = document.querySelector(`.jtx[data-n="${id}"] textarea`); if (!box) return;
      const s = state(), n = (jEntry(s, d).notes || []).find(x => x.id === id); if (!n) return;
      n.refined = box.value.trim() || n.text; n.edited = true; n.eat = new Date().toISOString(); save(s);
    },
    jDel(d, id) {
      if (!confirm("Delete this note (original and polished)?")) return;
      const s = state(), tid = window.__tid, e = jEntry(s, d);
      e.notes = (e.notes || []).filter(x => x.id !== id);
      const del = (s.deleted = s.deleted || {})[tid] = s.deleted[tid] || { expenses: [], gifts: [] };
      del.notes = [...new Set([...(del.notes || []), id])]; save(s);
    },
    async addPhotos(input, d) {   // photos wait in the editor and are saved WITH the next note
      const files = [...(input.files || [])]; input.value = ""; if (!files.length) return;
      const m = document.getElementById("jmsg"); if (m) m.textContent = `Adding ${files.length} photo${files.length > 1 ? "s" : ""}…`;
      const rids = []; for (const f of files) rids.push(await savePhoto(f, 1280));
      ls.set(JDRAFT_PH, JSON.stringify(pendPh().concat(rids))); renderPend();
      if (m) m.textContent = "Photos added — tap Save entry to keep them with your note.";
    },
    dropPending(rid) {   // not saved yet, so removing it here touches nothing in your journal
      ls.set(JDRAFT_PH, JSON.stringify(pendPh().filter(x => x !== rid))); idbDo("readwrite", st => st.delete(rid)); renderPend();
    },
    jPhotoDel(d, id, rid) {
      if (!confirm("Remove this photo from the saved note?")) return;
      const s = state(), n = (jEntry(s, d).notes || []).find(x => x.id === id); if (!n) return;
      n.photos = (n.photos || []).filter(x => x !== rid); n.eat = new Date().toISOString(); save(s);
    },
    async exportJournal() {
      const s = state(), tid = window.__tid, all = ((s.journal || {})[tid]) || {};
      const days = Object.keys(all).sort();
      let body = "";
      for (const d of days) {
        const e = jMigrate({ ...all[d] }, d), notes = e.notes || []; if (!(notes.length || (e.photos || []).length)) continue;
        let imgs = "";
        for (const r of e.photos || []) { try { const b = await idbDo("readonly", st => st.get(r)); if (b) imgs += `<img src="${await blobToData(b)}">`; } catch (x) {} }
        const nice = new Date(d + "T12:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
        const st = ((s.jdays || {})[tid] || {})[d] || {}, de = st.de || {};
        const storyH = (st.story ? `<h3>${escH(st.title || "")}</h3><p class="story">${escH(st.story).replace(/\n/g, "<br>")}</p>` : "")
          + (de.phrase ? `<p class="de">🇩🇪 <b>${escH(de.phrase)}</b> — ${escH(de.meaning || "")}</p>` : "");
        body += `<section><h2>${escH(e.mood || "")} ${nice}</h2>${storyH}${(await Promise.all(notes.map(async n => { let ni = ""; for (const r of n.photos || []) { try { const b = await idbDo("readonly", st => st.get(r)); if (b) ni += `<img src="${await blobToData(b)}">`; } catch (x) {} } return { n, ni }; }))).map(({ n, ni }) => `<p>${n.lt ? `<span class="t">${escH(n.lt)}</span> ` : ""}${escH(n.refined || n.text).replace(/\n/g, "<br>")}</p>${ni ? `<div class="g">${ni}</div>` : ""}${n.refined && n.refined !== n.text ? `<details><summary>Original</summary><p>${escH(n.text).replace(/\n/g, "<br>")}</p></details>` : ""}`).join("")}<div class="g">${imgs}</div></section>`;
      }
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Winter trip journal</title>
<style>body{font-family:system-ui,sans-serif;max-width:760px;margin:auto;padding:16px;line-height:1.5;color:#222}h1{margin-bottom:0}section{border-top:1px solid #ddd;padding:12px 0}
h2{font-size:1.1rem}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px}.g img{width:100%;border-radius:8px}.t{color:#888;font-size:.85em}details{color:#666;font-size:.9em;margin:-6px 0 10px}h3{font-size:1rem;margin:4px 0}.story{font-style:italic}.de{background:#fdf3e2;border-radius:8px;padding:4px 8px}</style></head>
<body><h1>Winter 2026–27 journal</h1><p>Reykjavík · Amsterdam · Berlin · Penang</p>${body}</body></html>`;
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      a.download = "Trip_Journal_Winter_2026-27.html"; document.body.appendChild(a); a.click(); a.remove();
    },
    async bookPhoto(input) {
      const f = input.files && input.files[0]; input.value = ""; if (!f) return;
      bookRids.push(await savePhoto(f, 1100)); renderBookPend();
      try { await readBook(f); } catch (e) { console.error("book read failed", e); bMsg("Couldn't read it here — type it in, the photo is kept."); }
    },
    dropBookPhoto(rid) { bookRids = bookRids.filter(r => r !== rid); idbDo("readwrite", st => st.delete(rid)); renderBookPend(); },
    addBook(city) {
      const v = id => ((document.getElementById(id) || {}).value || "").trim();
      const title = v("b_title"); if (!title && !bookRids.length) { alert("Add a title or a photo."); return; }
      const d = new Date(), today = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const s = state(), tid = window.__tid; s.books = s.books || {}; s.books[tid] = s.books[tid] || [];
      s.books[tid].push({ id: "b" + Date.now().toString(36), title: title || "(see photo)", author: v("b_author"), where: v("b_where"),
        amt: parseFloat(v("b_amt")) || 0, cur: v("b_cur"), note: v("b_note"), city, date: today,
        at: new Date().toISOString().slice(11, 16), status: "Want", rids: [...bookRids], edited: new Date().toISOString() });
      bookRids = []; bMsg(""); save(s);
    },
    bookCalc(el, commit) {
      const row = el.closest(".bcrow"), g = c => row.querySelector(c).value;
      const eur = parseFloat(g(".bc-eur")) || 0, ca = parseFloat(g(".bc-ca")) || 0, ship = parseFloat(g(".bc-ship")) || 0, tax = parseFloat(g(".bc-tax")) || 0;
      const here = eur * (+row.dataset.fx), home = (ca + ship) * (1 + tax / 100), out = row.querySelector(".bcv");
      if (!ca || !eur) out.innerHTML = `<span class="muted">${eur ? "Fill in the Amazon.ca price" : "Fill in the Berlin € price"}</span>`;
      else { const d = home - here;
        out.innerHTML = (d >= 0 ? `✅ Buy in Berlin · save CA$${d.toFixed(2)}` : `🍁 Wait for Canada · save CA$${(-d).toFixed(2)}`)
          + ` <span class="muted">(Berlin CA$${here.toFixed(2)} vs Canada CA$${home.toFixed(2)})</span>`; }
      if (!commit) return;
      const s = state(), b = ((s.books || {})[window.__tid] || []).find(x => x.id === row.dataset.bid); if (!b) return;
      b.amt = eur; b.cur = "EUR"; b.ca = ca; b.ship = ship; b.tax = tax; b.edited = new Date().toISOString(); save(s);
    },
    bookCaNote(el) {   // free note + "not sold in Canada"; synced, so the nightly job can read it
      const row = el.closest(".bcrow"), s = state(), b = ((s.books || {})[window.__tid] || []).find(x => x.id === row.dataset.bid); if (!b) return;
      const note = row.querySelector(".bc-note").value.trim(), na = row.querySelector(".bc-na").checked, g = Math.round(parseFloat(row.querySelector(".bc-g").value)) || 0;
      const now = new Date().toISOString();
      if (g !== (b.g || 0)) { b.g = g; b.g_est = false; }
      if (na && !b.ca_na) { b.pick = true; b.ca_buy = false; }   // only in Berlin → onto the GET list (→ maybe still takes it off)
      if (note !== (b.ca_note || "") || na !== !!b.ca_na) b.ca_note_at = now;
      b.ca_note = note; b.ca_na = na; b.edited = now; save(s);
    },
    bookCaBuy(id, on) {   // my choice beats the price verdict: off the Dussmann box, onto the Amazon list
      const s = state(), b = ((s.books || {})[window.__tid] || []).find(x => x.id === id); if (!b) return;
      b.ca_buy = on; if (on) { b.pick = false; b.ca_na = false; }
      b.edited = new Date().toISOString(); save(s);
    },
    bookStatus(id, st) { const s = state(), b = ((s.books || {})[window.__tid] || []).find(x => x.id === id);
      if (b) { b.status = st; b.edited = new Date().toISOString(); save(s); } },
    bookPick(id, on) { const s = state(), b = ((s.books || {})[window.__tid] || []).find(x => x.id === id);
      if (b) { b.pick = on; b.edited = new Date().toISOString(); save(s); } },
    goDuss() {
      const l = document.querySelector('.nav-link[data-value="books"]'); if (l) l.click();
      setTimeout(() => { const d = document.getElementById("dussbox"); if (d) d.scrollIntoView({ behavior: "smooth", block: "start" }); }, 350);
    },
    delBook(id) {
      if (!confirm("Delete this book from your list?")) return;
      const s = state(), tid = window.__tid; s.books[tid] = (s.books[tid] || []).filter(x => x.id !== id);
      s.deleted = s.deleted || {}; s.deleted[tid] = s.deleted[tid] || { expenses: [], gifts: [] };
      (s.deleted[tid].books = s.deleted[tid].books || []).push(id); save(s);
    },
    async giftPhoto(input) {
      const f = input.files && input.files[0]; input.value = ""; if (!f) return;
      giftRid = await savePhoto(f, 900); const m = document.getElementById("g_pmsg"); if (m) m.textContent = "Photo ready ✓";
    },
    addGift(city) {
      const v = id => (document.getElementById(id) || {}).value;
      const what = (v("g_what") || "").trim(); if (!what) { alert("What is it?"); return; }
      const amt = parseFloat(v("g_amt")) || 0, cur = v("g_cur"), who = v("g_for"), bag = v("g_bag");
      const d = new Date(), today = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      let s = state(); const tid = window.__tid;
      if (document.getElementById("g_log").checked && amt > 0) {
        s = pushExpense({ date: today, amt, cur, cat: "Souvenir", note: `${what} (for ${who})`, pay: "Cash", rid: giftRid || "" });
        var eid = s.expenses[tid][s.expenses[tid].length - 1].id;
      }
      s.gifts = s.gifts || {}; s.gifts[tid] = s.gifts[tid] || [];
      s.gifts[tid].push({ id: "g" + Date.now().toString(36), what, for: who, bag, amt, cur, city, date: today, status: bag === "Not packed yet" ? "Bought" : "Packed", rid: giftRid || "", eid: eid || "" });
      giftRid = ""; save(s);
    },
    editGift(i) {
      const s = state(), g = (s.gifts[window.__tid] || [])[i]; if (!g) return;
      const open = document.querySelector(".gedbox"); if (open) { const was = open.dataset.i; open.remove(); if (was == i) return; }
      const row = document.querySelector(`.gift[data-gi="${i}"]`); if (!row) return;
      const q = v => String(v ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
      const listOf = id => [...((document.getElementById(id) || {}).options || [])].map(o => o.value);
      const opt = (list, v) => (list.includes(v) || !v ? list : list.concat([v])).map(x => `<option${x === v ? " selected" : ""}>${q(x)}</option>`).join("");
      const ex = this._giftExp(s, g);
      const box = document.createElement("div"); box.className = "gedbox exf"; box.dataset.i = i;
      box.innerHTML = `
        <label class="w">What<input class="form-control form-control-sm" data-f="what" value="${q(g.what)}"></label>
        <label>For<select class="form-select form-select-sm" data-f="for">${opt(listOf("g_for"), g.for)}</select></label>
        <label>Packed in<select class="form-select form-select-sm" data-f="bag">${opt(listOf("g_bag"), g.bag)}</select></label>
        <label>Price<input type="number" step="0.01" min="0" class="form-control form-control-sm" data-f="amt" value="${q(g.amt)}"></label>
        <label>Currency<select class="form-select form-select-sm" data-f="cur">${opt(["EUR", "ISK", "CAD", "USD", "MYR"], g.cur)}</select></label>
        <label>City<input class="form-control form-control-sm" data-f="city" value="${q(g.city)}"></label>
        <label>Date<input type="date" class="form-control form-control-sm" data-f="date" value="${q(g.date)}"></label>
        <label>Status<select class="form-select form-select-sm" data-f="status">${opt(["Bought", "Packed", "Given"], g.status)}</select></label>
        <div class="w"><div class="ms">Photo</div>${g.rid ? `<div class="jthumbs"><span class="jth sm" data-rid="${q(g.rid)}"><img alt=""></span></div>
          <label class="small"><input type="checkbox" data-f="nophoto"> Remove this photo</label>` : '<span class="ms">none yet</span>'}
          <input type="file" accept="image/*" class="form-control form-control-sm mt-1" data-f="photo"></div>
        ${ex ? `<label class="small w"><input type="checkbox" data-f="syncexp" checked> Also fix its Spend entry (${q(ex.amt)} ${q(ex.cur)} on ${q(ex.date)})</label>` : ""}
        <div class="w"><button type="button" class="btn btn-sm btn-primary" onclick="TripApp.saveGift(${i})">Save</button>
        <button type="button" class="btn btn-sm btn-link" onclick="this.closest('.gedbox').remove()">Cancel</button></div>`;
      row.after(box); fillThumbs();
    },
    _giftExp(s, g) {   // the Spend row this souvenir logged (linked id, or the note it was logged with)
      const ex = s.expenses[window.__tid] || [];
      return (g.eid && ex.find(e => e.id === g.eid)) || ex.find(e => e.cat === "Souvenir" && e.note === `${g.what} (for ${g.for})` && e.date === g.date) || null;
    },
    async saveGift(i) {
      const box = document.querySelector(`.gedbox[data-i="${i}"]`); if (!box) return;
      const el = f => box.querySelector(`[data-f="${f}"]`), v = f => (el(f) || {}).value;
      const what = (v("what") || "").trim(); if (!what) { alert("What is it?"); return; }
      const f0 = el("photo"), file = f0 && f0.files && f0.files[0]; const nrid = file ? await savePhoto(file, 900) : "";
      const s = state(), g = (s.gifts[window.__tid] || [])[i]; if (!g) return;
      const ex = el("syncexp") && el("syncexp").checked ? this._giftExp(s, g) : null;
      Object.assign(g, { what, for: v("for"), bag: v("bag"), amt: parseFloat(v("amt")) || 0, cur: v("cur"), city: (v("city") || "").trim(),
                         date: v("date") || g.date, status: v("status"), edited: new Date().toISOString() });
      if (nrid) g.rid = nrid; else if (el("nophoto") && el("nophoto").checked) g.rid = "";
      if (ex) { Object.assign(ex, { amt: g.amt, cur: g.cur, date: g.date, note: `${g.what} (for ${g.for})`, edited: g.edited }); g.eid = ex.id; }
      save(s);
    },
    giftStatus(i, st) { const s = state(), g = s.gifts[window.__tid][i]; if (g) { g.status = st; g.edited = new Date().toISOString(); save(s); } },
    delGift(i) {
      if (!confirm("Delete this souvenir? (Any expense it logged stays in Spend.)")) return;
      const s = state(), tid = window.__tid, gone = s.gifts[tid].splice(i, 1)[0];
      if (gone && gone.id) { s.deleted = s.deleted || {}; s.deleted[tid] = s.deleted[tid] || { expenses: [], gifts: [] }; s.deleted[tid].gifts.push(gone.id); }
      save(s);
    },
    fromText() {
      const t = (document.getElementById("alert_txt").value || "").trim(), msg = document.getElementById("paste_msg");
      if (!t) return;
      const r = parseAlert(t);
      if (r.amt != null) setField("amt", r.amt);
      setField("cur", r.cur || (window.__city && CITY_CUR[window.__city]) || "EUR");
      setField("cat", r.cat); if (r.merchant) setField("shop", r.merchant); setField("pay", r.card ? "Card" : "Cash");
      msg.textContent = r.amt != null ? `Found ${r.amt} ${r.cur || ""}${r.merchant ? " at " + r.merchant : ""} — check, then Add.` : "No amount found — type it in.";
    },
    sendLog() {
      const s = state(), tid = window.__tid, ex = (s.expenses || {})[tid] || [], todo = ex.filter(e => !e.sent);
      if (!todo.length || !window.__logmail) return;
      const clean = v => String(v ?? "").replace(/[|\n\r]/g, " ");
      const lines = todo.map(e => ["TRIPLOG", e.id, e.date, e.amt, e.cur, e.cat, e.pay || "", clean([e.shop, e.note].filter(Boolean).join(" — ")), e.rid ? "photo" : "", e.cad || ""].join("|"));
      const body = "Trip app log — leave the lines below as they are.\n\n" + lines.join("\n") + "\n";
      const subj = `[Trip log] ${todo.length} expense${todo.length > 1 ? "s" : ""} · ${todo[0].date}`;
      if (!confirm(`Send ${todo.length} expense${todo.length > 1 ? "s" : ""} to your tracker?\n\nThis opens an email to yourself — you then tap Send.`)) return;
      const ids = new Set(todo.map(e => e.id));
      const url = `mailto:${window.__logmail}?subject=${encodeURIComponent(subj)}&body=${encodeURIComponent(body)}`;
      const a = document.createElement("a"); a.href = url; a.target = "_top"; document.body.appendChild(a); a.click(); a.remove();
      // only mark them sent once you say the email really went (backing out of the email = nothing changes)
      setTimeout(() => {
        if (!confirm("Did you tap Send in the email?\n\nOK = mark them as sent · Cancel = keep them waiting")) return;
        const s2 = state(), now = new Date().toISOString();
        for (const e of (s2.expenses || {})[tid] || []) if (ids.has(e.id)) { e.sent = true; e.edited = now; }
        save(s2);
      }, 1500);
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
        setField("cat", r.cat); if (r.merchant) setField("shop", r.merchant); if (r.items) setField("note", r.items);
        if (r.date) Shiny.setInputValue("ocr_date", r.date, { priority: "event" });
        sMsg(r.total != null ? `Found ${r.total}${r.merchant ? " at " + r.merchant : ""}${r.date ? " on " + r.date.slice(5) : ""}${r.items ? " · items filled in" : ""} — check company, items and date, then tap Add.`
                             : "Couldn't find the total — type it in, the photo is kept.");
      } catch (e) { console.error("receipt OCR failed", e); sMsg("Couldn't read it here (no signal on first use?). Type the amount — the photo is kept."); }
    },
    clearScan() {
      if (pendingRid) idbDo("readwrite", st => st.delete(pendingRid));
      pendingRid = ""; Shiny.setInputValue("rid", ""); sBox().classList.remove("on"); sMsg("");
      for (const r of pendingMore) idbDo("readwrite", st => st.delete(r)); pendingMore = []; renderMore();
    },
    async scanMore(input) {   // more pages of the same receipt / ticket (no OCR)
      const files = [...(input.files || [])]; input.value = "";
      for (const f of files) pendingMore.push(await savePhoto(f, 1600));
      renderMore();
    },
    dropMore(rid) { pendingMore = pendingMore.filter(x => x !== rid); idbDo("readwrite", st => st.delete(rid)); renderMore(); },
    async showReceipts(list) {   // all photos of one expense, swipe/scroll through them
      const ids = String(list || "").split(",").filter(Boolean); if (!ids.length) return;
      const urls = [];
      for (const r of ids) { const b = await idbDo("readonly", st => st.get(r)); if (b) urls.push(URL.createObjectURL(b)); }
      if (!urls.length) { alert("Those photos aren't on this phone."); return; }
      const o = document.createElement("div"); o.className = "rcview multi"; o.onclick = ev => { if (ev.target === o || ev.target.classList.contains("rcclose")) o.remove(); };
      o.innerHTML = urls.map((u, n) => `<figure><img src="${u}"><figcaption>${n + 1} / ${urls.length}</figcaption></figure>`).join("") + `<div class="rcclose">Tap here to close</div>`;
      document.body.appendChild(o);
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
    goDeals() {
      const a = document.querySelector('a[data-value="deals"]'); if (a) a.click();
      setTimeout(() => window.scrollTo({ top: 0, behavior: "smooth" }), 200);
    },
    goBooks() {
      const a = document.querySelector('a[data-value="todo"]'); if (a) a.click();
      setTimeout(() => { const d = document.querySelector('details[id^="books_"][open]') || document.getElementById("books_top"); if (d) d.scrollIntoView({ behavior: "smooth", block: "start" }); }, 300);
    },
    goApps() {
      const a = document.querySelector('a[data-value="todo"]'); if (a) a.click();
      setTimeout(() => { const d = document.querySelector('details[id^="apps_"][open]') || document.querySelector('details[id^="apps_"]'); if (d) d.scrollIntoView({ behavior: "smooth", block: "start" }); }, 300);
    },
    eatSet(k, v) { const s = state(), tid = window.__tid; s.eats = s.eats || {}; s.eats[tid] = s.eats[tid] || {}; s.eats[tid][k] = v; save(s); },
    _en(k) { const s = state(), tid = window.__tid; s.eatnotes = s.eatnotes || {}; s.eatnotes[tid] = s.eatnotes[tid] || {};
      const en = s.eatnotes[tid][k] = Object.assign({ emo: [], st: {}, dishes: [], note: "", rids: [] }, s.eatnotes[tid][k] || {}); en.at = new Date().toISOString(); return [s, en]; },
    eatEmo(k, e) { const [s, en] = this._en(k); en.emo = en.emo.includes(e) ? en.emo.filter(x => x !== e) : en.emo.concat([e]); save(s); },
    eatStar(k, f, n) { const [s, en] = this._en(k); en.st = Object.assign({}, en.st); en.st[f] = en.st[f] === n ? 0 : n; save(s); },
    eatDish(k, i, f, v) { const [s, en] = this._en(k); en.dishes = en.dishes.slice(); en.dishes[i] = Object.assign({}, en.dishes[i]); en.dishes[i][f] = v; save(s); },
    eatDishAdd(k) { const [s, en] = this._en(k); en.dishes = en.dishes.concat([{ n: "", p: "", rec: false }]); save(s); },
    eatDishDel(k, i) { const [s, en] = this._en(k); en.dishes = en.dishes.filter((_, n) => n !== i); save(s); },
    eatNote(k, v) { const [s, en] = this._en(k); en.note = v; save(s); },
    async eatPhotos(input, k) {
      const fs = [...(input.files || [])]; input.value = ""; if (!fs.length) return; const ids = [];
      for (const f of fs) ids.push(await savePhoto(f, 1400));
      const [s, en] = this._en(k); en.rids = (en.rids || []).concat(ids); save(s);
    },
    eatPhotoDel(k, r) { const [s, en] = this._en(k); en.rids = (en.rids || []).filter(x => x !== r); save(s); },
    eatDraft(k, name, city) {
      const en = (((state().eatnotes || {})[window.__tid]) || {})[k] || {}, st = en.st || {}, emo = en.emo || [], ds = (en.dishes || []).filter(d => (d.n || "").trim());
      const sv = Object.values(st).filter(Boolean), avg = sv.length ? sv.reduce((a, b) => a + b, 0) / sv.length : 0, ov = Math.round(avg);
      const has = e => emo.includes(e), P = [];
      const open = ov >= 5 ? "Absolutely loved this place!" : ov === 4 ? "Really good spot — glad I found it." : ov === 3 ? "A decent stop." : ov && ov <= 2 ? "Unfortunately, this one didn't work for me." : "Stopped by for a meal.";
      P.push(`${open} I came to ${name}${city && !/trip/i.test(city) ? " while visiting " + city : ""}${has("❤️") ? " and felt welcome right away" : ""}.`);
      if (ds.length) {
        const fmt = d => `the ${d.n.trim()}${d.p ? ` (€${String(d.p).replace(/[^0-9.,]/g, "")})` : ""}`;
        P.push(`I had ${ds.length === 1 ? fmt(ds[0]) : ds.slice(0, -1).map(fmt).join(", ") + " and " + fmt(ds[ds.length - 1])}.`);
        const rec = ds.filter(d => d.rec);
        if (rec.length) P.push(`${rec.map(d => d.n.trim()).join(" and ")} ${rec.length > 1 ? "are" : "is"} the highlight — I'd order ${rec.length > 1 ? "them" : "it"} again in a heartbeat.`);
      }
      const fl = [];
      if (has("🤤")) fl.push("every bite was delicious"); else if (has("😋")) fl.push("the food was tasty");
      if (has("🔥")) fl.push("the flavours really pack a punch"); if (has("🌶️")) fl.push("there's a nice kick of spice");
      if (has("😐")) fl.push("it was fine, but nothing special");
      const sw = { 5: "excellent", 4: "very good", 3: "okay", 2: "below par", 1: "poor" };
      if (st.food) fl.push(`food-wise I'd call it ${sw[st.food]}`);
      if (fl.length) P.push(fl[0][0].toUpperCase() + fl.join(", ").slice(1) + ".");
      const sx = [];
      if (st.service) sx.push(`service was ${sw[st.service]}`); if (has("⏳")) sx.push("expect a bit of a wait");
      if (st.vibe || has("✨") || has("🥶")) sx.push(has("✨") || st.vibe >= 4 ? "the atmosphere is lovely" : has("🥶") ? "it was a little cold inside" : `the vibe was ${sw[st.vibe]}`);
      if (sx.length) P.push(sx[0][0].toUpperCase() + sx.join(", ").slice(1) + ".");
      const vx = has("💰") || st.value >= 4 ? "Great value for money." : has("💸") || (st.value && st.value <= 2) ? "It's on the pricey side for what you get." : st.value ? "Fair prices." : "";
      if (vx) P.push(vx);
      if ((en.note || "").trim()) P.push(en.note.trim());
      P.push(has("👎") || (ov && ov <= 2) ? "I probably wouldn't return." : ov >= 4 ? "Would definitely come back — recommended!" : "Worth a try if you're in the area.");
      const txt = P.join(" "), out = document.getElementById("edout_" + k); if (!out) return;
      out.innerHTML = `<div class="edbox">${ov ? `<div class="ms">Suggested star rating on Google: <b>${"★".repeat(ov)}${"☆".repeat(5 - ov)}</b></div>` : ""}
        <textarea class="form-control form-control-sm mt-1" rows="7">${txt.replace(/</g, "&lt;")}</textarea>
        <div class="mvrow mt-1"><button type="button" class="btn btn-sm btn-success" onclick="navigator.clipboard.writeText(this.closest('.edbox').querySelector('textarea').value).then(()=>{this.textContent='✓ Copied'})">📋 Copy</button>
        <a class="btn btn-sm btn-outline-primary" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name + " " + (city || ""))}">⭐ Open in Google Maps</a></div>
        <div class="ms">Edit it here first if you like — then paste it into Google and attach your food photos.</div></div>`;
    },
    eatAdd() {
      const n = (document.getElementById("eat_name").value || "").trim(), d = document.getElementById("eat_date").value;
      if (!n || !d) return;
      const s = state(), tid = window.__tid; s.eatsx = s.eatsx || {}; s.eatsx[tid] = s.eatsx[tid] || [];
      s.eatsx[tid].push({ id: "m" + Date.now().toString(36), name: n, date: d, at: new Date().toISOString() }); save(s);
    },
    eatDel(id) {
      if (!confirm("Remove this place from the list?")) return;
      const s = state(), tid = window.__tid;
      s.eatsx[tid] = (s.eatsx[tid] || []).filter(x => x.id !== id);
      const del = (s.deleted = s.deleted || {})[tid] = s.deleted[tid] || { expenses: [], gifts: [] };
      del.eatsx = [...new Set([...(del.eatsx || []), id])]; save(s);
    },
    moveUI(key, d) {
      const li = document.querySelector(`.stops li[data-k="${key}"]`); if (!li) return;
      const old = li.parentNode.querySelector(".movep"); if (old) { old.remove(); if (old.dataset.for === key) return; }
      const ol = li.closest("ol"), days = (ol.dataset.days || "").split(",").filter(Boolean);
      const nice = x => new Date(x + "T12:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
      const tm = (li.dataset.t || "").match(/\d{1,2}:\d{2}/);
      const p = document.createElement("li"); p.className = "movep"; p.dataset.for = key;
      p.innerHTML = `<div class="mvrow"><button type="button" class="btn btn-sm btn-outline-secondary" onclick="TripApp.moveStep('${key}',-1)">↑ earlier</button>
        <button type="button" class="btn btn-sm btn-outline-secondary" onclick="TripApp.moveStep('${key}',1)">↓ later</button></div>
        <div class="mvrow"><select class="form-select form-select-sm mvday">${days.map(x => `<option value="${x}"${x === d ? " selected" : ""}>${nice(x)}</option>`).join("")}</select>
        <input type="time" class="form-control form-control-sm mvtime" value="${tm ? tm[0].padStart(5, "0") : ""}"></div>
        <div class="mvrow"><button type="button" class="btn btn-sm btn-primary" onclick="TripApp.moveSave('${key}')">Save</button>
        <button type="button" class="btn btn-sm btn-outline-secondary" onclick="TripApp.moveReset('${key}')">Back to original</button>
        <button type="button" class="btn btn-sm btn-link" onclick="this.closest('.movep').remove()">Cancel</button></div>`;
      li.after(p);
    },
    laterUI(key, d) {
      const li = document.querySelector(`.stops li[data-k="${key}"]`) || document.querySelector(`.stops li[data-k="${key}~L"]`)
        || document.querySelector(`.parked li[data-pk="${key}"]`); if (!li) return;
      const host = li.parentNode, old = host.querySelector(".laterp"); if (old) { old.remove(); if (old.dataset.for === key) return; }
      const dc = (host.dataset.dc || "").split(",").filter(Boolean).map(x => x.split("|")).filter(x => x[0] !== d);
      const cur = (((state().later || {})[window.__tid]) || {})[key] || {};
      const tm = (cur.time || li.dataset.t || "").match(/\d{1,2}:\d{2}/);
      const p = document.createElement("li"); p.className = "laterp"; p.dataset.for = key;
      let sug = []; try { sug = JSON.parse(li.dataset.sug || "[]"); } catch (e) {}
      const dups = sug.filter(g => g.dup), fits = sug.filter(g => !g.dup);
      const sh = dups.map(g => `<div class="lpdup">${g.label}</div>`).join("")
        + (fits.length ? `<div class="lps">✨ Best fits (open that day, smallest detour in that day's loop):</div>` + fits.map((g, n) =>
            `<button type="button" class="btn btn-sm lpsug${n === 0 && !dups.length ? " top" : ""}" onclick="TripApp.laterPick('${key}','${g.date}','${g.time}','${g.after}')">${n === 0 && !dups.length ? "⭐ " : ""}${g.label}</button>`).join("") : "")
        + (sug.length ? `<div class="lps">…or pick yourself:</div>` : `<div class="lps">No open day found for this one — pick yourself or park it.</div>`);
      p.innerHTML = `<div class="lph">📌 Keep it, do it another day</div>${sh}
        <div class="mvrow"><select class="form-select form-select-sm lpday">${dc.map(x => `<option value="${x[0]}"${x[0] === cur.date ? " selected" : ""}>${x[1]} · ${x[2]} stops</option>`).join("")}</select>
        <input type="time" class="form-control form-control-sm lptime" value="${tm ? tm[0].padStart(5, "0") : ""}"></div>
        <div class="mvrow"><button type="button" class="btn btn-sm lpgo" onclick="TripApp.laterSave('${key}')">📌 Reserve for this day</button>
        <button type="button" class="btn btn-sm btn-outline-secondary" onclick="TripApp.laterPark('${key}')">🅿️ Park — decide later</button>
        ${cur.date || cur.park ? `<button type="button" class="btn btn-sm btn-outline-secondary" onclick="TripApp.laterReset('${key}')">↩︎ Back to original</button>` : ""}
        <button type="button" class="btn btn-sm btn-link" onclick="this.closest('.laterp').remove()">Cancel</button></div>
        <div class="ms">The original stays on its day (greyed). Check the 🕒 opening hours for the day you pick.</div>`;
      li.after(p);
    },
    _later(key, v) { const s = state(), tid = window.__tid; s.later = s.later || {}; s.later[tid] = s.later[tid] || {}; s.later[tid][key] = v; save(s); },
    laterSave(key) {
      const p = document.querySelector(`.laterp[data-for="${key}"]`); if (!p) return;
      const d = p.querySelector(".lpday").value; if (!d) { alert("No later day to pick — park it instead."); return; }
      this._later(key, { date: d, time: p.querySelector(".lptime").value || "", at: new Date().toISOString() });
    },
    replan(d) {
      const ol = document.querySelector(`#today .stops[data-date="${d}"]`), box = document.getElementById("replanbox"); if (!ol || !box) return;
      if (box.dataset.on === "1") { box.dataset.on = ""; box.innerHTML = ""; ol.querySelectorAll(".proj").forEach(x => x.remove()); return; }
      const all = [...ol.querySelectorAll("li[data-k]")];
      const off = li => ["done", "skipped", "movedaway", "reserved"].some(c => li.classList.contains(c));
      const left = all.filter(li => !off(li)); if (!left.length) { box.innerHTML = `<div class="rpbox">✅ Nothing left to re-plan today.</div>`; box.dataset.on = "1"; return; }
      const now = new Date(), t0 = now.getHours() * 60 + now.getMinutes();
      const hm = m => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      let start = null; for (const li of all) { if (li === left[0]) break; if (li.classList.contains("done") && li.dataset.lat) start = li; }
      const wt = li => li.classList.contains("stn") ? 0.5 : li.classList.contains("opt") ? 1 : (li.dataset.sight ? 3 : 2);
      const sim = seq => {   // walk the day in this order from now
        let t = t0, prev = start, score = 0; const res = [];
        for (const li of seq) {
          const dur = +li.dataset.dur || 30, travel = (prev && li.dataset.lat) ? legMin(prev, li) : 0;
          let arr = t + travel, st = "ok", note = ""; const oc = li.dataset.oc || "";
          if (oc === "closed") { st = "bad"; note = "closed today"; }
          else if (oc) {
            const [o, c] = oc.split("-").map(Number);
            if (arr < o) { note = `opens ${hm(o)} — wait ${o - arr} min`; arr = o; }
            if (arr >= c) { st = "bad"; note = `closes ${hm(c)} — you'd only get there ~${hm(arr)}`; }
            else if (c - arr < Math.min(dur, 45)) { st = "warn"; note = `only ${c - arr} min before it closes at ${hm(c)}`; }
            else if (!note) note = `open till ${hm(c)}`;
          }
          res.push({ li, arr, st, note, travel, dur });
          if (st !== "bad") { t = arr + dur; if (li.dataset.lat) prev = li; score += wt(li) * (st === "warn" ? 0.8 : 1); }
        }
        return { res, finish: t, score: score * 1000 - t };
      };
      const plan = sim(left);
      // 🔀 smarter order: re-shuffle only the stops with opening hours (meals / rides / stations stay where they are)
      let best = plan;
      const slots = left.map((li, n) => li.dataset.oc ? n : -1).filter(n => n >= 0).slice(0, 7);
      if (slots.length >= 2 && plan.res.some(r => r.st !== "ok")) {
        const pick = slots.map(n => left[n]);
        const perm = (arr, f, pre = []) => { if (!arr.length) return f(pre); arr.forEach((x, n) => perm(arr.filter((_, m) => m !== n), f, pre.concat([x]))); };
        perm(pick, p => { const seq = left.slice(); slots.forEach((n, m) => { seq[n] = p[m]; }); const r = sim(seq); if (r.score > best.score + 50) best = r; });
      }
      // in a new order, the ones that won't fit go to the end
      const show = best === plan ? plan : (() => { const ok = best.res.filter(r => r.st !== "bad"), no = best.res.filter(r => r.st === "bad"); return Object.assign({}, best, { res: ok.concat(no) }); })();
      ol.querySelectorAll(".proj").forEach(x => x.remove());
      const times = {}, bad = [], warn = [], opt = []; let optMin = 0;
      const short = tx => tx.length > 46 ? tx.slice(0, 44) + "…" : tx;
      let num = 0;
      show.res.forEach(({ li, arr, st, note, travel, dur }) => {
        if (st !== "bad") num++;
        const n = num - 1;
        const tx = short(li.dataset.txt);
        if (st === "bad") bad.push(tx); else times[li.dataset.k] = "~" + hm(arr);
        if (st === "warn") warn.push(tx);
        if (li.classList.contains("opt") && st !== "bad") { opt.push(tx); optMin += dur + travel; }
        const div = li.querySelector(":scope > div");
        if (div) div.insertAdjacentHTML("beforeend", `<div class="proj ${st}">${st === "bad" ? "❌ won't make it" : (st === "warn" ? "⚠️" : "→") + " ~" + hm(arr)}${show !== plan && st !== "bad" ? ` · #${n + 1}` : ""}${note ? " · " + note : ""}${st === "bad" ? " → tap 📌 later" : ""}</div>`);
      });
      const reordered = show !== plan;
      window.__rp = { d, times, order: reordered ? all.filter(off).map(li => li.dataset.k).concat(show.res.map(r => r.li.dataset.k)) : null };
      const f = left.find(li => /\d{1,2}:\d{2}/.test(li.dataset.t || "")), fm = f && f.dataset.t.match(/(\d{1,2}):(\d{2})/);
      const late = fm ? t0 - (+fm[1] * 60 + +fm[2]) : 0;
      const nbad = r => r.res.filter(x => x.st === "bad").length;
      box.dataset.on = "1";
      box.innerHTML = `<div class="rpbox"><b>From now (${hm(t0)})${late > 5 ? ` · you're ~${late} min behind` : ""}</b><br>
        ${reordered ? `<div class="rpbetter">🔀 <b>Better order found:</b> ${nbad(show) < nbad(plan) ? `fits ${show.res.length - nbad(show)} stops instead of ${plan.res.length - nbad(plan)}` : `same number of stops, but done ~${plan.finish - show.finish > 0 ? plan.finish - show.finish : 0} min earlier and less rushing`} — the #numbers show the new order (places that close early go first).</div>` : ""}
        ${show.res.length - bad.length} stops still fit · you'd finish around <b>${hm(show.finish)}</b>.
        ${bad.length ? `<div class="rpbad">❌ Won't make it (${bad.length}): ${bad.join(" · ")} — tap <b>📌 later</b> on those to keep them for another day.</div>` : ""}
        ${warn.length ? `<div class="rpwarn">⚠️ Tight: ${warn.join(" · ")}</div>` : ""}
        ${opt.length ? `<div class="ms">Skipping the ⭐ optional stops (${opt.length}) would free up ~${optMin} min.</div>` : ""}
        <div class="mvrow mt-2"><button type="button" class="btn btn-sm rpgo" onclick="TripApp.retimeApply()">✅ Use ${reordered ? "this order + these times" : "these times"}</button>
        <button type="button" class="btn btn-sm btn-link" onclick="TripApp.replan('${d}')">Hide</button></div>
        <div class="ms">Estimates: walking 4.5 km/h, or ~10 min + the ride by U/S-Bahn, tram or bus. Your ticks and notes stay with each stop.</div></div>`;
    },
    retimeApply() {
      const r = window.__rp; if (!r) return; const s = state(), tid = window.__tid;
      s.retime = s.retime || {}; s.retime[tid] = s.retime[tid] || {};
      s.retime[tid][r.d] = Object.assign({}, s.retime[tid][r.d] || {}, r.times);
      if (r.order) { s.order = s.order || {}; s.order[tid] = s.order[tid] || {}; s.order[tid][r.d] = r.order; }
      save(s);
    },
    retimeReset(d) {
      const s = state(), tid = window.__tid; s.retime = s.retime || {}; s.retime[tid] = s.retime[tid] || {}; s.retime[tid][d] = null;
      if (s.order && s.order[tid]) s.order[tid][d] = null; save(s);
    },
    rcZoom(img) {
      const o = document.createElement("div"); o.className = "rczoom";
      o.innerHTML = `<img src="${img.src}" alt="">`; o.onclick = () => o.remove(); document.body.appendChild(o);
    },
    laterPick(key, d, t, after) { this._later(key, { date: d, time: t || "", after: after || "", at: new Date().toISOString() }); },
    laterPark(key) { this._later(key, { park: true, at: new Date().toISOString() }); },
    laterReset(key) { this._later(key, null); },
    moveStep(key, dir) {
      const li = document.querySelector(`.stops li[data-k="${key}"]`); if (!li) return;
      const ol = li.closest("ol"), panel = ol.querySelector(".movep");
      const sib = dir < 0 ? li.previousElementSibling : (panel && panel.nextElementSibling);
      if (!sib || !sib.dataset.k) return;
      if (dir < 0) sib.before(li); else sib.after(li);
      li.after(panel);
      const s = state(), tid = window.__tid; s.order = s.order || {}; s.order[tid] = s.order[tid] || {};
      s.order[tid][ol.dataset.date] = [...ol.querySelectorAll("li[data-k]")].map(x => x.dataset.k);
      mvReopen = key; save(s);
    },
    moveSave(key) {
      const p = document.querySelector(`.movep[data-for="${key}"]`); if (!p) return;
      const d = p.querySelector(".mvday").value, t = p.querySelector(".mvtime").value;
      const s = state(), tid = window.__tid; s.moves = s.moves || {}; s.moves[tid] = s.moves[tid] || {};
      s.moves[tid][key] = { date: d, time: t || "", at: new Date().toISOString() }; save(s);
    },
    moveReset(key) {
      const s = state(), tid = window.__tid; s.moves = s.moves || {}; s.moves[tid] = s.moves[tid] || {};
      s.moves[tid][key] = null; save(s);
    },
    addAdhoc(d) {
      const el = document.getElementById("adhoc_txt"), t = (el && el.value || "").trim(); if (!t) return;
      const s = state(), tid = window.__tid, now = new Date();
      s.adhoc = s.adhoc || {}; s.adhoc[tid] = s.adhoc[tid] || {};
      s.adhoc[tid]["a" + now.getTime().toString(36)] = { date: d, text: t, lt: now.toTimeString().slice(0, 5), at: now.toISOString() };
      el.value = ""; save(s);
    },
    toggle(kind, id, on) {
      const s = state(), tid = window.__tid;
      s[kind] = s[kind] || {}; s[kind][tid] = s[kind][tid] || {}; s[kind][tid][id] = on; save(s);
    },
    habit(day, i, on) {
      const s = state(), tid = window.__tid;
      s.habits = s.habits || {}; s.habits[tid] = s.habits[tid] || {}; s.habits[tid][day] = s.habits[tid][day] || {};
      s.habits[tid][day][i] = on; save(s);
    },
    editExpense(i) {
      const s = state(), tid = window.__tid, e = (s.expenses[tid] || [])[i]; if (!e) return;
      const open = document.querySelector(".exedit"); if (open) { const was = open.dataset.i; open.remove(); if (was == i) return; }
      const row = [...document.querySelectorAll("a[onclick^='TripApp.editExpense(']")].find(a => a.getAttribute("onclick").startsWith(`TripApp.editExpense(${i})`));
      if (!row) return;
      const opt = (list, v) => list.map(x => `<option${x === v ? " selected" : ""}>${x}</option>`).join("");
      const q = v => String(v ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
      const tr = document.createElement("tr"); tr.className = "exedit"; tr.dataset.i = i;
      tr.innerHTML = `<td colspan="5"><div class="exf">
        <label>Date<input type="date" class="form-control form-control-sm" data-f="date" value="${q(e.date)}"></label>
        <label>Amount<input type="number" step="0.01" class="form-control form-control-sm" data-f="amt" value="${q(e.amt)}"></label>
        <label>Currency<select class="form-select form-select-sm" data-f="cur">${opt(["EUR", "ISK", "CAD", "USD", "MYR"], e.cur)}</select></label>
        <label>Type<select class="form-select form-select-sm" data-f="cat">${opt(["Groceries", "Eating out", "Transit", "Entry", "Passes", "Lodging", "Books & stationery", "Souvenir", "Fees / baggage", "Other"].concat(["Groceries", "Eating out", "Transit", "Entry", "Passes", "Lodging", "Books & stationery", "Souvenir", "Fees / baggage", "Other"].includes(e.cat) ? [] : [e.cat]), e.cat)}</select></label>
        <label>Paid<select class="form-select form-select-sm" data-f="pay">${opt(["Card", "Cash"], e.pay)}</select></label>
        <label>Card CA$<input type="number" step="0.01" class="form-control form-control-sm" data-f="cad" value="${q(e.cad)}" placeholder="optional"></label>
        <label class="w">Company / shop<input class="form-control form-control-sm" data-f="shop" value="${q(e.shop)}"></label>
        <label class="w">Items / note<input class="form-control form-control-sm" data-f="note" value="${q(e.note)}"></label>
        ${exRids(e).length ? `<div class="w"><div class="ms">Receipt photos (tap ✕ to remove)</div><div class="jthumbs">${exRids(e).map(r => `<span class="jth" data-rid="${r}"><img alt=""><a href="#" onclick="TripApp.exPhotoDel(${i},'${r}');return false">✕</a></span>`).join("")}</div></div>` : ""}
        <label class="w">${exRids(e).length ? "Add more photos" : "Receipt photos (optional, pick several)"}<input type="file" accept="image/*" multiple class="form-control form-control-sm" data-f="rcpt"></label>
        ${e.sent ? '<div class="ms w">Already sent to your tracker — fix that row in the sheet too.</div>' : ""}
        <div class="w"><button type="button" class="btn btn-sm btn-primary" onclick="TripApp.saveExpense(${i})">Save</button>
        <button type="button" class="btn btn-sm btn-link" onclick="this.closest('tr').remove()">Cancel</button></div></div></td>`;
      row.closest("tr").after(tr); fillThumbs();
    },
    async saveExpense(i) {
      const box = document.querySelector(`.exedit[data-i="${i}"]`); if (!box) return;
      const f0 = box.querySelector('[data-f="rcpt"]'), files = f0 && f0.files ? [...f0.files] : [];
      const added = []; for (const f of files) added.push(await savePhoto(f, 1600));
      const s = state(), tid = window.__tid, e = (s.expenses[tid] || [])[i]; if (!e) return;
      if (added.length) { e.rids = exRids(e).concat(added); e.rid = e.rids[0]; }
      const v = f => box.querySelector(`[data-f="${f}"]`).value;
      const amt = parseFloat(v("amt")); if (isNaN(amt)) { alert("Type an amount — 0 is fine for something free, −5 for a €5 refund."); return; }
      Object.assign(e, { date: v("date") || e.date, amt, cur: v("cur"), cat: v("cat"), pay: v("pay"),
                         shop: v("shop").trim(), note: v("note").trim(), edited: new Date().toISOString() });
      const cad = parseFloat(v("cad")); if (cad > 0) { if (cad !== e.cad) { e.cad = cad; e.cadset = "me"; } } else if (e.cadset === "me") { delete e.cad; delete e.cadset; }
      save(s);
    },
    delExpense(i) {
      if (!confirm("Delete this expense?")) return;
      const s = state(), tid = window.__tid, gone = (s.expenses[tid] || []).splice(i, 1)[0];
      if (gone && gone.id) { s.deleted = s.deleted || {}; s.deleted[tid] = s.deleted[tid] || { expenses: [], gifts: [] }; s.deleted[tid].expenses.push(gone.id); }
      save(s);
      if (gone) for (const r of exRids(gone)) idbDo("readwrite", st => st.delete(r));
    },
    exPhotoDel(i, rid) {
      if (!confirm("Remove this photo from the expense?")) return;
      const s = state(), tid = window.__tid, e = (s.expenses[tid] || [])[i]; if (!e) return;
      e.rids = exRids(e).filter(x => x !== rid); e.rid = e.rids[0] || ""; if (!e.rids.length) delete e.rids;
      e.edited = new Date().toISOString(); save(s);
      const el = document.querySelector(`.exedit[data-i="${i}"] .jth[data-rid="${rid}"]`); if (el) el.remove();
    },
    exportCSV() {
      const s = state(), rows = [["trip", "date", "amount", "currency", "category", "paid", "note", "receipt", "card_cad"]];
      for (const [tid, ex] of Object.entries(s.expenses || {})) for (const e of ex)
        rows.push([tid, e.date, e.amt, e.cur, e.cat, e.pay || "", [e.shop, e.note].filter(Boolean).join(" — ").replace(/"/g, "'"), e.rid ? "photo on phone" : "", e.cad || ""]);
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
  // scheduled task line under the clocks (the nightly task runs in the cloud, not on this phone)
  const TASKS = [{ name: "Nightly sync", tz: "Europe/Berlin", h: 22, m: 36, until: "2027-02-07",
    does: "copies your app spending + bank alerts + emailed receipts to the tracker, polishes new journal notes, then messages you a recap and tomorrow's times" }];
  function nextRun(t, now) {
    const ymd = now.toLocaleDateString("en-CA", { timeZone: t.tz }).split("-").map(Number);
    let at = new Date(Date.UTC(ymd[0], ymd[1] - 1, ymd[2], t.h, t.m) - offMin(t.tz, now) * 60000);
    if (at <= now) at = new Date(at.getTime() + 86400000);
    return at;
  }
  function taskLine() {
    const el = document.getElementById("taskline"); if (!el) return;
    const now = new Date(), today = now.toLocaleDateString("en-CA");
    const rows = TASKS.filter(t => today <= t.until).map(t => {
      const at = nextRun(t, now), mins = Math.round((at - now) / 60000);
      const when = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
      const inS = mins < 60 ? `in ${mins} min` : `in ${Math.floor(mins / 60)} h ${mins % 60} min`;
      const last = ls.get(GH_AT), backed = !ls.get(GH_KEY) ? "⚠️ backup not connected on this phone"
        : last ? "last backup " + new Date(+last).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) + (now - last > 6 * 3600000 ? " ⚠️ open with signal" : " ✓") : "not backed up yet";
      return `<div class="${mins <= 60 ? "soon" : ""}"><b>🌙 ${t.name} ${when}</b> (${inS}) — ${t.does}.
        <div class="ms">Before then: log today's spending · write journal notes · open the app with signal so it backs up — ${backed}.
        Missed it? Anything you add later is picked up by the next night's run.</div></div>`;
    });
    el.innerHTML = rows.join("");
  }
  document.addEventListener("DOMContentLoaded", () => { tick(); taskLine(); setInterval(tick, 1000); setInterval(taskLine, 30000); });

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
    Shiny.addCustomMessageHandler("ghrepo", r => { window.__ghrepo = r; ghStatus(); setTimeout(() => window.TripApp.ghSync(false), 1500); });
    Shiny.addCustomMessageHandler("add_expense", e => {
      const s = state(), tid = window.__tid;
      if (e.rid && pendingMore.length) e.rids = [e.rid, ...pendingMore];
      else if (!e.rid && pendingMore.length) { e.rids = [...pendingMore]; e.rid = pendingMore[0]; }
      pendingMore = []; renderMore();
      e.id = e.id || ("e" + Date.now().toString(36)); e.at = new Date().toISOString().slice(11, 16);
      s.expenses = s.expenses || {}; s.expenses[tid] = s.expenses[tid] || []; s.expenses[tid].push(e); save(s);
      const a = document.getElementById("amt"); if (a) a.value = "";
      const c = document.getElementById("cad"); if (c) $(c).val("").trigger("change");
      if (e.rid) { pendingRid = ""; Shiny.setInputValue("rid", ""); const b = sBox(); if (b) b.classList.remove("on"); sMsg(""); }
    });
  });

  // 🍩 day donut: every stop on Today — done / skipped / behind the clock / still to come
  let ddLast = "";
  function dayDonut() {
    const box = document.getElementById("daydonut"); if (!box) return;
    const lis = [...document.querySelectorAll("#today .stops li[data-k]")];
    if (!lis.length) { box.innerHTML = ""; ddLast = ""; return; }
    const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
    let done = 0, skip = 0, behind = 0, ahead = 0;
    lis.forEach(li => {
      if (li.classList.contains("done")) done++;
      else if (li.classList.contains("skipped") || li.classList.contains("reserved") || li.classList.contains("movedaway")) skip++;
      else { const m = (li.dataset.t || li.dataset.txt || li.textContent || "").match(/(\d{1,2}):(\d{2})/);
        if (m && (+m[1] * 60 + +m[2] + 30) < mins) behind++; else ahead++; }
    });
    const n = lis.length, key = [done, skip, behind, ahead].join(",");
    if (key === ddLast) return;
    const prevDone = +(ddLast.split(",")[0] || 0); ddLast = key;
    const R = 46, C = 2 * Math.PI * R, segs = [["dd-done", done], ["dd-skip", skip], ["dd-behind", behind], ["dd-ahead", ahead]];
    let off = 0;
    const arcs = segs.filter(x => x[1]).map(([c, v]) => { const len = v / n * C;
      const a = `<circle class="dd-seg ${c}" r="${R}" cx="60" cy="60" stroke-dasharray="0 ${C}" data-len="${len}" style="stroke-dashoffset:${-off}"/>`;
      off += len; return a; }).join("");
    const sp = ["#ff6b6b","#ffd93d","#6bcBff","#7ee787","#c39bff","#fff"];
    const sprinkles = Array.from({ length: Math.round(done / n * 14) }, (_, i) => {
      const ang = (i / 14) * 2 * Math.PI + 0.3, x = 60 + Math.cos(ang) * R, y = 60 + Math.sin(ang) * R;
      return `<rect class="dd-spr" x="${x - 3}" y="${y - 1}" width="6" height="2.4" rx="1.2" fill="${sp[i % sp.length]}" transform="rotate(${(i * 47) % 180} ${x} ${y})" style="animation-delay:${0.6 + i * 0.05}s"/>`; }).join("");
    const pct = Math.round(done / n * 100), all = done + skip === n;
    const face = all ? "😋" : pct >= 50 ? "😊" : pct > 0 ? "🙂" : "😴";
    box.innerHTML = `<div class="dd-wrap${all ? " dd-party" : ""}${done > prevDone ? " dd-bump" : ""}">
      <svg viewBox="0 0 120 120" class="dd-svg" aria-label="${done} of ${n} stops done">
        <circle class="dd-dough" r="${R}" cx="60" cy="60"/>${arcs}${sprinkles}
        <text x="60" y="56" class="dd-pct">${pct}%</text><text x="60" y="74" class="dd-face">${face}</text></svg>
      <div class="dd-legend"><b>🍩 Today's stops</b>
        <span><i class="dd-done"></i>Done ${done}</span>
        <span><i class="dd-skip"></i>Skipped ${skip}</span>
        <span><i class="dd-behind"></i>Behind the clock ${behind}</span>
        <span><i class="dd-ahead"></i>Still to come ${ahead}</span>
        <small>${all ? "Day complete — every stop done or skipped 🎉" : `${n - done - skip} of ${n} left`}</small></div></div>`;
    requestAnimationFrame(() => requestAnimationFrame(() => box.querySelectorAll(".dd-seg").forEach(c =>
      c.setAttribute("stroke-dasharray", `${c.dataset.len} ${C}`))));
  }
  setInterval(dayDonut, 60000);
  $(document).on("shiny:value", e => { if (e.name === "today") setTimeout(dayDonut, 60); });
  new MutationObserver(() => dayDonut()).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });
  // next-up nudge on Today (a reminder, not a strict schedule)
  // sights bar: ticked vs what the clock says should be done by now (30 min grace)
  function sightBar() {
    const box = document.getElementById("sightbar"); if (!box) return;
    const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
    const lis = [...document.querySelectorAll("#today .stops li[data-sight]")];
    const skipped = lis.filter(li => li.classList.contains("skipped")).length;
    const live = lis.filter(li => !li.classList.contains("skipped"));
    const done = live.filter(li => li.classList.contains("done")).length;
    const behind = live.filter(li => {
      if (li.classList.contains("done")) return false;
      const m = (li.dataset.t || "").match(/(\d{1,2}):(\d{2})/); return m && (+m[1] * 60 + +m[2] + 30) < mins;
    }).length;
    const total = live.length; if (!total && !skipped) { box.innerHTML = ""; return; }
    const pct = total ? Math.round(done / total * 100) : 100, due = total ? Math.min(100, Math.round((done + behind) / total * 100)) : 100;
    const st = behind === 0 ? "ok" : behind === 1 ? "warn" : "bad";
    const msg = behind === 0 ? (done === total ? "all done 🎉" : "on pace ✓") : `${behind} behind the clock`;
    box.innerHTML = `<div class="sbh"><b>🏛️ Sights today ${done}/${total}</b><span class="${st}">${msg}</span></div>
      <div class="sbar"><div class="due" style="width:${due}%"></div><div class="got ${st}" style="width:${pct}%"></div></div>
      ${skipped ? `<div class="ms">⏭ ${skipped} skipped — listed in To-do</div>` : ""}`;
  }
  setInterval(sightBar, 60000);
  $(document).on("shiny:value", e => { if (e.name === "today") setTimeout(sightBar, 40); });
  // keep chosen <details data-keep> panels open across re-renders (e.g. ticking inside the City Card tracker)
  $(document).on("shiny:value", e => { if (e.name === "spend" && window.__tmScroll) setTimeout(() => {
    const d = document.querySelector(".tmdrill"); if (d) { d.scrollIntoView({ behavior: "smooth", block: "start" }); window.__tmScroll = false; } }, 60); });
  // skyline header: sky colour follows the local time of day
  function skyTod() {
    const el = document.getElementById("skyline"); if (!el) return;
    const h = new Date().getHours() + new Date().getMinutes() / 60;
    const tod = h < 7.5 || h >= 18 ? "night" : h < 9 ? "dawn" : h >= 16 ? "dusk" : "day";
    el.classList.remove("tod-night", "tod-dawn", "tod-dusk", "tod-day"); el.classList.add("tod-" + tod);
  }
  $(document).on("shiny:value", e => { if (e.name === "skyline_out") setTimeout(skyTod, 0); });
  setInterval(skyTod, 5 * 60 * 1000);
  const keepOpen = new Set();
  document.addEventListener("toggle", e => { const d = e.target; if (!d.dataset || !d.dataset.keep) return;
    if (d.open) keepOpen.add(d.dataset.keep); else keepOpen.delete(d.dataset.keep); }, true);
  $(document).on("shiny:value", () => setTimeout(() => keepOpen.forEach(k => {
    const d = document.querySelector(`details[data-keep="${k}"]`); if (d && !d.open) d.open = true; }), 30));
  let mvReopen = null;   // keep the move panel open while you nudge a stop ↑/↓
  $(document).on("shiny:value", () => {
    if (!mvReopen) return; const k = mvReopen;
    setTimeout(() => { const li = document.querySelector(`.stops li[data-k="${k}"]`);
      if (li && !li.parentNode.querySelector(".movep")) { window.TripApp.moveUI(k, li.closest("ol").dataset.date); mvReopen = null; } }, 60);
  });

  function legMin(a, b) {   // same model as the server: walk ≤1.3 km at 4.5 km/h, else ~10 min + ride at 22 km/h
    const R = 6371, r = x => x * Math.PI / 180, la1 = r(+a.dataset.lat), la2 = r(+b.dataset.lat), dl = r(+b.dataset.lon - +a.dataset.lon), dp = la2 - la1;
    const km = 2 * R * Math.asin(Math.sqrt(Math.sin(dp / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dl / 2) ** 2)) * 1.3;
    if (km < 0.15) return 0; return km <= 1.3 ? Math.max(2, Math.round(km / 4.5 * 60)) : Math.round(10 + km / 22 * 60);
  }
  function liveHours() {   // 🕒 live: closes soon / closed now / opens at — Today tab only
    const now = new Date(), m = now.getHours() * 60 + now.getMinutes();
    const hm = x => `${String(Math.floor(x / 60) % 24).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
    document.querySelectorAll("#today .stops li[data-oc]").forEach(li => {
      li.querySelectorAll(".live").forEach(x => x.remove()); li.classList.remove("shutnow");
      const oc = li.dataset.oc; if (oc === "closed" || li.classList.contains("done") || li.classList.contains("skipped")) return;
      const [o, c] = oc.split("-").map(Number); let h = "";
      if (m >= c) { h = `<span class="live shut">🔒 closed now (shut ${hm(c)})</span>`; li.classList.add("shutnow"); }
      else if (c - m <= 60) h = `<span class="live soon">⏳ closes in ${c - m} min</span>`;
      else if (m < o) h = `<span class="live opens">opens ${hm(o)}</span>`;
      else h = `<span class="live open">open now · till ${hm(c)}</span>`;
      const div = li.querySelector(":scope > div"); if (div) { const pl = div.querySelector(".pl"); (pl || div).insertAdjacentHTML(pl ? "beforebegin" : "beforeend", h); }
    });
  }
  setInterval(liveHours, 60000);
  $(document).on("shiny:value", e => { if (e.name === "today") setTimeout(liveHours, 50); });

  function nextUp() {
    const box = document.getElementById("nextup"); if (!box) return;
    const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
    const items = [...document.querySelectorAll("#today .stops li")].map(li => {
      const m = (li.dataset.t || "").match(/(\d{1,2}):(\d{2})/);
      return m ? { t: +m[1] * 60 + +m[2], hm: m[0], txt: li.dataset.txt, done: li.classList.contains("done") || li.classList.contains("skipped") } : null;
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
    else { html = `⏰ <b>Running behind</b> — ${nxt.txt} was at ${nxt.hm}. <a href="#" onclick="document.querySelector('.rpbtn').click();return false">Re-plan from now →</a>`; cls += " late"; }
    box.className = cls; box.style.display = "block"; box.innerHTML = html;
  }
  setInterval(nextUp, 30000);
  $(document).on("shiny:value", e => { if (e.name === "today") setTimeout(nextUp, 30); });

  // packing: remember which sections are open across re-renders
  const packOpen = {};
  document.addEventListener("toggle", e => { if (e.target.classList && e.target.classList.contains("psec")) packOpen[e.target.id] = e.target.open; }, true);
  $(document).on("shiny:value", e => {
    if (e.name === "packing" || e.name === "checklist") setTimeout(() => { for (const [id, o] of Object.entries(packOpen)) { const d = document.getElementById(id); if (d) d.open = o; } }, 0);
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
