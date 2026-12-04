"""Mako's trip companion — Python Shiny, runs fully in the browser (Shinylive).
Trip data ships encrypted (AES-GCM); it is decrypted on the phone with your passphrase.
Ticks and expenses live in the phone's local storage."""
import json
from datetime import date, timedelta
from pathlib import Path
from html import escape as esc

from shiny import App, reactive, render, ui

HERE = Path(__file__).parent
ENC = {p.stem.replace(".enc", ""): json.loads(p.read_text()) for p in sorted((HERE / "trips").glob("*.enc.json"))}

CITY_COL = {"Vancouver": "#3C5A8A", "Reykjavík": "#1B6E8C", "Amsterdam": "#CF5A26", "Berlin": "#96701A",
            "Potsdam": "#96701A", "Penang": "#2E7D5B"}
FLAG = {"red": "#C0392B", "amber": "#D68910", "blue": "#1F6FB2", "green": "#2E7D5B"}


def gmaps(lat, lon):
    return f"https://www.google.com/maps/search/?api=1&query={lat},{lon}"


def fmt_day(d):
    return date.fromisoformat(d).strftime("%a %d %b")


app_ui = ui.page_fluid(
  ui.div(ui.tags.span("✈ ", ui.output_ui("trip_name", inline=True)), class_="topbar"),
  ui.navset_underline(
    ui.nav_panel("📍 Today", ui.output_ui("today"), ui.div(id="map_today", class_="map")),
    ui.nav_panel("🗓 Days",
                 ui.output_ui("day_picker"), ui.output_ui("day_view"), ui.div(id="map_days", class_="map")),
    ui.nav_panel("🎫 Book", ui.output_ui("bookings")),
    ui.nav_panel("☑ To-do", ui.output_ui("checklist")),
    ui.nav_panel("€ Spend",
                 ui.div(
                     ui.row(ui.column(5, ui.input_numeric("amt", "Amount", None, min=0, step=0.5)),
                            ui.column(3, ui.input_select("cur", "Cur", ["EUR", "ISK", "CAD", "USD", "MYR"])),
                            ui.column(4, ui.input_select("cat", "Type", ["Food", "Transit", "Entry", "Souvenir", "Other"]))),
                     ui.input_text("note", None, placeholder="What was it? (optional)"),
                     ui.row(ui.column(6, ui.input_select("pay", "Paid with", ["Cash", "Card"])),
                            ui.column(6, ui.input_action_button("add", "Add", class_="btn-primary w-100 mt-4"))),
                     class_="card p-3 mb-3"),
                 ui.output_ui("spend")),
    id="tabs"),
    ui.tags.head(
        ui.tags.meta(name="viewport", content="width=device-width, initial-scale=1"),
        ui.tags.meta(name="theme-color", content="#1F2A30"),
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
            class_="lockbox"),
        ui.div(ui.tags.button("Lock & forget passphrase", class_="btn btn-sm btn-outline-secondary",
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

    @render.ui
    def trip_name():
        t = trip()
        return t["name"] if t else "Trips"

    # ---------- helpers
    def stop_list(day):
        rows = []
        for s in day["stops"]:
            link = f' <a href="{gmaps(s["lat"], s["lon"])}" target="_blank">map ↗</a>' if "lat" in s else ""
            place = f'<div class="pl">{esc(s["place"])}{link}</div>' if "place" in s else ""
            rows.append(f'<li><span class="tm">{esc(s["time"])}</span><div>{esc(s["text"])}{place}</div></li>')
        note = f'<div class="note">⚠ {esc(day["note"])}</div>' if day.get("note") else ""
        col = CITY_COL.get(day["city"], "#555")
        return (f'<div class="day" style="--c:{col}"><div class="dh"><b>{fmt_day(day["date"])}</b> · {esc(day["city"])}'
                f'<div class="dt">{esc(day["title"])}</div></div>{note}<ol class="stops">{"".join(rows)}</ol></div>')

    async def send_map(div, day):
        pts = [dict(lat=s["lat"], lon=s["lon"], label=f'{s["time"]} {s["text"]}', place=s["place"])
               for s in (day["stops"] if day else []) if "lat" in s]
        await session.send_custom_message("map", dict(div=div, pts=pts, color=CITY_COL.get(day["city"], "#555") if day else "#555"))

    def booking_card(b):
        addr = f'<div class="ad">{esc(b["addr"])}</div>' if b.get("addr") else ""
        return (f'<div class="bk"><div class="bc">{esc(b["cat"])}</div><div><b>{esc(b["title"])}</b>'
                f'<div class="rf">{fmt_day(b["date"])} {esc(b["time"])} · <span class="mono">{esc(b["ref"])}</span></div>'
                f'{addr}<a href="{gmaps(b["lat"], b["lon"])}" target="_blank">Open in Maps ↗</a></div></div>')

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
        if day:
            out.append(stop_list(day))
        await send_map("map_today", day)
        # deadlines within 7 days
        done = tstate("checks")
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

    # ---------- Days
    @render.ui
    def day_picker():
        t = trip()
        if not t:
            return ""
        ch = {d["date"]: f'{fmt_day(d["date"])} · {d["title"]}' for d in t["days"]}
        td = today_str()
        sel = td if td in ch else next((k for k in ch if k >= td), list(ch)[0])
        return ui.input_select("day", None, ch, selected=sel, width="100%")

    @render.ui
    async def day_view():
        t = trip()
        sel = getin("day")
        if not t or not sel:
            return ""
        day = next(d for d in t["days"] if d["date"] == sel)
        await send_map("map_days", day)
        return ui.HTML(stop_list(day))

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
        return ui.HTML(legend + h)

    # ---------- Spend
    @reactive.effect
    @reactive.event(input.add)
    async def _add():
        if not input.amt():
            return
        await session.send_custom_message("add_expense", dict(
            date=today_str(), amt=float(input.amt()), cur=input.cur(), cat=input.cat(),
            note=input.note() or "", pay=input.pay()))
        ui.update_numeric("amt", value=None)
        ui.update_text("note", value="")

    @render.ui
    def spend():
        t = trip()
        if not t:
            return ""
        rates = t["rates_to_eur"]
        ex = tstate("expenses")
        tot = sum(e["amt"] * rates.get(e["cur"], 1) for e in ex)
        cash = sum(e["amt"] * rates.get(e["cur"], 1) for e in ex if e.get("pay") == "Cash")
        ndays = len({e["date"] for e in ex}) or 1
        bycat = {}
        for e in ex:
            bycat[e["cat"]] = bycat.get(e["cat"], 0) + e["amt"] * rates.get(e["cur"], 1)
        td = today_str()
        today_t = sum(e["amt"] * rates.get(e["cur"], 1) for e in ex if e["date"] == td)
        tgt = t["daily_target_eur"]
        h = (f'<div class="kpis"><div><b>€{today_t:.0f}</b><span>today / €{tgt}</span></div>'
             f'<div><b>€{tot / ndays:.0f}</b><span>avg/day</span></div><div><b>€{tot:.0f}</b><span>total ≈</span></div>'
             f'<div><b>€{cash:.0f}</b><span>cash</span></div></div>')
        h += '<div class="cats">' + " · ".join(f"{k} €{v:.0f}" for k, v in sorted(bycat.items(), key=lambda x: -x[1])) + "</div>"
        rows = "".join(
            f'<tr><td>{fmt_day(e["date"])}</td><td>{e["amt"]:g} {e["cur"]}</td><td>{esc(e["cat"])}<br><small>{esc(e["note"])}</small></td>'
            f'<td>{e.get("pay","")}</td><td><a href="#" onclick="TripApp.delExpense({i});return false">✕</a></td></tr>'
            for i, e in reversed(list(enumerate(ex))))
        h += f'<table class="table table-sm mt-2"><tbody>{rows}</tbody></table>'
        h += '<p class="small text-muted">Rates are rough (set in the trip file). Saved on this phone only — export CSV to log it in the tracker.</p>'
        return ui.HTML(h)


app = App(app_ui, server, static_assets=HERE / "www")
