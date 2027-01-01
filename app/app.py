"""Mako's trip companion — Python Shiny, runs fully in the browser (Shinylive).
Trip data ships encrypted (AES-GCM); it is decrypted on the phone with your passphrase.
Ticks, expenses and the colour theme live in the phone's local storage."""
from skyline import skyline_html
import json
import urllib.parse
import re
from datetime import date, timedelta
from pathlib import Path
from html import escape as esc

from shiny import App, reactive, render, ui

from phrases import PHRASES, CITY_LANG

HERE = Path(__file__).parent
DUSS_UNTIL = "2027-01-05"   # last day the Dussmann box + Today bar are shown
ENC = {p.stem.replace(".enc", ""): json.loads(p.read_text()) for p in sorted((HERE / "trips").glob("*.enc.json"))}

CITY_COL = {"Vancouver": "#3C5A8A", "Reykjavík": "#1B6E8C", "Amsterdam": "#CF5A26", "Berlin": "#96701A",
            "Potsdam": "#96701A", "Penang": "#2E7D5B", "Antwerp": "#B8336A", "Rotterdam": "#B8336A"}
CITY_FLAG = {"Vancouver": "🇨🇦", "Reykjavík": "🇮🇸", "Amsterdam": "🇳🇱", "Rotterdam": "🇳🇱", "Antwerp": "🇧🇪", "Brussels": "🇧🇪",
             "Berlin": "🇩🇪", "Potsdam": "🇩🇪", "Penang": "🇲🇾"}
# spending categories (order = dropdown order) and their treemap colours
CATS = ["Groceries", "Eating out", "Transit", "Entry", "Passes", "Lodging", "Books & stationery", "Souvenir", "Fees / baggage", "Other"]
CAT_COL = {"Groceries": "#4C9A2A", "Eating out": "#E07B39", "Transit": "#2E86AB", "Entry": "#8E44AD", "Passes": "#C0392B",
           "Lodging": "#34495E", "Books & stationery": "#B8860B", "Souvenir": "#D6457F", "Fees / baggage": "#6C7A89",
           "Other": "#95A5A6", "Food": "#C9A227"}
CAT_ICON = {"Groceries": "🛒", "Eating out": "🍽️", "Transit": "🚆", "Entry": "🎟️", "Passes": "🎫", "Lodging": "🛏️",
            "Books & stationery": "📚", "Souvenir": "🎁", "Fees / baggage": "🧳", "Other": "•", "Food": "🍴"}
CITY_CUR = {"Reykjavík": "ISK", "Amsterdam": "EUR", "Antwerp": "EUR", "Rotterdam": "EUR", "Berlin": "EUR", "Potsdam": "EUR",
            "Vancouver": "CAD", "Penang": "MYR"}
CUR_SYM = {"EUR": "€", "ISK": "kr ", "CAD": "CA$", "MYR": "RM ", "USD": "US$"}


def squarify(items, x=0.0, y=0.0, w=100.0, h=100.0):
    """items: [(key, value)] sorted desc → [(key, x, y, w, h)] in the same units (squarified treemap)."""
    items = [(k, v) for k, v in items if v > 0]
    total = sum(v for _, v in items)
    if not items or total <= 0:
        return []
    scale = w * h / total
    rest = [(k, v * scale) for k, v in items]
    out = []
    def worst(row, side):
        s_ = sum(a for _, a in row)
        return max(max(side * side * a / (s_ * s_), (s_ * s_) / (side * side * a)) for _, a in row)
    while rest:
        side = min(w, h)
        row = [rest[0]]
        i = 1
        while i < len(rest) and worst(row + [rest[i]], side) <= worst(row, side):
            row.append(rest[i]); i += 1
        rest = rest[i:]
        s_ = sum(a for _, a in row)
        if w >= h:          # lay the row as a column on the left
            cw = s_ / h; cy = y
            for k, a in row:
                ch = a / cw; out.append((k, x, cy, cw, ch)); cy += ch
            x += cw; w -= cw
        else:               # lay the row along the top
            rh = s_ / w; cx = x
            for k, a in row:
                cw2 = a / rh; out.append((k, cx, y, cw2, rh)); cx += cw2
            y += rh; h -= rh
    return out


# city centres for the weather card (not private)
CITY_LL = {"Vancouver": (49.2827, -123.1207), "Reykjavík": (64.1466, -21.9426), "Amsterdam": (52.3676, 4.9041),
           "Antwerp": (51.2194, 4.4025), "Rotterdam": (51.9244, 4.4777), "Brussels": (50.8503, 4.3517),
           "Berlin": (52.5200, 13.4050), "Potsdam": (52.3906, 13.0645), "Penang": (5.4141, 100.3288)}
BUDGET_CITY = {"Potsdam": "Berlin"}  # day trips count toward the base city
FLAG = {"red": "#C0392B", "amber": "#D68910", "blue": "#1F6FB2", "green": "#2E7D5B"}
THEMES = {"midnight": "🌙 Midnight", "desert": "🏜 Desert", "forest": "🌲 Forest", "contrast": "◐ High contrast",
          "light": "☀ Light"}


def gmaps(lat, lon):
    return f"https://www.google.com/maps/search/?api=1&query={lat},{lon}"


def entry_chip(s):
    e = s.get("entry") or ""
    if e == "pass":
        return '<b class="ent pass">🎟️ MUSEUM PASS</b> '
    if e == "free":
        return '<b class="ent free">FREE</b> '
    if e.startswith("pay:"):
        return f'<b class="ent pay">💶 PAY {esc(e[4:])}</b> '
    return ""


def fmt_day(d):
    return date.fromisoformat(d).strftime("%a %d %b")


def theme_select():
    opts = "".join(f'<option value="{k}">{v}</option>' for k, v in THEMES.items())
    return ui.HTML(f'<select id="theme_pick" class="themesel" aria-label="Colour theme" '
                   f'onchange="TripApp.setTheme(this.value)">{opts}</select>')


app_ui = ui.page_fluid(
  ui.div(ui.tags.span("✈ ", ui.output_ui("trip_name", inline=True), class_="tt"),
         ui.tags.span("offline", id="offline_tag", class_="offtag"), theme_select(), class_="topbar"),
  ui.output_ui("skyline_out"),
  ui.navset_underline(
    ui.nav_panel("📍 Today", ui.div(id="clocks", class_="clocks"), ui.div(id="taskline", class_="taskline"), ui.div(id="wx"), ui.output_ui("today"), ui.div(id="map_today", class_="map"), value="today"),
    ui.nav_panel("🗓 Days",
                 ui.output_ui("day_picker"), ui.output_ui("day_view"), ui.div(id="map_days", class_="map"), value="days"),
    ui.nav_panel("🎫 Book", ui.output_ui("bookings"), value="book"),
    ui.nav_panel("☑ To-do", ui.output_ui("checklist"), value="todo"),
    ui.nav_panel("🎒 Pack",
                 ui.input_switch("hide_packed", "Hide packed items", False),
                 ui.output_ui("packing"), value="pack"),
    ui.nav_panel("€ Spend",
                 ui.div(
                     ui.HTML('<div class="scan"><div class="scanbtns"><label class="btn btn-outline-secondary">📷 Scan receipt'
                             '<input type="file" id="rcpt" accept="image/*" capture="environment" hidden '
                             'onchange="TripApp.scan(this)"></label>'
                             '<label class="btn btn-outline-secondary">🖼️ Upload screenshot'
                             '<input type="file" id="rcpt_up" accept="image/*" hidden '
                             'onchange="TripApp.scan(this)"></label></div>'
                             '<div id="scan_box" class="scanbox"><img id="scan_prev" alt=""><div id="scan_msg"></div>'
                             '<a href="#" onclick="TripApp.clearScan();return false">✕ discard photos</a>'
                             '<label class="btn btn-sm btn-outline-secondary mb-0 ms-2">+ more photos<input type="file" accept="image/*" multiple hidden onchange="TripApp.scanMore(this)"></label>'
                             '<div id="scan_more" class="jthumbs w-100"></div></div></div>'
                             '<details class="paste"><summary>📋 Paste a bank alert, SMS or Wallet text</summary>'
                             '<textarea id="alert_txt" class="form-control" rows="3" placeholder="e.g. A purchase of EUR 12.40 at REWE was made on your card ending 3604"></textarea>'
                             '<button type="button" class="btn btn-sm btn-outline-secondary mt-2" onclick="TripApp.fromText()">Fill the form</button>'
                             '<span id="paste_msg" class="small muted ms-2"></span></details>'),
                     ui.row(ui.column(5, ui.input_numeric("amt", "Amount (− for a refund)", None, step=0.5)),
                            ui.column(3, ui.input_select("cur", "Cur", ["EUR", "ISK", "CAD", "USD", "MYR"])),
                            ui.column(4, ui.input_select("cat", "Type", CATS))),
                     ui.row(ui.column(7, ui.input_text("shop", None, placeholder="Company / shop")),
                            ui.column(5, ui.input_date("exdate", None, format="d M"))),
                     ui.input_text("note", None, placeholder="What did you buy? e.g. hot dog + Coke"),
                     ui.row(ui.column(4, ui.input_select("pay", "Paid with", ["Cash", "Card"])),
                            ui.column(4, ui.input_numeric("cad", "Card CA$", None, step=0.01)),
                            ui.column(4, ui.input_action_button("add", "Add", class_="btn-primary w-100 mt-4"))),
                     ui.div("Card CA$ is optional — what your bank charged (from the Scotiabank alert). Leave it blank and the nightly sync fills it in when it matches the alert.", class_="ms"),
                     class_="card p-3 mb-3"),
                 ui.output_ui("spend"), value="spend"),
    ui.nav_panel("🍽 Eats", ui.output_ui("eats_ui"), value="eats"),
    ui.nav_panel("🎫 Passes", ui.div(id="passes_root", class_="passes"), value="passes"),
    ui.nav_panel("💸 Deals", ui.output_ui("deals_ui"), value="deals"),
    ui.nav_panel("📓 Journal",
                 ui.input_radio_buttons("jmode", None, {"journal": "📓 Journal", "gifts": "🎁 Souvenirs"}, selected="journal", inline=True),
                 ui.output_ui("journal"), value="journal"),
    ui.nav_panel("📚 Books", ui.output_ui("books_ui"), value="books"),
    ui.nav_panel("🗣 Say",
                 ui.input_radio_buttons("lang", None, {k: v["label"] for k, v in PHRASES.items()}, selected="de", inline=True),
                 ui.output_ui("phrases"), value="say"),
    id="tabs"),
    ui.tags.head(
        ui.tags.meta(name="viewport", content="width=device-width, initial-scale=1"),
        ui.tags.meta(name="theme-color", content="#070C16"),
        ui.tags.link(rel="stylesheet", href="leaflet/leaflet.css"),
        ui.tags.script(src="leaflet/leaflet.js"),
        ui.tags.link(rel="stylesheet", href="style.css"),
        ui.tags.script(src="trip.js"),
    ),
    ui.div(
        ui.div(
            ui.h3("🔒 Trip vault"),
            ui.p("Your trip data is encrypted. Enter the passphrase to open it on this phone."),
            ui.tags.input(type="password", id="pass", class_="form-control mb-2", placeholder="Passphrase",
                          autocomplete="current-password"),
            ui.tags.label(ui.tags.input(type="checkbox", id="remember", checked=True), " Remember on this device",
                          class_="mb-3 d-block"),
            ui.tags.button("Unlock", id="unlock_btn", class_="btn btn-primary w-100", onclick="TripApp.unlock()"),
            ui.p("", id="unlock_msg", class_="text-danger mt-2"),
            ui.p("Open it once on Wi-Fi — after that it works with no signal.", class_="small muted mt-3"),
            class_="lockbox"),
        ui.div(ui.HTML('<div class="sync card p-3 mb-3"><div class="ml"><b>☁ Backup to GitHub</b><span id="gh_status">not connected</span></div>'
                       '<div class="ms">Saves expenses, journal, souvenirs, ticks and photos to your private repo whenever you have signal.</div>'
                       '<div class="d-flex gap-2 mt-2 flex-wrap">'
                       '<button type="button" class="btn btn-sm btn-primary" onclick="TripApp.ghConnect()">Connect / change key</button>'
                       '<button type="button" class="btn btn-sm btn-outline-secondary" onclick="TripApp.ghSync(true)">Sync now</button>'
                       '<button type="button" class="btn btn-sm btn-outline-secondary" onclick="TripApp.ghRestore()">Restore</button>'
                       '<button type="button" class="btn btn-sm btn-outline-secondary" onclick="TripApp.ghForget()">Remove key</button></div></div>'),
               ui.tags.button("Lock & forget passphrase", class_="btn btn-sm btn-outline-secondary",
                              onclick="TripApp.lock()"),
               ui.tags.button("Export spend CSV", class_="btn btn-sm btn-outline-secondary ms-2",
                              onclick="TripApp.exportCSV()"),
               class_="foot"),
        id="overlay_wrap"),
    title="Trips",
)


def server(input, output, session):
    def getin(name):
        try:
            return getattr(input, name)()
        except Exception:
            return None

    @reactive.effect
    @reactive.event(input.ready)
    async def _send_vault():
        await session.send_custom_message("enc", ENC)

    @reactive.effect
    async def _send_tid():
        t = trip()
        if t:
            await session.send_custom_message("tid", t["id"])
            await session.send_custom_message("logmail", t.get("log_email", ""))
            await session.send_custom_message("ghrepo", t.get("gh_repo", ""))

    @reactive.calc
    def trips():
        raw = getin("trips_json")
        return json.loads(raw) if raw else {}

    @reactive.calc
    def trip():
        t = trips()
        if not t:
            return None
        # choose the trip that contains today, else the next upcoming, else the last
        td = today_str()
        cands = sorted(t.values(), key=lambda x: x["start"])
        for x in cands:
            if x["start"] <= td <= x["end"]:
                return x
        up = [x for x in cands if x["start"] > td]
        return up[0] if up else cands[-1]

    def today_str():
        return getin("today") or date.today().isoformat()

    @reactive.calc
    def state():
        s = getin("state")
        return json.loads(s) if s else {}

    def tstate(key):
        t = trip()
        return state().get(key, {}).get(t["id"], {} if key != "expenses" else []) if t else {}

    # ---------- budget helpers
    @reactive.calc
    def city_by_date():
        """Every date of the trip -> budget city (carries the last planned city forward)."""
        t = trip()
        plan = {d["date"]: d["city"] for d in t["days"]}
        out, cur = {}, None
        x, end = date.fromisoformat(t["start"]), date.fromisoformat(t["end"])
        while x <= end:
            k = x.isoformat()
            cur = plan.get(k, cur)
            out[k] = BUDGET_CITY.get(cur, cur)
            x += timedelta(days=1)
        return out

    def daily_target(city):
        """€ per day for a city, or None where there is no budget (Vancouver, Penang)."""
        t = trip()
        b = t.get("budgets", {}).get(city)
        if not b:
            return None
        if "eur_day" in b:
            return b["eur_day"]
        ndays = sum(1 for c in city_by_date().values() if c == city) or 1
        return b["cad_total"] * t["rates_to_eur"].get("CAD", 0.67) / ndays

    def counts_for(city, e):
        """Cash-only budgets (Amsterdam/Berlin €800 cash) count only cash."""
        b = trip().get("budgets", {}).get(city) or {}
        return e.get("pay") == "Cash" if b.get("cash_only") else True

    def budget_label(city):
        b = trip().get("budgets", {}).get(city) or {}
        if b.get("cash_only"):
            return f"cash · €{b['eur_day']}/day"
        if "cad_total" in b:
            return f"CA${b['cad_total']:,} total"
        if "eur_day" in b:
            return f"€{b['eur_day']}/day"
        return ""

    def exp_city(e):
        t = trip()
        if e["date"] < t["start"]:
            return "Before trip"
        return city_by_date().get(e["date"], "After trip")

    def to_eur(e):
        r = trip()["rates_to_eur"]
        if e.get("cad") and e.get("cur") != "EUR":   # what the card really charged beats the rough rate
            return e["cad"] * r.get("CAD", 0.67)
        return e["amt"] * r.get(e["cur"], 1)

    def meter(label, spent, budget, sub="", cur="€"):
        pct = spent / budget * 100 if budget else 0
        cls = "ok" if pct < 90 else ("warn" if pct <= 100 else "over")
        left = budget - spent
        tail = f"{cur}{left:,.0f} left" if left >= 0 else f"{cur}{-left:,.0f} over"
        return (f'<div class="mt"><div class="ml"><b>{esc(label)}</b><span>{cur}{spent:,.0f} / {cur}{budget:,.0f} · {tail}</span></div>'
                f'<div class="meter {cls}"><i style="width:{min(pct, 100):.1f}%"></i></div>'
                + (f'<div class="ms">{sub}</div>' if sub else "") + "</div>")

    @render.ui
    def trip_name():
        t = trip()
        return t["name"] if t else "Trips"

    @render.ui
    def skyline_out():
        t = trip()
        if not t:
            return ui.HTML("")
        td = today_str(); cbd = city_by_date()
        days = [d["date"] for d in t["days"]]
        city = cbd.get(td) or (cbd.get(days[0]) if td < days[0] else cbd.get(days[-1]))
        mode = None
        for x in t.get("transit", []):
            if x.get("date") == td:
                txt = x.get("text", "").lower()
                if any(w in txt for w in ("train", "ice ", "eurostar", "sprinter", "intercity")):
                    mode = "train"
                elif x.get("level") == "flight":
                    mode = "plane"
        if not mode and td in days and days.index(td) > 0 and cbd.get(days[days.index(td) - 1]) != city:
            mode = "train"
        return ui.HTML(skyline_html(city, mode))

    # ---------- helpers
    def lang_link(city):
        code = CITY_LANG.get(city)
        if not code:
            return ""
        p = PHRASES[code]
        return (f'<a class="langlink" href="#" onclick="TripApp.lang(\'{code}\');return false">'
                f'🗣 {p["name"]} phrases for {esc(city)} →</a>')

    def way_home(d):
        t = trip()
        bed = t.get("beds", {}).get(d)
        if not bed:
            return ""
        url = f"https://www.google.com/maps/dir/?api=1&destination={bed['lat']},{bed['lon']}&travelmode=transit"
        return f'<a class="homebtn" href="{url}" target="_blank">🏠 Way back to {esc(bed["place"])}</a>'

    def transit_for(d):
        return [x for x in trip().get("transit", []) if x["date"] == d]

    def warn_html(x, prefix=""):
        icon = {"flight": "🚨", "warn": "⚠️", "info": "ℹ️"}[x["level"]]
        return f'<div class="tw {x["level"]}">{icon} <b>{prefix}{esc(x["time"])}</b> {esc(x["text"])}</div>'

    def _mins(t):
        m = re.search(r"(\d{1,2}):(\d{2})", t or "")
        return int(m.group(1)) * 60 + int(m.group(2)) if m else None

    def day_stops(day):
        """This day's stops after your moves: (key, stop, moved_from) in display order."""
        moves = tstate("moves") or {}
        order = (tstate("order") or {}).get(day["date"]) or []
        mine, incoming = [], []
        for d in trip()["days"]:
            for i, st in enumerate(d["stops"]):
                k = f'{d["date"]}_{i}'
                m = moves.get(k) or {}
                tgt = m.get("date") or d["date"]
                if tgt != day["date"]:
                    continue
                st2 = dict(st, time=m["time"]) if m.get("time") else st
                retimed = d["date"] == day["date"] and m.get("time") and m["time"] != st.get("time")
                # a stop you re-timed on its own day re-slots by its new time, like one moved in from another day
                (mine if d["date"] == day["date"] and not retimed else incoming).append((k, st2, None if d["date"] == day["date"] else d["date"]))
        later = tstate("later") or {}
        for d in trip()["days"]:   # 📌 reserved copies from other days (the original stays on its own day)
            if d["date"] == day["date"]:
                continue
            for i, st in enumerate(d["stops"]):
                k = f'{d["date"]}_{i}'
                lt = later.get(k) or {}
                if lt.get("date") == day["date"]:
                    st2 = dict(st, time=lt.get("time") or st.get("time", ""), _resv_from=d["date"], _after=lt.get("after", ""))
                    incoming.append((k + "~L", st2, None))
        for k, lt in later.items():   # ➕ brand-new planned stops (not in the original plan), synced with the reserved ones
            if k.startswith("new_") and (lt or {}).get("date") == day["date"] and lt.get("text"):
                st2 = {a: lt[a] for a in ("text", "time", "place", "lat", "lon", "hours") if lt.get(a) is not None}
                incoming.append(("p~" + k, dict({"time": ""}, **st2, _new=k), None))
        seq = list(mine)
        for item in incoming:   # moved in from another day: slot in by time, else at the end
            aft = item[1].get("_after")
            if aft and any(x[0] == aft for x in seq):   # 📌 placed right after a chosen stop in the loop
                seq.insert(next(n for n, x in enumerate(seq) if x[0] == aft) + 1, item)
                continue
            t = _mins(item[1]["time"]); pos = len(seq)
            if t is not None:
                for j, (_, st, _) in enumerate(seq):
                    tj = _mins(st["time"])
                    if tj is not None and tj > t:
                        pos = j; break
            seq.insert(pos, item)
        if order:               # your own ↑/↓ order wins for the stops it lists
            rank = {k: n for n, k in enumerate(order)}
            listed = sorted((x for x in seq if x[0] in rank), key=lambda x: rank[x[0]])
            it = iter(listed)
            seq = [next(it) if x[0] in rank else x for x in seq]
        return seq

    def orig_html(day):
        """The day's first plan, kept for reference: dropped items struck through, kept ones show their new time."""
        o = day.get("orig")
        if not o:
            return ""
        rows, n_drop = [], 0
        for s in o:
            now = s.get("now")
            n_drop += not now
            tag = (f'<span class="otag keep">✓ still on · now {esc(now)}</span>' if now
                   else '<span class="otag drop">✖ dropped</span>')
            place = f'<div class="pl">{esc(s["place"])}</div>' if s.get("place") else ""
            rows.append(f'<li class="{"okeep" if now else "odrop"}"><span class="tm">{esc(s["time"])}</span>'
                        f'<div><span class="otx">{esc(s["text"])}</span>{place}{tag}</div></li>')
        return (f'<details class="origplan" data-keep="orig_{day["date"]}"><summary>🗒️ {esc(day.get("orig_label", "Original plan"))}'
                f' · {len(o)} stops, {n_drop} dropped</summary><ol class="stops orig">{"".join(rows)}</ol></details>')

    def pass_banner(d):
        """Big banner: which pass to use (or buy) on day d — so you don't have to remember."""
        t = trip()
        lines = []
        dd = date.fromisoformat(d)
        for ps in t.get("passes", []):
            st, en = date.fromisoformat(ps["start"]), date.fromisoformat(ps["end"])
            n, tot = (dd - st).days + 1, (en - st).days + 1
            if st <= dd <= en:
                if n == 1:
                    lines.append(f'<div class="pb go">🟢 <b>START TODAY: {ps["emoji"]} {esc(ps["name"])}</b>'
                                 f'<div>{esc(ps.get("first", ""))}</div><div class="pu">{esc(ps.get("use", ""))}</div></div>')
                elif dd == en:
                    lines.append(f'<div class="pb last">🔴 <b>LAST DAY: {ps["emoji"]} {esc(ps["name"])}</b> · day {n} of {tot} — use it up!'
                                 f'<div class="pu">{esc(ps.get("use", ""))}</div></div>')
                else:
                    lines.append(f'<div class="pb on">✅ <b>USE TODAY: {ps["emoji"]} {esc(ps["name"])}</b> · day {n} of {tot}'
                                 f' (last day {fmt_day(ps["end"])})<div class="pu">{esc(ps.get("use", ""))}</div></div>')
            elif 0 < (st - dd).days <= 2:
                when = "TOMORROW" if (st - dd).days == 1 else f"in {(st - dd).days} days ({fmt_day(ps['start'])})"
                lines.append(f'<div class="pb soon">⏳ <b>STARTS {when}: {ps["emoji"]} {esc(ps["name"])}</b>'
                             f'<div>{esc(ps.get("buy", ""))}</div></div>')
        if lines and t.get("deals") and any("WelcomeCard" in ps["name"] for ps in t.get("passes", [])
                                           if 0 <= (date.fromisoformat(ps["start"]) - dd).days <= 2 or ps["start"] <= d <= ps["end"]):
            lines.append('<a class="passlink" href="#" onclick="TripApp.goDeals();return false">💸 Which museums are worth paying for with the WelcomeCard? →</a>')
        tk = (t.get("day_tickets") or {}).get(d)
        if tk:
            lines.insert(0, f'<div class="pb tk">🎟️ <b>TICKET TODAY:</b> {esc(tk)}</div>')
        return f'<div class="passban">{"".join(lines)}</div>' if lines else ""

    def _km(a, b):
        import math
        R = 6371.0
        la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
        h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
        return 2 * R * math.asin(math.sqrt(h)) * 1.3   # ×1.3 ≈ real walking/transit path

    def later_suggest(key, st, src):
        """Best days + slots for a stop you push to later: open that day? pass valid? cheapest detour in that day's loop."""
        t = trip()
        if "lat" not in st:
            return []
        me = (st["lat"], st["lon"])
        cl = (t.get("closures") or {}).get(st.get("place"), {})
        later = tstate("later") or {}
        ticks = tstate("stops") or {}
        td = today_str()
        mp = next((ps for ps in t.get("passes", []) if "Museum Pass" in ps["name"]), None)
        out = []
        days = t["days"]
        for n, d in enumerate(days):
            D = d["date"]
            if D < td or D == src:
                continue
            if re.search(r"\b(depart|fly|flight)", d.get("title", ""), re.I):
                continue   # departure day — no room for sights
            dd = date.fromisoformat(D)
            if D in cl.get("dates", []) or dd.weekday() in cl.get("dow", []) or (cl.get("only_dow") and dd.weekday() not in cl["only_dow"]):
                continue
            seq = []
            ds = day_stops(d)
            dup = next((s2 for k, s2, _ in ds if k[:-2 if k.endswith("~L") else None] != key and s2.get("place") == st.get("place")
                        and not s2.get("moved")), None)
            if dup:   # this place is already on that day (e.g. a catch-up I added) — say so instead of doubling it
                out.append(dict(date=D, time="", after="", score=-1, dup=True,
                                label=f'ℹ️ Already on {fmt_day(D)}{" " + dup.get("time", "") if dup.get("time") else ""} — nothing to do'))
                continue
            for k, s2, _ in ds:
                bk = k[:-2] if k.endswith("~L") else k
                lt = later.get(k) or {}
                if bk == key or "lat" not in s2 or s2.get("moved") or (not k.endswith("~L") and (lt.get("date") or lt.get("park"))) or ticks.get(bk) == "skip":
                    continue
                seq.append((k, s2))
            if not seq:
                continue
            best = None
            for pos in range(len(seq) + 1):
                prv = seq[pos - 1] if pos > 0 else None
                nxt = seq[pos] if pos < len(seq) else None
                pc = (prv[1]["lat"], prv[1]["lon"]) if prv else None
                nc = (nxt[1]["lat"], nxt[1]["lon"]) if nxt else None
                cost = ((_km(pc, me) if pc else 0) + (_km(me, nc) if nc else 0) - (_km(pc, nc) if pc and nc else 0))
                if best is None or cost < best[0]:
                    best = (cost, prv, nxt)
            cost, prv, nxt = best
            tm = ""
            pm = _mins(prv[1].get("time")) if prv else None
            nm = _mins(nxt[1].get("time")) if nxt else None
            if pm is not None:
                m = pm + 60
                if nm is not None and m > nm - 15:
                    m = (pm + nm) // 2
                m = (m + 7) // 15 * 15
                tm = f"{m // 60:02d}:{m % 60:02d}"
            elif nm is not None:
                m = max(nm - 45, 8 * 60); m = m // 15 * 15
                tm = f"{m // 60:02d}:{m % 60:02d}"
            near = prv or nxt
            nname = (near[1].get("place") or near[1]["text"])[:28]
            dist = _km((near[1]["lat"], near[1]["lon"]), me)
            flags = []
            pen = 0.0
            if st.get("entry") == "pass" and mp:
                if mp["start"] <= D <= mp["end"]:
                    flags.append("🟣 pass")
                else:
                    flags.append("💶 no pass"); pen += 3
            if len(seq) >= 10:
                flags.append("busy day"); pen += 1
            if d.get("city") and t["days"] and any(x["date"] == src for x in t["days"]):
                srcc = next(x["city"] for x in t["days"] if x["date"] == src)
                if d["city"] != srcc:
                    continue
            out.append(dict(date=D, time=tm, after=(prv[0] if prv else ""), score=cost + pen,
                            label=f'{fmt_day(D)}{" ~" + tm if tm else ""} · {"after" if prv else "before"} {nname} ({dist * 1000:.0f} m) · +{cost:.1f} km'
                                  + (" · " + " · ".join(flags) if flags else "") + (f' · {len(seq)} stops' if len(seq) < 10 else "")))
        out.sort(key=lambda x: x["score"])
        return [{k: v for k, v in o.items() if k != "score"} for o in out[:3]]

    def hours_for(place, iso):
        """Opening hours for a place on a date → None (unknown) | "closed" | (open_min, close_min)."""
        oh = (trip().get("opening") or {}).get(place or "")
        if not oh:
            return None
        v = oh["d"][iso] if iso in oh.get("d", {}) else oh["w"][date.fromisoformat(iso).weekday()]
        if not v:
            return "closed"
        o, c = v.split("-")
        return (_mins(o), _mins(c))

    def leg(a, b):
        """Rough door-to-door time between two stops: walk if close, else U/S-Bahn/tram/bus."""
        km = _km((a["lat"], a["lon"]), (b["lat"], b["lon"]))
        if km < 0.15:
            return None
        if km <= 1.3:
            return ("walk", max(2, round(km / 4.5 * 60)), km)
        return ("transit", round(10 + km / 22 * 60), km)

    def stay_mins(s):
        """How long you'll spend at a stop: from the text (~1 h, ~45 min) or a sensible default."""
        t = s.get("text", "")
        m = re.search(r"~\s*(\d+)(½)?\s*(?:–\s*\d+½?\s*)?h\b", t)
        if m:
            return int(m.group(1)) * 60 + (30 if m.group(2) else 0)
        m = re.search(r"~\s*(\d+)\s*min\b", t)
        if m and int(m.group(1)) >= 10:
            return int(m.group(1))
        if s.get("station"):
            return 10
        if s.get("entry") == "pass" or "museum" in t.lower():
            return 75
        return 45 if s.get("sight") else 25

    def stop_list(day, today_view=False):
        ticks = tstate("stops")
        snotes = tstate("snotes") or {}
        rows = []
        seq = day_stops(day)
        later = tstate("later") or {}
        today_iso = date.today().isoformat()

        def sug_attr(k, st, src):
            if src < today_str():
                return ""
            try:
                sg = later_suggest(k, st, src)
            except Exception:
                sg = []
            return f' data-sug="{esc(json.dumps(sg, ensure_ascii=False))}"' if sg else ""

        rt = ((tstate("retime") or {}).get(day["date"]) or {})
        route = [(k, s2) for k, s2, _ in seq if "lat" in s2 and not s2.get("moved")
                 and not (not k.endswith("~L") and ((later.get(k) or {}).get("date") or (later.get(k) or {}).get("park")))
                 and ticks.get(k[:-2] if k.endswith("~L") else k) != "skip"]
        nxt_of = {route[n][0]: route[n + 1][1] for n in range(len(route) - 1)}

        def legtxt(k, s2, done):
            nb = nxt_of.get(k)
            if not nb or done:
                return ""
            lg = leg(s2, nb)
            if not lg:
                return '<div class="leg">↓ next stop is right here</div>'
            md, mn, km = lg
            return (f'<div class="leg">↓ {mn} min walk · {km:.1f} km</div>' if md == "walk"
                    else f'<div class="leg">↓ ~{mn} min by U/S-Bahn, tram or bus · {km:.1f} km</div>')

        def live_attrs(k, s2):
            out = f' data-dur="{stay_mins(s2)}"'
            if "lat" in s2:
                out += f' data-lat="{s2["lat"]:.5f}" data-lon="{s2["lon"]:.5f}"'
            hf = hours_for(s2.get("place"), day["date"])
            if hf == "closed":
                out += ' data-oc="closed"'
            elif hf:
                out += f' data-oc="{hf[0]}-{hf[1]}"'
            return out

        def closed_tag(s2, done):
            if done or hours_for(s2.get("place"), day["date"]) != "closed":
                return ""
            return ' <span class="hrs warn">🔒 closed on this day — move it</span>'

        def tm_html(k, s2):
            nt = rt.get(k)
            if nt and nt != s2.get("time"):
                return f'<span class="tm rtm">{esc(nt)}<s>{esc(s2.get("time", ""))}</s></span>'
            return f'<span class="tm">{esc(s2.get("time", ""))}</span>'
        dc = ",".join(f'{d["date"]}|{fmt_day(d["date"])}|{len(d["stops"])}' for d in trip()["days"] if d["date"] >= today_iso)
        for key, s, moved_from in seq:
            copy = key.endswith("~L")
            tkey = key[:-2] if copy else key       # a reserved copy shares its original's tick
            if copy:
                done = ticks.get(tkey, False)
                rf = s["_resv_from"]
                sight = s.get("sight", False)
                link = f' <a href="{gmaps(s["lat"], s["lon"])}" target="_blank">map ↗</a>' if "lat" in s else ""
                place = f'<div class="pl">{esc(s["place"])}{link}</div>' if "place" in s else ""
                hrs = (f' <span class="hrs{" warn" if "⚠" in s["hours"] else ""}">🕒 {esc(s["hours"])}</span>'
                       if s.get("hours") and not done else "")
                sk = (f' <span class="resvtag">📌 reserved from {fmt_day(rf)}</span>{hrs}'
                      f' <a class="skp" href="#" onclick="TripApp.laterUI(\'{tkey}\',\'{rf}\');return false">change</a>'
                      f' <a class="skp" href="#" onclick="TripApp.laterReset(\'{tkey}\');return false">undo</a>')
                rows.append(f'<li class="resvcopy{" done" if done and done != "skip" else ""}" data-k="{key}" data-t="{esc(rt.get(key) or s["time"])}" data-txt="{esc(s["text"])}"{" data-sight=1" if sight else ""}{live_attrs(key, s)}>'
                            f'<input type="checkbox" class="stk" {"checked" if done and done != "skip" else ""} aria-label="Done" '
                            f'onchange="TripApp.toggle(\'stops\',\'{tkey}\',this.checked)">'
                            f'{tm_html(key, s)}<div>{"🏛️ " if sight else ""}{entry_chip(s)}{esc(s["text"])}{place}{closed_tag(s, done)}{sk}{legtxt(key, s, done)}</div></li>')
                continue
            done = ticks.get(key, False)
            link = f' <a href="{gmaps(s["lat"], s["lon"])}" target="_blank">map ↗</a>' if "lat" in s else ""
            place = f'<div class="pl">{esc(s["place"])}{link}</div>' if "place" in s else ""
            skip = done == "skip"
            sight = s.get("sight", False)
            sk = ""
            if sight and today_view:
                sk = (f' <a class="skp" href="#" onclick="TripApp.toggle(\'stops\',\'{key}\',false);return false">undo skip</a>' if skip else
                      "" if done else f' <a class="skp" href="#" onclick="TripApp.toggle(\'stops\',\'{key}\',\'skip\');return false">skip</a>')
            cls = ("skipped" if skip else ("done" if done else "")) + (" carry" if s.get("carry") else "")
            if s.get("carry"):
                sk = f' <span class="carrytag">↪ catch-up from {esc(s["carry"])}</span>' + sk
            if s.get("station"):
                cls += " stn"
                sk = ' <span class="stntag"><span class="ubadge">U</span> U-Bahn photo stop · optional</span>' + sk
            elif s.get("optional"):
                cls += " opt"
                sk = ' <span class="opttag">⭐ nice-to-hit · skip if you\'re tired or late</span>' + sk
            if s.get("hours") and not done:
                hw = "⚠" in s["hours"]
                sk = f' <span class="hrs{" warn" if hw else ""}">🕒 {esc(s["hours"])}</span>' + sk
            lt = later.get(key) or {}
            resv = (lt.get("date") or lt.get("park")) and not done
            if resv:   # 📌 kept on this day, greyed, saying where it went
                cls += " reserved"
                where = (f'reserved for {fmt_day(lt["date"])}{" " + esc(lt["time"]) if lt.get("time") else ""}'
                         if lt.get("date") else "parked — decide later")
                sk = (f' <span class="resvtag">📌 {where}</span>'
                      f' <a class="skp" href="#" onclick="TripApp.laterReset(\'{key}\');return false">undo</a>') + sk
            mvd = s.get("moved") if not done else None
            if mvd:   # not done that day: keep the original plan, say where it went
                cls += " movedaway" + (" missed" if s.get("moved_kind") == "missed" else "")
                sk = (f' <span class="movedtag">{"✖️ not done ·" if s.get("moved_kind") == "missed" else ("🚫 dropped ·" if s.get("moved_kind") == "dropped" else "➡️ not done ·")} {esc(mvd)}</span>') + sk
            mv = ((f' <a class="skp" href="#" onclick="TripApp.laterUI(\'{key}\',\'{day["date"]}\');return false">📌 later</a>' if not done and not resv else "")
                  + f' <a class="skp" href="#" onclick="TripApp.moveUI(\'{key}\',\'{day["date"]}\');return false">move</a>'
                  + (f' <span class="ms">· moved from {fmt_day(moved_from)}</span>' if moved_from else ""))
            if s.get("_new"):
                mv = f' <span class="resvtag">➕ added</span> <a class="skp" href="#" onclick="if(confirm(\'Remove this stop?\'))TripApp._later(\'{esc(s["_new"])}\',null);return false">remove</a>'
            sn = (snotes.get(key) or {}) if isinstance(snotes.get(key), dict) else {}
            sk += mv + (f' <a class="skp" href="#" onclick="TripApp.sNote(\'{key}\');return false">💬 {"edit note" if sn.get("text") else "note"}</a>')
            if sn.get("text"):
                sk += (f'<div class="snote">💬 {esc(sn["text"]).replace(chr(10), "<br>")}'
                       f'<span class="ms"> · {esc(sn.get("lt", ""))}</span></div>')
            off = bool(mvd or resv or skip)
            rows.append(f'<li class="{cls}" data-k="{key}" data-t="{esc(rt.get(key) or s["time"])}" data-txt="{esc(s["text"])}"{" data-sight=1" if sight and not mvd and not resv else ""}{sug_attr(key, s, day["date"]) if not done else ""}{live_attrs(key, s) if not off else ""}>'
                        f'<input type="checkbox" class="stk" {"checked" if done and not skip else ""} aria-label="Done" '
                        f'onchange="TripApp.toggle(\'stops\',\'{key}\',this.checked)">'
                        f'{tm_html(key, s)}<div>{"🏛️ " if sight else ""}{entry_chip(s)}{esc(s["text"])}{place}{closed_tag(s, done or off)}{sk}{legtxt(key, s, done or off)}</div></li>')
        if today_view:
            for aid, a in sorted((tstate("adhoc") or {}).items(), key=lambda kv: (kv[1] or {}).get("at", "")):
                if a and a.get("date") == day["date"]:
                    rows.append(f'<li class="done adhoc" data-sight=1 data-t="{esc(a.get("lt", ""))}" data-txt="{esc(a["text"])}">'
                                f'<input type="checkbox" class="stk" checked onchange="TripApp.toggle(\'adhoc\',\'{aid}\',false)">'
                                f'<span class="tm">{esc(a.get("lt", ""))}</span><div>🏛️ {esc(a["text"])} <span class="ms">· added on the go</span></div></li>')
        note = f'<div class="note">⚠ {esc(day["note"])}</div>' if day.get("note") else ""
        warns = "".join(warn_html(x) for x in transit_for(day["date"]))
        col = CITY_COL.get(day["city"], "#555")
        left = sum(1 for k, _, _ in seq if not ticks.get(k[:-2] if k.endswith("~L") else k))
        parked = ""
        if today_view:
            pk = []
            for d in trip()["days"]:
                for i, st in enumerate(d["stops"]):
                    k = f'{d["date"]}_{i}'
                    if (later.get(k) or {}).get("park") and not ticks.get(k):
                        pk.append(f'<li data-pk="{k}" data-t="{esc(st.get("time", ""))}"{sug_attr(k, st, d["date"])}><b>{esc(st["text"][:90])}</b>'
                                  f' <span class="ms">· from {fmt_day(d["date"])}</span>'
                                  f' <a class="skp" href="#" onclick="TripApp.laterUI(\'{k}\',\'{d["date"]}\');return false">place it</a>'
                                  f' <a class="skp" href="#" onclick="TripApp.laterReset(\'{k}\');return false">back to original</a></li>')
            if pk:
                parked = f'<div class="parked"><div class="pkh">📌 Parked · {len(pk)} — pick a day when you know</div><ul data-dc="{dc}">{"".join(pk)}</ul></div>'
        prog = f'<span class="prog">{len(seq) - left}/{len(seq)} done</span>'
        ride = trip().get("last_ride", {}).get(day["city"], "")
        ride = f'<div class="ride">🌙 {esc(ride)}</div>' if ride else ""
        has_bk = any(b["date"] == day["date"] for b in trip()["bookings"])
        plink = (f'<a class="passlink" href="#" onclick="TripApp.openPasses(\'{day["date"]}\');return false">🎫 Passes for this day</a>'
                 if has_bk else "")
        if any(day["date"] in g["dates"] for g in trip().get("books", [])):
            plink += (' <a class="passlink" href="#" onclick="TripApp.goBooks();return false">📚 Book shortlist</a>')
        return (f'<div class="day" style="--c:{col}"><div class="dh"><b>{fmt_day(day["date"])}</b> · {esc(day["city"])}{prog}'
                f'<div class="dt">{esc(day["title"])}</div></div>{pass_banner(day["date"])}{warns}{note}'
                + ('<div id="daydonut" class="daydonut"></div><div id="sightbar" class="sightbar"></div><div id="nextup" class="nextup"></div>'
                   f'<div class="replan"><button type="button" class="btn btn-sm rpbtn" onclick="TripApp.replan(\'{day["date"]}\')">⏰ Running late? Re-plan from now</button>'
                   + (f' <a class="skp" href="#" onclick="TripApp.retimeReset(\'{day["date"]}\');return false">↺ back to the original plan</a>' if rt else "")
                   + '<div id="replanbox"></div></div>' if today_view else '')
                + f'{parked}{plink}<ol class="stops" data-date="{day["date"]}" data-dc="{dc}" data-days="{",".join(d["date"] for d in trip()["days"])}">{"".join(rows)}</ol>'
                + orig_html(day)
                + (f'<div class="adhocf"><input id="adhoc_txt" class="form-control form-control-sm" placeholder="+ A sight I did on the fly (e.g. Hallgrímskirkja tower)">'
                   f'<button type="button" class="btn btn-sm btn-outline-primary" onclick="TripApp.addAdhoc(\'{day["date"]}\')">Add</button></div>' if today_view else '')
                + f'{way_home(day["date"])}{ride}{lang_link(day["city"])}</div>')

    async def send_map(div, day):
        pts = [dict(lat=s["lat"], lon=s["lon"], label=f'{s["time"]} {s["text"]}', place=s["place"])
               for s in (day["stops"] if day else []) if "lat" in s]
        await session.send_custom_message("map", dict(div=div, pts=pts, color=CITY_COL.get(day["city"], "#555") if day else "#555"))

    def booking_card(b):
        addr = f'<div class="ad">{esc(b["addr"])}</div>' if b.get("addr") else ""
        return (f'<div class="bk"><div class="bc">{esc(b["cat"])}</div><div><b>{esc(b["title"])}</b>'
                f'<div class="rf">{fmt_day(b["date"])} {esc(b["time"])} · <span class="mono">{esc(b["ref"])}</span></div>'
                f'{addr}<a href="{gmaps(b["lat"], b["lon"])}" target="_blank">Open in Maps ↗</a>{bk_photos(b)}</div></div>')

    def check_item(c, done):
        col = FLAG.get(c.get("color", "blue"), "#555")
        return (f'<label class="ck" style="--f:{col}"><input type="checkbox" {"checked" if done else ""} '
                f'onchange="TripApp.toggle(\'checks\',\'{c["id"]}\',this.checked)">'
                f'<span><span class="due">{fmt_day(c["due"])}</span> {esc(c["text"])}</span></label>')

    # ---------- Today
    @render.ui
    async def today():
        t = trip()
        if not t:
            await session.send_custom_message("wx", {})
            return ui.p("Locked.", class_="text-muted")
        td = today_str()
        days = {d["date"]: d for d in t["days"]}
        out = []
        if td < t["start"]:
            n = (date.fromisoformat(t["start"]) - date.fromisoformat(td)).days
            out.append(f'<div class="hero">{n} days to go ✈</div>')
            day = days.get(t["start"])
        else:
            day = days.get(td) or next((d for d in t["days"] if d["date"] >= td), None)
            if day and day["date"] != td:
                out.append(f'<div class="hero sm">Free day — next plan: {fmt_day(day["date"])}</div>')
        if city_by_date().get(td) == "Berlin" or "2027-01-01" <= td <= DUSS_UNTIL:
            out.append(duss_box(t, compact=True))
        # weather for where you are (or where the trip starts)
        wcity = city_by_date().get(td) if t["start"] <= td <= t["end"] else (day["city"] if day else None)
        if wcity in CITY_LL:
            lat, lon = CITY_LL[wcity]
            await session.send_custom_message("wx", dict(city=wcity, lat=lat, lon=lon))
            await session.send_custom_message("city", wcity)
        else:
            await session.send_custom_message("wx", {})
        # today's spend vs target (during the trip)
        if t["start"] <= td <= t["end"]:
            bc = city_by_date()[td]
            todays = [e for e in tstate("expenses") if e["date"] == td]
            tg = daily_target(bc)
            bdg = t.get("budgets", {}).get(bc) or {}
            if "cad_total" in bdg:
                # one budget for the whole city stay → show the running total, not a per-day slice
                cdays = sorted(d for d, c in city_by_date().items() if c == bc)
                eur_per_cad = t["rates_to_eur"].get("CAD", 0.67)
                so_far = sum((e["cad"] if e.get("cad") else to_eur(e) / eur_per_cad)
                             for e in tstate("expenses") if e["date"] in cdays and counts_for(bc, e))
                dn = cdays.index(td) + 1
                pace = bdg["cad_total"] * dn / len(cdays)
                out.append(meter(f"{bc} so far — whole stay ({len(cdays)} days)", so_far, bdg["cad_total"],
                                 f"Day {dn} of {len(cdays)} · even pace would be CA${pace:,.0f} by tonight", cur="CA$"))
            elif tg:
                spent = sum(to_eur(e) for e in todays if counts_for(bc, e))
                out.append(meter(f"Today in {bc} ({budget_label(bc)})", spent, tg))
            else:
                out.append(f'<div class="ms">Today in {esc(bc)}: €{sum(to_eur(e) for e in todays):.0f} spent · no budget set</div>')
        for cc in [t.get("citycard")] + list(t.get("cards", [])):
            if cc and cc["show_from"] <= td <= cc["show_to"]:
                out.append(citycard_html(t, tstate("checks"), where="t", cc=cc))
        tmr = (date.fromisoformat(td) + timedelta(days=1)).isoformat()
        for x in transit_for(tmr):
            if x["level"] in ("flight", "warn"):
                out.insert(0, warn_html(x, "Tomorrow "))
        if day:
            out.append(stop_list(day, today_view=(day["date"] == td)))
        await send_map("map_today", day)
        # deadlines within 7 days
        done = tstate("checks")
        ag = app_group_now(t, td)
        if ag and td <= t["end"]:
            left = [it["name"] for it in ag["items"] if not done.get(it["id"])]
            if left:
                out.append(f'<a class="passlink" href="#" onclick="TripApp.goApps();return false">📲 {len(left)} {esc(ag["city"])} app'
                           f'{"s" if len(left) > 1 else ""} not ticked yet: {esc(", ".join(left[:4]))}{"…" if len(left) > 4 else ""}</a>')
        soon_to = (date.fromisoformat(td) + timedelta(days=7)).isoformat()
        dl = [c for c in t["checklist"] if c["due"] <= soon_to and not done.get(c["id"], c.get("done", False))]
        if dl:
            out.append('<h5 class="mt-3">⏰ Due soon</h5>' + "".join(check_item(c, False) for c in sorted(dl, key=lambda c: c["due"])))
        # bookings next 3 days
        nb = [b for b in t["bookings"] if td <= b["date"] <= (date.fromisoformat(td) + timedelta(days=3)).isoformat()]
        if nb:
            out.append('<h5 class="mt-3">🎫 Next bookings</h5>' + "".join(booking_card(b) for b in nb))
        # habits
        hb = tstate("habits").get(td, {})
        out.append('<h5 class="mt-3">☑ Daily</h5>' + "".join(
            f'<label class="ck" style="--f:#1F6FB2"><input type="checkbox" {"checked" if hb.get(str(i)) else ""} '
            f'onchange="TripApp.habit(\'{td}\',\'{i}\',this.checked)"><span>{esc(h)}</span></label>'
            for i, h in enumerate(t["habits"])))
        return ui.HTML("".join(out))

    # ---------- Days (date strip instead of a long dropdown)
    @reactive.calc
    def sel_day():
        t = trip()
        if not t:
            return None
        dates = [d["date"] for d in t["days"]]
        pick = getin("day")
        if pick in dates:
            return pick
        td = today_str()
        return td if td in dates else next((k for k in dates if k >= td), dates[0])

    @render.ui
    def day_picker():
        t = trip()
        sel = sel_day()
        if not t or not sel:
            return ""
        out, last_city = [], None
        for d in t["days"]:
            c = d["city"]
            if c != last_city:
                out.append(f'<span class="dgrp" style="--c:{CITY_COL.get(c, "#555")}">{CITY_FLAG.get(c, "")} {esc(c)}</span>')
                last_city = c
            dt = date.fromisoformat(d["date"])
            on = " on" if d["date"] == sel else ""
            out.append(f'<button type="button" class="dchip{on}" style="--c:{CITY_COL.get(c, "#555")}" '
                       f'onclick="TripApp.day(\'{d["date"]}\')" title="{esc(d["title"])}">'
                       f'<span>{dt.strftime("%a")}</span><b>{dt.day}</b><i>{dt.strftime("%b")}</i></button>')
        dates = [d["date"] for d in t["days"]]
        i = dates.index(sel)
        prev_d = dates[i - 1] if i > 0 else ""
        next_d = dates[i + 1] if i < len(dates) - 1 else ""
        nav = (f'<div class="dnav"><button type="button" class="btn btn-sm btn-outline-secondary" {"disabled" if not prev_d else ""} '
               f'onclick="TripApp.day(\'{prev_d}\')">‹ Prev</button>'
               f'<span>Day {i + 1} of {len(dates)}</span>'
               f'<button type="button" class="btn btn-sm btn-outline-secondary" {"disabled" if not next_d else ""} '
               f'onclick="TripApp.day(\'{next_d}\')">Next ›</button></div>')
        return ui.HTML(f'<div class="daystrip" id="daystrip" data-prev="{prev_d}" data-next="{next_d}">{"".join(out)}</div>{nav}')

    @render.ui
    async def day_view():
        t = trip()
        sel = sel_day()
        if not t or not sel:
            return ""
        day = next(d for d in t["days"] if d["date"] == sel)
        await send_map("map_days", day)
        return ui.HTML(f'<div id="day_swipe">{stop_list(day)}</div>')

    # ---------- Bookings
    @render.ui
    def bookings():
        t = trip()
        if not t:
            return ""
        td = today_str()
        up = [b for b in t["bookings"] if b["date"] >= td]
        past = [b for b in t["bookings"] if b["date"] < td]
        h = "".join(booking_card(b) for b in sorted(up, key=lambda b: (b["date"], b["time"])))
        if past:
            h += '<details class="mt-3"><summary>Past</summary>' + "".join(booking_card(b) for b in past) + "</details>"
        return ui.HTML(h)

    def app_group_now(t, td):
        """The city app group for today (before the trip: the first city)."""
        groups = [g for g in t.get("apps", []) if g["city"] != "Everywhere"]
        if td < t["start"]:
            return groups[0] if groups else None
        cur = [g for g in groups if g["start"] <= td <= g["end"]]
        return cur[-1] if cur else None

    def apps_html(t, td, done):
        groups = t.get("apps", [])
        if not groups:
            return ""
        now = app_group_now(t, td)
        h = '<h5 class="mt-1">📲 Apps by city</h5><div class="ms mb-1">Tick each one once it\'s installed and signed in. 📩 = sign-up texts a code to your Canadian number — do it on Wi-Fi.</div>'
        for g in groups:
            n_ok = sum(1 for it in g["items"] if done.get(it["id"]))
            col = CITY_COL.get(g["city"], "#888")
            is_open = (g is now or g["city"] == "Everywhere") and n_ok < len(g["items"]) and td <= g["end"]
            rows = "".join(
                f'<label class="ck ap" style="--f:{col}"><input type="checkbox" {"checked" if done.get(it["id"]) else ""} '
                f'onchange="TripApp.toggle(\'checks\',\'{it["id"]}\',this.checked)">'
                f'<span><b>{esc(it["name"])}</b>{" 📩" if it["sms"] else ""} — {esc(it["use"])} <span class="ms">· {esc(it["cost"])}</span></span></label>'
                for it in g["items"])
            when = "" if g["city"] == "Everywhere" else f' · {fmt_day(g["start"])}'
            h += (f'<details class="psec" id="apps_{esc(g["city"])}" style="--c:{col}"{" open" if is_open else ""}>'
                  f'<summary><span><b>{esc(g["city"])}</b>{when}</span><span class="pc">{n_ok}/{len(g["items"])}{" ✓" if n_ok == len(g["items"]) else ""}</span></summary>'
                  f'{rows}</details>')
        return h

    def skipped_html(t):
        ticks = tstate("stops") or {}
        items = []
        for d in t["days"]:
            for i, st in enumerate(d["stops"]):
                if ticks.get(f'{d["date"]}_{i}') == "skip":
                    items.append(f'<label class="ck ap" style="--f:{CITY_COL.get(d["city"], "#888")}"><span><b>{fmt_day(d["date"])}</b> · {esc(st["text"])}'
                                 f' <a href="#" onclick="TripApp.toggle(\'stops\',\'{d["date"]}_{i}\',false);return false">un-skip</a></span></label>')
        if not items:
            return ""
        return (f'<h5 class="mt-3">🧭 Skipped sights ({len(items)})</h5><div class="ms mb-1">Dropped on the day — tell me which to fit into a later day.</div>'
                + "".join(items))

    def bk_photos(g):
        ph = g.get("photos") or []
        if not ph:
            return ""
        return ('<div class="bkph">' + "".join(
            f'<figure onclick="this.classList.toggle(\'big\')"><img src="{p["src"]}" alt=""><figcaption>{esc(p["cap"])}</figcaption></figure>'
            for p in ph) + '</div>')

    def citycard_html(t, done, open_=False, where="p", cc=None):
        cc = cc or t.get("citycard")
        col = cc.get("color", "#E4002B"); kk = cc.get("key", "cc")
        if not cc:
            return ""
        paid = cc["paid"]
        def row(it, extra=False):
            iid, label, price = it[0], it[1], it[2]
            when = f' <span class="ms">· {esc(it[3])}</span>' if len(it) > 3 and it[3] else ""
            sign = "−" if price < 0 else ""
            if iid in auto:
                return (f'<label class="ck ap ccr" style="--f:{col}"><input type="checkbox" checked disabled>'
                        f'<span>{esc(label)}{when} <span class="ms">· ✓ ticked on the day plan</span></span><b class="ccp">€{abs(price):.2f}</b></label>')
            return (f'<label class="ck ap ccr" style="--f:{"#C0392B" if extra else col}"><input type="checkbox" {"checked" if done.get(iid) else ""} '
                    f'onchange="TripApp.toggle(\'checks\',\'{iid}\',this.checked)">'
                    f'<span>{esc(label)}{when}</span><b class="ccp">{sign}€{abs(price):.2f}</b></label>')
        # sights ticked as done on the day plan count too (place name → tracker item)
        p2id = {v: k for k, v in (cc.get("links") or {}).items()}
        ticks = tstate("stops") or {}
        auto = set()
        for d in t["days"]:
            for i, st in enumerate(d["stops"]):
                if st.get("sight") and st.get("place") in p2id and ticks.get(f'{d["date"]}_{i}') is True:
                    auto.add(p2id[st["place"]])
        done = dict(done, **{k: True for k in auto})
        allitems = cc["planned"] + cc.get("other", []) + cc.get("extras", [])
        used = sum(it[2] for it in allitems if done.get(it[0]))
        n_used = sum(1 for it in cc["planned"] + cc.get("other", []) if done.get(it[0]))
        planned_total = sum(it[2] for it in cc["planned"])
        pct = used / paid * 100 if paid else 0
        diff = used - paid
        status = (f'<b class="ccok">€{diff:,.2f} saved ✓</b>' if diff >= 0 else f'€{-diff:,.2f} to break even')
        bar_cls = "ok" if diff >= 0 else ("warn" if pct >= 60 else "over")
        n_other = sum(1 for it in cc.get("other", []) if done.get(it[0]))
        n_x = sum(1 for it in cc.get("extras", []) if done.get(it[0]))
        head = (f'<div class="mt"><div class="ml"><b>{esc(cc.get("label", "🎫 City Card value"))}</b><span>€{used:,.2f} used / €{paid:,.0f} paid · {status}</span></div>'
                f'<div class="meter {bar_cls}"><i style="width:{min(pct, 100):.1f}%"></i></div>'
                f'<div class="ms">{n_used} used · if you do the whole plan: €{planned_total:,.2f} → €{planned_total - paid:,.2f} saved · '
                f'paid {esc(cc.get("paid_home", ""))} · {esc(cc.get("ends_label", "card ends"))} {esc(cc.get("ends", ""))}</div></div>')
        body = (f'<div class="pnote">{esc(cc.get("hint", "Tick a place once the card is scanned there; value = the regular adult price printed in the card brochure."))}</div>'
                + "".join(row(it) for it in cc["planned"])
                + f'<details class="ccsub" data-keep="{kk}o_{where}"><summary>{esc(cc.get("other_label", "Other places on the card"))} ({n_other} used)</summary>'
                + "".join(row(it) for it in cc.get("other", [])) + '</details>'
                + f'<details class="ccsub" data-keep="{kk}x_{where}"><summary>Paid on top — subtracts ({n_x})</summary>'
                + "".join(row(it, True) for it in cc.get("extras", [])) + '</details>')
        return (f'<details class="psec cc" data-keep="{kk}_{where}" style="--c:{col}"{" open" if open_ else ""}>'
                f'<summary><span><b>{esc(cc["name"])}</b></span><span class="pc">€{used:,.0f}/€{paid:,.0f}</span></summary>'
                f'{head}{body}</details>')

    def books_html(t, td, done):
        groups = t.get("books", [])
        if not groups:
            return ""
        cbd = city_by_date()
        here = cbd.get(td) if t["start"] <= td <= t["end"] else None
        h = '<h5 class="mt-3" id="books_top">📚 Books to buy</h5>'
        for g in groups:
            col = CITY_COL.get(g["city"], "#888")
            n_ok = sum(1 for it in g["items"] if done.get(it["id"]))
            is_open = g["city"] == here
            when = " · ".join(fmt_day(d) for d in g["dates"])
            rows = "".join(
                f'<label class="ck ap" style="--f:{col}"><input type="checkbox" {"checked" if done.get(it["id"]) else ""} '
                f'onchange="TripApp.toggle(\'checks\',\'{it["id"]}\',this.checked)">'
                f'<span><b>{esc(it["title"])}</b> — {esc(it["what"])} <span class="ms">· pick it if {esc(it["pick"])}</span></span></label>'
                for it in g["items"])
            count = f'{n_ok}/{len(g["items"])} bought' if g["items"] else "shop only"
            h += (f'<details class="psec" id="books_{esc(g["city"])}" style="--c:{col}"{" open" if is_open else ""}>'
                  f'<summary><span><b>{esc(g["city"])}</b> · {esc(g["shop"])}</span><span class="pc">{count}</span></summary>'
                  f'<div class="pnote">{esc(g["note"])}{(" <b>When:</b> " + when) if when else ""}</div>{rows}{bk_photos(g)}</details>')
        return h

    # ---------- Eats: places from Food expenses (+ added by hand), ticked off once reviewed on Google
    def eat_key(name):
        import hashlib
        return "e" + hashlib.sha1(" ".join(name.lower().split()).encode()).hexdigest()[:8]

    @render.ui
    def deals_ui():
        t = trip()
        dl = (t or {}).get("deals")
        if not dl:
            return ui.HTML('<p class="text-muted">No deals list for this trip.</p>')
        tiers = [("go", "⭐ Worth paying for (with the card)"), ("maybe", "🤔 Maybe, if it fits your day"),
                 ("skip", "👎 Skip"), ("done", "✅ Today (before the card starts)")]
        h = (f'<h5>{esc(dl["title"])}</h5><div class="pb tk" style="border-left:6px solid #0d6efd;padding:.5rem .7rem;border-radius:10px">'
             f'🎫 {esc(dl.get("card_days", ""))}</div><p class="ms mt-2">{esc(dl.get("intro", ""))}</p>')
        tot_save = 0.0
        chk = tstate("checks") or {}
        snotes = tstate("snotes") or {}
        done_save = 0.0
        for key, lab in tiers:
            items = [x for x in dl["items"] if x["tier"] == key]
            if not items:
                continue
            h += f'<h6 class="mt-3">{lab}</h6>'
            for x in items:
                card = round(x["price"] * (100 - x["pct"]) / 100, 2)
                save = round(x["price"] - card, 2)
                if key == "go":
                    tot_save += save
                dk = "deal_" + re.sub(r"[^a-z0-9]+", "-", x["name"].lower()).strip("-")
                on = bool(chk.get(dk))
                if on and key != "done":
                    done_save += save
                sn = snotes.get(dk) if isinstance(snotes.get(dk), dict) else {}
                note = (f'<div class="snote">📝 {esc(sn["text"]).replace(chr(10), "<br>")}<span class="ms"> · {esc(sn.get("lt", ""))}</span></div>'
                        if (sn or {}).get("text") else "")
                h += (f'<div class="deal {key}{" checked" if on else ""}"><div class="dl1">'
                      f'<label class="dchk"><input type="checkbox" {"checked" if on else ""} '
                      f'onchange="TripApp.toggle(\'checks\',\'{dk}\',this.checked)"> <b>{esc(x["name"])}</b></label>'
                      f'<span class="dpr">€{x["price"]:.2f} → <b>€{card:.2f}</b> <span class="dpc">−{x["pct"]}%</span></span></div>'
                      f'<div class="dsave">Saving: €{save:.2f}</div>'
                      f'<div class="ms">📍 {esc(x["area"])} · 🕒 {esc(x["hours"])}</div>'
                      f'<div>🗓 <b>{esc(x["when"])}</b></div><div class="ms">{esc(x["why"])}</div>'
                      f'{note}<a class="skp" href="#" onclick="TripApp.sNote(\'{dk}\',\'Note / remark for {esc(x["name"]).replace(chr(39), "")}. Empty = remove.\');return false">'
                      f'📝 {"edit note" if (sn or {}).get("text") else "add note"}</a></div>')
        h += (f'<div class="dsave mt-2">Saving if you do every ⭐ pick: €{tot_save:.2f}</div>'
              f'<div class="dsave got">Saved so far (ticked): €{done_save:.2f}</div>')
        h += ('<h6 class="mt-3">🏛️ Don\'t pay — your Museum Pass gets you in free (Tue 29–Thu 31)</h6><ul class="ms">'
              + "".join(f"<li>{esc(x)}</li>" for x in dl.get("pass_covered", [])) + "</ul>")
        h += ('<h6>🆓 Free for everyone anyway</h6><ul class="ms">'
              + "".join(f"<li>{esc(x)}</li>" for x in dl.get("free", [])) + "</ul>")
        return ui.HTML(h)

    @render.ui
    def eats_ui():
        t = trip()
        if not t:
            return ui.HTML("")
        cbd = city_by_date()
        ex = tstate("expenses") or []
        st = tstate("eats") or {}
        places, unnamed = {}, 0
        for e in ex:
            if e.get("cat") not in ("Food", "Eating out"):
                continue
            nm = (e.get("shop") or e.get("note") or "").strip()
            if not nm:
                unnamed += 1
                continue
            k = eat_key(nm)
            p = places.setdefault(k, {"key": k, "name": nm, "dates": [], "eur": 0.0, "city": exp_city(e), "manual": False})
            p["dates"].append(e["date"]); p["eur"] += to_eur(e)
        for m in tstate("eatsx") or []:
            k = m["id"]
            places[k] = {"key": k, "name": m["name"], "dates": [m["date"]], "eur": 0.0,
                         "city": cbd.get(m["date"], "Before trip" if m["date"] < t["start"] else "After trip"), "manual": True}
        allp = sorted(places.values(), key=lambda p: max(p["dates"]), reverse=True)
        todo = [p for p in allp if st.get(p["key"]) not in ("r", "h")]
        done = [p for p in allp if st.get(p["key"]) == "r"]
        hid = [p for p in allp if st.get(p["key"]) == "h"]

        en_all = tstate("eatnotes") or {}
        EMO = [("🤤", "drool-worthy"), ("😋", "tasty"), ("🔥", "big flavour"), ("🌶️", "spicy"), ("❤️", "cosy / welcoming"), ("✨", "great vibe"),
               ("💰", "good value"), ("💸", "pricey"), ("⏳", "long wait"), ("🥶", "cold inside"), ("😐", "meh"), ("👎", "wouldn't go back")]
        STARS = [("food", "🍴 Food"), ("service", "🙋 Service"), ("vibe", "✨ Vibe"), ("value", "💶 Value")]

        def eat_panel(p):
            k = p["key"]; en = en_all.get(k) or {}
            emo, st, dishes, note, rids = en.get("emo") or [], en.get("st") or {}, en.get("dishes") or [], en.get("note") or "", en.get("rids") or []
            sv = [v for v in st.values() if v]
            avg = sum(sv) / len(sv) if sv else 0
            summ = (" ".join(emo) + (f' · ★{avg:.1f}' if avg else "") + (f' · 🍴{len(dishes)}' if dishes else "")
                    + (f' · 📷{len(rids)}' if rids else "") + (" · 📝" if note else "")) or "tap to add stars, emojis, dishes, photos"
            chips = "".join(f'<button type="button" class="emo{" on" if e in emo else ""}" title="{esc(lbl)}" '
                            f'onclick="TripApp.eatEmo(\'{k}\',\'{e}\')">{e}</button>' for e, lbl in EMO)
            rows = ""
            for fld, lbl in STARS:
                v = st.get(fld) or 0
                rows += (f'<div class="esr"><span class="esl">{lbl}</span>'
                         + "".join(f'<span class="estar{" on" if n <= v else ""}" onclick="TripApp.eatStar(\'{k}\',\'{fld}\',{n})">★</span>' for n in range(1, 6))
                         + "</div>")
            drows = "".join(
                f'<div class="edish"><button type="button" class="erec{" on" if d.get("rec") else ""}" title="recommend this dish" '
                f'onclick="TripApp.eatDish(\'{k}\',{i},\'rec\',{str(not d.get("rec")).lower()})">⭐</button>'
                f'<input class="form-control form-control-sm" value="{esc(d.get("n", ""))}" placeholder="Dish" onchange="TripApp.eatDish(\'{k}\',{i},\'n\',this.value)">'
                f'<input class="form-control form-control-sm ep" value="{esc(str(d.get("p", "")))}" placeholder="€" inputmode="decimal" onchange="TripApp.eatDish(\'{k}\',{i},\'p\',this.value)">'
                f'<a href="#" onclick="TripApp.eatDishDel(\'{k}\',{i});return false">✕</a></div>' for i, d in enumerate(dishes))
            ph = "".join(f'<span class="jth sm" data-rid="{esc(r)}"><img alt=""><a href="#" onclick="TripApp.eatPhotoDel(\'{k}\',\'{esc(r)}\');return false">✕</a></span>' for r in rids)
            return (f'<details class="eatn" data-keep="eatn_{k}"><summary>📝 <span class="esum">{esc(summ)}</span></summary>'
                    f'<div class="emos">{chips}</div>{rows}'
                    f'<div class="esh">🍴 What I ordered <span class="ms">(⭐ = recommend it)</span></div>{drows}'
                    f'<button type="button" class="btn btn-sm btn-outline-secondary mt-1" onclick="TripApp.eatDishAdd(\'{k}\')">+ dish</button>'
                    f'<div class="esh">📝 Notes</div><textarea class="form-control form-control-sm" rows="3" placeholder="Anything you want to remember — the staff, the view, what to skip…" '
                    f'onchange="TripApp.eatNote(\'{k}\',this.value)">{esc(note)}</textarea>'
                    f'<div class="esh">📷 Food photos</div><div class="jthumbs">{ph}</div>'
                    f'<label class="btn btn-sm btn-outline-secondary mt-1">🖼️ Attach photos<input type="file" accept="image/*" multiple hidden onchange="TripApp.eatPhotos(this,\'{k}\')"></label>'
                    f'<div class="mt-2"><button type="button" class="btn btn-sm edraft" data-name="{esc(p["name"])}" data-city="{esc(p["city"])}" onclick="TripApp.eatDraft(\'{k}\',this.dataset.name,this.dataset.city)">✍️ Draft my Google review</button></div>'
                    f'<div class="edout" id="edout_{k}"></div></details>')

        def card(p, mode):
            col = CITY_COL.get(p["city"], "#888")
            q = urllib.parse.quote_plus(f'{p["name"]} {p["city"] if p["city"] in CITY_COL else ""}'.strip())
            ds = sorted(set(p["dates"]))
            when = ", ".join(fmt_day(d) for d in ds[-3:]) + (f" (+{len(ds) - 3})" if len(ds) > 3 else "")
            info = f'{esc(p["city"])} · {when}' + (f' · ≈€{p["eur"]:.0f}' if p["eur"] else "") + (" · added by hand" if p["manual"] else "")
            k = p["key"]
            tick = (f'<label class="eatck"><input type="checkbox" {"checked" if mode == "r" else ""} '
                    f'onchange="TripApp.eatSet(\'{k}\', this.checked ? \'r\' : false)"> Reviewed on Google</label>')
            if mode == "h":
                extra = f'<a href="#" onclick="TripApp.eatSet(\'{k}\', false);return false">show again</a>'
                tick = ""
            elif p["manual"]:
                extra = f'<a href="#" onclick="TripApp.eatDel(\'{k}\');return false">remove</a>'
            else:
                extra = f'<a href="#" onclick="TripApp.eatSet(\'{k}\', \'h\');return false">hide</a>'
            if mode != "h":
                tick += eat_panel(p)
            return (f'<div class="eat" style="--c:{col}"><div class="eh"><b>{esc(p["name"])}</b><span class="ms">{extra}</span></div>'
                    f'<div class="ms">{info}</div><div class="eb">'
                    f'<a class="btn btn-sm btn-outline-primary" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query={q}">⭐ Open in Google Maps</a>'
                    f'{tick}</div></div>')

        n_all = len(todo) + len(done)
        h = (f'<div class="eatsum"><b>🍽 {len(done)} of {n_all} reviewed</b>'
             f'<div class="ms">Places come from your Eating out expenses (the company name, or the note if no company). Open one in Google Maps, write your review there, then tick it.</div></div>')
        corder = []
        for d0 in t["days"]:
            if d0["city"] not in corder:
                corder.append(d0["city"])

        def by_city(lst, mode):
            if not lst:
                return ""
            groups = {}
            for p in lst:
                groups.setdefault(p["city"], []).append(p)
            out = ""
            for c in sorted(groups, key=lambda c: (corder.index(c) if c in corder else 99, c)):
                col = CITY_COL.get(c, "#888")
                out += (f'<div class="ecity" style="--c:{col}">{esc(c)} <span class="pc">{len(groups[c])}</span></div>'
                        + "".join(card(p, mode) for p in groups[c]))
            return out
        h += '<h5 class="mt-2">To review</h5>' + (by_city(todo, "") or '<p class="muted">All caught up 🎉</p>')
        if unnamed:
            h += f'<div class="ms">{unnamed} Eating out expense{"s" if unnamed > 1 else ""} with no place name — add the company in the Spend tab to list it here.</div>'
        h += ('<div class="card p-3 mt-3"><b>Add a place by hand</b><div class="ms">For a meal you paid by card and didn\'t log, or any place you want to review.</div>'
              '<input id="eat_name" class="form-control mt-2" placeholder="Place name, e.g. Kaffi Vínyl">'
              f'<input id="eat_date" type="date" class="form-control mt-2" value="{today_str()}">'
              '<button type="button" class="btn btn-primary w-100 mt-2" onclick="TripApp.eatAdd()">Add place</button></div>')
        if done:
            h += f'<details class="psec mt-3" style="--c:#4A8"><summary><span><b>Reviewed ✓</b></span><span class="pc">{len(done)}</span></summary>{by_city(done, "r")}</details>'
        if hid:
            h += f'<details class="psec mt-2" style="--c:#888"><summary><span><b>Hidden</b> (groceries etc.)</span><span class="pc">{len(hid)}</span></summary>{"".join(card(p, "h") for p in hid)}</details>'
        return ui.HTML(h)

    # ---------- Checklist
    @render.ui
    def checklist():
        t = trip()
        if not t:
            return ""
        done = tstate("checks")
        items = sorted(t["checklist"], key=lambda c: c["due"])
        is_done = lambda c: done.get(c["id"], c.get("done", False))
        open_, closed = [c for c in items if not is_done(c)], [c for c in items if is_done(c)]
        h = "".join(check_item(c, False) for c in open_)
        h += f'<details class="mt-3"><summary>Done ({len(closed)})</summary>' + "".join(check_item(c, True) for c in closed) + "</details>"
        legend = ('<div class="legend"><span style="color:#C0392B">■ before you fly</span> '
                  '<span style="color:#D68910">■ on-trip deadline</span> <span style="color:#2E7D5B">■ done</span></div>')
        return ui.HTML(legend + h + citycard_html(t, done) + "".join(citycard_html(t, done, cc=c) for c in t.get("cards", [])) + apps_html(t, today_str(), done) + books_html(t, today_str(), done) + skipped_html(t))

    # ---------- Spend
    @reactive.effect
    @reactive.event(input.add)
    async def _add():
        a = input.amt()
        if a is None:   # 0 is fine (a free entry or freebie); a minus amount is a refund (VAT back, deposit, Pfand…)
            ui.notification_show("Type an amount first — 0 is fine for something free, −5 for a €5 refund.", duration=4, type="warning")
            return
        if a < 0:
            ui.notification_show(f"Logged as a refund: {a:g} — it comes off your totals.", duration=3)
        d = input.exdate()
        await session.send_custom_message("add_expense", dict(
            date=str(d) if d else today_str(), amt=float(input.amt()), cur=input.cur(), cat=input.cat(),
            shop=(input.shop() or "").strip(), note=(input.note() or "").strip(), pay=input.pay(), rid=getin("rid") or "",
            **({"cad": round(float(input.cad()), 2), "cadset": "me"} if input.cad() else {})))
        ui.update_numeric("amt", value=None)
        ui.update_numeric("cad", value=None)
        ui.update_text("note", value="")
        ui.update_text("shop", value="")
        ui.update_date("exdate", value=today_str())

    @reactive.effect
    @reactive.event(input.ocr_date)
    def _ocr_date():
        if input.ocr_date():
            ui.update_date("exdate", value=input.ocr_date())

    def cad_line(e):
        c = e.get("cad")
        if not c:
            return ""
        if e.get("cur") == "CAD":
            return ""
        rate = c / e["amt"] if e.get("amt") else 0
        r = f"{rate:.5f}" if rate < 0.1 else f"{rate:.4f}"
        return f'<br><small class="cadl">CA${c:.2f} card · 1 {esc(e["cur"])} = {r}</small>'


    def to_cad(e):
        if e.get("cur") == "CAD":
            return e["amt"]
        if e.get("cad"):
            return e["cad"]
        return to_eur(e) / trip()["rates_to_eur"].get("CAD", 0.67)

    def to_cur(e, cur):
        if e.get("cur") == cur:
            return e["amt"]
        if cur == "CAD":
            return to_cad(e)
        return to_eur(e) / trip()["rates_to_eur"].get(cur, 1)

    def treemap_html(ex, td):
        cbd = city_by_date()
        scope = getin("tm_scope") or "day"
        want_local = (getin("tm_cur") or "CAD") == "local"
        days = sorted({e["date"] for e in ex})
        cities = list(dict.fromkeys(exp_city(e) for e in sorted(ex, key=lambda e: e["date"])))
        if scope == "day":
            day = getin("tm_day") or (td if td in days else (days[-1] if days else td))
            sel = [e for e in ex if e["date"] == day]
            city = cbd.get(day, "")
            i = days.index(day) if day in days else -1
            prev_d = days[i - 1] if i > 0 else (days[-1] if i == -1 and days else "")
            next_d = days[i + 1] if 0 <= i < len(days) - 1 else ""
            nav = (f'<div class="tmnav"><button class="btn btn-sm btn-outline-secondary" {"disabled" if not prev_d else ""} onclick="TripApp.tm(\'day\',\'{prev_d}\')">◀</button>'
                   f'<b>{fmt_day(day)}{f" · {esc(city)}" if city else ""}</b>'
                   f'<button class="btn btn-sm btn-outline-secondary" {"disabled" if not next_d else ""} onclick="TripApp.tm(\'day\',\'{next_d}\')">▶</button></div>')
            local = CITY_CUR.get(city)
        elif scope == "city":
            city = getin("tm_city") or (cbd.get(td) if cbd.get(td) in cities else (cities[-1] if cities else ""))
            sel = [e for e in ex if exp_city(e) == city]
            nav = '<div class="tmchips">' + "".join(
                f'<button class="btn btn-sm {"btn-dark" if c == city else "btn-outline-secondary"}" onclick="TripApp.tm(\'city\',\'{esc(c)}\')">{esc(c)}</button>' for c in cities) + "</div>"
            local = CITY_CUR.get(city)
        else:
            sel = list(ex)
            nav = f'<div class="tmnav"><b>Whole trip · {len(days)} days with spending</b></div>'
            local = None
        cur = local if (want_local and local) else "CAD"
        sym = CUR_SYM.get(cur, cur + " ")
        fmt = (lambda v: f"{sym}{v:,.0f}") if cur in ("ISK",) else (lambda v: f"{sym}{v:,.2f}" if v < 100 else f"{sym}{v:,.0f}")
        bycat, cnt = {}, {}
        for e in sel:
            c = e.get("cat") or "Other"
            bycat[c] = bycat.get(c, 0) + to_cur(e, cur); cnt[c] = cnt.get(c, 0) + 1
        refunds = sum(to_cur(e, cur) for e in sel if (e.get("amt") or 0) < 0)
        bycat = {k: v for k, v in bycat.items() if v > 0}   # a refund nets off its category; a category refunded to ≤0 drops out of the map
        tot = sum(bycat.values())
        seg = lambda k, lab, cur_v: (f'<button class="btn btn-sm {"btn-dark" if cur_v == k else "btn-outline-secondary"}" '
                                     f'onclick="TripApp.tm(\'{"scope" if lab != "cur" else "cur"}\',\'{k}\')">')
        ctrl = ('<div class="tmctrl"><div class="btn-group">'
                + seg("day", "s", scope) + 'Day</button>' + seg("city", "s", scope) + 'City</button>' + seg("trip", "s", scope) + 'Trip</button></div>'
                + '<div class="btn-group">' + seg("CAD", "cur", "local" if want_local else "CAD") + 'CA$</button>'
                + seg("local", "cur", "local" if want_local else "CAD") + 'Local</button></div></div>')
        note = ""
        if want_local and not local:
            note = '<div class="ms">The whole trip mixes ISK, € and US$, so it is shown in CA$.</div>'
        if not sel or tot <= 0:
            return f'<h5 class="mt-3">Where the money went</h5>{ctrl}{nav}<div class="pnote">Nothing logged here yet.</div>'
        items = sorted(bycat.items(), key=lambda kv: -kv[1])
        if refunds:
            note += f'<div class="ms refundnote">↩️ Refunds in this view: <b>{fmt(refunds)}</b> — already taken off the totals below.</div>'
        pick = getin("tm_cat") or ""
        tiles = []
        for k, x, y, w, h in squarify(items):
            v = bycat[k]; pct = v / tot * 100; col = CAT_COL.get(k, "#95A5A6")
            ic = CAT_ICON.get(k, "•")
            if h >= 24 and w >= 18:
                inner = f'<span class="tmi">{ic}</span><b>{esc(k)}</b><span>{fmt(v)}</span><small>{pct:.0f}%</small>'
            elif h >= 13 and w >= 16:
                inner = f'<b>{ic} {esc(k)}</b><small>{fmt(v)} · {pct:.0f}%</small>'
            elif h >= 7 and w >= 7:
                inner = f'<span class="tmi">{ic}</span>'
            else:
                inner = ""
            dim = " dim" if pick and pick != k else (" on" if pick == k else "")
            tiles.append(f'<div class="tmt{dim}" style="left:{x:.2f}%;top:{y:.2f}%;width:{w:.2f}%;height:{h:.2f}%;--c:{col}" '
                         f'title="{esc(k)}: {fmt(v)} ({pct:.0f}%)" onclick="TripApp.tmCat(\'{esc(k)}\')">{inner}</div>')
        legend = "".join(f'<div class="tml{" on" if pick == k else ""}" onclick="TripApp.tmCat(\'{esc(k)}\')"><i style="background:{CAT_COL.get(k, "#95A5A6")}"></i><span>{CAT_ICON.get(k, "•")} {esc(k)} '
                         f'<small>· {cnt[k]}</small></span><b>{fmt(v)}</b><small>{v / tot * 100:.0f}%</small><em>›</em></div>' for k, v in items)
        drill = ""
        if pick:
            its = sorted([e for e in sel if (e.get("cat") or "Other") == pick], key=lambda e: (e["date"], e.get("at", "")), reverse=True)
            sub = sum(to_cur(e, cur) for e in its)
            rows_ = []
            for e in its:
                rr = e.get("rids") or ([e["rid"]] if e.get("rid") else [])
                rc = (f'<span class="src rc" onclick="TripApp.showReceipts(\'{esc(",".join(rr))}\')"><span class="jth xs" data-rid="{esc(rr[0])}"><img alt=""></span>🧾{"×" + str(len(rr)) if len(rr) > 1 else ""}</span>'
                      if rr else ('<span class="src bk">🏦</span>' if e.get("cadset") == "bank" else '<span class="src mn">✍️</span>'))
                orig = "" if e["cur"] == cur else f'<small>{e["amt"]:g} {esc(e["cur"])}</small>'
                rows_.append(f'<div class="tmi2"><div><b>{esc(e.get("shop") or e.get("note") or "—")}</b>'
                             f'<small>{fmt_day(e["date"])}{(" · " + esc(e["note"])) if e.get("shop") and e.get("note") else ""}</small></div>'
                             f'<div class="tmamt"><b>{fmt(to_cur(e, cur))}</b>{orig}</div>{rc}</div>')
            body = "".join(rows_) if rows_ else '<div class="pnote">Nothing in this category for this view.</div>'
            drill = (f'<div class="tmdrill" style="--c:{CAT_COL.get(pick, "#95A5A6")}"><div class="tmdh"><b>{CAT_ICON.get(pick, "•")} {esc(pick)}</b>'
                     f'<span>{len(its)} item{"s" if len(its) != 1 else ""} · {fmt(sub)}</span>'
                     f'<a href="#" onclick="TripApp.tmCat(\'\');return false">✕</a></div>{body}</div>')
        return (f'<h5 class="mt-3">Where the money went</h5>{ctrl}{nav}'
                f'<div class="tmtot">{fmt(tot)} <small>total · {len(sel)} expenses · tap a tile to see its items</small></div>'
                f'<div class="tmap">{"".join(tiles)}</div>{drill}<div class="tmleg">{legend}</div>{note}')

    @render.ui
    def spend():
        t = trip()
        if not t:
            return ""
        ex = tstate("expenses")
        tot = sum(to_eur(e) for e in ex)
        cash = sum(to_eur(e) for e in ex if e.get("pay") == "Cash")
        ndays = len({e["date"] for e in ex}) or 1
        bycat = {}
        for e in ex:
            bycat[e["cat"]] = bycat.get(e["cat"], 0) + to_eur(e)
        td = today_str()
        today_t = sum(to_eur(e) for e in ex if e["date"] == td)
        tgt = 47
        tcity = city_by_date().get(td)
        ttg = daily_target(tcity) if tcity else None
        h = (f'<div class="kpis"><div><b>€{today_t:.0f}</b><span>today{f" / €{ttg:.0f}" if ttg else ""}</span></div>'
             f'<div><b>€{tot / ndays:.0f}</b><span>avg/day</span></div><div><b>€{tot:.0f}</b><span>total ≈</span></div>'
             f'<div><b>€{cash:.0f}</b><span>cash</span></div></div>')
        h += treemap_html(ex, td)

        # ---- daily spend chart (trip days up to today, or every day that has spend)
        cbd0 = city_by_date()
        by_day = {}
        for e in ex:
            by_day[e["date"]] = by_day.get(e["date"], 0) + to_eur(e)
        days_shown = [k for k in cbd0 if k <= td][-21:] or sorted(by_day)[-21:]
        if days_shown:
            vals = [by_day.get(k, 0) for k in days_shown]
            cash_day = {}
            for e in ex:
                if counts_for(cbd0.get(e["date"], ""), e):
                    cash_day[e["date"]] = cash_day.get(e["date"], 0) + to_eur(e)
            top = max(max(vals), tgt) * 1.15 or 1
            W, H, n = 340, 120, len(days_shown)
            bw = W / n
            bars = []
            for i, (k, v) in enumerate(zip(days_shown, vals)):
                hgt = v / top * (H - 18)
                col = CITY_COL.get(cbd0.get(k), "#888")
                dtg = daily_target(cbd0.get(k, ""))
                cls = "over" if dtg and cash_day.get(k, 0) > dtg else ""
                x = i * bw + bw * 0.15
                bars.append(f'<rect class="bar {cls}" x="{x:.1f}" y="{H - 14 - hgt:.1f}" width="{bw * 0.7:.1f}" height="{max(hgt, 1):.1f}" '
                            f'fill="{col}" rx="2"><title>{fmt_day(k)}: €{v:.0f}</title></rect>')
                if n <= 12 or i % 3 == 0:
                    bars.append(f'<text x="{x + bw * 0.35:.1f}" y="{H - 2}" class="bl">{date.fromisoformat(k).day}</text>')
            ty = H - 14 - tgt / top * (H - 18)
            h += (f'<h5 class="mt-3">Daily spend</h5><svg class="spchart" viewBox="0 0 {W} {H}" role="img" aria-label="Daily spend chart">'
                  f'{"".join(bars)}<line x1="0" x2="{W}" y1="{ty:.1f}" y2="{ty:.1f}" class="tline"/>'
                  f'<text x="2" y="{ty - 3:.1f}" class="tl">€{tgt}/day cash (AMS/BER)</text></svg>'
                  '<div class="ms">Bars show all spending, coloured by city. A red outline = over that city\'s budget '
                  '(cash only in Amsterdam/Berlin; Iceland vs CA$1,300). No budget for Vancouver or Penang.</div>')

        # ---- budget bars (only cities with a budget; cash-only where set)
        cbd = city_by_date()
        city_days = {}
        for c in cbd.values():
            city_days[c] = city_days.get(c, 0) + 1
        budgeted = [c for c in dict.fromkeys(cbd.values()) if daily_target(c)]
        city_budget = {c: city_days[c] * daily_target(c) for c in budgeted}
        city_spent = {}
        for e in ex:
            c = exp_city(e)
            if c in city_budget and counts_for(c, e):
                city_spent[c] = city_spent.get(c, 0) + to_eur(e)
        h += '<h5 class="mt-3">Budget</h5>'
        if td >= t["start"]:
            elapsed = [k for k in cbd if k <= td and cbd[k] in city_budget]
            if elapsed:
                pace_budget = sum(daily_target(cbd[k]) for k in elapsed)
                pace_spent = sum(to_eur(e) for e in ex if e["date"] <= td and cbd.get(e["date"]) in city_budget and counts_for(cbd[e["date"]], e))
                h += meter(f"Pace — {len(elapsed)} budget days so far", pace_spent, pace_budget,
                           "Budgeted spend to date: cash in Amsterdam/Berlin, everything in Iceland.")
        for c in budgeted:
            n = city_days[c]
            h += meter(f"{c} · {n} days · {budget_label(c)}", city_spent.get(c, 0), city_budget[c])
        free = [c for c in dict.fromkeys(cbd.values()) if c not in city_budget]
        for c in free:
            sp = sum(to_eur(e) for e in ex if exp_city(e) == c)
            h += f'<div class="ms">{esc(c)}: €{sp:.0f} spent · no budget</div>'
        if any(exp_city(e) == "Before trip" for e in ex):
            h += f'<div class="ms">Before the trip: €{sum(to_eur(e) for e in ex if exp_city(e) == "Before trip"):.0f} logged.</div>'

        def src_badge(e):
            rr = e.get("rids") or ([e["rid"]] if e.get("rid") else [])
            if rr:
                return (f'<span class="src rc" onclick="TripApp.showReceipts(\'{esc(",".join(rr))}\')">'
                        f'<span class="jth xs" data-rid="{esc(rr[0])}"><img alt=""></span>🧾 {"receipt" if len(rr) == 1 else str(len(rr)) + " photos"}</span>')
            if e.get("cadset") == "bank":
                return '<span class="src bk">🏦 bank alert only</span>'
            return '<span class="src mn">✍️ no receipt</span>'
        n_rc = sum(1 for e in ex if e.get("rid"))
        n_bk = sum(1 for e in ex if not e.get("rid") and e.get("cadset") == "bank")
        n_mn = len(ex) - n_rc - n_bk
        h += (f'<div class="srcsum"><span class="src rc">🧾 {n_rc} with receipt</span><span class="src bk">🏦 {n_bk} bank alert only</span>'
              f'<span class="src mn">✍️ {n_mn} no receipt</span></div>'
              '<div class="ms">Tap 🧾 to see the bill. To add a photo to an expense later: ✎ → Receipt photo.</div>')
        rows = "".join(
            f'<tr><td>{fmt_day(e["date"])}</td><td>{e["amt"]:g} {e["cur"]}{cad_line(e)}</td><td>{esc(e["cat"])}{(" · <b>" + esc(e["shop"]) + "</b>") if e.get("shop") else ""}<br><small>{esc(e.get("note", ""))}</small>'
            + f'<br>{src_badge(e)}'
            + '</td>'
            f'<td>{e.get("pay","")}{" ✓" if e.get("sent") else ""}</td><td class="exa"><a href="#" onclick="TripApp.editExpense({i});return false" title="Edit">✎</a> <a href="#" onclick="TripApp.delExpense({i});return false" title="Delete">✕</a></td></tr>'
            for i, e in reversed(list(enumerate(ex))))
        unsent = sum(1 for e in ex if not e.get("sent"))
        h += (f'<div class="sendbox"><button type="button" class="btn btn-primary w-100" onclick="TripApp.sendLog()" '
              f'{"disabled" if not unsent else ""}>📤 Send {unsent} new to tracker</button>'
              '<div class="ms">Opens an email to yourself — tap Send. The nightly sync adds them to your tracker sheet.</div></div>')
        h += f'<table class="table table-sm mt-3"><tbody>{rows}</tbody></table>'
        h += ('<p class="small muted">Newest first. This list is what you log in the app (backed up to GitHub). '
              'Bank alerts and emailed receipts go straight to your tracker sheet each night, not into this list. Rates are rough.</p>')
        return ui.HTML(h)

    # ---------- Pack
    def md_lite(t):
        h = esc(t)
        h = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", h)
        h = re.sub(r"(?<![\w*])\*(?!\s)(.+?)\*", r"<i>\1</i>", h)
        h = h.replace("`NEW`", '<span class="newtag">NEW</span>')
        h = h.replace("!!!", '<span class="urgtag">!!!</span>')
        return h

    @render.ui
    def packing():
        t = trip()
        if not t or not t.get("packing"):
            return ""
        done = tstate("pack")
        hide = bool(getin("hide_packed"))
        td = today_str()
        total = sum(len(g["items"]) for sec in t["packing"] for g in sec["groups"])
        got = sum(1 for sec in t["packing"] for g in sec["groups"] for it in g["items"] if done.get(it["id"]))
        pct = got / total * 100 if total else 0
        h = (f'<div class="mt"><div class="ml"><b>Packed {got} of {total}</b><span>{pct:.0f}%</span></div>'
             f'<div class="meter ok"><i style="width:{pct:.1f}%"></i></div></div>')
        palette = ["#7AA2F7", "#E0A43C", "#4FC08D", "#B48EF0", "#4FC0C0", "#F06B6B", "#D9A0C8"]
        for n, sec in enumerate(t["packing"]):
            items = [it for g in sec["groups"] for it in g["items"]]
            sec_done = sum(1 for it in items if done.get(it["id"]))
            current = sec["start"] and sec["start"] <= td <= sec["end"]
            pretrip = td < t["start"] and (sec["title"].startswith("Gaps") or sec["title"].startswith("Leg 0"))
            is_open = (current or pretrip) and sec_done < len(items)
            col = palette[n % len(palette)]
            body = ""
            for g in sec["groups"]:
                rows = ""
                for it in g["items"]:
                    on = done.get(it["id"], False)
                    if hide and on:
                        continue
                    rows += (f'<label class="ck pk" style="--f:{col}"><input type="checkbox" {"checked" if on else ""} '
                             f'onchange="TripApp.toggle(\'pack\',\'{it["id"]}\',this.checked)"><span>{md_lite(it["text"])}</span></label>')
                notes = "".join(f'<div class="pnote">{md_lite(x)}</div>' for x in g["notes"])
                if rows or notes:
                    body += (f'<div class="psub">{md_lite(g["sub"])}</div>' if g["sub"] else "") + notes + rows
            if not body:
                body = '<div class="pnote">All packed ✓</div>'
            badge = "✓" if sec_done == len(items) and items else f"{sec_done}/{len(items)}"
            now = ' <span class="nowtag">NOW</span>' if current else ""
            h += (f'<details class="psec" id="psec{n}" style="--c:{col}" {"open" if is_open else ""}>'
                  f'<summary><span>{md_lite(sec["title"])}{now}</span><b>{badge}</b></summary>{body}</details>')
        return ui.HTML(h)

    # ---------- Journal + souvenirs (kept on the phone; photos in IndexedDB)
    def jnotes(e, d):
        """Notes of one day, oldest first; an old single-text entry shows as one note (same id the phone uses)."""
        notes = [n for n in (e.get("notes") or []) if n.get("text") or n.get("refined") or n.get("photos")]
        if e.get("text") and not any(n.get("id") == f"n-{d}" for n in notes):
            notes.insert(0, {"id": f"n-{d}", "at": e.get("at", ""), "text": e["text"]})
        return sorted(notes, key=lambda n: n.get("at", ""))

    MOOD_GROUPS = [("Feelings", ["🤩", "😀", "🙂", "😐", "😴", "🥶", "😩", "🥰", "😂", "🥹", "😌", "🤔", "🤯", "😤", "😢", "😬", "🫠"]),
                   ("Weather", ["☀️", "🌤️", "⛅", "☁️", "🌧️", "🌨️", "❄️", "🌬️", "🌫️", "🌈"])]

    def day_moods(e):
        return e.get("moods") or ([e["mood"]] if e.get("mood") else [])

    def story_html(d, st):
        """Day story + German word written by the nightly sync (refined.json → days)."""
        if not st or not (st.get("story") or st.get("de")):
            return ""
        de = st.get("de") or {}
        deh = (f'<div class="jde">🇩🇪 <b>{esc(de.get("phrase", ""))}</b> — {esc(de.get("meaning", ""))}'
               + (f'<div class="ms">{esc(de["why"])}</div>' if de.get("why") else "") + '</div>') if de.get("phrase") else ""
        body = (f'<details class="jstory" data-keep="story_{d}"><summary>📖 {esc(st.get("title") or "Day story")}</summary>'
                f'<div class="jsb">{esc(st.get("story", "")).replace(chr(10), "<br>")}</div></details>') if st.get("story") else ""
        return body + deh

    @render.ui
    def journal():
        t = trip()
        if not t:
            return ""
        mode = getin("jmode") or "journal"
        td = today_str()
        cbd = city_by_date()
        if mode == "journal":
            entries = tstate("journal") or {}
            jd = getin("jdate") or (td if t["start"] <= td <= t["end"] else td)
            cur = entries.get(jd, {})
            city = cbd.get(jd, "Before trip" if jd < t["start"] else "")
            cm = day_moods(cur)
            moods = "".join(f'<div class="mgrp"><span class="mgl">{g}</span><div class="moods">'
                            + "".join(f'<button type="button" class="mood{" on" if m in cm else ""}" '
                                      f'onclick="TripApp.pickMood(this,\'{m}\')">{m}</button>' for m in ms) + '</div></div>'
                            for g, ms in MOOD_GROUPS)
            h = (f'<div class="card p-3 mb-3 jed"><div class="ml"><b>{fmt_day(jd)}</b><span>{esc(city)}</span></div>'
                 f'<input type="date" id="jdate_pick" class="form-control form-control-sm mt-2" value="{jd}" '
                 f'onchange="Shiny.setInputValue(\'jdate\', this.value)">'
                 f'<div class="moodbox mt-2" data-moods="{esc("|".join(cm))}"><div class="ms">How was the day? Pick as many as fit.</div>{moods}</div>'
                 f'<textarea id="jtext" class="form-control mt-2" rows="4" oninput="TripApp.jDraft(this)" placeholder="What happened? A highlight, a taste, a moment… Each save adds a new note."></textarea>'
                 f'<input id="jask" class="form-control form-control-sm mt-2" placeholder="✍️ Note to the polisher (optional) — e.g. keep it funny · add the museum name">'
                 f'<div id="jpend" class="jthumbs mt-2"></div>'
                 f'<div class="d-flex gap-2 mt-2"><label class="btn btn-outline-secondary flex-fill">📷 Add photos'
                 f'<input type="file" accept="image/*" multiple hidden onchange="TripApp.addPhotos(this,\'{jd}\')"></label>'
                 f'<button type="button" class="btn btn-primary flex-fill" onclick="TripApp.saveJournal(\'{jd}\')">Save entry</button></div>'
                 f'<div id="jmsg" class="ms"></div></div>')
            jdays = tstate("jdays") or {}
            snotes = tstate("snotes") or {}
            dbd = {x["date"]: x for x in t["days"]}
            # a day shows up when it has a journal note, a day story from the nightly sync, or a 💬 comment on a stop
            all_d = (set(entries) | {d for d, v in jdays.items() if v and (v.get("story") or v.get("de"))}
                     | {k.rsplit("_", 1)[0] for k, v in snotes.items() if (v or {}).get("text") and re.match(r"\d{4}-\d{2}-\d{2}_", k)})
            past = [(d, entries.get(d, {})) for d in sorted(all_d, reverse=True)]
            if past:
                h += ('<h5>Your entries</h5><div class="ms mb-2">✨ = lightly polished overnight · 📖 day story + 🇩🇪 word of the day are written '
                      'at the nightly sync (22:36) · 💬 = your comments on that day\'s stops · your original is always kept</div>')
                for d, e in past:
                    notes = jnotes(e, d)
                    itn = ""
                    if d in dbd:
                        jl = tstate("later") or {}
                        for key, st, _mf in day_stops(dbd[d]):
                            sn = snotes.get(key) or {}
                            lt = jl.get(key) or {}
                            if (lt.get("date") or lt.get("park")) and not (tstate("stops") or {}).get(key):
                                txt = st.get("text", "")
                                txt = txt if len(txt) <= 70 else txt[:68].rstrip() + "…"
                                where = f'reserved for {fmt_day(lt["date"])}' if lt.get("date") else "parked"
                                itn += (f'<li><span class="tm">{esc(st.get("time", ""))}</span> {esc(txt)}'
                                        f' <span class="resvtag">📌 didn\'t get to · {where}</span>'
                                        + (f'<div class="snote">💬 {esc(sn["text"])}</div>' if sn.get("text") else "") + '</li>')
                                continue
                            if sn.get("text"):
                                txt = st.get("text", "")
                                txt = txt if len(txt) <= 70 else txt[:68].rstrip() + "…"
                                itn += (f'<li><span class="tm">{esc(st.get("time", ""))}</span> {esc(txt)}'
                                        f'<div class="snote">💬 {esc(sn["text"])} <span class="ms">{esc(sn.get("lt", ""))}</span></div></li>')
                    if itn:
                        itn = (f'<details class="jitn" data-keep="jitn_{d}" open><summary>📍 From your itinerary</summary>'
                               f'<ul class="jitl">{itn}</ul></details>')
                    if not (notes or e.get("photos") or itn or story_html(d, jdays.get(d))):
                        continue
                    ph = "".join(f'<span class="jth sm" data-rid="{esc(r)}"><img alt=""></span>' for r in e.get("photos", [])[:6])
                    nh = ""
                    for n in notes:
                        nid, orig, ref = esc(n.get("id", "")), n.get("text", ""), n.get("refined") or ""
                        shown = ref or orig
                        repol = n.get("ask") and (n.get("askat", "") > (n.get("rat") or ""))
                        badge = ('<span class="jb wait">⏳ re-polish tonight</span>' if repol and ref else
                                 '<span class="jb ed">✏️ your edit</span>' if n.get("edited") else
                                 '<span class="jb ok">✨ polished</span>' if ref else '<span class="jb wait">⏳ polishes tonight</span>')
                        links = (f'<a href="#" onclick="TripApp.jOrig(\'{nid}\');return false">original</a> · ' if ref and ref != orig else "")
                        links += (f'<a href="#" onclick="TripApp.jAsk(\'{d}\',\'{nid}\');return false">✍️ polisher</a> · '
                                  f'<a href="#" onclick="TripApp.jEdit(\'{d}\',\'{nid}\');return false">edit</a> · '
                                  f'<a href="#" onclick="TripApp.jDel(\'{d}\',\'{nid}\');return false">delete</a>')
                        orig_box = (f'<div class="jorig" data-n="{nid}" hidden><b>Original:</b> {esc(orig).replace(chr(10), "<br>")}</div>'
                                    if ref and ref != orig else "")
                        nph = "".join(f'<span class="jth sm" data-rid="{esc(r)}"><img alt=""></span>' for r in n.get("photos", []))
                        if not shown and nph:
                            badge = ""
                        nh += (f'<div class="jnote"><div class="jnh"><span>{esc(n.get("lt", ""))} {badge}</span><span class="jna">{links}</span></div>'
                               f'<div class="jtx" data-n="{nid}">{esc(shown).replace(chr(10), "<br>")}</div>{orig_box}'
                               + (f'<div class="jask">✍️ to the polisher: <i>{esc(n["ask"])}</i></div>' if n.get("ask") else "")
                               + f'{(chr(60) + "div class=" + chr(34) + "jthumbs" + chr(34) + ">" + nph + "</div>") if nph else ""}</div>')
                    h += (f'<div class="jent" style="--c:{CITY_COL.get(cbd.get(d, ""), "#888")}">'
                          f'<div class="ml" onclick="Shiny.setInputValue(\'jdate\',\'{d}\')"><b>{e.get("mood", "")} {fmt_day(d)}</b><span>{esc(cbd.get(d, ""))}</span></div>'
                          f'{story_html(d, jdays.get(d))}{itn}{nh}<div class="jthumbs">{ph}</div></div>')
                h += ('<button type="button" class="btn btn-outline-secondary w-100 mt-2" onclick="TripApp.exportJournal()">'
                      '⬇ Export journal (one page with photos)</button>')
            return ui.HTML(h)

        # ---- souvenirs & gifts
        gifts = tstate("gifts") or []
        people = t.get("gift_people", ["Me"]) + ["Other"]
        bags = t.get("bags", ["Backpack"])
        city = cbd.get(td, "")
        popt = "".join(f'<option>{esc(p)}</option>' for p in people)
        bopt = "".join(f'<option>{esc(b)}</option>' for b in bags)
        copt = "".join(f'<option{" selected" if c == {"Reykjavík": "ISK", "Penang": "MYR", "Vancouver": "CAD"}.get(city, "EUR") else ""}>{c}</option>'
                       for c in ["EUR", "ISK", "CAD", "USD", "MYR"])
        h = (f'<div class="card p-3 mb-3 gform">'
             f'<input id="g_what" class="form-control" placeholder="What is it? (e.g. Glühwein mug, Gendarmenmarkt)">'
             f'<div class="row g-2 mt-1"><div class="col-6"><label class="small muted">For</label><select id="g_for" class="form-select">{popt}</select></div>'
             f'<div class="col-6"><label class="small muted">Packed in</label><select id="g_bag" class="form-select">{bopt}</select></div></div>'
             f'<div class="row g-2 mt-1"><div class="col-6"><label class="small muted">Price</label><input id="g_amt" type="number" step="0.5" min="0" class="form-control"></div>'
             f'<div class="col-6"><label class="small muted">Cur</label><select id="g_cur" class="form-select">{copt}</select></div></div>'
             f'<label class="small mt-2 d-block"><input type="checkbox" id="g_log" checked> Also log as a Souvenir expense (cash)</label>'
             f'<label class="btn btn-sm btn-outline-secondary mt-2">📷 Photo<input type="file" id="g_photo" accept="image/*" capture="environment" hidden onchange="TripApp.giftPhoto(this)"></label>'
             f' <label class="btn btn-sm btn-outline-secondary mt-2">🖼️ Upload<input type="file" accept="image/*" hidden onchange="TripApp.giftPhoto(this)"></label>'
             f'<span id="g_pmsg" class="small muted ms-2"></span>'
             f'<button type="button" class="btn btn-primary w-100 mt-2" onclick="TripApp.addGift(\'{esc(city)}\')">Add souvenir</button></div>')
        if gifts:
            per, perbag = {}, {}
            for g in gifts:
                per.setdefault(g["for"], []).append(g)
                perbag[g["bag"]] = perbag.get(g["bag"], 0) + 1
            tot = sum(to_eur(dict(amt=g.get("amt") or 0, cur=g["cur"])) for g in gifts)
            h += (f'<div class="kpis"><div><b>{len(gifts)}</b><span>items</span></div><div><b>€{tot:.0f}</b><span>spent ≈</span></div>'
                  f'<div><b>{sum(1 for g in gifts if g["status"] == "Given")}</b><span>given</span></div>'
                  f'<div><b>{perbag.get("Not packed yet", 0)}</b><span>unpacked</span></div></div>')
            h += '<div class="cats">' + " · ".join(f"{esc(b)}: {n}" for b, n in perbag.items()) + "</div>"
            nxt = {"Bought": "Packed", "Packed": "Given", "Given": "Bought"}
            for person, items in per.items():
                sub = sum(to_eur(dict(amt=g.get("amt") or 0, cur=g["cur"])) for g in items)
                h += f'<h5 class="mt-3">{esc(person)} <span class="muted small">· {len(items)} · €{sub:.0f}</span></h5>'
                for g in items:
                    i = gifts.index(g)
                    ph = f'<span class="jth sm" data-rid="{esc(g["rid"])}"><img alt=""></span>' if g.get("rid") else ""
                    h += (f'<div class="gift st-{g["status"].lower()}" data-gi="{i}">{ph}<div class="gtx"><b>{esc(g["what"])}</b>'
                          f'<div class="ms">{esc(g.get("city", ""))} · {g.get("amt") or 0:g} {g["cur"]} · 🧳 {esc(g["bag"])}</div></div>'
                          f'<button type="button" class="gst" onclick="TripApp.giftStatus({i},\'{nxt[g["status"]]}\')">{g["status"]}</button>'
                          f'<a href="#" class="gedit" title="Edit" onclick="TripApp.editGift({i});return false">✏️</a>'
                          f'<a href="#" class="gdel" onclick="TripApp.delGift({i});return false">✕</a></div>')
        else:
            h += '<p class="muted">No souvenirs yet. Add the first one above.</p>'
        return ui.HTML(h)

    # ---------- Books to buy later (photo of the cover, where you saw it, price)
    def duss_box(t, compact=False):
        """🛍️ One loud box: everything still to get at Dussmann (books, merch, Reclam picks), tick as you shop."""
        if today_str() > DUSS_UNTIL:   # after this the books simply stay in the normal list
            return ""
        ck = tstate("checks") or {}
        get, maybe, done = [], [], []
        for b in tstate("books") or []:
            if "dussman" not in (b.get("where") or "").lower() or b.get("status") == "Pass" or b.get("ca_buy"):
                continue
            ph = (f'<span class="jth sm" data-rid="{esc(b["rids"][0])}"><img alt=""></span>' if b.get("rids") else '<span class="dno">📖</span>')
            bid, got = esc(b["id"]), b.get("status") == "Bought"
            eur = (b.get("amt") or 0) if b.get("cur", "EUR") == "EUR" else 0
            x = dict(name=b.get("title", ""), sub=b.get("author", ""), eur=eur, vat=b.get("vat", 7), ph=ph, g=b.get("g") or 0, ge=b.get("g_est"),
                     tick=f"TripApp.bookStatus('{bid}',this.checked?'Bought':'Want')",
                     pick=f"TripApp.bookPick('{bid}',{'false' if b.get('pick') else 'true'})", got=got)
            (done if got else get if b.get("pick") else maybe).append(x)
        for sl in t.get("shoplists", []):
            if "dussman" not in sl.get("title", "").lower():
                continue
            for it in sl["items"]:
                iid = f'shop_{it["id"]}'
                got, pk = bool(ck.get(iid)), ck.get("pick_" + iid, True)
                x = dict(name=it["name"], sub="", eur=it.get("price") or 0, vat=19, ph='<span class="dno">🎁</span>',
                         tick=f"TripApp.toggle('checks','{esc(iid)}',this.checked)",
                         pick=f"TripApp.toggle('checks','pick_{esc(iid)}',{'false' if pk else 'true'})", got=got)
                (done if got else get if pk else maybe).append(x)
        rcn, rct = 0, 0.0
        for r in (t.get("reclam") or {}).get("items", []):
            if ck.get("rc_" + re.sub(r"[^a-z0-9]+", "-", r["de"].lower())[:40].strip("-")):
                rcn += 1; rct += r["eur"]
        if not (get or maybe or rcn) or (compact and not (get or rcn)):
            return ""
        tot = sum(x["eur"] for x in get) + rct
        n = len(get) + rcn
        kg, unk = sum(x.get("g", 0) for x in get) / 1000, sum(1 for x in get if not x.get("g")) + rcn
        if compact:
            return (f'<a class="dussbar" href="#" onclick="TripApp.goDuss();return false"><span>🛍️ <b>DUSSMANN</b> · {n} to get · {kg:.1f} kg</span>'
                    f'<b>€{tot:.2f} ›</b></a>')

        def row(x, kind):
            mv = "" if kind == "done" else (f'<button type="button" class="dmv" onclick="{x["pick"]}">{"→ maybe" if kind == "get" else "＋ GET"}</button>')
            pr = f'€{x["eur"]:.2f}' if x["eur"] else "€?"
            sub = f'<div class="dsub">{esc(x["sub"])}</div>' if x["sub"] else ""
            g = x.get("g", 0)
            wt = (f'<div class="dw {"hv" if g > 600 else "md" if g > 300 else "lt"}">{"≈" if x.get("ge") else ""}{g:,.0f} g</div>' if g
                  else '<div class="dw">? g</div>')
            return (f'<div class="drow"><input type="checkbox" aria-label="Bought" {"checked" if x["got"] else ""} onchange="{x["tick"]}">{x["ph"]}'
                    f'<div class="dtx"><b>{esc(x["name"])}</b>{sub}</div>{wt}<div class="dr"><b>{pr}</b>{mv}</div></div>')
        vat = sum(x["eur"] * x["vat"] / (100 + x["vat"]) for x in get) + rct * 7 / 107
        pct = min(100, tot / 50.01 * 100)
        tax = (f'✅ Over €50.01: pay on ONE receipt + ask for the tax-free form · VAT inside ≈ €{vat:.2f}, before fees' if tot >= 50.01
               else f'€{50.01 - tot:.2f} short of the €50.01 tax-free minimum')
        h = (f'<div class="dussbox" id="dussbox"><div class="dhd"><div class="dt1">🛍️ GET AT DUSSMANN</div>'
             f'<div class="dt2">Friedrichstraße 90 · Mon–Fri 9–24 · Sat 9–23:30 · Sun closed (souvenir shop only)</div>'
             f'<div class="dsum"><span><b>{n}</b> to get</span><span>⚖️ <b>{kg:.2f}</b> kg</span><span><b>€{tot:.2f}</b></span></div>'
             + (f'<div class="dt2">⚖️ {unk} item{"s" if unk > 1 else ""} not weighed yet</div>' if unk else "") + '</div>')
        h += "".join(row(x, "get") for x in get) or '<div class="dsub p-2">Nothing picked yet. Tap ＋ GET on a maybe below.</div>'
        if rcn:
            h += f'<div class="drow"><span class="dno">📒</span><div class="dtx"><b>{rcn} Reclam pick{"s" if rcn > 1 else ""}</b><div class="dsub">ticked in the guide below</div></div><div class="dr"><b>≈€{rct:.2f}</b></div></div>'
        h += f'<div class="dtax"><div class="dbar"><i style="width:{pct:.0f}%"></i></div>{tax}</div>'
        if maybe:
            h += (f'<details class="dmore" data-keep="duss_maybe"><summary>🤔 Maybe · {len(maybe)} · €{sum(x["eur"] for x in maybe):.2f}</summary>'
                  + "".join(row(x, "maybe") for x in maybe) + "</details>")
        if done:
            h += (f'<details class="dmore" data-keep="duss_done"><summary>✅ Got it · {len(done)}</summary>'
                  + "".join(row(x, "done") for x in done) + "</details>")
        return h + "</div>"

    def shop_and_reclam(t):
        """🛍️ shopping lists (merch to come back for) + the Reclam pocket-book guide, tickable."""
        ck = tstate("checks") or {}
        h = ""
        merch_total = 0.0
        for sl in t.get("shoplists", []):
            rows = ""
            for it in sl["items"]:
                iid = f'shop_{it["id"]}'
                done = ck.get(iid)
                tag = ('<b class="ent free">YES</b>' if it["status"] == "yes" else '<b class="ent pay">MAYBE</b>')
                pr = f'<b class="ccp">€{it["price"]:.2f}</b>' if it.get("price") else '<b class="ccp">€?</b>'
                if it["status"] == "yes" and it.get("price"):
                    merch_total += it["price"]
                rows += (f'<label class="ck ap"><input type="checkbox" {"checked" if done else ""} onchange="TripApp.toggle(\'checks\',\'{iid}\',this.checked)">'
                         f'<span>{tag} {esc(it["name"])}{" <span class=ms>· bought ✓</span>" if done else ""}</span>{pr}</label>')
            h += (f'<details class="shopl" data-keep="shop_{sl["id"]}" open><summary>🛍️ Come back for: {esc(sl["title"])}</summary>'
                  f'<div class="ms">🗓 {esc(sl["when"])}</div>{rows}<div class="shopnote">🧾 {esc(sl["note"])}</div></details>')
        rc = t.get("reclam")
        if rc:
            want, tot, body = 0, 0.0, ""
            rc_imgs = set(rc.get("imgs") or [])
            for ci, (cname, cdesc) in enumerate(rc["cats"]):
                its = sorted((x for x in rc["items"] if x["cat"] == ci), key=lambda x: -x.get("stars", 3))
                if not its:
                    continue
                rows = ""
                for x in its:
                    rid = "rc_" + re.sub(r"[^a-z0-9]+", "-", x["de"].lower())[:40].strip("-")
                    on = bool(ck.get(rid))
                    if on:
                        want += 1; tot += x["eur"]
                    lvl = x["level"]
                    lcls = "w" if lvl == "wordless" else ("e" if lvl.startswith("A") else ("m" if lvl.startswith("B") else ("h" if lvl.startswith("C") else "x")))
                    img = (f'<img class="rcimg" src="rc/{rid}.jpg" alt="" loading="lazy" onclick="event.preventDefault();TripApp.rcZoom(this)">'
                           if rid in rc_imgs else '<span class="rcimg none">📕</span>')
                    rows += (f'<label class="ck ap rcl{" rcpick" if x["pick"] else ""}"><input type="checkbox" {"checked" if on else ""} '
                             f'onchange="TripApp.toggle(\'checks\',\'{rid}\',this.checked)">{img}'
                             f'<span>{"⭐ " if x["pick"] else ""}<b lang="de">{esc(x["de"])}</b> <span class="rclv {lcls}">{esc(lvl)}</span>'
                             f'<div class="rcstar" aria-label="{x.get("stars", 3)} of 5">{"★" * x.get("stars", 3)}<span>{"★" * (5 - x.get("stars", 3))}</span></div>'
                             f'<div class="rcen">🇬🇧 {esc(x["en"])} · <i>{esc(x["author"])}</i></div>'
                             + (f'<div class="ms">{esc(x["note"])}</div>' if x["note"] else "") +
                             f'</span><b class="ccp">≈€{x["eur"]:.0f}</b></label>')
                body += (f'<div class="rccat"><div class="rcch">{esc(cname)}</div><div class="ms">{esc(cdesc)}</div>{rows}</div>')
            both = tot + merch_total
            vat = ("✅ over €50.01 on one receipt — ask for the tax-free form" if both >= 50.01
                   else f"€{50.01 - both:.2f} more on the same receipt to reach the €50.01 tax-free minimum")
            h += (f'<details class="rcbox" data-keep="reclam" open><summary>📒 {esc(rc["title"])} · {len(rc["items"])} titles</summary>'
                  f'<div class="ms">{esc(rc["intro"])}</div>{body}'
                  f'<div class="rcsum">🧺 <b>{want}</b> picked · ≈ <b>€{tot:.0f}</b> books'
                  + (f' + €{merch_total:.0f} merch (yes items)' if merch_total else "") +
                  f'<div class="ms">{vat}</div></div></details>')
        return h

    def amazon_box(books):
        """🍁 Books he decided to order from Amazon.ca at home instead of carrying them from Berlin."""
        am = [b for b in books if b.get("ca_buy") and b.get("status", "Want") == "Want"]
        if not am:
            return ""
        tot, unp, rows = 0.0, 0, ""
        for b in am:
            isbn = (re.search(r"97[89]\d{10}|\b\d{9}[\dX]\b", b.get("note", "")) or [None])[0]
            q = urllib.parse.quote_plus(isbn or " ".join(x for x in (b.get("title", ""), b.get("author", "")) if x))
            home = ((b.get("ca") or 0) + (b.get("ship") or 0)) * (1 + b.get("tax", 5) / 100) if b.get("ca") else 0
            tot += home; unp += not home
            bid = esc(b["id"])
            rows += (f'<div class="drow"><input type="checkbox" aria-label="Ordered" onchange="TripApp.bookStatus(\'{bid}\',\'Bought\')">'
                     f'<div class="dtx"><b>{esc(b.get("title", ""))}</b><div class="dsub">{esc(b.get("author", ""))}</div>'
                     f'<a href="https://www.amazon.ca/s?k={q}" target="_blank">🛒 Open on Amazon.ca</a></div>'
                     f'<div class="dr"><b>{f"CA${home:.2f}" if home else "CA$ ?"}</b>'
                     f'<button type="button" class="dmv" onclick="TripApp.bookCaBuy(\'{bid}\',false)">✕ remove</button></div></div>')
        g = sum(b.get("g") or 0 for b in am)
        return (f'<div class="dussbox amzbox" id="amzbox"><div class="dhd"><div class="dt1">🍁 AMAZON LIST · BUY IN CANADA</div>'
                f'<div class="dsum"><span><b>{len(am)}</b> to order</span><span><b>CA${tot:.2f}</b></span></div>'
                f'<div class="dt2">Incl. shipping + tax{f" · {unp} without a price yet" if unp else ""}{f" · {g / 1000:.2f} kg you don’t carry" if g else ""}</div></div>{rows}</div>')

    @render.ui
    def books_ui():
        t = trip()
        if not t:
            return ui.HTML("")
        books = tstate("books") or []
        cbd = city_by_date()
        d = date.today().isoformat()
        city = cbd.get(d, "")
        copt = "".join(f'<option{" selected" if c == {"Reykjavík": "ISK", "Penang": "MYR", "Vancouver": "CAD"}.get(city, "EUR") else ""}>{c}</option>'
                       for c in ["EUR", "ISK", "CAD", "USD", "MYR"])
        h = duss_box(t) + amazon_box(books) + (f'<div class="card p-3 mb-3 bform">'
             f'<input id="b_title" class="form-control" placeholder="Title">'
             f'<input id="b_author" class="form-control mt-2" placeholder="Author (optional)">'
             f'<input id="b_where" class="form-control mt-2" placeholder="Where you saw it (e.g. Dussmann, 2nd floor)">'
             f'<div class="row g-2 mt-1"><div class="col-6"><label class="small muted">Price</label><input id="b_amt" type="number" step="0.01" min="0" class="form-control"></div>'
             f'<div class="col-6"><label class="small muted">Cur</label><select id="b_cur" class="form-select">{copt}</select></div></div>'
             f'<textarea id="b_note" class="form-control mt-2" rows="2" placeholder="Why you want it, edition, ISBN…"></textarea>'
             f'<label class="btn btn-sm btn-outline-secondary mt-2">📷 Add photo<input type="file" accept="image/*" capture="environment" hidden onchange="TripApp.bookPhoto(this)"></label>'
             f' <label class="btn btn-sm btn-outline-secondary mt-2">🖼️ Upload<input type="file" accept="image/*" hidden onchange="TripApp.bookPhoto(this)"></label>'
             f'<span class="small muted ms-2">tip: the barcode on the back fills in title + author</span>'
             f'<div id="b_scan" class="small mt-1" style="color:#B8860B"></div>'
             f'<div id="b_pend" class="jpend mt-2"></div>'
             f'<button type="button" class="btn btn-primary w-100 mt-2" onclick="TripApp.addBook(\'{esc(city)}\')">Save book</button></div>')
        h += shop_and_reclam(t)
        if not books:
            return ui.HTML(h + '<p class="muted">No books yet. Snap a cover and save it above.</p>')
        n = {k: sum(1 for b in books if b.get("status", "Want") == k) for k in ("Want", "Bought", "Pass")}
        h += (f'<div class="kpis"><div><b>{n["Want"]}</b><span>to buy</span></div><div><b>{n["Bought"]}</b><span>bought</span></div>'
              f'<div><b>{n["Pass"]}</b><span>passed</span></div></div>')
        # EUR→CAD: what your Scotiabank card actually charged on recent euro spends (median), else the trip's rough rate
        rs = sorted(e["cad"] / e["amt"] for e in (tstate("expenses") or [])
                    if e.get("cur") == "EUR" and e.get("cad") and e.get("amt", 0) > 0)
        fx = rs[len(rs) // 2] if rs else 1 / t["rates_to_eur"].get("CAD", 0.67)
        fxsrc = f"your card's rate on {len(rs)} euro charges" if rs else "rough rate"

        def verdict(b):
            if not (b.get("amt") and b.get("ca")):
                return None
            here = b["amt"] * fx if b.get("cur", "EUR") == "EUR" else None
            if here is None:
                return None
            home = (b["ca"] + b.get("ship", 0)) * (1 + b.get("tax", 5) / 100)
            return here, home
        vs = [v for v in (verdict(b) for b in books if b.get("status", "Want") == "Want" and not b.get("ca_na") and not b.get("ca_buy")) if v]
        if vs:
            buy = [v for v in vs if v[0] <= v[1]]; wait = [v for v in vs if v[0] > v[1]]
            h += (f'<div class="bcsum">🧮 <b>{len(buy)}</b> cheaper in Berlin (save CA${sum(v[1]-v[0] for v in buy):.2f}) · '
                  f'<b>{len(wait)}</b> cheaper in Canada (save CA${sum(v[0]-v[1] for v in wait):.2f})</div>')
        def calc(b, st):
            if st == "Pass" or b.get("cur", "EUR") != "EUR":
                return ""
            isbn = (re.search(r"97[89]\d{10}|\b\d{9}[\dX]\b", b.get("note", "")) or [None])[0]
            q = urllib.parse.quote_plus(isbn or " ".join(x for x in (b.get("title", ""), b.get("author", "")) if x))
            v = None if b.get("ca_na") else verdict(b)
            if b.get("ca_na"):
                vt = "✅ Buy in Berlin · not sold in Canada"
            elif b.get("ca_buy"):
                vt = "🍁 On your Amazon list · buy in Canada"
                if v:
                    vt += f' <span class="muted">(Berlin CA${v[0]:.2f} vs Canada CA${v[1]:.2f})</span>'
            elif v:
                d = v[1] - v[0]
                vt = (f'✅ Buy in Berlin · save CA${d:.2f}' if d >= 0 else f'🍁 Wait for Canada · save CA${-d:.2f}')
                vt += f' <span class="muted">(Berlin CA${v[0]:.2f} vs Canada CA${v[1]:.2f})</span>'
            else:
                vt = '<span class="muted">' + ("Fill in the Berlin € price" if not b.get("amt") else "Fill in the Amazon.ca price") + '</span>'
            tax = b.get("tax", 5)
            bid = esc(b["id"])
            return (f'<details class="bcalc" data-keep="bc_{bid}"{" open" if b.get("ca") or b.get("ca_na") or b.get("ca_buy") or b.get("ca_note") else ""}><summary>🧮 Berlin vs Canada</summary>'
                    f'<div class="bcrow" data-bid="{bid}" data-eur="{b.get("amt", 0)}" data-fx="{fx:.4f}">'
                    f'<a class="btn btn-sm btn-outline-secondary" href="https://www.amazon.ca/s?k={q}" target="_blank">🛒 Amazon.ca</a> '
                    f'<a class="btn btn-sm btn-outline-secondary" href="https://www.indigo.ca/en-ca/search?q={q}" target="_blank">Indigo</a>'
                    f'<div class="bcin"><label>Berlin €<input type="number" step="0.01" min="0" class="form-control form-control-sm bc-eur" value="{b.get("amt", "") or ""}" '
                    f'oninput="TripApp.bookCalc(this)" onchange="TripApp.bookCalc(this,1)"></label>'
                    f'<label>Amazon CA$<input type="number" step="0.01" min="0" class="form-control form-control-sm bc-ca" value="{b.get("ca", "") or ""}" '
                    f'oninput="TripApp.bookCalc(this)" onchange="TripApp.bookCalc(this,1)"></label>'
                    f'<label>Ship CA$<input type="number" step="0.01" min="0" class="form-control form-control-sm bc-ship" value="{b.get("ship", "") or ""}" placeholder="0" '
                    f'oninput="TripApp.bookCalc(this)" onchange="TripApp.bookCalc(this,1)"></label>'
                    f'<label>CA tax<select class="form-select form-select-sm bc-tax" onchange="TripApp.bookCalc(this,1)">'
                    f'<option value="5"{" selected" if tax == 5 else ""}>5% (books)</option>'
                    f'<option value="12"{" selected" if tax == 12 else ""}>12% (non-book)</option>'
                    f'<option value="0"{" selected" if tax == 0 else ""}>0%</option></select></label></div>'
                    f'<div class="bcv">{vt}</div>'
                    f'<label class="bcw">⚖️ Weight (g)<input type="number" step="1" min="0" class="form-control form-control-sm bc-g" value="{b.get("g", "") or ""}" '
                    f'placeholder="?" onchange="TripApp.bookCaNote(this)"></label>'
                    f'<label class="bcna"><input type="checkbox" class="bc-na" {"checked" if b.get("ca_na") else ""} onchange="TripApp.bookCaNote(this)"> 🚫 Not sold in Canada → put it on my GET list</label>'
                    f'<label class="bcna"><input type="checkbox" class="bc-am" {"checked" if b.get("ca_buy") else ""} onchange="TripApp.bookCaBuy(\'{bid}\',this.checked)"> 🍁 Add to Amazon list and buy in Canada</label>'
                    f'<label class="bcnote">📝 Note for the nightly sync<textarea class="form-control form-control-sm bc-note" rows="2" '
                    f'placeholder="e.g. only the German edition on Amazon.ca, please check Indigo" onchange="TripApp.bookCaNote(this)">{esc(b.get("ca_note", ""))}</textarea></label>'
                    f'<div class="ms">€1 = CA${fx:.3f} ({esc(fxsrc)}) · Visa ending 3604, no FX fee · Berlin price already includes 7% MwSt</div>'
                    f'</div></details>')

        nxt = {"Want": "Bought", "Bought": "Pass", "Pass": "Want"}
        label = {"Want": "📌 Want", "Bought": "✅ Bought", "Pass": "🙅 Pass"}
        for st, head in (("Want", "To buy"), ("Bought", "Bought"), ("Pass", "Passed on")):
            items = [b for b in books if b.get("status", "Want") == st]
            if not items:
                continue
            h += f'<h5 class="mt-3">{head} <span class="muted small">· {len(items)}</span></h5>'
            for b in sorted(items, key=lambda x: x.get("date", ""), reverse=True):
                rids = b.get("rids") or []
                ph = "".join(f'<span class="jth sm" data-rid="{esc(r)}"><img alt=""></span>' for r in rids[:3])
                q = urllib.parse.quote_plus(" ".join(x for x in (b.get("title", ""), b.get("author", "")) if x))
                price = f' · {b["amt"]:g} {b.get("cur", "")}' if b.get("amt") else ""
                if b.get("g"):
                    price += f' · ⚖️ {"≈" if b.get("g_est") else ""}{b["g"]:,.0f} g'
                auth = f'<div class="ms">{esc(b["author"])}</div>' if b.get("author") else ""
                note = f'<div class="ms">{esc(b["note"])}</div>' if b.get("note") else ""
                meta = " · ".join(x for x in (b.get("where", ""), b.get("city", ""), b.get("date", "")) if x)
                h += (f'<div class="book st-{st.lower()}"><div class="bph">{ph or "<span class=bnone>📖</span>"}</div><div class="gtx">'
                      f'<b>{esc(b.get("title", ""))}</b>{auth}'
                      f'<div class="ms">{esc(meta)}{esc(price)}</div>'
                      f'{note}'
                      f'<div class="ms"><a href="https://www.google.com/search?tbm=bks&q={q}" target="_blank">🔎 Find it</a></div>'
                      f'{calc(b, st)}</div>'
                      f'<div class="bact"><button type="button" class="gst" onclick="TripApp.bookStatus(\'{esc(b["id"])}\',\'{nxt[st]}\')">{label[st]}</button>'
                      f'<a href="#" class="gdel" onclick="TripApp.delBook(\'{esc(b["id"])}\');return false">✕</a></div></div>')
        return ui.HTML(h)

    # ---------- Say (phrase cards — kept separate from the trip data)
    @reactive.effect
    @reactive.event(input.goto_lang)
    def _goto_lang():
        ui.update_radio_buttons("lang", selected=input.goto_lang())
        ui.update_navs("tabs", selected="say")

    @render.ui
    def phrases():
        p = PHRASES[input.lang()]
        h = f'<div class="tip">{esc(p["tip"])}</div>'
        for sec, rows in p["sections"].items():
            h += f'<h5 class="mt-3">{esc(sec)}</h5>'
            h += "".join(f'<div class="ph"><div class="pw">{esc(w)}</div><div class="pp">{esc(say)}</div>'
                         f'<div class="pm">{esc(mean)}</div></div>' for w, say, mean in rows)
        return ui.HTML(h)


app = App(app_ui, server, static_assets=HERE / "www")
