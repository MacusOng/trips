// Trip app browser helpers: decrypt vault (WebCrypto), local storage state, Leaflet maps.
(function () {
  const PASS_KEY = "tripapp_pass", STATE_KEY = "tripapp_state";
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

  window.TripApp = {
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
      const s = state(), tid = window.__tid; (s.expenses[tid] || []).splice(i, 1); save(s);
    },
    exportCSV() {
      const s = state(), rows = [["trip", "date", "amount", "currency", "category", "paid", "note"]];
      for (const [tid, ex] of Object.entries(s.expenses || {})) for (const e of ex)
        rows.push([tid, e.date, e.amt, e.cur, e.cat, e.pay || "", (e.note || "").replace(/"/g, "'")]);
      const csv = rows.map(r => r.map(v => `"${v}"`).join(",")).join("\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      a.download = "trip_spend_" + new Date().toISOString().slice(0, 10) + ".csv"; a.click();
    },
  };

  function drawMap(m) {
    const el = document.getElementById(m.div);
    if (!el || !window.L) { pending[m.div] = m; return; }
    if (!m.pts.length) { el.style.display = "none"; return; }
    el.style.display = "block";
    if (!maps[m.div]) {
      maps[m.div] = L.map(el, { zoomControl: true });
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
        { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(maps[m.div]);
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
    Shiny.addCustomMessageHandler("tid", t => { window.__tid = t; });
    Shiny.addCustomMessageHandler("add_expense", e => {
      const s = state(), tid = window.__tid;
      s.expenses = s.expenses || {}; s.expenses[tid] = s.expenses[tid] || []; s.expenses[tid].push(e); save(s);
    });
  });
  document.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.id === "pass") window.TripApp.unlock(); });
})();
