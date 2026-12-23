/* elo-mcp-pruefen.js - begrenzte Kontrollen mit dem angemeldeten Konto und Testlauf im Testarchiv (elo_test_run, Stufe 3). */
function pruefZahl(w, standard, min, max, name) {
  if (w === undefined) return standard;
  if (typeof w !== "number" || w !== Math.floor(w) || w < min || w > max) fail(name + ": ganze Zahl " + min + " bis " + max + ".");
  return w;
}
function pruefId(w) {
  if (typeof w !== "string" || !/^[1-9]\d{0,9}$/.test(w) || Number(w) > 2147483647) fail("Positive Objekt- oder Versions-ID erwartet.");
  return w;
}
function workflowGrenze(fr) {
  return !!((fr.isMoreResults && fr.isMoreResults()) || (fr.isBreakTimeout && fr.isBreakTimeout()) ||
    (fr.isBreakTotalCount && fr.isBreakTotalCount()));
}

tool("elo_workflow_overview", "Aktive Vorgaenge nach sichtbarer Vorlage mit IDs und Abbruchgrenzen. Je Seite bis 10 Vorlagen. Keine globale Suche, keine Ad-hoc-Abdeckung.",
  { ab: { type: "integer", minimum: 0, maximum: 299 }, max: { type: "integer", minimum: 1, maximum: 10 } }, [], function (a) {
    var ab = pruefZahl(a.ab, 0, 0, 299, "ab"), max = pruefZahl(a.max, 10, 1, 10, "max");
    var vor = HANDLERS.elo_workflow_templates.fn({}), liste = vor.liste.slice(), zeilen = [], ids = [], ende = Math.min(ab + max, liste.length);
    liste.sort(function (a,b) { return Number(a.id) - Number(b.id); });
    var unvoll = !!(ab || vor.unvollstaendig || ende < liste.length);
    for (var i = ab; i < ende; i++) {
      var t = liste[i], z = { vorlage: t.name, id: t.id, ids: [] };
      if (i > ab) warte(200);
      if (!/^[1-9]\d*$/.test(t.id)) { z.nichtGeprueft = true; unvoll = true; }
      else {
        var r = HANDLERS.elo_workflows_of_template.fn({ vorlage: t.id, max: 50 });
        z.abgeschnitten = !!r.mehrAlsAngezeigt; if (z.abgeschnitten) unvoll = true;
        for (var j = 0; j < r.vorgaenge.length; j++) {
          var id = r.vorgaenge[j].id;
          z.ids.push(id); if (ids.indexOf(id) < 0) ids.push(id);
        }
        z.anzahl = z.ids.length;
      }
      zeilen.push(z);
    }
    return { sichtbarGelesen: liste.length, vorlagenLimit: vor.unvollstaendig, naechsteSeite: ende < liste.length ? ende : undefined,
      vorlagen: zeilen, eindeutigeAktiveAufSeite: ids.length, vorlagenUnvollstaendig: unvoll, adHocAbgedeckt: false,
      hinweis: "Nur sichtbare Vorlagen dieser Seite, bis 50 Vorgaenge je Vorlage. Keine Aussage zu Ad-hoc-Vorgaengen oder anderen Vorlagen." };
  });

function pruefKinder(id, max) {
  var fi = new IXC.FindInfo(), fc = new IXC.FindChildren();
  fc.setParentId(pruefId(id)); fc.setEndLevel(1); fi.setFindChildren(fc);
  var r = findSords(fi, max, IXC.SordC.mbLean);
  return { liste: r.sords, begrenzt: !!(r.mehr || r.zeitlimit || r.trefferlimit) };
}

tool("elo_folder_overview", "Dokumente je direktem Unterordner zaehlen und gleiche Titel innerhalb eines Ordners melden. Bis 25 Unterordner, je 300 Eintraege, keine Rekursion.",
  { ordner: P_OBJ }, ["ordner"], function (a) {
    var root = ordnerPruefen(a.ordner), id = S(root.getId()), basis = pruefKinder(id, LIMIT.liste), ordner = [], mehr = basis.begrenzt, n = 0;
    for (var i = 0; i < basis.liste.length; i++) {
      var o = basis.liste[i];
      if (!isFolder(o) || o.isDeleted()) continue;
      if (++n > 25) { mehr = true; continue; }
      if (n > 1) warte(200);
      var r = pruefKinder(S(o.getId()), LIMIT.liste), titel = {}, gleich = [], anzahl = 0;
      for (var j = 0; j < r.liste.length; j++) {
        var s = r.liste[j];
        if (s.isDeleted() || isFolder(s)) continue;
        var k = "$" + trim(s.getName()).toLowerCase();
        if (!titel[k]) titel[k] = { titel: S(s.getName()), ids: [] };
        titel[k].ids.push(S(s.getId())); anzahl++;
      }
      for (var key in titel) if (hat(titel, key) && titel[key].ids.length > 1) gleich.push(titel[key]);
      if (r.begrenzt || gleich.length > 10) mehr = true;
      ordner.push({ id: S(o.getId()), pfad: [pathOf(root), S(root.getName()), S(o.getName())].filter(function(x) { return x; }).join("/"),
        dokumente: anzahl, abgeschnitten: r.begrenzt, gruppenGleicherTitel: gleich.length, gleicheTitel: gleich.slice(0,10) });
    }
    return { ordnerId: id, unterordner: ordner, unvollstaendig: mehr,
      hinweis: "Nur direkt sichtbare Dokumente. Bis 10 Titelgruppen pro Ordner. Gleiche Titel belegen keine Dubletten." };
  });

var LIMIT_WARTEN = { sekunden: 120, ungleich: 10, zeichen: 2000, felder: 200 };

/* Ohne ELO: Bedingung fuer ein Map-Feld. Ohne wert reicht "gefuellt"; ungleich nennt Zwischenstaende, die nicht als fertig gelten. */
function mapBedingung(feld, wert, ungleich) {
  if (typeof feld !== "string" || !trim(feld) || /[*?%]/.test(feld)) fail("mapFeld: genauer Schluessel ohne Platzhalter erwartet.");
  feld = trim(feld);
  if (mapGeheim(feld)) fail("Schluessel '" + feld + "' sieht nach Passwort oder Token aus. Darauf wartet dieses Werkzeug nicht.");
  if (wert !== undefined && (typeof wert !== "string" || !trim(wert))) fail("wert: Text erwartet. Ohne wert wird gewartet, bis das Feld gefuellt ist.");
  var liste = ungleich === undefined || ungleich === null ? [] : ungleich instanceof Array ? ungleich.slice() : [ungleich];
  if (liste.length > LIMIT_WARTEN.ungleich) fail("ungleich: hoechstens " + LIMIT_WARTEN.ungleich + " Werte.");
  for (var i = 0; i < liste.length; i++) if (typeof liste[i] !== "string") fail("ungleich: Texte erwartet.");
  if (wert !== undefined && liste.length) fail("Entweder wert oder ungleich, nicht beides.");
  return { feld: feld, wert: wert, ungleich: liste };
}

function mapErfuellt(b, map) {
  var ist = hat(map, b.feld) ? map[b.feld] : "";
  if (b.wert !== undefined) return ist === b.wert;
  return ist !== "" && b.ungleich.indexOf(ist) < 0;
}

/* Liest die Map nacheinander, erst alle 2, nach 20 Sekunden alle 5 Sekunden. */
function mapWarten(id, b, sek) {
  var start = Date.now(), ende = start + sek * 1000, n = 0, map, ok;
  while (true) {
    n++;
    map = mapLesen(IXC.MapDomainC.DOMAIN_SORD, id);
    ok = mapErfuellt(b, map);
    var rest = ende - Date.now();
    if (ok || rest <= 0) break;
    warte(Math.min(rest, Date.now() - start < 20000 ? 2000 : 5000));
  }
  var ist = hat(map, b.feld) ? map[b.feld] : "";
  return { map: map, stand: { erfuellt: ok, mapFeld: b.feld, stand: ist === "" ? "(leer)" : ist.substring(0, 200), versuche: n, dauerMs: Date.now() - start } };
}

function felderUndMap(id, map, filter, maxZeichen) {
  var s = sordOf(id);
  return { name: S(s.getName()), maske: S(s.getMaskName()), indexfelder: indexFields(s),
           map: mapAusgabe(map, mapFilter(filter), cap(maxZeichen, LIMIT_WARTEN.zeichen, LIMIT.textZeichen), LIMIT_WARTEN.felder) };
}

var P_MAPFILTER = { description: "Nur diese Map-Felder ausgeben: Schluessel-Anfang oder Muster mit * und ?, auch als Liste",
                    anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] };
var P_UNGLEICH = { type: "array", items: { type: "string" }, maxItems: LIMIT_WARTEN.ungleich, description: "Werte des Map-Felds, die noch nicht als fertig gelten (alter Wert, Zwischenstand)" };

tool("elo_wait", "Begrenzt warten: auf einen exakten Indexfeldwert (objekt, feld, wert), auf ein Map-Feld (objekt, mapFeld, optional wert oder ungleich) oder auf einen exakten Namen direkt in einem Ordner (ordner, name). " +
  "Index und Ordner hoechstens 10 Abfragen und 30 Sekunden, Map-Feld bis " + LIMIT_WARTEN.sekunden + " Sekunden. Mit ausgabe=true danach Indexfelder und Map des Objekts. Keine Folgeaktion.",
  { objekt: P_OBJ, feld: { type: "string" }, wert: { type: "string" }, ordner: P_OBJ, name: { type: "string" },
    mapFeld: { type: "string", description: "Statt feld: Schluessel eines Map-Felds. Ohne wert gilt gefuellt als fertig. War es schon vorher gefuellt, den alten Wert in ungleich nennen" },
    ungleich: P_UNGLEICH,
    ausgabe: { type: "boolean", description: "Nur mit objekt: danach Indexfelder und Map-Felder mitgeben" },
    filter: P_MAPFILTER, maxZeichen: { type: "integer", description: "Laengere Map-Werte kuerzen, Standard " + LIMIT_WARTEN.zeichen },
    sekunden: { type: "integer", minimum: 0, maximum: LIMIT_WARTEN.sekunden, description: "Standard 10, mit mapFeld 60" } }, [], function (a) {
    var feld = !!trim(a.objekt), r;
    if (!feld && a.ausgabe) fail("ausgabe gilt nur mit objekt.");
    if (!a.ausgabe && (a.filter !== undefined || a.maxZeichen !== undefined)) fail("filter und maxZeichen gelten nur mit ausgabe=true.");
    if (a.mapFeld !== undefined) {
      if (!feld || a.feld !== undefined || a.ordner !== undefined || a.name !== undefined) fail("mapFeld gilt nur mit objekt, ohne feld, ordner und name.");
      var b = mapBedingung(a.mapFeld, a.wert, a.ungleich), sekMap = pruefZahl(a.sekunden, 60, 0, LIMIT_WARTEN.sekunden, "sekunden");
      mapFilter(a.filter);
      var mid = S(sordOf(a.objekt).getId()), w = mapWarten(mid, b, sekMap);
      r = w.stand; r.id = mid;
      if (a.ausgabe) r.objekt = felderUndMap(mid, w.map, a.filter, a.maxZeichen);
      return r;
    }
    if (a.ungleich !== undefined) fail("ungleich gilt nur mit mapFeld.");
    var sek = pruefZahl(a.sekunden, 10, 0, 30, "sekunden");
    if (feld ? (a.ordner !== undefined || a.name !== undefined || !trim(a.feld) || typeof a.wert !== "string" || !trim(a.wert)) :
        (a.objekt !== undefined || a.feld !== undefined || a.wert !== undefined || !trim(a.ordner) || !trim(a.name) || /[*?%]/.test(a.name)))
      fail("Entweder objekt, feld, wert oder objekt, mapFeld oder ordner und exakten name angeben.");
    mapFilter(a.filter);
    var id = S((feld ? sordOf(a.objekt) : ordnerPruefen(a.ordner)).getId()), start = Date.now(), ende = start + sek * 1000;
    var n = 0, ids = [], ok = false;
    do {
      n++;
      if (feld) {
        var keys = sordOf(id).getObjKeys() || [];
        for (var i = 0; i < keys.length; i++) if (S(keys[i].getName()) === a.feld) {
          var werte = keys[i].getData() || [];
          for (var j = 0; j < werte.length; j++) if (S(werte[j]) === a.wert) ok = true;
        }
      } else { ids = namensgleiche(id, trim(a.name)); ok = ids.length > 0; }
      var rest = ende - Date.now();
      if (ok || n === 10 || rest <= 0) break;
      warte(Math.min(rest, Math.max(1000, Math.ceil(sek * 1000 / 9))));
    } while (Date.now() <= ende);
    r = { erfuellt: ok, versuche: n, dauerMs: Date.now() - start, trefferIds: feld ? undefined : ids };
    if (a.ausgabe) r.objekt = felderUndMap(id, mapLesen(IXC.MapDomainC.DOMAIN_SORD, id), a.filter, a.maxZeichen);
    return r;
  });

/* ---------- Testlauf mit einem Testdokument (nur Testarchiv) ---------- */

/* Streng wie beim gemeinsamen Laden in elo_script_patch: Ein zufaelliges "test" im Namen (Latest) reicht nicht. */
function nurTestarchiv(was) {
  if (!testArchiv() || !/^test$/i.test(ARCHIV_NAME || trim(java.lang.System.getenv("ELO_MCP_ARCHIV")))) fail(was + " nur im ausdruecklich Test genannten Archiv.");
}

function mitObjektId(text, id) { return text.split("$ID").join(id); }

function testlaufPlan(a) {
  nurTestarchiv("Testlauf");
  var sek = pruefZahl(a.sekunden, 60, 0, LIMIT_WARTEN.sekunden, "sekunden"), rf = null, b = null, map = [], i;
  if (!trim(a.funktion) && a.warteFeld === undefined) fail("Weder funktion noch warteFeld angegeben. Nur ablegen geht mit elo_create_document.");
  if (!trim(a.funktion) && a.parameter !== undefined) fail("parameter gilt nur mit funktion.");
  if (a.warteFeld === undefined && (a.warteWert !== undefined || a.ungleich !== undefined || a.sekunden !== undefined)) fail("warteWert, ungleich und sekunden gelten nur mit warteFeld.");
  mapFilter(a.filter);
  if (a.map !== undefined && a.map !== null) map = mapEingabe(a.map);
  if (a.warteFeld !== undefined) {
    b = mapBedingung(a.warteFeld, a.warteWert, a.ungleich);
    // Ein selbst gesetzter Anfangswert ist noch kein Ergebnis.
    for (i = 0; i < map.length; i++) if (map[i].key === b.feld) {
      if (b.wert === map[i].wert) fail("warteFeld " + b.feld + " bekommt den erwarteten Wert schon ueber map. Das Warten waere sofort fertig.");
      if (b.wert === undefined) b.ungleich.push(map[i].wert);
    }
  }
  if (trim(a.funktion)) {
    rf = rfPlan(a);
    if (rf.text.length && rf.text.indexOf("$ID") < 0) rf.warnungen.push("parameter enthaelt kein $ID: Die Funktion erfaehrt die ID des neuen Dokuments nicht.");
  }
  var p = dokumentPlan({ ordner: a.ordner, datei: a.datei, name: a.name, maske: a.maske, felder: a.felder, kommentar: trim(a.kommentar) || "Testlauf ueber ELO-MCP" });
  p.map = map; p.rf = rf; p.bedingung = b; p.sekunden = sek; p.filter = a.filter; p.maxZeichen = a.maxZeichen;
  p.fp += rf ? "|" + rf.fp : "";
  p.warnungen = ["Nur kuenstliche Testdateien verwenden. Das Dokument bleibt danach im Archiv liegen."].concat(p.warnungen, rf ? rf.warnungen : []);
  p.vorschau = { aktion: "Testlauf im Testarchiv", schritt1_ablegen: p.vorschau };
  if (map.length) p.vorschau.schritt2_map = a.map;
  if (rf) p.vorschau.schritt3_funktion = rf.vorschau;
  if (b) p.vorschau.schritt4_warten = { mapFeld: b.feld, bis: b.wert !== undefined ? "Wert " + b.wert : "gefuellt" + (b.ungleich.length ? ", nicht " + b.ungleich.join(" / ") : ""), hoechstensSekunden: sek };
  p.fuersProtokoll = function (r) { return { id: r.id, versionId: r.versionId, vollstaendig: r.vollstaendig, abbruchBei: r.abbruchBei, warten: r.warten }; };
  return p;
}

/* Nach dem Ablegen wird jeder Fehler gemeldet statt geworfen: Sonst fehlte die ID, und eine Wiederholung legte ein zweites Dokument an. */
function testlaufAusfuehren(p) {
  var r = dokumentAnlegen(p), id = r.id, phase = "map", map = null, t0;
  r.vollstaendig = false;
  try {
    if (p.map.length) mapSchreiben(IXC.MapDomainC.DOMAIN_SORD, id, parseInt(id, 10), p.map);
    if (p.rf) {
      phase = "funktion"; t0 = Date.now();
      r.funktion = rfAntwort(p.rf.name, rfAufrufen(p.rf.name, mitObjektId(p.rf.text, id)));
      r.funktion.dauerMs = Date.now() - t0;
    }
    if (p.bedingung) { phase = "warten"; var w = mapWarten(id, p.bedingung, p.sekunden); r.warten = w.stand; map = w.map; }
    phase = "ausgabe";
    r.objekt = felderUndMap(id, map || mapLesen(IXC.MapDomainC.DOMAIN_SORD, id), p.filter, p.maxZeichen);
    r.vollstaendig = !p.bedingung || r.warten.erfuellt;
    if (!r.vollstaendig) r.hinweis = "Zeit abgelaufen, das Dokument steht. Weiter warten: elo_wait objekt=" + id + ", mapFeld=" + p.bedingung.feld + ". Nicht den Testlauf wiederholen, er legt ein weiteres Dokument an.";
  } catch (e) {
    r.abbruchBei = phase; r.fehler = errText(e);
    r.hinweis = "Das Dokument " + id + " ist angelegt. Mit elo_function_call, elo_wait oder elo_map daran weiterarbeiten, nicht den Testlauf wiederholen.";
  }
  return r;
}

tool("elo_test_run",
  "Testlauf im Testarchiv mit einer Vorschau und einem token: lokale Testdatei als neues Dokument ablegen (Maske, Name, Felder), optional Map-Felder setzen, optional eine registrierte Funktion aufrufen, " +
  "auf ein Map-Feld warten, dann Indexfelder und Map ausgeben. In parameter steht $ID fuer die neue Objekt-ID, z. B. {\"objId\":\"$ID\"}. Laeuft die Zeit ab, bleibt das Dokument stehen, weiter mit elo_wait. " +
  "Was die Funktion tut, prueft der Server nicht. Nur kuenstliche Dateien. Nur im Archiv namens Test und nur mit -Bauen.",
  { ordner: { type: "string", description: "Zielordner (ID, GUID oder Pfad)" },
    datei: { type: "string", description: "Vollstaendiger lokaler Pfad der Testdatei" },
    name: { type: "string", description: "Kurzbezeichnung, Standard: Dateiname ohne Endung" },
    maske: { type: "string", description: "Dokumentmaske (Name oder ID), Standard 0 (Freie Eingabe)" },
    felder: P_FELDER, kommentar: { type: "string", description: "Versionskommentar (max. 64 Zeichen)" },
    map: { type: "object", additionalProperties: { type: "string" }, description: "Map-Felder, die vor dem Funktionsaufruf gesetzt werden" },
    funktion: { type: "string", description: "Registrierte Funktion, beginnt mit RF_" },
    parameter: { description: "Parameter als JSON-Objekt oder Text, $ID = neue Objekt-ID", anyOf: [{ type: "object" }, { type: "string" }] },
    warteFeld: { type: "string", description: "Map-Feld, auf das gewartet wird" },
    warteWert: { type: "string", description: "Genau dieser Wert. Ohne Angabe reicht gefuellt" },
    ungleich: P_UNGLEICH,
    sekunden: { type: "integer", minimum: 0, maximum: LIMIT_WARTEN.sekunden, description: "Hoechstens so lange warten, Standard 60" },
    filter: P_MAPFILTER, maxZeichen: { type: "integer", description: "Laengere Map-Werte kuerzen, Standard " + LIMIT_WARTEN.zeichen },
    token: P_TOKEN },
  ["ordner", "datei"], function (a) {
    bauenPruefen();
    nurTestarchiv("Testlauf");
    return zweiSchritte("elo_test_run", a, function () { return testlaufPlan(a); }, testlaufAusfuehren);
  }, 3);

tool("elo_search_check", "Volltextkontrolle fuer 1 bis 5 explizite Objekt-IDs und einzelne Begriffe im selben Ordner. Rang, Aufnahme, Versionsreferenz und Suchgrenzen ohne Text. Optional ein zweiter Durchgang.",
  { ordner: P_OBJ, faelle: { type: "array", minItems: 1, maxItems: 5, items: { type: "object", required: ["objekt","begriff"],
      properties: { objekt: P_OBJ, begriff: { type: "string" }, versionId: { type: "string" } }, additionalProperties: false } },
    wartenSekunden: { type: "integer", minimum: 0, maximum: 15 } }, ["ordner","faelle"], function (a) {
    var pause = pruefZahl(a.wartenSekunden, 0, 0, 15, "wartenSekunden");
    if (!(a.faelle instanceof Array) || !a.faelle.length || a.faelle.length > 5) fail("1 bis 5 Suchfaelle angeben.");
    for (var j = 0; j < a.faelle.length; j++) {
      var f = a.faelle[j];
      if (!f || typeof f.begriff !== "string" || !/^[\w\u00c0-\u024f][\w\u00c0-\u024f.-]{1,63}$/.test(f.begriff)) fail("Je Fall ein einzelner Begriff ohne Suchsyntax.");
      pruefId(f.objekt); if (f.versionId !== undefined) pruefId(f.versionId);
    }
    var id = S(ordnerPruefen(a.ordner).getId()), konto = S(ELO.connect().getLoginResult().getUser().getId()), messungen = [];
    for (var run = 0; run < (pause ? 2 : 1); run++) {
      if (run) warte(pause * 1000);
      var zeilen = [];
      for (var i = 0; i < a.faelle.length; i++) {
        if (i) warte(200);
        var fall = a.faelle[i], ft = HANDLERS.elo_get_fulltext.fn({ objekt: fall.objekt });
        var r = HANDLERS.elo_search.fn({ ordner: id, bereich: ["volltext"], query: fall.begriff, max: 20 }), rang = null;
        for (var k = 0; k < r.ergebnisse.length; k++) if (r.ergebnisse[k].id === fall.objekt) { rang = k + 1; break; }
        var nach = S(dokumentVersion({ objekt: fall.objekt }).doc.getId());
        zeilen.push({ objekt: ft.id, begriff: fall.begriff, versionId: ft.versionId, versionStabil: nach === ft.versionId,
          erwarteteVersion: fall.versionId ? fall.versionId === ft.versionId : undefined, aufnahme: ft.objektKennzeichen.fulltext,
          fulltextDone: ft.objektKennzeichen.fulltextDone, referenz: ft.eloVolltext.referenz, rang: rang, treffer: r.treffer,
          begrenzt: !!(r.unvollstaendig || r.mehrVorhanden) });
      }
      messungen.push(zeilen);
    }
    return { ordnerId: id, kontoId: konto, messungen: messungen, hinweis: "Rang gilt fuer das Objekt in den ersten 20 Treffern. iSearch bestaetigt keine konkrete Version." };
  });

tool("elo_feed_mentions", "Strukturierte Erwaehnungen des angemeldeten Kontos in Kommentaren unter einem Ordner. Optional Verfasser und Datum. Keine Antworten oder Kommentartexte.",
  { ordner: P_OBJ, verfasser: { type: "string" }, von: { type: "string" }, bis: { type: "string" } }, ["ordner"], function (a) {
    if (!trim(a.ordner)) fail("Einen Ordner angeben.");
    var guid = S(ELO.connect().getLoginResult().getUser().getGuid()).replace(/^\(|\)$/g, "").toUpperCase();
    if (!/^[A-F0-9]{8}(-[A-F0-9]{4}){3}-[A-F0-9]{12}$/.test(guid)) fail("Keine Benutzer-GUID verfuegbar.");
    var von = a.von === undefined ? "00000000" : datum8(a.von), bis = a.bis === undefined ? "99999999" : datum8(a.bis);
    if (!von || !bis || von > bis || (a.verfasser !== undefined && !trim(a.verfasser))) fail("Verfasser und Datumsgrenzen pruefen.");
    var r = HANDLERS.elo_search.fn({ ordner: a.ordner, bereich: ["feed"], query: guid, max: 10 });
    var mehr = !!(r.mehrVorhanden || r.unvollstaendig), liste = [];
    for (var i = 0; i < r.ergebnisse.length; i++) {
      if (i) warte(200);
      var id = r.ergebnisse[i].id, feed = feedLesen(id, 50, ["UserComment"]);
      mehr = mehr || feed.mehr;
      for (var j = 0; j < feed.eintraege.length; j++) {
        var x = feed.eintraege[j], tag = S(x.getCreateDateIso()).substring(0,8), autor = S(x.getUserName());
        if (S(x.getType()) !== "UserComment" || !/^\d{8}$/.test(tag) || tag < von || tag > bis ||
            (a.verfasser && trim(a.verfasser).toLowerCase() !== autor.toLowerCase())) continue;
        if (new RegExp("@\\[[^\\]]*\\(" + guid + "\\)\\]", "i").test(S(x.getText())))
          liste.push({ objekt: id, verfasser: autor, datum: S(x.getCreateDateIso()), guid: S(x.getGuid()) });
      }
    }
    return { treffer: liste.length, liste: liste, begrenzt: mehr, antwortenGeprueft: false,
      hinweis: "Nur iSearch-Kandidaten (bis 10) mit je 50 Kommentaren. Kein Beleg fuer den Versand einer Benachrichtigung." };
  });

/* ELO Client 25 TasksViewDefinition.getOptionValue, Format 4. Alte Formate nicht raten. */
function aufgabenAnsicht(name, raw) {
  var teile = raw.split("\u00b6"), z = { name: name };
  if (teile[0] !== "4" || teile.length < 15 || !/^-?\d+$/.test(teile[5])) return { name: name, formatUnbekannt: true };
  function filter(pos) {
    var l = JSON.parse(teile[pos] || "[]");
    if (l === null) return [];
    if (!(l instanceof Array) || l.length > 50) fail("Unbekanntes Filterformat.");
    return l.map(function (f) {
      return { id: f.id, art: S(f.filterType), werte: f.texts instanceof Array ? f.texts.map(S) : [S(f.text)] };
    });
  }
  z.vorgangsname = filter(3); z.arbeitsschritt = filter(7); z.workflowStatus = filter(12);
  z.bearbeiterId = teile[10] || undefined; z.eigentuemerId = teile[11] || undefined;
  if (/^[1-9]\d*$/.test(z.bearbeiterId)) z.bearbeiter = benutzerName(z.bearbeiterId) || undefined;
  z.maskeId = teile[5]; z.indexfelder = filter(9); z.verknuepfung = teile[14] === "true" ? "UND" : "ODER";
  if (Number(z.maskeId) >= 0) {
    try {
      var m = maskOf(z.maskeId), lines = m.getLines() || [];
      z.maske = S(m.getName());
      for (var i = 0; i < z.indexfelder.length; i++) {
        var f = z.indexfelder[i];
        for (var j = 0; j < lines.length; j++) if (S(lines[j].getId()) === S(f.id)) {
          f.feld = S(lines[j].getKey()); f.name = S(lines[j].getName());
        }
      }
    } catch (e) { z.maskeNichtLesbar = true; }
  }
  return z;
}
tool("elo_task_views", "Aufgabenansichten im Benutzerprofil des ELO Client lesen. Filter, Bearbeiter-ID, Workflow-Status und Indexfelder der Maske. Keine Aenderung am Profil.",
  { benutzer: { type: "string" } }, [], function (a) {
    var uid = trim(a.benutzer) ? apKonto(a.benutzer).id : S(ELO.connect().getLoginResult().getUser().getId());
    var up = new IXC.UserProfile(); up.setUserId(uid);
    var opts = ELO.ix().checkoutUserProfile(up, IXC.LockC.NO).getOptions() || [], prefix = "EloJ.S.TaskView.", out = [];
    for (var i = 0; i < opts.length; i++) {
      var k = S(opts[i].getKey());
      if (k.indexOf(prefix) !== 0) continue;
      if (out.length === 30) return { benutzerId: uid, ansichten: out, abgeschnitten: true };
      var name = k.substring(prefix.length);
      try { out.push(aufgabenAnsicht(name, S(opts[i].getValue()))); }
      catch (e) { out.push({ name: name, formatUnbekannt: true }); }
    }
    return { benutzerId: uid, ansichten: out, abgeschnitten: false };
  });

/* PDFBox: nur im Speicher, nur Versionen dieses Objekts, weder Rohfehler noch URLs zurueckgeben. */
function mitPdf(a, fn) {
  var v = dokumentVersion(a), d = v.doc, pdf = null;
  if (!(v.sord.getAccess() & IXC.AccessC.LUR_READ)) fail("Leserecht am Dokument erforderlich.");
  if (v.sord.isDeleted() || S(d.getExt()).toLowerCase() !== "pdf" || d.getEncryptionSet() || !trim(d.getUrl()) ||
      Number(d.getSize()) > LIMIT.dateiBytes) fail("Lesbares, unverschluesseltes PDF bis 20 MiB erforderlich.");
  try {
    var bytes = readAll(ELO.connect().download(d.getUrl(), 0, -1), LIMIT.dateiBytes);
    pdf = Packages.org.apache.pdfbox.Loader.loadPDF(bytes);
    if (pdf.isEncrypted() || !pdf.getCurrentAccessPermission().canExtractContent()) fail("PDF-Inhalt darf nicht ausgelesen werden.");
    return fn(pdf, { objekt: S(v.sord.getId()), versionId: S(d.getId()), seiten: Number(pdf.getNumberOfPages()) }, bytes);
  } catch (e) {
    if (e && e.userError) throw e;
    fail("PDF nicht lesbar oder Auswertung fehlgeschlagen.");
  } finally { if (pdf) pdf.close(); }
}

function pdfRaster(doc, nr, kante) {
  var box = doc.getPage(nr-1).getCropBox(), max = Math.max(box.getWidth(), box.getHeight());
  if (!(box.getWidth() > 0 && box.getHeight() > 0 && max < 100000)) fail("Unplausible Seitengroesse.");
  var renderer = new Packages.org.apache.pdfbox.rendering.PDFRenderer(doc);
  renderer.setSubsamplingAllowed(true);
  return renderer.renderImage(nr-1, Math.min(3, kante / max));
}

tool("elo_pdf_page", "Eine lesbare PDF-Seite als MCP-Bild im Chat anzeigen (bis 1400 Pixel, kein lokaler Export). Das Bild enthaelt Dokumentinhalt.",
  { objekt: P_OBJ, versionId: { type: "string" }, seite: { type: "integer", minimum: 1 } }, ["objekt","seite"], function (a) {
    return mitPdf(a, function (doc, info) {
      info.seite = pruefZahl(a.seite, 0, 1, info.seiten, "seite");
      if (!info.seite) fail("seite fehlt.");
      var bild = pdfRaster(doc, info.seite, 1400), out = new java.io.ByteArrayOutputStream();
      try {
        var io = new javax.imageio.stream.MemoryCacheImageOutputStream(out);
        try { if (!javax.imageio.ImageIO.write(bild, "png", io)) fail("Kein PNG-Encoder."); } finally { io.close(); }
        if (out.size() > 6 * 1024 * 1024) fail("Bild zu gross.");
        return { info: info, png: S(java.util.Base64.getEncoder().encodeToString(out.toByteArray())) };
      } finally { bild.flush(); }
    });
  });

function seitenStichprobe(n, lesen) {
  var kanten = [], textSeiten = [], text = "", gekuerzt = false;
  for (var i = 1; i <= n; i++) if (n <= 6 || i <= 4 || i > n-2) kanten.push(i);
  if (n > 6) kanten.splice(4, 0, 0);
  for (var j = 0; j < kanten.length; j++) {
    var nr = kanten[j], t = nr ? lesen(nr) : "[... " + (n-6) + " Seiten ausgelassen ...]";
    var kopf = (j ? "\n\n" : "") + "--- Seite " + (j+1) + " ---\n";
    var platz = Math.max(0, 30000 - text.length - kopf.length);
    if (nr && /\S/.test(t.substring(0, platz))) textSeiten.push(nr);
    if (platz < t.length) gekuerzt = true;
    text = (text + kopf + t).substring(0,30000);
  }
  var mitText = text.replace(/\s|--- Seite \d+ ---/g, "").length >= 200;
  var bilder = mitText || n < 2 ? [1] : n === 2 ? [1,2] : [1,2,n];
  if (!mitText) textSeiten = [];
  var fehlt = 0;
  for (var k = 1; k <= n; k++) if (bilder.indexOf(k) < 0 && textSeiten.indexOf(k) < 0) fehlt++;
  return { bildseiten: bilder, textseiten: textSeiten, textGekuerzt: gekuerzt, ausgelassen: fehlt,
    warnung: fehlt || gekuerzt ? "Stichprobe deckt nicht den gesamten Inhalt ab." : undefined };
}

tool("elo_pdf_sample", "Lokale Vorschau einer PDF-Stichprobe: Text der ersten vier und letzten zwei Seiten, maximal 30000 Zeichen, ab 200 Zeichen ein Bild, sonst bis drei. Kein KI-Aufruf oder Text in der Ausgabe.",
  { objekt: P_OBJ, versionId: { type: "string" } }, ["objekt"], function (a) {
    return mitPdf(a, function (doc, info) {
      var st = new Packages.org.apache.pdfbox.text.PDFTextStripper();
      info.stichprobe = seitenStichprobe(info.seiten, function (nr) { st.setStartPage(nr); st.setEndPage(nr); return S(st.getText(doc)); });
      return info;
    });
  });

/* Kleine Grauwert-Raster nur im Speicher. Weissraum allein zaehlt nicht als Uebereinstimmung. */
function seitenRaster(doc, nr) {
  var bild = pdfRaster(doc,nr,320), B = java.awt.image.BufferedImage;
  var klein = new B(32,32,B.TYPE_BYTE_GRAY), g = klein.createGraphics();
  try {
    g.setRenderingHint(java.awt.RenderingHints.KEY_INTERPOLATION,java.awt.RenderingHints.VALUE_INTERPOLATION_BILINEAR);
    var skaliert = bild.getScaledInstance(32,32,java.awt.Image.SCALE_AREA_AVERAGING);
    g.drawImage(skaliert, 0, 0, null);
    var a = [], sum = 0, raster = klein.getRaster();
    for (var y=0;y<32;y++) for (var x=0;x<32;x++) {
      var grau = Math.max(0,255-raster.getSample(x,y,0)-2);
      sum += grau; a.push(grau);
    }
    return { grau: a, summe: sum, fastLeer: sum < 600 };
  } finally { g.dispose(); klein.flush(); bild.flush(); }
}
function rasterTreffer(a,b) {
  if (a.fastLeer || b.fastLeer) return false;
  for (var d=0;d<4;d++) {
    var diff=0;
    for (var i=0;i<1024;i++) {
      var x=i%32,y=Math.floor(i/32), pos=d===0 ? i : d===1 ? 32*x+31-y : d===2 ? 1023-i : 32*(31-x)+y;
      diff += Math.abs(a.grau[i]/a.summe-b.grau[pos]/b.summe);
    }
    if (diff < 0.26) return true;
  }
  return false;
}
function randVergleich(links, rechts, n) {
  for (var k=Math.min(links.length,rechts.length);k>=2;k--) {
    var ok=true, verschieden=false;
    for (var i=0;i<k;i++) {
      if (!rasterTreffer(links[links.length-k+i],rechts[i])) { ok=false; break; }
      if (i && !rasterTreffer(rechts[0],rechts[i])) verschieden=true;
    }
    if (ok && verschieden) return { links: [n-k+1,n], rechts: [1,k] };
  }
  return null;
}
tool("elo_pdf_overlap", "Lesender Verdacht auf ueberlappende Seitenfolgen: Ende eines PDF gegen Anfang eines zweiten. Je 8 Randseiten, Vierteldrehungen, kein OCR oder Export.",
  { links: P_OBJ, rechts: P_OBJ }, ["links","rechts"], function (a) {
    if (pruefId(a.links) === pruefId(a.rechts)) fail("Zwei unterschiedliche IDs angeben.");
    function rand(objekt, ende) {
      return mitPdf({ objekt: objekt }, function (doc, info) {
        var bilder=[], start=ende ? Math.max(1,info.seiten-7) : 1;
        for (var i=start;i<=Math.min(info.seiten,start+7);i++) bilder.push(seitenRaster(doc,i));
        return { bilder: bilder, info: info };
      });
    }
    var l=rand(a.links,true), r=rand(a.rechts,false);
    return { links:l.info, rechts:r.info, verdacht:randVergleich(l.bilder,r.bilder,l.info.seiten),
      hinweis:"Mindestens zwei unterschiedliche, nicht fast leere Seiten. Vordrucke und Scanversatz koennen taeuschen. Sichtpruefung erforderlich." };
  });

function pruefMapName(key) {
  if (typeof key !== "string" || !/^[A-Za-z][A-Za-z0-9_]{1,63}$/.test(key) || mapGeheim(key)) fail("Ungueltiger Map-Schluessel.");
  return key;
}
function protokollTeile(map,prefix) {
  var n=0, len=0, text="";
  for (var key in map) if (hat(map,key) && key.indexOf(prefix)===0 && map[key] && /^[1-9]\d*$/.test(key.substring(prefix.length))) n++;
  if (!n || n>256) fail("Protokoll fehlt oder zu gross.");
  for (var i=1;i<=n;i++) {
    var s=map[prefix+i]; if (!s || (len+=s.length)>500000) fail("Protokoll unvollstaendig oder zu gross.");
    text+=s;
  }
  try { return JSON.parse(text); } catch (e) { fail("Protokoll ist kein gueltiges JSON."); }
}
function seitenZaehlen(plan,n) {
  var z={ fehlt:0, mehrfach:0, ausserhalb:0, winkelFehler:0, gedreht:0, leer:0, ausgegeben:0 }, belegt=[], ausgabe=[];
  if (!plan || !(plan.leer instanceof Array) || !(plan.dokumente instanceof Array) || plan.dokumente.length>300 || plan.leer.length>300) fail("Unerwarteter Seitenplan.");
  function add(seite,dok) {
    if (typeof seite!=="number" || Math.floor(seite)!==seite || seite<1 || seite>n) { z.ausserhalb++; return; }
    belegt[seite]=(belegt[seite]||0)+1;
    if (dok) { ausgabe[seite]=true; z.ausgegeben++; } else z.leer++;
  }
  plan.leer.forEach(function (nr) { add(nr,false); });
  plan.dokumente.forEach(function (g) {
    if (!(g.seiten instanceof Array) || !g.seiten.length || g.seiten.length>300) fail("Seitenliste fehlt oder zu gross.");
    g.seiten.forEach(function (p) {
      add(p.seite,true);
      if ([0,90,180,270].indexOf(p.drehung)<0) z.winkelFehler++;
      else if (p.drehung) z.gedreht++;
    });
  });
  for (var i=1;i<=n;i++) { if (!belegt[i]) z.fehlt++; if (belegt[i]>1) z.mehrfach++; }
  return { zaehler:z, ausgabe:ausgabe };
}
function planSignatur(gruppen) {
  return JSON.stringify(gruppen.map(function (g) {
    return [S(g.id),g.seiten.map(function (s) { return [s.seite,s.rang,s.drehung]; })];
  }));
}

tool("elo_pdf_audit", "Ein PDF gegen ein nummeriertes JSON-Stapelprotokoll in der Objekt-Map pruefen. Nur Zaehler, keine Inhalte. Optional beendeten Vorgang und bis 20 Ausgaben pruefen.",
  { objekt: P_OBJ, protokollPrefix:{type:"string"}, workflow:{type:"string"}, workflowPrefix:{type:"string"},
    quellFeld:{type:"string"}, zielOrdner:{type:"string"}, zahlungsFelder:{type:"array",items:{type:"string"},maxItems:10} },
  ["objekt","protokollPrefix"], function (a) {
    var id=pruefId(a.objekt), prefix=pruefMapName(a.protokollPrefix), zahl=a.zahlungsFelder || [];
    if (!(zahl instanceof Array) || zahl.length>10) fail("Maximal zehn Zahlungsfelder.");
    zahl.forEach(pruefMapName);
    if (a.zielOrdner) pruefId(a.zielOrdner);
    if (a.quellFeld) pruefMapName(a.quellFeld);
    if (a.workflow || a.workflowPrefix) { pruefId(a.workflow); pruefMapName(a.workflowPrefix); }
    return mitPdf({objekt:id}, function(doc,info,bytes) {
      if (info.seiten>300) fail("Maximal 300 Seiten.");
      var m=mapLesen(IXC.MapDomainC.DOMAIN_SORD,id), p=protokollTeile(m,prefix), plan=seitenZaehlen(p,info.seiten);
      var hash=S(java.util.Base64.getEncoder().encodeToString(java.security.MessageDigest.getInstance("SHA-256").digest(bytes)));
      var out={ seiten:info.seiten, versionPasst:S(p.version)===info.versionId, hashPasst:p.hash===hash, seitenzahlPasst:p.seiten===info.seiten,
        zuordnung:plan.zaehler, dokumente:p.dokumente.length, rasterGeprueft:0, fastLeerAusgegeben:0 };
      if (!out.versionPasst || !out.hashPasst || !out.seitenzahlPasst) { out.abgebrochen=true; return out; }
      for (var i=1;i<=info.seiten && out.rasterGeprueft<40;i++) if (plan.ausgabe[i]) {
        if (seitenRaster(doc,i).fastLeer) out.fastLeerAusgegeben++;
        out.rasterGeprueft++;
      }
      out.rasterBegrenzt=out.rasterGeprueft<plan.zaehler.ausgegeben;
      if (a.workflow) {
        var wf=ELO.ix().checkoutWorkFlow(a.workflow,IXC.WFTypeC.FINISHED,IXC.WFDiagramC.mbLean,IXC.LockC.NO);
        if (S(wf.getObjId())!==id || S(wf.getId())!==a.workflow) fail("Beendeter Vorgang passt nicht zum Original.");
        var stand=protokollTeile(mapLesen(IXC.MapDomainC.DOMAIN_WORKFLOW_FINISHED,a.workflow),a.workflowPrefix);
        out.vorgangPasst=!!(stand && stand.plan && S(stand.id)===id && stand.phase==="fertig" && S(stand.version)===info.versionId &&
          stand.hash===hash && JSON.stringify(stand.plan.leer)===JSON.stringify(p.leer) && planSignatur(stand.plan.gruppen)===planSignatur(p.dokumente));
      }
      var k={ geprueft:0, unlesbar:0, doppelteIds:0, geloescht:0, offen:0, offenePersonenknoten:0, pruefungBegrenzt:false }, gesehen={};
      if (a.quellFeld) k.falscheQuelle=0;
      if (a.zielOrdner) k.andererOrdner=0;
      if (zahl.length) k.gesetzteZahlungsfelder=0;
      for (var j=0;j<p.dokumente.length;j++) {
        var kind=pruefId(S(p.dokumente[j].id));
        if (kind===id || gesehen[kind]) { k.doppelteIds++; continue; }
        gesehen[kind]=true;
        if (j>=20) { k.pruefungBegrenzt=true; continue; }
        if (j) warte(200);
        try {
          var s=sordOf(kind);
          if (s.isDeleted()) { k.geloescht++; continue; }
          if (isFolder(s) || S(s.getId())!==kind) { k.unlesbar++; continue; }
          if (a.zielOrdner && S(s.getParentId())!==a.zielOrdner) k.andererOrdner++;
          if (a.quellFeld || zahl.length) {
            var felder=mapLesen(IXC.MapDomainC.DOMAIN_SORD,kind);
            if (a.quellFeld && felder[a.quellFeld]!==id) k.falscheQuelle++;
            zahl.forEach(function(f) { if (hat(felder,f) && trim(felder[f])) k.gesetzteZahlungsfelder++; });
          }
          var lauf=HANDLERS.elo_workflows_of_object.fn({objekt:kind});
          if (lauf.unvollstaendig || lauf.workflows.length>LIMIT.aktiveKnoten) k.pruefungBegrenzt=true;
          lauf.workflows.forEach(function (w) {
            (w.aktiveKnoten||[]).forEach(function (node) { k.offen++; if (node.personenKnoten) k.offenePersonenknoten++; });
          });
          k.geprueft++;
        } catch(e) { k.unlesbar++; }
      }
      out.ausgaben=k;
      out.versionStabil=S(dokumentVersion({objekt:id}).doc.getId())===info.versionId;
      return out;
    });
  });
