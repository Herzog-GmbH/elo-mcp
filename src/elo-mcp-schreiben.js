/*
 * elo-mcp-schreiben.js - Stufe 2 des ELO-MCP-Servers: arbeiten (ablegen, Version,
 * Indexfelder, Workflow starten, Gruppenaufgabe annehmen, Aufgabe weiterleiten). Wird nach elo-mcp.js geladen.
 *
 * Jedes Werkzeug arbeitet zweistufig:
 *   1. Aufruf ohne token  -> Pruefung + Vorschau + token (5 Minuten gueltig, einmal benutzbar)
 *   2. Aufruf mit token   -> dieselben Argumente, Zustand wird neu gelesen und mit der
 *                            Vorschau verglichen (Fingerabdruck); nur bei Gleichheit wird ausgefuehrt.
 * Nichts loescht, keine Rechte- oder Maskenaenderung (Verweise, Verschieben, Loeschen: elo-mcp-ablage.js).
 *
 * Nur mit ELO_MCP_SCHREIBEN=1 (Schalter -Schreiben in elo-mcp.ps1); sonst stehen die
 * Werkzeuge nicht in der Liste. Die bauenden Werkzeuge (Stufe 3) nutzen denselben Ablauf.
 * Jede Ausfuehrung wird lokal protokolliert: %LOCALAPPDATA%\elo-mcp\protokoll-JJJJ-MM.jsonl
 */

// Hausregel mancher Archive: Datum in Textfeldern als JJJJMMTT (Schalter -TextDatumJJJJMMTT).
var TEXTDATUM_JJJJMMTT = envFlag("ELO_MCP_TEXTDATUM", "JJJJMMTT");
var TOKEN_MS = 5 * 60 * 1000;
var LIMIT_UPLOAD = 50 * 1024 * 1024;
var PENDING = {};

/* ---------- Protokoll ---------- */

function protokoll(eintrag) {
  try {
    var dir = new java.io.File(S(java.lang.System.getenv("LOCALAPPDATA")) || S(java.lang.System.getProperty("java.io.tmpdir")), "elo-mcp");
    dir.mkdirs();
    var monat = S(new java.text.SimpleDateFormat("yyyy-MM").format(new java.util.Date()));
    eintrag.zeit = S(new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss").format(new java.util.Date()));
    try { eintrag.konto = S(ELO.connect().getLoginResult().getUser().getName()); } catch (e) {}
    eintrag.server = S(java.lang.System.getenv("ELO_IX_URL"));
    if (ARCHIV_NAME) eintrag.archiv = ARCHIV_NAME;
    var w = new java.io.OutputStreamWriter(new java.io.FileOutputStream(new java.io.File(dir, "protokoll-" + monat + ".jsonl"), true), "UTF-8");
    try { w.write(JSON.stringify(eintrag) + "\n"); } finally { w.close(); }
  } catch (e) { log("Protokoll nicht geschrieben: " + e); }
}

/* ---------- Zwei-Schritt-Ablauf ---------- */

function argsKey(a) {
  var keys = [], o = {};
  for (var k in a) if (k !== "token") keys.push(k);
  keys.sort();
  for (var i = 0; i < keys.length; i++) o[keys[i]] = a[keys[i]];
  return JSON.stringify(o);
}

function zweiSchritte(name, a, pruefen, ausfuehren) {
  var st = HANDLERS[name] ? HANDLERS[name].stufe : 2;
  if (!stufeFrei(st)) fail("Werkzeug " + name + freischaltHinweis(st));
  var plan, key = argsKey(a);
  if (!a.token) {
    plan = pruefen(a);
    var tok = S(java.util.UUID.randomUUID()).substring(0, 13);
    for (var t in PENDING) if (PENDING[t].ablauf < java.lang.System.currentTimeMillis()) delete PENDING[t];
    PENDING[tok] = { name: name, key: key, fp: plan.fp, ablauf: java.lang.System.currentTimeMillis() + TOKEN_MS };
    return { modus: "Vorschau - noch nichts geaendert", archiv: ARCHIV_NAME || undefined, vorschau: plan.vorschau, warnungen: plan.warnungen || [], token: tok,
             naechsterSchritt: "Vorschau dem Anwender zeigen. Nach Zustimmung dasselbe Werkzeug mit denselben Argumenten und token=\"" + tok + "\" aufrufen. Gueltig 5 Minuten, einmal." };
  }
  var p = PENDING[S(a.token)];
  delete PENDING[S(a.token)];
  if (!p) fail("token unbekannt oder schon benutzt. Bitte neue Vorschau holen (Aufruf ohne token).");
  if (p.ablauf < java.lang.System.currentTimeMillis()) fail("token abgelaufen. Bitte neue Vorschau holen.");
  if (p.name !== name || p.key !== key) fail("Argumente weichen von der Vorschau ab. Bitte neue Vorschau holen.");
  plan = pruefen(a);
  if (p.ablauf < java.lang.System.currentTimeMillis()) fail("token abgelaufen. Bitte neue Vorschau holen.");
  if (p.fp !== plan.fp) fail("Das Objekt hat sich seit der Vorschau geaendert. Bitte neue Vorschau holen.");
  var res;
  if (name === "elo_script_patch" || name === "elo_script_update" || name === "elo_create_folders" || name === "elo_export_originals") {
    try { res = ausfuehren(plan); }
    catch (e) { protokoll({ werkzeug:name, status:"abgebrochen oder unklar" }); throw e; }
    protokoll({ werkzeug:name, objekt:res.id || plan.eltern, version:res.neueVersionId, ordner:res.angelegt,
      vollstaendig:res.vollstaendig, anzahl:res.anzahl, neuGeladen:res.ladestand && res.ladestand.neuGeladen });
    return { modus:"ausgefuehrt", archiv:ARCHIV_NAME || undefined, ergebnis:res };
  }
  try { res = ausfuehren(plan); }
  catch (e) { protokoll({ werkzeug: name, argumente: JSON.parse(key), fehler: errText(e) }); throw e; }
  protokoll({ werkzeug: name, argumente: JSON.parse(key), ergebnis: plan.fuersProtokoll ? plan.fuersProtokoll(res) : res });
  return { modus: "ausgefuehrt", archiv: ARCHIV_NAME || undefined, ergebnis: res };
}

/* ---------- Masken und Felder ---------- */

var maskObjCache = {};
function maskOf(maskId) {
  var k = S(maskId);
  if (!maskObjCache[k]) {
    try { maskObjCache[k] = ELO.ix().checkoutDocMask(k, IXC.DocMaskC.mbAll, IXC.LockC.NO); }
    catch (e) { fail("Maske nicht gefunden: " + k); }
  }
  return maskObjCache[k];
}

function keywordTexts(group) {
  var arr = java.lang.reflect.Array.newInstance(java.lang.Class.forName("java.lang.String"), 1), out = [];
  arr[0] = S(group);
  try {
    var kws = ELO.ix().checkoutKeywords(arr, IXC.KeywordC.mbEdit, 2000, IXC.LockC.NO);
    (function walk(list) { for (var i = 0; list && i < list.length; i++) { var tx = S(list[i].getText()); if (tx && !/^Stichw\u00f6rter f\u00fcr Feldgruppe/.test(tx)) out.push(tx); walk(list[i].getChildren()); } })(kws);
  } catch (e) { return null; }
  return out;
}

var T = IXC.DocMaskLineC;

/* Datumseingabe -> JJJJMMTT; null, wenn kein Datum. Prueft auch, ob es den Tag gibt (31.02. nicht). */
function datum8(v) {
  var m, y, mo, d;
  if ((m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(v))) { d = m[1]; mo = m[2]; y = m[3]; }
  else if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v))) { y = m[1]; mo = m[2]; d = m[3]; }
  else if ((m = /^(\d{4})(\d{2})(\d{2})(\d{6})?$/.exec(v))) { y = m[1]; mo = m[2]; d = m[3]; }
  else return null;
  var dt = new Date(parseInt(y, 10), parseInt(mo, 10) - 1, parseInt(d, 10));
  if (dt.getFullYear() !== parseInt(y, 10) || dt.getMonth() !== parseInt(mo, 10) - 1 || dt.getDate() !== parseInt(d, 10)) return null;
  return y + ("0" + mo).slice(-2) + ("0" + d).slice(-2);
}

function normValue(line, v, warn) {
  v = trim(v);
  if (v === "") return "";
  var t = line.getType(), key = S(line.getKey());
  if (t === T.TYPE_ISO_DATE || t === T.TYPE_DATE) {
    var d = datum8(v);
    if (d === null) fail("Feld " + key + ": gueltiges Datum erwartet (TT.MM.JJJJ, JJJJ-MM-TT oder JJJJMMTT), bekommen '" + v + "'.");
    return d + "000000";
  }
  if (TEXTDATUM_JJJJMMTT && t === T.TYPE_TEXT && /DAT(UM)?$/.test(key)) {
    // Textfeld mit Datum nach Hausregel JJJJMMTT (Feldname endet auf DAT/DATUM); ELO selbst prueft hier nichts.
    var d2 = datum8(v);
    if (d2 !== null) v = d2;
    else warn.push("Feld " + key + " ist ein Textfeld, das ueblicherweise ein Datum JJJJMMTT enthaelt - '" + v + "' ist kein gueltiges Datum.");
  }
  if (t === T.TYPE_INTEGER || t === T.TYPE_LONG) { if (!/^-?\d+$/.test(v)) fail("Feld " + key + ": ganze Zahl erwartet, bekommen '" + v + "'."); }
  if (t === T.TYPE_NUMBER || t === T.TYPE_FLOAT || t === T.TYPE_DOUBLE || (t >= T.TYPE_NUMBER_F0 && t <= T.TYPE_NUMBER_F6)) {
    if (!/^-?[\d.]*\d(,\d+)?$|^-?\d+(\.\d+)?$/.test(v)) fail("Feld " + key + ": Zahl erwartet, bekommen '" + v + "'.");
  }
  if (line.getMax() > 0 && v.length > line.getMax()) fail("Feld " + key + ": hoechstens " + line.getMax() + " Zeichen, bekommen " + v.length + ".");
  if (line.isOnlyBuzzwords()) {
    var kw = keywordTexts(line.getKey());
    if (kw && kw.length && kw.indexOf(v) < 0) fail("Feld " + key + ": nur Werte aus der Stichwortliste erlaubt. Erlaubt: " + kw.slice(0, 40).join(" | ") + (kw.length > 40 ? " ..." : ""));
  }
  return v;
}

/* Prueft felder gegen die Maske; liefert [{line, key, label, wert}] */
function pruefeFelder(maskId, felder, warn) {
  warn = warn || [];
  var res = [], lines = maskOf(maskId).getLines(), byKey = {};
  for (var i = 0; i < lines.length; i++) byKey[S(lines[i].getKey())] = lines[i];
  for (var k in (felder || {})) {
    var line = byKey[S(k)];
    if (!line) {
      var bekannte = []; for (var b in byKey) bekannte.push(b);
      fail("Feld " + k + " gibt es in Maske " + S(maskOf(maskId).getName()) + " nicht. Felder: " + bekannte.join(", "));
    }
    res.push({ line: line, key: S(k), label: S(line.getName()), wert: normValue(line, felder[k], warn) });
  }
  return res;
}

function pflichtFehlt(maskId, gesetzt) {
  var lines = maskOf(maskId).getLines(), fehlt = [];
  for (var i = 0; i < lines.length; i++) {
    var req = false; try { req = !!lines[i].isRequired(); } catch (e) {}
    if (req && !gesetzt[S(lines[i].getKey())]) fehlt.push(S(lines[i].getName()) + " (" + S(lines[i].getKey()) + ")");
  }
  return fehlt;
}

function setzeFelder(sord, felder) {
  var keys = sord.getObjKeys(), liste = new java.util.ArrayList();
  for (var i = 0; keys && i < keys.length; i++) liste.add(keys[i]);
  for (var j = 0; j < felder.length; j++) {
    var f = felder[j], ok = null;
    for (var i = 0; i < liste.size(); i++) if (S(liste.get(i).getName()) === f.key) ok = liste.get(i);
    if (ok === null) { ok = new IXC.ObjKey(); ok.setName(f.key); ok.setId(f.line.getId()); liste.add(ok); }
    var data = java.lang.reflect.Array.newInstance(java.lang.Class.forName("java.lang.String"), f.wert === "" ? 0 : 1);
    if (f.wert !== "") data[0] = f.wert;
    ok.setData(data);
  }
  var arr = java.lang.reflect.Array.newInstance(java.lang.Class.forName("de.elo.ix.client.ObjKey"), liste.size());
  for (var i = 0; i < liste.size(); i++) arr[i] = liste.get(i);
  sord.setObjKeys(arr);
}

function felderVorschau(felder, alt) {
  var out = [];
  for (var i = 0; i < felder.length; i++) {
    var o = { feld: felder[i].key, bezeichnung: felder[i].label, neu: felder[i].wert === "" ? "(leer)" : felder[i].wert };
    if (alt) o.bisher = alt[felder[i].key] !== undefined ? alt[felder[i].key] : "(leer)";
    out.push(o);
  }
  return out;
}

function fingerprintSord(s) {
  var f = indexFields(s), parts = [S(s.getId()), S(s.getName()), S(s.getMaskName()), S(s.getLockId()), S(s.getParentId())];
  for (var i = 0; i < f.length; i++) parts.push(f[i].feld + "=" + JSON.stringify(f[i].wert));
  return parts.join("|");
}

function namensgleiche(parentId, name) {
  var fi = new IXC.FindInfo(), fb = new IXC.FindByIndex(), fc = new IXC.FindChildren();
  fb.setName(name); fi.setFindByIndex(fb); fc.setParentId(S(parentId)); fc.setEndLevel(1); fi.setFindChildren(fc);
  var r = findSords(fi, 5, IXC.SordC.mbLean), out = [];
  for (var i = 0; i < r.sords.length; i++) if (S(r.sords[i].getName()) === name) out.push(S(r.sords[i].getId()));
  return out;
}

function lokaleDatei(pfad) {
  var f = new java.io.File(S(pfad));
  if (!f.isFile()) fail("Lokale Datei nicht gefunden: " + S(pfad));
  if (f.length() > LIMIT_UPLOAD) fail("Datei groesser als " + (LIMIT_UPLOAD / 1048576) + " MB.");
  var n = S(f.getName()), p = n.lastIndexOf(".");
  return { file: f, name: p > 0 ? n.substring(0, p) : n, ext: p > 0 ? n.substring(p + 1).toLowerCase() : "", bytes: Number(f.length()),
           md5: S(java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("MD5").digest(java.nio.file.Files.readAllBytes(f.toPath())))).toUpperCase() };
}

function unlockSord(id) { try { var s = new IXC.Sord(); s.setId(parseInt(S(id), 10)); ELO.ix().checkinSord(s, IXC.SordC.mbOnlyUnlock, IXC.LockC.YES); } catch (e) { log("Entsperren " + id + " fehlgeschlagen: " + e); } }

function ordnerPruefen(id) {
  var o = sordOf(id);
  if (!isFolder(o)) fail("Kein Ordner: " + S(o.getName()) + " [" + S(o.getId()) + "]");
  return o;
}

var P_TOKEN = { type: "string", description: "Leer lassen fuer die Vorschau. Zum Ausfuehren das token aus der Vorschau." };
var P_FELDER = { type: "object", additionalProperties: { type: "string" }, description: "Feldgruppe -> Wert, z. B. {\"DOKUMENTART\": \"Vertrag\"}. Datum als TT.MM.JJJJ. Leerer Text leert das Feld." };

/* ---------- Werkzeuge ---------- */

tool("elo_create_folder", "Legt einen Ordner an (zweistufig: Vorschau, dann mit token ausfuehren). Maske muss eine Ordnermaske sein.",
  { eltern: { type: "string", description: "Elternordner (ID, GUID oder Pfad)" }, name: { type: "string" },
    maske: { type: "string", description: "Ordnermaske (Name oder ID), Standard: Maske des Elternordners, falls das eine Ordnermaske ist" },
    felder: P_FELDER, token: P_TOKEN },
  ["eltern", "name"], function (a) {
    return zweiSchritte("elo_create_folder", a, function () {
      var eltern = ordnerPruefen(a.eltern), name = trim(a.name), warn = [];
      if (!name) fail("name ist leer.");
      var maske = trim(a.maske) || (maskOf(eltern.getMask()).getDetails().isFolderMask() ? S(eltern.getMaskName()) : "");
      if (!maske) fail("Die Maske des Elternordners (" + S(eltern.getMaskName()) + ") ist keine Ordnermaske - bitte maske angeben.");
      if (!maskOf(maske).getDetails().isFolderMask()) fail("Maske " + maske + " ist keine Ordnermaske.");
      var felder = pruefeFelder(maske, a.felder, warn), gesetzt = {};
      for (var i = 0; i < felder.length; i++) if (felder[i].wert !== "") gesetzt[felder[i].key] = true;
      var gleich = namensgleiche(eltern.getId(), name);
      if (gleich.length) warn.push("Im Elternordner gibt es schon '" + name + "' (" + gleich.join(", ") + ").");
      var pf = pflichtFehlt(maske, gesetzt); if (pf.length) warn.push("Pflichtfelder leer: " + pf.join(", "));
      return { vorschau: { aktion: "Ordner anlegen", in: pathOf(eltern) + "/" + S(eltern.getName()) + " [" + S(eltern.getId()) + "]", name: name, maske: S(maskOf(maske).getName()), felder: felderVorschau(felder) },
               warnungen: warn, fp: S(eltern.getId()) + "|" + gleich.join(","), eltern: eltern, name: name, maske: maske, felder: felder };
    }, function (p) {
      var s = ELO.ix().createSord(S(p.eltern.getId()), S(p.maske), IXC.EditInfoC.mbSord).getSord();
      s.setName(p.name); setzeFelder(s, p.felder);
      var id = S(ELO.ix().checkinSord(s, IXC.SordC.mbAll, IXC.LockC.NO));
      return { id: id, name: p.name, link: link(sordOf(id)) };
    });
  }, 2);

/* Auch von elo_test_run benutzt: Plan pruefen und Dokument anlegen. */
function dokumentPlan(a) {
  var ordner = ordnerPruefen(a.ordner), d = lokaleDatei(a.datei), name = trim(a.name) || d.name, warn = [];
  var maske = trim(a.maske) || "0";
  if (!maskOf(maske).getDetails().isDocumentMask()) fail("Maske " + maske + " ist keine Dokumentmaske (ELO wuerde das erst bei der naechsten Version ablehnen).");
  var kommentar = trim(a.kommentar) || "abgelegt ueber ELO-MCP";
  if (kommentar.length > 64) fail("Versionskommentar hoechstens 64 Zeichen.");
  var felder = pruefeFelder(maske, a.felder, warn), gesetzt = {};
  for (var i = 0; i < felder.length; i++) if (felder[i].wert !== "") gesetzt[felder[i].key] = true;
  var gleich = namensgleiche(ordner.getId(), name);
  if (gleich.length) warn.push("Im Ordner gibt es schon '" + name + "' (" + gleich.join(", ") + "). Fuer eine neue Version elo_new_version nehmen.");
  var pf = pflichtFehlt(maske, gesetzt); if (pf.length) warn.push("Pflichtfelder leer: " + pf.join(", "));
  if (!d.ext) warn.push("Datei ohne Endung.");
  return { vorschau: { aktion: "Dokument ablegen", in: pathOf(ordner) + "/" + S(ordner.getName()) + " [" + S(ordner.getId()) + "]", name: name,
                       maske: S(maskOf(maske).getName()), datei: S(d.file.getAbsolutePath()), bytes: d.bytes, endung: d.ext, kommentar: kommentar, felder: felderVorschau(felder) },
           warnungen: warn, fp: S(ordner.getId()) + "|" + gleich.join(",") + "|" + d.md5, ordner: ordner, datei: d, name: name, maske: maske, felder: felder, kommentar: kommentar };
}

function dokumentAnlegen(p) {
  var ed = ELO.ix().createDoc(S(p.ordner.getId()), S(p.maske), null, IXC.EditInfoC.mbSordDoc), s = ed.getSord();
  s.setName(p.name); setzeFelder(s, p.felder);
  var dv = new IXC.DocVersion(); dv.setExt(p.datei.ext); dv.setComment(p.kommentar);
  var arr = java.lang.reflect.Array.newInstance(java.lang.Class.forName("de.elo.ix.client.DocVersion"), 1); arr[0] = dv;
  var doc = ed.getDocument(); doc.setDocs(arr);
  doc = ELO.ix().checkinDocBegin(doc);
  doc.getDocs()[0].setUploadResult(ELO.connect().upload(doc.getDocs()[0].getUrl(), p.datei.file));
  doc = ELO.ix().checkinDocEnd(s, IXC.SordC.mbAll, doc, IXC.LockC.NO);
  var id = S(doc.getObjId());
  return { id: id, name: p.name, versionId: S(doc.getDocs()[0].getId()), link: link(sordOf(id)) };
}

tool("elo_create_document", "Legt eine lokale Datei als neues Dokument in einem Ordner ab (zweistufig). Maske muss eine Dokumentmaske sein.",
  { ordner: { type: "string", description: "Zielordner (ID, GUID oder Pfad)" },
    datei: { type: "string", description: "Vollstaendiger lokaler Dateipfad, z. B. C:\\Users\\...\\Rechnung.pdf" },
    name: { type: "string", description: "Kurzbezeichnung, Standard: Dateiname ohne Endung" },
    maske: { type: "string", description: "Dokumentmaske (Name oder ID), Standard 0 (Freie Eingabe)" },
    felder: P_FELDER, kommentar: { type: "string", description: "Versionskommentar (max. 64 Zeichen)" }, token: P_TOKEN },
  ["ordner", "datei"], function (a) {
    return zweiSchritte("elo_create_document", a, function () { return dokumentPlan(a); }, dokumentAnlegen);
  }, 2);

tool("elo_new_version", "Legt eine lokale Datei als neue Version auf ein vorhandenes Dokument (zweistufig). Die alte Version bleibt erhalten.",
  { objekt: P_OBJ, datei: { type: "string", description: "Vollstaendiger lokaler Dateipfad" },
    kommentar: { type: "string", description: "Versionskommentar, Pflicht, max. 64 Zeichen" }, token: P_TOKEN },
  ["objekt", "datei", "kommentar"], function (a) {
    return zweiSchritte("elo_new_version", a, function () {
      var v = versionsOf(a.objekt), s = v.sord, d = lokaleDatei(a.datei), warn = [], akt = null;
      if (isFolder(s)) fail("Ordner haben keine Versionen.");
      var kommentar = trim(a.kommentar);
      if (!kommentar) fail("kommentar ist Pflicht."); if (kommentar.length > 64) fail("Versionskommentar hoechstens 64 Zeichen.");
      if (S(s.getLockName())) fail("Dokument ist gesperrt von " + S(s.getLockName()) + ".");
      for (var i = 0; i < v.docs.length; i++) if (v.docs[i].isWorkVersion()) akt = v.docs[i];
      if (akt && S(akt.getMd5()).toUpperCase() === d.md5) fail("Die Datei ist identisch mit der aktuellen Version.");
      if (akt && d.ext && S(akt.getExt()).toLowerCase() !== d.ext) warn.push("Endung aendert sich von ." + S(akt.getExt()) + " auf ." + d.ext + ".");
      return { vorschau: { aktion: "neue Version", dokument: S(s.getName()) + " [" + S(s.getId()) + "]", pfad: pathOf(s), bisherigeVersionen: v.docs.length,
                           aktuell: akt ? versionInfo(akt) : null, neueDatei: S(d.file.getAbsolutePath()), bytes: d.bytes, kommentar: kommentar },
               warnungen: warn, fp: fingerprintSord(s) + "|" + (akt ? S(akt.getId()) : "") + "|" + d.md5, sord: s, akt: akt, datei: d, kommentar: kommentar };
    }, function (p) {
      var id = S(p.sord.getId());
      var ed = ELO.ix().checkoutDoc(id, null, IXC.EditInfoC.mbAll, IXC.LockC.YES);
      try {
        var dv = new IXC.DocVersion(); dv.setExt(p.datei.ext || (p.akt ? S(p.akt.getExt()) : "")); dv.setComment(p.kommentar);
        if (p.akt) dv.setPathId(p.akt.getPathId());
        var arr = java.lang.reflect.Array.newInstance(java.lang.Class.forName("de.elo.ix.client.DocVersion"), 1); arr[0] = dv;
        var doc = ed.getDocument(); doc.setDocs(arr);
        doc = ELO.ix().checkinDocBegin(doc);
        doc.getDocs()[0].setUploadResult(ELO.connect().upload(doc.getDocs()[0].getUrl(), p.datei.file));
        doc = ELO.ix().checkinDocEnd(ed.getSord(), IXC.SordC.mbAll, doc, IXC.LockC.YES);
        return { id: id, name: S(p.sord.getName()), neueVersionId: S(doc.getDocs()[0].getId()) };
      } catch (e) { unlockSord(id); throw e; }
    });
  }, 2);

var LIMIT_ZUSATZTEXT = { zeichen: 30000, vorschau: 600 };
function textKurz(t, n) { t = S(t); return t.length > n ? t.substring(0, n) + " ... (" + t.length + " Zeichen)" : t; }

tool("elo_set_fields", "Setzt Indexfelder, die Kurzbezeichnung und/oder den Zusatztext (desc) eines Objekts (zweistufig). Prueft Feldnamen, Datum, Zahl, Laenge und Stichwortlisten gegen die Maske. " +
  "zusatztext ersetzt den ganzen Zusatztext (hoechstens " + LIMIT_ZUSATZTEXT.zeichen + " Zeichen), leeren nur mit zusatztextLeeren=true; der alte Zusatztext wird vorher als JSON gesichert.",
  { objekt: P_OBJ, felder: P_FELDER, name: { type: "string", description: "Neue Kurzbezeichnung (optional)" },
    zusatztext: { type: "string", description: "Neuer Zusatztext (ersetzt den bisherigen ganz). Zeilenumbrueche als \\n" },
    zusatztextLeeren: { type: "boolean", description: "true = Zusatztext leeren (statt zusatztext)" },
    token: P_TOKEN },
  ["objekt"], function (a) {
    return zweiSchritte("elo_set_fields", a, function () {
      var s = sordOf(a.objekt), warn = [];
      if (S(s.getLockName())) fail("Objekt ist gesperrt von " + S(s.getLockName()) + ".");
      var felder = pruefeFelder(s.getMask(), a.felder, warn), name = trim(a.name), altDesc = S(s.getDesc()), desc = null;
      if (a.zusatztextLeeren === true) {
        if (a.zusatztext !== undefined) fail("Entweder zusatztext oder zusatztextLeeren, nicht beides.");
        desc = "";
      } else if (a.zusatztext !== undefined && a.zusatztext !== null) {
        desc = S(a.zusatztext).replace(/\r\n/g, "\n");
        if (desc === "") fail("Leerer zusatztext: zum Leeren zusatztextLeeren=true angeben.");
        if (desc.length > LIMIT_ZUSATZTEXT.zeichen) fail("Zusatztext hoechstens " + LIMIT_ZUSATZTEXT.zeichen + " Zeichen (" + desc.length + ").");
      }
      if (desc !== null && desc === altDesc.replace(/\r\n/g, "\n")) desc = null;
      if (!felder.length && !name && desc === null) fail(a.zusatztext !== undefined || a.zusatztextLeeren ? "Keine Aenderung - der Zusatztext ist schon so." : "Weder felder, name noch zusatztext angegeben.");
      var alt = {}, f = indexFields(s);
      for (var i = 0; i < f.length; i++) alt[f[i].feld] = f[i].wert;
      var aenderung = [];
      for (var i = 0; i < felder.length; i++) if (S(alt[felder[i].key] || "") !== felder[i].wert) aenderung.push(felder[i]);
      if (!aenderung.length && (!name || name === S(s.getName())) && desc === null) fail("Keine Aenderung - alle Werte sind schon so.");
      var v = { aktion: "Indexfelder setzen", objekt: S(s.getName()) + " [" + S(s.getId()) + "]", maske: S(s.getMaskName()) };
      if (aenderung.length) v.felder = felderVorschau(aenderung, alt);
      if (name && name !== S(s.getName())) v.name = { bisher: S(s.getName()), neu: name };
      if (desc !== null) {
        v.zusatztext = { bisher: altDesc ? textKurz(altDesc, LIMIT_ZUSATZTEXT.vorschau) : "(leer)", neu: desc ? textKurz(desc, LIMIT_ZUSATZTEXT.vorschau) : "(leer)" };
        if (!desc) warn.push("Der Zusatztext wird geleert (" + altDesc.length + " Zeichen).");
        else if (altDesc) warn.push("Der bisherige Zusatztext (" + altDesc.length + " Zeichen) wird ganz ersetzt, nicht ergaenzt.");
      }
      return { vorschau: v, warnungen: warn, fp: fingerprintSord(s) + "|desc=" + altDesc, sord: s, felder: aenderung, name: name, desc: desc, altDesc: altDesc };
    }, function (p) {
      var id = S(p.sord.getId()), sicherung;
      if (p.desc !== null) sicherung = jsonSichern("zusatztext-" + id, { id: id, name: S(p.sord.getName()), zusatztextVorher: p.altDesc });
      var s = ELO.ix().checkoutSord(id, IXC.EditInfoC.mbSord, IXC.LockC.YES).getSord();
      try {
        if (p.name) s.setName(p.name);
        setzeFelder(s, p.felder);
        if (p.desc !== null) s.setDesc(p.desc);
        ELO.ix().checkinSord(s, IXC.SordC.mbAll, IXC.LockC.YES);
      } catch (e) { unlockSord(id); throw e; }
      var n = sordOf(id), r = { id: id, name: S(n.getName()), felder: indexFields(n) };
      if (p.desc !== null) {
        var ist = S(n.getDesc()).replace(/\r\n/g, "\n");
        r.zusatztext = { jetzt: ist ? textKurz(ist, LIMIT_ZUSATZTEXT.vorschau) : "(leer)", rueckgelesen: ist === p.desc ? "ok, wie geplant" : "ABWEICHUNG", sicherungVorher: sicherung };
      }
      return r;
    });
  }, 2);

function vorlageFinden(v) {
  v = trim(v);
  if (!v) fail("vorlage fehlt.");
  try { return ELO.ix().checkoutWorkFlow(v, IXC.WFTypeC.TEMPLATE, IXC.WFDiagramC.mbLean, IXC.LockC.NO); }
  catch (e) { fail("Workflow-Vorlage nicht gefunden: " + v + " (ID oder exakter Name, siehe elo_workflow_templates)"); }
}

tool("elo_start_workflow", "Startet einen Workflow aus einer Vorlage auf einem Objekt (zweistufig).",
  { objekt: P_OBJ, vorlage: { type: "string", description: "Vorlagen-ID oder exakter Vorlagenname" },
    titel: { type: "string", description: "Name des Workflows, Standard: Kurzbezeichnung des Objekts" }, token: P_TOKEN },
  ["objekt", "vorlage"], function (a) {
    return zweiSchritte("elo_start_workflow", a, function () {
      var s = sordOf(a.objekt), tpl = vorlageFinden(a.vorlage), warn = [], titel = trim(a.titel) || S(s.getName());
      var fwi = new IXC.FindWorkflowInfo(); fwi.setType(IXC.WFTypeC.ACTIVE); fwi.setObjId(S(s.getId()));
      var fr = ELO.ix().findFirstWorkflows(fwi, LIMIT.workflows, IXC.WFDiagramC.mbLean), gleich = [];
      try { var w = fr.getWorkflows(); for (var i = 0; i < w.length; i++) if (S(w[i].getTemplateId()) === S(tpl.getId())) gleich.push(S(w[i].getId())); }
      finally { try { ELO.ix().findClose(fr.getSearchId()); } catch (e) {} }
      if (gleich.length) warn.push("Auf dem Objekt laeuft diese Vorlage schon: Workflow " + gleich.join(", ") + ".");
      return { vorschau: { aktion: "Workflow starten", vorlage: S(tpl.getName()) + " [" + S(tpl.getId()) + "]", objekt: S(s.getName()) + " [" + S(s.getId()) + "]", pfad: pathOf(s), titel: titel },
               warnungen: warn, fp: S(s.getId()) + "|" + S(tpl.getId()) + "|" + gleich.join(","), sord: s, tpl: tpl, titel: titel };
    }, function (p) {
      var flowId = S(ELO.ix().startWorkFlow(S(p.tpl.getId()), p.titel, S(p.sord.getId())));
      var d = workflowDetail(flowId, "aktiv", true), akt = [];
      for (var k = 0; k < d.knoten.length; k++) if (d.knoten[k].aktiv) akt.push({ knotenId: d.knoten[k].id, knoten: d.knoten[k].name, bearbeiter: d.knoten[k].bearbeiter || "" });
      return { workflowId: flowId, titel: p.titel, aktiveKnoten: akt };
    });
  }, 2);

function meineIds() {
  var u = ELO.connect().getLoginResult().getUser(), ids = {}, g = allGroups(u);
  ids[S(u.getId())] = true;
  for (var i = 0; i < g.length; i++) ids[S(g[i].info.getId())] = true;
  return ids;
}

/* ---------- Gruppenaufgaben annehmen ---------- */

/* Ein aktiver Knoten eines laufenden Vorgangs: { wf, node, byId }. */
function aktiverKnoten(flowId, nodeId) {
  if (!/^\d+$/.test(flowId)) fail("workflowId: Zahl erwartet.");
  if (!/^\d+$/.test(nodeId)) fail("knotenId: Zahl erwartet.");
  var wf = ELO.ix().checkoutWorkFlow(flowId, IXC.WFTypeC.ACTIVE, IXC.WFDiagramC.mbAll, IXC.LockC.NO);
  var nodes = wf.getNodes(), node = null, byId = {};
  for (var i = 0; i < nodes.length; i++) { if (nodes[i].getType() === 0) continue; byId[S(nodes[i].getId())] = nodes[i]; if (S(nodes[i].getId()) === nodeId) node = nodes[i]; }
  if (!node) fail("Knoten " + nodeId + " gibt es in Workflow " + flowId + " nicht.");
  if (!S(node.getEnterDateIso()) || S(node.getExitDateIso())) fail("Knoten " + S(node.getName()) + " ist nicht aktiv.");
  return { wf: wf, node: node, byId: byId };
}

/* Wem der Knoten gehoert, aus Sicht des angemeldeten Kontos: "ich" (persoenlich oder angenommen),
   "gruppe" (eine Gruppe, in der ich bin, noch nicht angenommen), "fremd". */
function knotenBesitz(node, ids) {
  var uid = S(node.getUserId());
  if (uid === S(ELO.connect().getLoginResult().getUser().getId())) return "ich";
  return (ids || meineIds())[uid] ? "gruppe" : "fremd";
}
/* Die Gruppe, an die eine angenommene Aufgabe zurueckgeht: an (ID oder Name) oder der Bearbeiter aus der Vorlage
   (designDepartment; ELO setzt beim Annehmen nur userId und inUseDate um, department2 bleibt -1). -1, wenn keine Gruppe
   von mir. */
function knotenGruppe(node, ids, an) {
  var g = -1;
  if (trim(an)) {
    var u;
    try { u = ELO.ix().checkoutUser(trim(an), IXC.CheckoutUsersC.BY_IDS_RAW, IXC.LockC.NO); } catch (e) { fail("an: Gruppe '" + trim(an) + "' nicht gefunden."); }
    if (u.getType() !== IXC.UserInfoC.TYPE_GROUP) fail("an: '" + S(u.getName()) + "' ist keine Gruppe.");
    g = Number(u.getId());
    if (!ids[S(g)]) fail("an: Du bist nicht in der Gruppe '" + S(u.getName()) + "'.");
    return g;
  }
  try { g = Number(node.getDesignDepartment()); } catch (e) {}
  return (g >= 0 && S(g) !== S(ELO.connect().getLoginResult().getUser().getId()) && ids[S(g)]) ? g : -1;
}

function annehmenPlan(a) {
  var flowId = trim(a.workflowId), nodeId = trim(a.knotenId), k = aktiverKnoten(flowId, nodeId), n = k.node, warn = [], ids = meineIds();
  var zurueck = a.zurueckgeben === true, besitz = knotenBesitz(n, ids), bei = S(n.getUserName()), danach, gruppe = -1;
  if (n.getType() !== IXC.WFNodeC.TYPE_PERSONNODE) fail("Knoten '" + S(n.getName()) + "' ist kein Personenknoten.");
  if (trim(a.an) && !zurueck) fail("an gilt nur zusammen mit zurueckgeben=true.");
  if (!zurueck) {
    if (besitz === "ich") fail(knotenGruppe(n, ids) >= 0 ? "Die Aufgabe liegt schon bei dir (angenommen). Zurueckgeben: zurueckgeben=true." : "Die Aufgabe ist dir persoenlich zugeordnet; Annehmen ist nicht noetig.");
    if (besitz === "fremd") fail("Der Knoten ist " + bei + " zugeordnet, keiner Gruppe, in der du bist" + (S(n.getInUseDateIso()) ? " (vermutlich hat ihn jemand angenommen)." : "."));
    danach = S(ELO.connect().getLoginResult().getUser().getName());
    warn.push("Danach sehen die anderen Mitglieder von " + bei + " die Aufgabe nicht mehr. Zurueckgeben: dasselbe Werkzeug mit zurueckgeben=true.");
  } else {
    if (besitz !== "ich") fail("Zurueckgeben geht nur bei einer Aufgabe, die bei dir liegt. Der Knoten ist " + bei + " zugeordnet.");
    gruppe = knotenGruppe(n, ids, a.an);
    if (gruppe < 0) fail("In der Vorlage steht am Knoten keine Gruppe, in der du bist. Die Gruppe mit an angeben (ID oder Name).");
    danach = benutzerName(gruppe) || ("Gruppe " + gruppe);
  }
  if (S(n.getFormSpec())) warn.push("Der Knoten hat das Formular '" + S(n.getFormSpec()) + "'; Annehmen leitet nicht weiter und aendert keine Werte.");
  return { flowId: parseInt(flowId, 10), nodeId: parseInt(nodeId, 10), zurueck: zurueck, gruppe: gruppe, warnungen: warn,
           fp: flowId + "|" + nodeId + "|" + S(n.getUserId()) + "|" + gruppe + "|" + S(n.getInUseDateIso()) + "|" + S(n.getEnterDateIso()) + "|" + S(n.getExitDateIso()),
           vorschau: { aktion: zurueck ? "Gruppenaufgabe zurueckgeben" : "Gruppenaufgabe annehmen", workflow: S(k.wf.getName()) + " [" + flowId + "]",
                       objekt: S(k.wf.getObjId()), knoten: S(n.getName()) + " [" + nodeId + "]", jetztBei: bei, danachBei: danach } };
}

/* Annehmen: Knoten an das eigene Konto, inUseDate gesetzt. Zurueckgeben (an = Gruppen-ID): Knoten an die Gruppe,
   inUseDate geleert. Im Test geprueft: RESET_DEPARTMENT2 allein aendert nichts. */
function knotenNehmen(flowId, nodeId, an) {
  if (an === undefined || an === null || an < 0) ELO.ix().takeWorkFlowNode(flowId, nodeId, null, IXC.WFTakeNodeC.DEFAULT, IXC.LockC.NO);
  else ELO.ix().takeWorkFlowNode(flowId, nodeId, S(an), IXC.WFTakeNodeC.RESET_IN_USE_DATE, IXC.LockC.NO);
}

tool("elo_task_take",
  "Nimmt eine Gruppenaufgabe an, wie 'Workflow annehmen' im Client (zweistufig): Der Knoten geht vom Gruppenkonto an das angemeldete Konto, " +
  "die anderen Gruppenmitglieder sehen ihn nicht mehr. Leitet nicht weiter. Mit zurueckgeben=true geht eine angenommene Aufgabe an die Gruppe aus der Vorlage zurueck " +
  "(oder an die Gruppe in an). ELO 25 leitet eine Gruppenaufgabe erst nach dem Annehmen weiter; elo_forward_task kann das mit annehmen=true in einem Schritt.",
  { workflowId: { type: "string" }, knotenId: { type: "string" },
    zurueckgeben: { type: "boolean", description: "Aufgabe, die bei dir liegt, an die Gruppe zurueckgeben" },
    an: { type: "string", description: "Nur mit zurueckgeben: Gruppe (ID oder Name), Standard die Gruppe aus der Vorlage" }, token: P_TOKEN },
  ["workflowId", "knotenId"], function (a) {
    return zweiSchritte("elo_task_take", a, function () { return annehmenPlan(a); }, function (p) {
      knotenNehmen(p.flowId, p.nodeId, p.zurueck ? p.gruppe : -1);
      var n = aktiverKnoten(S(p.flowId), S(p.nodeId)).node, uid = S(n.getUserId());
      var ok = p.zurueck ? uid === S(p.gruppe) : uid === S(ELO.connect().getLoginResult().getUser().getId());
      return { workflowId: S(p.flowId), knotenId: S(p.nodeId), jetztBei: S(n.getUserName()),
               rueckgelesen: ok ? "ok, wie geplant" : "ABWEICHUNG: Knoten ist " + S(n.getUserName()) + " zugeordnet",
               hinweis: p.zurueck ? "Die Aufgabe steht wieder bei der Gruppe." : "Zurueckgeben: elo_task_take mit zurueckgeben=true." };
    });
  }, 2);

tool("elo_forward_task",
  "Leitet eine Workflow-Aufgabe weiter (zweistufig). Bei mehreren moeglichen Nachfolgern muss nachfolger angegeben werden. Formulare werden dabei NICHT geprueft - bei Knoten mit Formular nur mit trotzFormular=true. " +
  "Gruppenaufgaben nimmt annehmen=true vorher an (ELO 25 leitet sie sonst nicht weiter).",
  { workflowId: { type: "string" }, knotenId: { type: "string" },
    nachfolger: { type: "array", items: { type: "string" }, description: "Knoten-IDs, die aktiviert werden sollen (aus der Vorschau)" },
    kommentar: { type: "string", description: "Optionaler Kommentar am Knoten" },
    trotzFormular: { type: "boolean", description: "Auch weiterleiten, wenn der Knoten ein Formular hat (Formular-Pruefungen entfallen)" },
    annehmen: { type: "boolean", description: "Gruppenaufgabe vorher annehmen (wie elo_task_take); scheitert das Weiterleiten, geht sie an die Gruppe zurueck" },
    token: P_TOKEN },
  ["workflowId", "knotenId"], function (a) {
    return zweiSchritte("elo_forward_task", a, function () {
      var flowId = trim(a.workflowId), nodeId = trim(a.knotenId), warn = [];
      var k = aktiverKnoten(flowId, nodeId), wf = k.wf, node = k.node, byId = k.byId, ids = meineIds(), besitz = knotenBesitz(node, ids), nehmen = false;
      if (S(node.getFormSpec()) && !a.trotzFormular) fail("Knoten '" + S(node.getName()) + "' hat das Formular '" + S(node.getFormSpec()) + "'. Beim Weiterleiten ueber die API laufen dessen Pruefungen nicht. Nur mit trotzFormular=true, wenn das gewollt ist.");
      if (S(node.getFormSpec())) warn.push("Formular '" + S(node.getFormSpec()) + "' wird uebergangen.");
      if (besitz === "fremd") warn.push("Der Knoten ist " + S(node.getUserName()) + " zugeordnet, nicht dir oder einer deiner Gruppen - ELO lehnt das vermutlich ab.");
      if (besitz === "gruppe") {
        if (a.annehmen === true) { nehmen = true; warn.push("Die Gruppenaufgabe (" + S(node.getUserName()) + ") wird vorher angenommen."); }
        else warn.push("Gruppenaufgabe von " + S(node.getUserName()) + ", noch nicht angenommen. ELO 25 leitet sie vermutlich erst nach dem Annehmen weiter: annehmen=true.");
      } else if (a.annehmen === true) warn.push("annehmen entfaellt: Der Knoten ist keine offene Gruppenaufgabe.");
      var as = wf.getMatrix().getAssocs(), moegl = [];
      for (var j = 0; j < as.length; j++) if (S(as[j].getNodeFrom()) === nodeId) moegl.push(S(as[j].getNodeTo()));
      var ziel = a.nachfolger && a.nachfolger.length ? a.nachfolger.map(S) : (moegl.length === 1 ? moegl : null);
      var optionen = moegl.map(function (m) { return { knotenId: m, name: byId[m] ? S(byId[m].getName()) : "?", typ: byId[m] ? (NODE_TYPE[byId[m].getType()] || "") : "" }; });
      if (!ziel) fail("Mehrere Nachfolger moeglich, bitte nachfolger angeben: " + JSON.stringify(optionen));
      for (var k = 0; k < ziel.length; k++) if (moegl.indexOf(ziel[k]) < 0) fail("Knoten " + ziel[k] + " ist kein Nachfolger von " + nodeId + ". Moeglich: " + JSON.stringify(optionen));
      var kommentar = trim(a.kommentar);
      var v = { aktion: "Aufgabe weiterleiten", workflow: S(wf.getName()) + " [" + flowId + "]", objekt: S(wf.getObjId()), knoten: S(node.getName()) + " [" + nodeId + "]",
                bearbeiter: S(node.getUserName()), nachfolger: optionen.filter(function (o) { return ziel.indexOf(o.knotenId) >= 0; }), kommentar: kommentar };
      if (nehmen) v.vorherAnnehmen = true;
      return { vorschau: v, warnungen: warn, fp: flowId + "|" + nodeId + "|" + S(node.getEnterDateIso()) + "|" + S(node.getExitDateIso()) + "|" + S(node.getUserId()) + "|" + nehmen,
               flowId: parseInt(flowId, 10), nodeId: parseInt(nodeId, 10), ziel: ziel, kommentar: kommentar, nehmen: nehmen, gruppe: nehmen ? Number(node.getUserId()) : -1 };
    }, function (p) {
      if (p.nehmen) knotenNehmen(p.flowId, p.nodeId, -1);
      var edit;
      try { edit = ELO.ix().beginEditWorkFlowNode(p.flowId, p.nodeId, IXC.LockC.YES); }
      catch (e0) {
        if (p.nehmen) { try { knotenNehmen(p.flowId, p.nodeId, p.gruppe); } catch (e1) { log("Zurueckgeben fehlgeschlagen: " + e1); } }
        throw e0;
      }
      try {
        var fi = new IXC.ForwardWorkflowNodeInfo(), succ = new java.util.ArrayList();
        for (var i = 0; i < p.ziel.length; i++) succ.add(new java.lang.Integer(parseInt(p.ziel[i], 10)));
        fi.setSuccessorNodesToActivate(succ);
        if (p.kommentar) { var n = edit.getNode(); n.setComment(p.kommentar); fi.setNode(n); }
        ELO.ix().forwardWorkflowNode(p.flowId, p.nodeId, fi, IXC.LockC.YES);
      } catch (e) {
        try { ELO.ix().endEditWorkFlowNode(p.flowId, p.nodeId, false, true, null, null, null); } catch (e2) { log("Knoten entsperren fehlgeschlagen: " + e2); }
        if (p.nehmen) { try { knotenNehmen(p.flowId, p.nodeId, p.gruppe); } catch (e3) { log("Zurueckgeben fehlgeschlagen: " + e3); } }
        throw e;
      }
      var akt = [];
      try {
        var d = workflowDetail(S(p.flowId), "aktiv", true);
        for (var k = 0; k < d.knoten.length; k++) if (d.knoten[k].aktiv) akt.push({ knotenId: d.knoten[k].id, knoten: d.knoten[k].name, bearbeiter: d.knoten[k].bearbeiter || "" });
      } catch (e) { return { workflowId: S(p.flowId), weitergeleitet: S(p.nodeId), jetztAktiv: [], hinweis: "Workflow ist nicht mehr aktiv (vermutlich beendet)." }; }
      return { workflowId: S(p.flowId), weitergeleitet: S(p.nodeId), jetztAktiv: akt };
    });
  }, 2);

/* Stufe 3: genau eine Aufnahmeoption. Nie fulltextDone setzen oder eine Neuindizierung starten. */
function volltextStand(s, version) {
  if (s.isDeleted() || isFolder(s) || S(s.getDoc()) !== version) fail("Dokument geloescht oder Arbeitsversion geaendert.");
  var zugriff = Number(s.getAccess()), erforderlich = IXC.AccessC.LUR_READ | IXC.AccessC.LUR_WRITE;
  if ((zugriff & erforderlich) !== erforderlich) fail("Lesen und Schreiben am Dokument erforderlich.");
  if (s.getDetails().isFulltext()) fail("Aufnahme bereits eingeschaltet.");
  return JSON.stringify([S(s.getId()), S(s.getGuid()), S(s.getName()), S(s.getParentId()), version,
    S(s.getTStamp()), S(s.getTStampAcl()), zugriff, !!s.getDetails().isFulltextDone()]);
}

tool("elo_fulltext_enable", "Volltextaufnahme eines einzelnen Dokuments einschalten. Stufe 3, erwartete Arbeitsversion, Sicherung und Ruecklesen. Keine Aenderung von fulltextDone.",
  { objekt: P_OBJ, versionId:{type:"string"}, token:P_TOKEN }, ["objekt","versionId"], function (a) {
    return zweiSchritte("elo_fulltext_enable",a,function () {
      var id=pruefId(a.objekt), ver=pruefId(a.versionId), v=dokumentVersion({objekt:id}), s=v.sord;
      if (S(v.doc.getId()) !== ver || v.doc.getEncryptionSet()) fail("Arbeitsversion weicht ab oder ist verschluesselt.");
      if (S(s.getLockName()) || S(s.getLockNameDoc()) || S(s.getLockNameSord())) fail("Dokument gesperrt.");
      var fp=volltextStand(s,ver);
      var vorschau={ id:id, name:S(s.getName()), pfad:pathOf(s), versionId:ver, fulltextBisher:false, fulltextNeu:true,
        fulltextDoneUnveraendert:!!s.getDetails().isFulltextDone() };
      return { vorschau:vorschau, fp:fp, warnungen:["Die Aufnahme kann den Inhalt durchsuchbar machen. Keine Garantie fuer den Zeitpunkt."] };
    },function (p) {
      var id=p.vorschau.id, ver=p.vorschau.versionId;
      var sicherung=jsonSichern("volltext-"+id+"-vorher",{ id:id, versionId:ver, fulltext:false, fulltextDone:p.vorschau.fulltextDoneUnveraendert });
      var s=ELO.ix().checkoutSord(id,IXC.EditInfoC.mbSord,IXC.LockC.YES).getSord();
      try {
        if (volltextStand(s,ver)!==p.fp) fail("Aenderung vor der Sperre erkannt.");
        var details=s.getDetails(); details.setFulltext(true); s.setDetails(details);
        ELO.ix().checkinSord(s,new IXC.SordZ(IXC.SordC.mbDetails),IXC.LockC.YES);
      } catch(e) { unlockSord(id); throw e; }
      var v=dokumentVersion({objekt:id}), aktiv=!!v.sord.getDetails().isFulltext(), stabil=S(v.doc.getId())===ver;
      return { id:id, fulltext:aktiv, versionStabil:stabil, geprueft:aktiv && stabil, sicherungVorher:sicherung,
        hinweis:"Suchbarkeit spaeter separat mit elo_search_check pruefen." };
    });
  },3);

/* Eine Vorschau fuer die ganze Liste. Keine stillen Teilwiederholungen. */
tool("elo_create_folders", "Bis 20 Ordner unter demselben Elternordner mit einer Maske und eigenen Feldern. Zweistufig, Abbruch beim ersten Fehler, keine automatische Wiederholung.",
  { eltern:P_OBJ, maske:{type:"string"}, ordner:{type:"array",minItems:1,maxItems:20,items:{type:"object",properties:{
    name:{type:"string"},felder:P_FELDER},required:["name"],additionalProperties:false}}, token:P_TOKEN },
  ["eltern","maske","ordner"], function (a) {
    return zweiSchritte("elo_create_folders",a,function () {
      if (!(a.ordner instanceof Array) || !a.ordner.length || a.ordner.length>20 || !trim(a.maske)) fail("Eine Ordnermaske und 1 bis 20 Ordner angeben.");
      var parent=ordnerPruefen(a.eltern), id=S(parent.getId()), warn=[], namen=[], liste=[], vorschau=[];
      if (parent.isDeleted()) fail("Elternordner geloescht.");
      delete maskObjCache[S(a.maske)];
      var maske=maskOf(a.maske);
      if (!maske.getDetails().isFolderMask()) fail("Ordnermaske erforderlich.");
      a.ordner.forEach(function (o) {
        var name=trim(o && o.name), key=name.toLowerCase();
        if (!name || name.length>128 || /[\\/*?%\x00-\x1f]/.test(name) || namen.indexOf(key)>=0) fail("Unzulaessiger oder doppelter Ordnername.");
        namen.push(key);
        if (namen.length>1) warte(150);
        if (namensgleiche(id,name).length) fail("Gleichnamiger Eintrag bereits vorhanden.");
        var felder=pruefeFelder(a.maske,o.felder,warn), gesetzt={};
        felder.forEach(function (f) { if (f.wert!=="") gesetzt[f.key]=true; });
        if (pflichtFehlt(a.maske,gesetzt).length) fail("Pflichtfelder fehlen bei Ordner "+namen.length+".");
        liste.push({ name:name, felder:felder }); vorschau.push({ name:name, felder:felderVorschau(felder) });
      });
      var vor={ eltern:id, pfad:pathOf(parent)+"/"+S(parent.getName()), maske:S(maske.getName()), ordner:vorschau };
      warn.push("Keine Transaktion: bereits erstellte Ordner bleiben bei Abbruch bestehen.");
      return { vorschau:vor, warnungen:warn, eltern:id, maske:S(maske.getId()), liste:liste,
        fp:JSON.stringify([vor,fpMaske(maske),S(parent.getTStamp()),S(parent.getTStampAcl())]) };
    },function (p) {
      var stand=jsonSichern("ordner-"+p.eltern+"-vorher",{ eltern:p.eltern, maske:p.maske, namen:p.liste.map(function (o) { return o.name; }), vorhanden:0 });
      var res={ sicherungVorher:stand, angelegt:[], vollstaendig:false };
      for (var i=0;i<p.liste.length;i++) {
        var o=p.liste[i];
        try {
          if (i) warte(200);
          if (namensgleiche(p.eltern,o.name).length) fail("Namenskonflikt");
          var s=ELO.ix().createSord(p.eltern,p.maske,IXC.EditInfoC.mbSord).getSord();
          s.setName(o.name); setzeFelder(s,o.felder);
          var id=S(ELO.ix().checkinSord(s,IXC.SordC.mbAll,IXC.LockC.NO));
          res.angelegt.push(id);
          var nach=sordOf(id);
          if (!isFolder(nach) || S(nach.getParentId())!==p.eltern || S(nach.getMask())!==p.maske || S(nach.getName())!==o.name)
            fail("Abweichung");
          o.felder.forEach(function(f) { if (S(ersterWert(nach,f.key))!==f.wert) fail("Feldabweichung"); });
        } catch(e) { res.abbruchBei=i+1; res.hinweis="Stand und angelegte IDs pruefen. Nicht blind wiederholen."; return res; }
      }
      res.vollstaendig=true; return res;
    });
  },2);
