"""Phrase cards for the Say tab. Not trip data — nothing private here.
Rows are (phrase, how to say it, meaning)."""

CITY_LANG = {"Berlin": "de", "Potsdam": "de", "Amsterdam": "nl", "Reykjavík": "is"}

PHRASES = {
    "de": dict(label="🇩🇪 German", name="German",
               tip="Berlin is fine in English, but people warm up when you open in German. Practise these out loud.",
               sections={
        "Basics": [
            ("Hallo / Guten Tag", "HAH-loh / GOO-ten tahk", "Hello"),
            ("Tschüss", "chüss", "Bye (casual)"),
            ("Danke (schön)", "DAHN-keh (shern)", "Thank you (very much)"),
            ("Bitte", "BIT-teh", "Please / you're welcome"),
            ("Entschuldigung", "ent-SHOOL-dee-goong", "Excuse me / sorry"),
            ("Sprechen Sie Englisch?", "SHPREH-khen zee ENG-lish", "Do you speak English?"),
            ("Ich verstehe nicht", "ikh fair-SHTAY-eh nikht", "I don't understand"),
        ],
        "Markets & shops": [
            ("Ich hätte gern …", "ikh HET-teh gairn", "I'd like …"),
            ("Einen Glühwein, bitte", "EYE-nen GLÜ-vine BIT-teh", "A mulled wine, please"),
            ("Ich behalte die Tasse", "ikh beh-HAL-teh dee TAH-seh", "I'm keeping the mug (skip the deposit refund)"),
            ("Was kostet das?", "vahs KOS-tet dahs", "How much is it?"),
            ("Kann ich mit Karte zahlen?", "kahn ikh mit KAR-teh TSAH-len", "Can I pay by card?"),
            ("Nur Bargeld?", "noor BAR-gelt", "Cash only?"),
            ("Eine Tüte, bitte", "EYE-neh TÜ-teh BIT-teh", "A bag, please"),
            ("Ein Tax-Free-Formular, bitte", "ine tax-free for-moo-LAR", "A tax-free form, please"),
        ],
        "Getting around": [
            ("Wo ist …?", "voh ist", "Where is …?"),
            ("Eingang / Ausgang", "INE-gahng / OWS-gahng", "Entrance / exit"),
            ("Gleis", "glice", "Platform"),
            ("Geschlossen / Geöffnet", "geh-SHLOS-sen / geh-ERF-net", "Closed / open"),
            ("Die Rechnung, bitte", "dee REKH-noong BIT-teh", "The bill, please"),
        ],
        "Holidays": [
            ("Frohe Weihnachten", "FROH-eh VYE-nakh-ten", "Merry Christmas"),
            ("Guten Rutsch!", "GOO-ten rootch", "Happy New Year (before midnight)"),
            ("Frohes neues Jahr", "FROH-es NOY-es yahr", "Happy New Year (after)"),
            ("Prost!", "prohst", "Cheers!"),
        ],
    }),
    "nl": dict(label="🇳🇱 Dutch", name="Dutch",
               tip="Nearly everyone in Amsterdam speaks English. Many places are card-only (“alleen pin”).",
               sections={
        "Basics": [
            ("Hallo / Goedemorgen", "HAH-loh / KHOO-yeh-MOR-khen", "Hello / good morning"),
            ("Doei", "doo-ee", "Bye (casual)"),
            ("Dank je wel", "dahnk yuh vel", "Thank you"),
            ("Alstublieft", "ahls-tuu-BLEEFT", "Please / here you go"),
            ("Sorry / Pardon", "SOR-ree / par-DON", "Sorry / excuse me"),
            ("Spreekt u Engels?", "spraykt uu ENG-els", "Do you speak English?"),
        ],
        "Food & shops": [
            ("Mag ik …?", "mahkh ik", "Can I have …?"),
            ("Hoeveel kost het?", "HOO-fayl kost het", "How much is it?"),
            ("Kan ik pinnen?", "kahn ik PIN-nen", "Can I pay by card?"),
            ("Alleen pin", "ah-LAYN pin", "Card only (sign)"),
            ("Mag ik de rekening?", "mahkh ik duh RAY-keh-ning", "Can I have the bill?"),
            ("Oliebollen", "OH-lee-bol-len", "Winter doughnuts (December treat)"),
        ],
        "Getting around": [
            ("Waar is …?", "vahr is", "Where is …?"),
            ("Ingang / Uitgang", "IN-gahng / OWT-gahng", "Entrance / exit"),
            ("Spoor", "spohr", "Platform"),
            ("Inchecken / uitchecken", "IN-chek-en / OWT-chek-en", "Tap in / tap out (always both)"),
        ],
        "Holidays": [
            ("Fijne feestdagen", "FINE-eh FAYST-dah-khen", "Happy holidays"),
            ("Vrolijk kerstfeest", "FROH-lek KAIRST-fayst", "Merry Christmas"),
            ("Gelukkig nieuwjaar", "kheh-LUK-ikh NEEW-yar", "Happy New Year"),
            ("Proost!", "prohst", "Cheers!"),
        ],
    }),
    "is": dict(label="🇮🇸 Icelandic", name="Icelandic",
               tip="Everyone speaks English — these are just for courtesy.",
               sections={
        "Basics": [
            ("Halló / Góðan daginn", "HAH-loh / GOH-than DYE-in", "Hello / good day"),
            ("Takk (fyrir)", "tahk (FIH-rir)", "Thanks"),
            ("Já / Nei", "yow / nay", "Yes / no"),
            ("Afsakið", "AF-sah-kith", "Excuse me"),
            ("Bless", "bless", "Bye"),
            ("Skál!", "skowl", "Cheers!"),
            ("Gleðileg jól", "GLETH-ih-leg yohl", "Merry Christmas"),
        ],
    }),
}
