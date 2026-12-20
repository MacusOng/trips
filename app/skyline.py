"""Animated header strip: the current city's landmarks as original silhouettes + a walking traveler.
viewBox is 400 x 64, ground at y=56. Colours come from CSS (sky/time of day set client-side)."""

def _rects(*rs):
    return "".join(f'<rect x="{x}" y="{y}" width="{w}" height="{h}"/>' for x, y, w, h in rs)

def _windows(pts):   # little lit windows, only visible at night via CSS
    return '<g class="win">' + "".join(f'<rect x="{x}" y="{y}" width="1.6" height="2"/>' for x, y in pts) + "</g>"

def reykjavik():
    esja = '<path class="far" d="M0 56 L45 34 L95 40 L150 26 L215 38 L270 30 L330 41 L400 33 L400 56 Z"/>'
    # Hallgrímskirkja — stepped basalt-column wings rising to the central tower
    hall = ('<g class="mid">' + _rects((196, 14, 8, 42), (186, 30, 10, 26), (204, 30, 10, 26), (178, 38, 8, 18), (214, 38, 8, 18),
            (170, 44, 8, 12), (222, 44, 8, 12), (162, 48, 8, 8), (230, 48, 8, 8))
            + '<polygon points="196,14 200,3 204,14"/></g>' + _windows([(199, 22), (199, 28)]))
    harpa = ('<g class="mid"><polygon points="290,56 290,41 326,34 352,42 352,56"/></g>'
             '<g class="glass"><path d="M296 56 L296 40 M304 56 L304 38 M312 56 L312 37 M320 56 L320 35 M328 56 L328 35 M336 56 L336 38 M344 56 L344 40 M290 47 L352 47"/></g>')
    voyager = ('<g class="mid"><path d="M62 52 Q86 60 112 50 L112 52 Q86 63 62 54 Z"/>'
               '<path class="ln" d="M70 53 L68 44 M78 55 L77 42 M86 56 L86 41 M94 56 L95 42 M102 54 L104 44 M112 50 L118 46"/></g>')
    houses = '<g class="near">' + _rects((10, 48, 10, 8), (22, 46, 9, 10), (360, 47, 10, 9), (372, 49, 9, 7)) + "</g>"
    return esja + voyager + hall + harpa + houses, "Hallgrímskirkja · Sun Voyager · Harpa"

def amsterdam():
    # canal houses with step / bell / neck gables
    hs, x = [], 12
    for w, h, g in [(13, 26, "step"), (11, 30, "bell"), (14, 24, "neck"), (12, 32, "step"), (13, 27, "bell"), (11, 29, "neck"), (14, 25, "step")]:
        top = 52 - h
        if g == "step":
            pts = f"{x},52 {x},{top+6} {x+2},{top+6} {x+2},{top+3} {x+4},{top+3} {x+4},{top} {x+w-4},{top} {x+w-4},{top+3} {x+w-2},{top+3} {x+w-2},{top+6} {x+w},{top+6} {x+w},52"
        elif g == "bell":
            pts = f"{x},52 {x},{top+6} {x+2},{top+4} {x+w/2},{top-1} {x+w-2},{top+4} {x+w},{top+6} {x+w},52"
        else:
            pts = f"{x},52 {x},{top+7} {x+3},{top+7} {x+3},{top} {x+w-3},{top} {x+w-3},{top+7} {x+w},{top+7} {x+w},52"
        hs.append(f'<polygon points="{pts}"/>'); x += w + 1
    houses = '<g class="mid">' + "".join(hs) + "</g>" + _windows([(16, 34), (20, 40), (30, 30), (44, 36), (58, 28), (72, 34), (86, 33), (98, 37), (110, 35)])
    rijks = ('<g class="mid">' + _rects((196, 38, 64, 14), (206, 26, 9, 12), (241, 26, 9, 12), (222, 32, 12, 6))
             + '<polygon points="206,26 210.5,18 215,26"/><polygon points="241,26 245.5,18 250,26"/></g>'
             + _windows([(202, 44), (212, 44), (226, 44), (238, 44), (250, 44)]))
    mill = ('<g class="mid"><polygon points="322,52 326,32 336,32 340,52"/><polygon points="324,32 331,26 338,32"/></g>'
            '<g class="sails" style="transform-origin:331px 30px"><path class="mid" d="M331 30 L331 8 L334 9 L334 29 Z M331 30 L353 30 L352 33 L332 33 Z M331 30 L331 52 L328 51 L328 31 Z M331 30 L309 30 L310 27 L330 27 Z"/></g>')
    canal = '<rect class="water" x="0" y="52" width="400" height="4"/><path class="wave" d="M0 54 Q10 53 20 54 T40 54 T60 54 T80 54 T100 54 T120 54 T140 54 T160 54 T180 54 T200 54 T220 54 T240 54 T260 54 T280 54 T300 54 T320 54 T340 54 T360 54 T380 54 T400 54"/>'
    tree = '<g class="near"><rect x="168" y="40" width="2" height="12"/><circle cx="169" cy="38" r="6"/><rect x="284" y="42" width="2" height="10"/><circle cx="285" cy="40" r="5"/></g>'
    return houses + tree + rijks + mill + canal, "Canal houses · Rijksmuseum · windmill"

def antwerp():
    cath = ('<g class="mid">' + _rects((88, 40, 54, 16), (114, 26, 12, 30), (116, 16, 8, 10), (118, 9, 4, 7))
            + '<polygon points="118,9 120,1 122,9"/><polygon points="88,40 115,32 115,40"/></g>' + _windows([(119, 30), (119, 36)]))
    boer = '<g class="mid">' + _rects((200, 24, 18, 32), (203, 18, 12, 6), (206, 13, 6, 5)) + "</g>" + _windows([(203, 30), (209, 34), (213, 28), (205, 42), (212, 46)])
    port = ('<g class="mid">' + _rects((278, 38, 44, 18)) + "</g>"
            '<g class="glassfill"><polygon points="282,38 300,22 334,28 324,38"/></g>'
            '<g class="glass"><path d="M300 22 L303 38 M300 22 L312 38 M334 28 L312 38 M291 30 L324 38"/></g>' + _windows([(284, 44), (292, 44), (300, 44), (308, 44)]))
    step = '<g class="near">' + _rects((20, 44, 12, 12), (34, 42, 12, 14), (360, 44, 14, 12)) + '<polygon points="20,44 26,38 32,44"/><polygon points="34,42 40,35 46,42"/></g>'
    return step + cath + boer + port, "Cathedral of Our Lady · Boerentoren · Port House"

def rotterdam():
    cubes = '<g class="mid">' + "".join(f'<rect x="{x - 1}" y="40" width="2" height="16"/><polygon points="{x},30 {x + 8},38 {x},46 {x - 8},38"/>' for x in (60, 76, 92, 108)) + "</g>"
    markt = '<g class="mid"><path d="M140 56 L140 42 Q165 20 190 42 L190 56 Z"/></g>' + _windows([(150, 46), (160, 40), (170, 40), (180, 46)])
    bridge = ('<rect class="deck" x="200" y="46" width="200" height="2"/>'
              '<g class="mid"><path d="M268 56 L266 46 Q270 26 262 10 L265 10 Q274 26 271 46 L272 56 Z"/></g>'
              '<g class="cable"><path d="M263 12 L215 46 M264 16 L230 46 M265 22 L245 46 M266 12 L330 46 M267 18 L310 46 M268 24 L292 46"/></g>')
    tower = '<g class="mid">' + _rects((350, 20, 14, 36), (366, 26, 12, 30)) + "</g>" + _windows([(353, 26), (358, 34), (369, 30), (372, 40)])
    return cubes + markt + bridge + tower, "Cube houses · Markthal · Erasmus Bridge"

def berlin():
    tv = ('<g class="mid">' + _rects((107, 18, 4, 38), (108.4, 4, 1.2, 10)) + '<circle cx="109" cy="22" r="6"/></g>'
          '<circle class="blink" cx="109" cy="4" r="1.4"/>')
    gate = ('<g class="mid">' + _rects((222, 34, 56, 5), (238, 28, 24, 6), (246, 22, 8, 6)) + "".join(
        f'<rect x="{x}" y="39" width="3" height="17"/>' for x in (224, 233, 242, 255, 264, 273)) + "</g>")
    reich = ('<g class="mid">' + _rects((320, 42, 50, 14), (318, 38, 8, 18), (364, 38, 8, 18)) + '<path d="M335 42 A10 10 0 0 1 355 42 Z"/></g>'
             '<g class="glass"><path d="M345 32 L345 42 M339 35 L341 42 M351 35 L349 42"/></g>' + _windows([(326, 47), (334, 47), (342, 47), (350, 47), (358, 47)]))
    blocks = '<g class="near">' + _rects((10, 40, 16, 16), (28, 44, 18, 12), (150, 42, 20, 14), (172, 38, 14, 18), (384, 44, 16, 12)) + "</g>" + _windows([(14, 44), (20, 48), (154, 46), (176, 42), (180, 48)])
    return blocks + tv + gate + reich, "Fernsehturm · Brandenburg Gate · Reichstag"

def penang():
    hill = '<path class="far" d="M0 56 L40 40 L90 30 L140 36 L180 48 L400 50 L400 56 Z"/>'
    pagoda = '<g class="mid">' + "".join(
        f'<rect x="{100 - w / 2}" y="{y}" width="{w}" height="4"/><rect x="{100 - w / 2 - 2}" y="{y}" width="{w + 4}" height="1"/>' for w, y in
        ((14, 34), (12, 30), (10, 26), (9, 22), (8, 18), (7, 14), (6, 10))) + '<polygon points="97,10 100,4 103,10"/></g>'
    shops = '<g class="mid">' + "".join(f'<rect x="{x}" y="40" width="15" height="16"/><polygon points="{x - 1},40 {x + 7.5},36 {x + 16},40"/>' for x in (190, 206, 222, 238)) + "</g>" + _windows([(194, 44), (200, 44), (210, 44), (216, 44), (226, 44), (232, 44), (242, 44)])
    palm = ('<g class="near"><path d="M160 56 Q162 44 158 34 L160 34 Q165 44 162 56 Z"/>'
            '<path d="M159 34 Q150 30 144 34 Q152 31 159 35 Q168 28 174 32 Q166 30 160 35 Q156 26 160 22 Q160 28 160 34 Z"/></g>')
    bridge = ('<rect class="deck" x="280" y="46" width="120" height="2"/><g class="mid">' + _rects((318, 26, 3, 30), (358, 26, 3, 30)) + "</g>"
              '<g class="cable"><path d="M319 27 L290 46 M319 27 L305 46 M319 27 L335 46 M359 27 L340 46 M359 27 L375 46 M359 27 L395 46"/></g>')
    return hill + pagoda + palm + shops + bridge, "Kek Lok Si · George Town shophouses · Penang Bridge"

def default():
    m = '<path class="far" d="M0 56 L60 30 L110 42 L170 22 L230 40 L290 26 L350 40 L400 30 L400 56 Z"/>'
    towers = '<g class="mid">' + _rects((150, 34, 10, 22), (162, 28, 12, 28), (176, 38, 10, 18), (300, 36, 12, 20)) + "</g>" + _windows([(153, 40), (166, 34), (170, 44), (179, 42), (304, 42)])
    return m + towers, "On the road"

CITIES = {"Reykjavík": reykjavik, "Amsterdam": amsterdam, "Antwerp": antwerp, "Rotterdam": rotterdam,
          "Berlin": berlin, "Potsdam": berlin, "Penang": penang}

TRAVELER = ('<g class="trav"><g class="travin"><g class="travs">'
            '<circle class="skin" cx="0" cy="-15" r="2.4"/>'
            '<rect class="pack" x="-4.6" y="-12" width="3" height="5.4" rx="1"/>'
            '<path class="body" d="M-1.6 -12.4 L1.8 -12.4 L1.6 -6 L-1.4 -6 Z"/>'
            '<line class="leg l1" x1="0" y1="-6" x2="0" y2="0"/><line class="leg l2" x1="0" y1="-6" x2="0" y2="0"/>'
            '<line class="arm" x1="0.2" y1="-11" x2="1.6" y2="-7.4"/></g></g></g>')

def skyline_html(city, travel_mode=None):
    body, names = CITIES.get(city, default)()
    clouds = ('<g class="clouds"><g class="cl c1"><ellipse cx="0" cy="12" rx="12" ry="3.4"/><ellipse cx="7" cy="10" rx="7" ry="3.4"/></g>'
              '<g class="cl c2"><ellipse cx="0" cy="18" rx="9" ry="2.6"/><ellipse cx="-5" cy="16.5" rx="5" ry="2.6"/></g></g>')
    stars = '<g class="stars">' + "".join(f'<circle cx="{x}" cy="{y}" r="{r}"/>' for x, y, r in
                                         ((20, 8, .6), (64, 16, .5), (132, 6, .7), (176, 14, .5), (238, 5, .6), (286, 12, .5), (336, 7, .7), (382, 15, .5))) + "</g>"
    orb = '<circle class="orb" cx="360" cy="12" r="5"/>'
    plane = ('<g class="plane"><path d="M0 0 L10 0 L13 -2 L14 0 L13 2 L10 0 M4 0 L1 -4 L3 -4 L7 0 M4 0 L1 4 L3 4 L7 0" /></g>'
             if travel_mode == "plane" else
             '<g class="train"><rect class="tb" x="0" y="-7" width="26" height="6" rx="2.5"/><rect class="tb" x="27" y="-7" width="22" height="6" rx="1.5"/>' + ''.join(f'<rect class="tw" x="{x}" y="-5.6" width="3" height="2"/>' for x in (4, 9, 14, 19, 30, 35, 40)) + '<rect class="tr" x="-4" y="-1" width="60" height="0.8"/></g>' if travel_mode == "train" else "")
    return (f'<div id="skyline" class="skyline" title="{city or "On the road"}: {names}">'
            f'<svg viewBox="0 0 400 64" preserveAspectRatio="xMidYMax slice" aria-hidden="true">'
            f'<defs><linearGradient id="skyg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="s0"/><stop offset="1" class="s1"/></linearGradient></defs>'
            f'<rect width="400" height="64" fill="url(#skyg)"/>{stars}{orb}{clouds}{plane}<g class="land">{body}</g>'
            f'<rect class="ground" x="0" y="56" width="400" height="8"/>{TRAVELER}</svg>'
            f'<span class="skycap">{names}</span></div>')
