/*
 * elo-mcp.js - MCP-Server fuer ELO: Kern, Hilfen, Textauszug, lesende Werkzeuge (Stufe 1).
 *
 * Laeuft unter Rhino mit den Jars des ELO Java Client. Start ueber elo-mcp.ps1
 * (setzt Server, Zugangsdaten und Schalter als Umgebungsvariablen).
 * Protokoll: MCP ueber stdio, eine JSON-RPC-Nachricht pro Zeile.
 *
 * Sicherungen (ein Indexserver kann an Massenabfragen mit OutOfMemoryError ausfallen):
 *   - Anfragen werden strikt nacheinander abgearbeitet (stdio, eine Schleife).
 *   - Jede Suche hat eine harte Obergrenze.
 *   - Laufende/beendete Workflows nur zu einem Objekt oder mit exaktem Namen,
 *     nie mit Platzhalter. Kein Massen-Checkout.
 *   - Versionen werden nur aus der Versionsliste des eigenen Objekts gewaehlt
 *     (checkoutDoc mit fremder docId liefert sonst ohne Fehler ein anderes Objekt).
 *
 * Alle Zugriffe laufen mit dem ELO-Konto des Anwenders; ELO prueft die Rechte selbst.
 */

var IXC = Packages.de.elo.ix.client;
var SERVER_NAME = "elo", SERVER_VERSION = "0.22.0";
var LIMIT = { suche: 50, liste: 300, aufgaben: 50, workflows: 20, aktiveKnoten: 5, textZeichen: 50000, dateiBytes: 20 * 1024 * 1024, blaettern: 5000, mapSpalten: 10, mapZeichen: 500, zaehlen: 5000, zaehlSeite: 200, zaehlPauseMs: 200, gruppen: 300 };

/* ---------- stdio ---------- */

var REAL_OUT = java.lang.System.out;
// Alles, was Bibliotheken auf stdout schreiben, nach stderr umleiten - stdout gehoert dem Protokoll.
java.lang.System.setOut(java.lang.System.err);
var IN = new java.io.BufferedReader(new java.io.InputStreamReader(java.lang.System["in"], "UTF-8"));

function log(msg) { java.lang.System.err.println("[elo-mcp] " + msg); }

function send(obj) {
  // Nur ASCII ausgeben: Nicht-ASCII als \uXXXX, damit keine Codepage dazwischenfunkt.
  var s = JSON.stringify(obj).replace(/[\u007f-\uffff]/g, function (c) {
    return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
  });
  REAL_OUT.print(s + "\n");
  REAL_OUT.flush();
}

/* ---------- Hilfen ---------- */

function S(v) { return (v === null || v === undefined) ? "" : String(v); }
function trim(s) { return S(s).replace(/^\s+|\s+$/g, ""); }
/* findFirstTasks sucht ohne Angabe nur Prioritaet 0 (hoch): Aufgaben und Wiedervorlagen mit 1 (mittel) und 2 (niedrig) fehlen sonst. */
function alleTaskPrios(fi) { fi.setHighestPriority(0); fi.setLowestPriority(2); return fi; }
function cap(n, def, max) { n = parseInt(n, 10); if (!(n > 0)) n = def; return Math.min(n, max); }
function fail(msg) { throw { userError: msg }; }
function isFolder(s) { return s.getType() < 254 || S(s.getId()) === "1"; }  // Wurzel hat einen Sondertyp
function link(s) { var g = S(s.getGuid()); return g ? "elodms://" + g : ""; }
function envFlag(name, wert) { return S(java.lang.System.getenv(name)) === (wert || "1"); }

/* Stufen: 1 lesen (immer), 2 arbeiten (-Schreiben), 3 bauen (-Bauen). Nicht freigeschaltete
   Werkzeuge stehen nicht in tools/list und werden beim Aufruf abgelehnt. */
var SCHREIBEN_ERLAUBT = envFlag("ELO_MCP_SCHREIBEN");
var BAUEN_ERLAUBT = envFlag("ELO_MCP_BAUEN");
function stufeFrei(st) { return st === 1 || (st === 2 && SCHREIBEN_ERLAUBT) || (st === 3 && BAUEN_ERLAUBT); }
function stufenText() { return "1 lesen" + (SCHREIBEN_ERLAUBT ? ", 2 arbeiten" : "") + (BAUEN_ERLAUBT ? ", 3 bauen" : ""); }

/* Mehrere Archive: elo-mcp.ps1 startet je Archiv einen eigenen Java-Prozess und gibt jedem die Liste
   aller Archive (ELO_MCP_ARCHIVE, JSON: name, stufen, schreiben, bauen, text) und den eigenen Namen
   (ELO_MCP_ARCHIV_NAME) mit. Jedes Werkzeug bekommt dann den Parameter archiv; der Vorschalt leitet
   danach weiter, dieser Prozess prueft nur noch, dass der Aufruf fuer ihn gedacht ist. */
var ARCHIVE = (function () {
  var t = trim(java.lang.System.getenv("ELO_MCP_ARCHIVE"));
  if (!t) return [];
  try { var a = JSON.parse(t); return (a instanceof Array) ? a : []; }
  catch (e) { log("ELO_MCP_ARCHIVE ist kein gueltiges JSON, ignoriert"); return []; }
})();
var ARCHIV_NAME = trim(java.lang.System.getenv("ELO_MCP_ARCHIV_NAME"));
function mehrereArchive() { return ARCHIVE.length > 1; }
function archivNamen() { var n = []; for (var i = 0; i < ARCHIVE.length; i++) n.push(S(ARCHIVE[i].name)); return n; }
function freischaltHinweis(st) {
  return mehrereArchive() ? " ist im Archiv '" + ARCHIV_NAME + "' nicht freigeschaltet (" + (st === 3 ? "Bauen" : "Schreiben") + " fuer dieses Archiv einschalten)."
                          : " ist nicht freigeschaltet (elo-mcp.ps1 " + (st === 3 ? "-Bauen" : "-Schreiben") + ").";
}

function pathOf(s) {
  try {
    var rp = s.getRefPaths();
    if (rp && rp.length > 0) {
      var p = rp[0].getPath(), names = [];
      for (var i = 0; i < p.length; i++) names.push(S(p[i].getName()));
      return names.join("/");
    }
  } catch (e) {}
  return "";
}

function brief(s) {
  return { id: S(s.getId()), name: S(s.getName()), art: isFolder(s) ? "Ordner" : "Dokument",
           maske: S(s.getMaskName()), eltern: S(s.getParentId()), datum: S(s.getXDateIso()) };
}

var maskCache = {};
function maskLabels(maskId) {
  var k = S(maskId);
  if (maskCache[k]) return maskCache[k];
  var m = {};
  try {
    var lines = ELO.ix().checkoutDocMask(k, IXC.DocMaskC.mbAll, IXC.LockC.NO).getLines();
    for (var i = 0; i < lines.length; i++) m[S(lines[i].getKey())] = S(lines[i].getName());
  } catch (e) { log("Maske " + k + " nicht lesbar: " + e); }
  maskCache[k] = m;
  return m;
}

function indexFields(s) {
  var labels = maskLabels(s.getMask()), out = [];
  var keys = s.getObjKeys();
  for (var i = 0; keys && i < keys.length; i++) {
    var d = keys[i].getData(), vals = [];
    for (var j = 0; d && j < d.length; j++) if (S(d[j]) !== "") vals.push(S(d[j]));
    if (vals.length === 0) continue;
    var key = S(keys[i].getName());
    out.push({ feld: key, bezeichnung: labels[key] || "", wert: vals.length === 1 ? vals[0] : vals });
  }
  return out;
}

function sordOf(id) {
  if (!trim(id)) fail("Objekt fehlt (ID, GUID oder Archivpfad).");
  return ELO.ix().checkoutSord(ELO.arcpath(trim(id)), IXC.EditInfoC.mbSord, IXC.LockC.NO).getSord();
}

/* docId null: Arbeitsversion. "-1": Versionsliste des eigenen Objekts, neueste zuerst. */
function versionsOf(id, nurAktuelle) {
  if (!trim(id)) fail("Objekt fehlt (ID, GUID oder Archivpfad).");
  var ed = ELO.ix().checkoutDoc(ELO.arcpath(trim(id)), nurAktuelle ? null : "-1", IXC.EditInfoC.mbSordDoc, IXC.LockC.NO);
  var docs = (ed.getDocument() && ed.getDocument().getDocs()) ? ed.getDocument().getDocs() : [];
  return { sord: ed.getSord(), docs: docs };
}

/* Niemals die uebergebene versionId direkt als docId an checkoutDoc geben. */
function dokumentVersion(a) {
  if (typeof a.objekt !== "string" && typeof a.objekt !== "number") fail("Ein einzelnes Objekt angeben.");
  if (a.versionId !== undefined && ((typeof a.versionId !== "string" && typeof a.versionId !== "number") ||
      !/^[1-9]\d*$/.test(S(a.versionId)))) fail("Eine versionId aus elo_get_versions angeben.");
  var v = versionsOf(a.objekt, !a.versionId), s = v.sord;
  if (!s || (/^\d+$/.test(trim(a.objekt)) && Number(s.getId()) !== Number(a.objekt))) fail("IX liefert nicht das angeforderte Objekt.");
  if (isFolder(s)) fail("Ordner haben keinen Dokumentinhalt.");
  for (var i = 0; i < v.docs.length; i++) {
    var d = v.docs[i];
    if (a.versionId ? S(d.getId()) === S(a.versionId) : d.isWorkVersion()) return { sord: s, doc: d };
  }
  fail(a.versionId ? "Version " + a.versionId + " gehoert nicht zu Objekt " + S(s.getId()) + "." : "Keine aktuelle Version gefunden.");
}

function versionInfo(d) {
  return { versionId: S(d.getId()), aktuell: !!d.isWorkVersion(), angelegt: S(d.getCreateDateIso()),
           von: S(d.getOwnerName()), endung: S(d.getExt()), bytes: Number(S(d.getSize()) || 0),
           kommentar: S(d.getComment()), md5: S(d.getMd5()), version: S(d.getVersion()) };
}

function findSords(fi, max, sordZ) {
  var fr = ELO.ix().findFirstSords(fi, max, sordZ || IXC.SordC.mbAll), out = [];
  try {
    var arr = fr.getSords() || [];
    for (var i = 0; i < arr.length && out.length < max; i++) out.push(arr[i]);
    return { sords: out, mehr: !!fr.isMoreResults(), zeitlimit: !!(fr.isBreakTimeout && fr.isBreakTimeout()),
             trefferlimit: !!(fr.isBreakTotalCount && fr.isBreakTotalCount()) };
  } finally { try { ELO.ix().findClose(fr.getSearchId()); } catch (e) {} }
}

/* Eine Seite einer Suche: ab = Startindex (0 = erste Seite). Mit zaehlen die Gesamtzahl (FindOptions.evalCount). */
function findSeite(fi, ab, max, sordZ, zaehlen) {
  if (zaehlen) { var fo = fi.getFindOptions() || new IXC.FindOptions(); fo.setEvalCount(true); fi.setFindOptions(fo); }
  var z = sordZ || IXC.SordC.mbAll, fr = ELO.ix().findFirstSords(fi, ab > 0 ? 1 : max, z), sid = fr.getSearchId(), out = [], gesamt = null;
  try {
    if (zaehlen) { try { gesamt = Number(fr.getCount()); } catch (e) { gesamt = null; } }
    if (ab > 0) fr = fr.isMoreResults() ? ELO.ix().findNextSords(sid, ab, max, z) : null;
    var arr = fr ? fr.getSords() : [];
    for (var i = 0; arr && i < arr.length && out.length < max; i++) out.push(arr[i]);
    return { sords: out, mehr: !!(fr && fr.isMoreResults()), gesamt: gesamt };
  } finally { try { ELO.ix().findClose(sid); } catch (e) {} }
}

/* Ausgewaehlte Map-Felder eines Objekts (eine Abfrage je Objekt). Passwort-/Token-Felder als ***. */
function mapSpalten(id, keys) {
  var mi = ELO.ix().checkoutMap(IXC.MapDomainC.DOMAIN_SORD, S(id), keys, IXC.LockC.NO), items = mi.getItems(), out = {};
  for (var i = 0; items && i < items.length; i++) {
    var k = S(items[i].getKey()), v = S(items[i].getValue());
    if (mapGeheim(k)) v = "***";   // mapGeheim: elo-mcp-notizen.js
    else if (v.length > LIMIT.mapZeichen) v = v.substring(0, LIMIT.mapZeichen) + " ... (" + v.length + " Zeichen)";
    out[k] = v;
  }
  return out;
}

/* ---------- Textauszug ---------- */

function readAll(is, limit) {
  var out = new java.io.ByteArrayOutputStream();
  var buf = java.lang.reflect.Array.newInstance(java.lang.Byte.TYPE, 65536), n;
  try {
    while ((n = is.read(buf)) > 0) { out.write(buf, 0, n); if (out.size() > limit) fail("Datei groesser als " + (limit / 1048576) + " MB."); }
  } finally { is.close(); }
  return out.toByteArray();
}

function zipEntries(bytes, re) {
  var zis = new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(bytes)), e, out = [];
  try {
    while ((e = zis.getNextEntry()) !== null) {
      var name = S(e.getName());
      if (re.test(name)) out.push({ name: name, text: S(new java.lang.String(zis.readAllBytes(), "UTF-8")) });
    }
  } finally { zis.close(); }
  out.sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
  return out;
}

function xmlText(x) {
  return x.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"")
          .replace(/&apos;/g, "'").replace(/&#(\d+);/g, function (m, n) { return String.fromCharCode(n); }).replace(/&amp;/g, "&");
}

function textDocx(bytes) {
  var parts = zipEntries(bytes, /^word\/(document|header\d*|footer\d*)\.xml$/), out = [];
  for (var i = 0; i < parts.length; i++)
    out.push(xmlText(parts[i].text.replace(/<w:tab\/>/g, "\t").replace(/<\/w:p>/g, "\n").replace(/<w:br\/>/g, "\n")));
  return out.join("\n");
}

function textPptx(bytes) {
  var parts = zipEntries(bytes, /^ppt\/slides\/slide\d+\.xml$/), out = [];
  for (var i = 0; i < parts.length; i++) out.push("--- Folie " + (i + 1) + "\n" + xmlText(parts[i].text.replace(/<\/a:p>/g, "\n")));
  return out.join("\n");
}

function textXlsx(bytes) {
  var ss = zipEntries(bytes, /^xl\/sharedStrings\.xml$/), strings = [];
  if (ss.length) {
    var si = ss[0].text.split(/<si>/);
    for (var i = 1; i < si.length; i++) strings.push(xmlText(si[i].replace(/<rPh[\s\S]*?<\/rPh>/g, "")));
  }
  var sheets = zipEntries(bytes, /^xl\/worksheets\/sheet\d+\.xml$/), out = [];
  for (var s = 0; s < sheets.length; s++) {
    out.push("--- Blatt " + (s + 1));
    var rows = sheets[s].text.split(/<row[ >]/);
    for (var r = 1; r < rows.length; r++) {
      var cells = [], re = /<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, m;
      while ((m = re.exec(rows[r])) !== null) {
        var attrs = m[1], inner = m[2] || "", v = /<v>([\s\S]*?)<\/v>/.exec(inner), t = /t="(\w+)"/.exec(attrs);
        var val = v ? xmlText(v[1]) : (/<is>/.test(inner) ? xmlText(inner) : "");
        if (t && t[1] === "s" && v) val = strings[parseInt(v[1], 10)] || "";
        cells.push(val);
      }
      if (cells.join("") !== "") out.push(cells.join("\t"));
    }
  }
  return out.join("\n");
}

function textPdf(bytes) {
  var doc = Packages.org.apache.pdfbox.Loader.loadPDF(bytes);
  try { return S(new Packages.org.apache.pdfbox.text.PDFTextStripper().getText(doc)); }
  finally { doc.close(); }
}

function textXls(bytes) {
  var wb = new Packages.org.apache.poi.hssf.usermodel.HSSFWorkbook(new java.io.ByteArrayInputStream(bytes));
  try { return S(new Packages.org.apache.poi.hssf.extractor.ExcelExtractor(wb).getText()); } finally { wb.close(); }
}

function mimeText(part, out) {
  var ct = S(part.getContentType()).toLowerCase(), c = part.getContent();
  if (c instanceof Packages.jakarta.mail.Multipart) {
    var plain = null;
    for (var i = 0; i < c.getCount(); i++) {
      var bp = c.getBodyPart(i);
      if (S(bp.getContentType()).toLowerCase().indexOf("text/plain") === 0) plain = bp;
    }
    if (plain && /multipart\/alternative/.test(ct)) { mimeText(plain, out); return; }
    for (var j = 0; j < c.getCount(); j++) mimeText(c.getBodyPart(j), out);
  } else if (ct.indexOf("text/plain") === 0) out.push(S(c));
  else if (ct.indexOf("text/html") === 0) out.push(xmlText(S(c).replace(/<(br|\/p|\/div|\/tr)[^>]*>/gi, "\n").replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")));
  else { var fn = S(part.getFileName()); if (fn) out.push("[Anhang: " + fn + "]"); }
}

function textEml(bytes) {
  var sess = Packages.jakarta.mail.Session.getDefaultInstance(new java.util.Properties());
  var msg = new Packages.jakarta.mail.internet.MimeMessage(sess, new java.io.ByteArrayInputStream(bytes));
  function adr(a) { if (!a) return ""; var r = []; for (var i = 0; i < a.length; i++) r.push(S(a[i].toString())); return r.join(", "); }
  var out = ["Von: " + adr(msg.getFrom()), "An: " + adr(msg.getRecipients(Packages.jakarta.mail.Message.RecipientType.TO)),
             "Betreff: " + S(msg.getSubject()), "Datum: " + S(msg.getSentDate()), ""];
  mimeText(msg, out);
  return out.join("\n");
}

var TEXT_EXT = /^(txt|csv|json|xml|js|html?|md|log|ini|properties|sql|ps1|py|yml|yaml|cfg|conf)$/;

function extractText(bytes, ext) {
  ext = S(ext).toLowerCase();
  if (ext === "pdf") return textPdf(bytes);
  if (ext === "docx" || ext === "docm" || ext === "dotx") return textDocx(bytes);
  if (ext === "xlsx" || ext === "xlsm") return textXlsx(bytes);
  if (ext === "pptx") return textPptx(bytes);
  if (ext === "xls") return textXls(bytes);
  if (ext === "eml") return textEml(bytes);
  if (TEXT_EXT.test(ext)) {
    var s = S(new java.lang.String(bytes, "UTF-8"));
    if (s.indexOf("\ufffd") >= 0) s = S(new java.lang.String(bytes, "windows-1252"));
    return /^html?$/.test(ext) ? xmlText(s.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")) : s;
  }
  return null;
}

/* ---------- Rechte ---------- */

function flagTable(prefix) {
  var fs = java.lang.Class.forName("de.elo.ix.client.AccessC").getFields(), t = [];
  for (var i = 0; i < fs.length; i++) {
    var n = S(fs[i].getName());
    if (n.indexOf(prefix) !== 0 || /ALL|LAST|NOT_TO|EXCLUSIVE/.test(n)) continue;
    var v; try { v = fs[i].getInt(null); } catch (e) { continue; }
    if (v && (v & (v - 1)) === 0) t.push([n, v]);
  }
  return t;
}
function notInherited(name) { try { return java.lang.Class.forName("de.elo.ix.client.AccessC").getField(name).getInt(null); } catch (e) { return 0; } }

function allGroups(u) {
  var seen = {}, list = [], todo = [], gl = u.getGroupList();
  for (var i = 0; gl && i < gl.length; i++) todo.push(S(gl[i]));
  for (var depth = 0; todo.length > 0 && depth < 5; depth++) {
    var ids = [];
    for (var i = 0; i < todo.length; i++) if (!seen[todo[i]]) { seen[todo[i]] = true; ids.push(todo[i]); }
    if (ids.length === 0) break;
    var gs = ELO.ix().checkoutUsers(ids, IXC.CheckoutUsersC.BY_IDS_RAW, IXC.LockC.NO);
    todo = [];
    for (var j = 0; j < gs.length; j++) {
      list.push({ info: gs[j], ueber: depth > 0 });
      var sub = gs[j].getGroupList();
      for (var k = 0; sub && k < sub.length; k++) todo.push(S(sub[k]));
    }
  }
  return list;
}

/* ---------- Werkzeuge ---------- */

var TOOLS = [];
var HANDLERS = {};
function tool(name, description, props, required, fn, stufe) {
  stufe = stufe || 1;
  TOOLS.push({ name: name, description: description,
               inputSchema: { type: "object", properties: props, required: required || [], additionalProperties: false },
               annotations: stufe > 1 ? { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
                                      : { readOnlyHint: true, openWorldHint: false } });
  HANDLERS[name] = { fn: fn, schreibt: stufe > 1, stufe: stufe };
}

function freieWerkzeuge() {
  var out = [];
  for (var i = 0; i < TOOLS.length; i++) if (stufeFrei(HANDLERS[TOOLS[i].name].stufe)) out.push(mehrereArchive() ? mitArchiv(TOOLS[i]) : TOOLS[i]);
  return out;
}

/* Werkzeug mit dem Parameter archiv; bei Stufe 2/3 steht in der Beschreibung, in welchen Archiven es geht. */
function mitArchiv(t) {
  var st = HANDLERS[t.name].stufe, props = {}, teile = [], frei = [];
  for (var k in t.inputSchema.properties) props[k] = t.inputSchema.properties[k];
  for (var i = 0; i < ARCHIVE.length; i++) {
    var a = ARCHIVE[i];
    teile.push("'" + S(a.name) + "'" + (i === 0 ? " (Standard)" : "") + ": Stufen " + S(a.stufen) + (a.text ? ", " + S(a.text) : ""));
    if (st === 1 || (st === 2 && a.schreiben) || (st === 3 && a.bauen)) frei.push("'" + S(a.name) + "'");
  }
  props.archiv = { type: "string", enum: archivNamen(),
                   description: "ELO-Archiv. " + teile.join("; ") + ". Ohne Angabe '" + S(ARCHIVE[0].name) + "'. Objekt-IDs, Masken und Vorlagen gelten nur im jeweiligen Archiv." };
  return { name: t.name,
           description: t.description + (st > 1 && frei.length < ARCHIVE.length ? " Nur im Archiv " + frei.join(", ") + "." : ""),
           inputSchema: { type: "object", properties: props, required: t.inputSchema.required, additionalProperties: false },
           annotations: t.annotations };
}

var P_OBJ = { type: "string", description: "Objekt-ID, GUID oder Archivpfad (z. B. 'Administration/ELOas Base')" };

tool("elo_whoami", "Zeigt, mit welchem ELO-Konto und gegen welchen Server dieser MCP-Server arbeitet.", {}, [], function () {
  var conn = ELO.connect(), u = conn.getLoginResult().getUser();
  return { archiv: ARCHIV_NAME || undefined, konto: S(u.getName()), id: S(u.getId()), server: S(java.lang.System.getenv("ELO_IX_URL")),
           ixLogKonfiguriert: !!IXLOG_KONFIG, ixVersion: S(conn.getVersion()), mcpVersion: SERVER_VERSION, stufen: stufenText(),
           schreibenErlaubt: SCHREIBEN_ERLAUBT, bauenErlaubt: BAUEN_ERLAUBT,
           archive: mehrereArchive() ? archivNamen() : undefined };
});

tool("elo_search",
  "Suche ueber die ELO-iSearch (Titel, Volltext, Indexfelder). Optional auf einen Ordner samt Unterordnern eingrenzen. Feldsyntax moeglich, z. B. 'NACHNAME:Mustermann'. Hoechstens " + LIMIT.suche + " Treffer.",
  { query: { type: "string", description: "Suchbegriff(e)" },
    ordner: { type: "string", description: "Optional: Ordner (ID, GUID oder Pfad), in dem gesucht wird, inkl. Unterordner" },
    bereich: { type: "array", items: { type: "string", enum: ["titel", "volltext", "index", "zusatztext", "version", "feed"] },
               description: "Standard titel+volltext+index. Nur volltext sucht im iSearch-Volltext. Einzelnes Dokument mit elo_get_fulltext pruefen." },
    max: { type: "integer", description: "Trefferzahl, Standard 20, hoechstens " + LIMIT.suche } },
  ["query"], function (a) {
    if (typeof a.query !== "string" || !trim(a.query)) fail("query ist leer oder kein Text.");
    if (/^[*?%\s:]+$/.test(a.query)) fail("query braucht einen Suchbegriff, nicht nur Platzhalter.");
    if (a.bereich !== undefined && !(a.bereich instanceof Array)) fail("bereich muss eine Liste sein.");
    var C = IXC.esearch.ESearchParamsC, bits = { titel: C.TITLE, volltext: C.FULLTEXT, index: C.INDEX_FIELDS, zusatztext: C.EXTRA_TEXT, version: C.VERSION, feed: C.FEED };
    var b = a.bereich && a.bereich.length ? a.bereich : ["titel", "volltext", "index"], searchIn = 0;
    for (var i = 0; i < b.length; i++) {
      if (typeof b[i] !== "string" || !Object.prototype.hasOwnProperty.call(bits, b[i])) fail("Unbekannter Bereich: " + b[i]);
      searchIn |= bits[b[i]];
    }
    var p = new IXC.esearch.ESearchParams(); p.setQuery(trim(a.query)); p.setSearchIn(searchIn);
    var opt = new IXC.esearch.DocumentOptions(), ordner = null;
    if (a.ordner !== undefined) {
      if (typeof a.ordner !== "string" && typeof a.ordner !== "number") fail("Einen einzelnen Ordner angeben.");
      ordner = sordOf(a.ordner);
      if (!isFolder(ordner)) fail("Kein Ordner: " + S(ordner.getName()));
      opt.setCurrentFolderId(S(ordner.getId()));
    }
    var es = new IXC.esearch.FindByESearch(); es.setSearchParams(p); es.setSearchOptions(opt);
    var fi = new IXC.FindInfo(); fi.setFindByESearch(es);
    // Fuer brief() reichen die Grunddaten. Keine Indexfelder oder Versionsobjekte je Treffer.
    var r = findSords(fi, cap(a.max, 20, LIMIT.suche), IXC.SordC.mbMin);
    var res = [];
    for (var i = 0; i < r.sords.length; i++) res.push(brief(r.sords[i]));
    var out = { treffer: res.length, mehrVorhanden: r.mehr, ordner: ordner ? S(ordner.getName()) : "ganzes Archiv",
                bereich: b, ergebnisse: res };
    if (ordner) out.ordnerId = S(ordner.getId());
    if (r.zeitlimit || r.trefferlimit || (!res.length && r.mehr)) {
      out.unvollstaendig = true;
      out.hinweis = "iSearch meldet " + (r.zeitlimit ? "ein Zeitlimit" : r.trefferlimit ? "ein Trefferlimit" : "weitere Ergebnisse") + ". Suche enger eingrenzen.";
    } else if (!res.length && (searchIn & C.FULLTEXT)) {
      out.hinweis = "Kein Treffer im Suchbereich. Originaltext (elo_get_text) und iSearch-Volltext sind getrennt. " +
        "Bei bekanntem Dokument elo_get_fulltext pruefen. Nach der Aufnahme Verarbeitung abwarten, dann Ordner, Rechte und einen markanten Begriff im Volltext kontrollieren.";
      if (/\s/.test(trim(a.query)) && !/["*:()?]/.test(a.query)) {
        out.hinweis += " Eine ganze Frage kann zu eng sein. Ein praegendes Fachwort im selben Suchbereich einzeln pruefen. Eine Antwort erst am Beleg verifizieren.";
      }
    }
    return out;
  });

/* FindInfo aus maske, felder (Feldgruppe -> Wert, * erlaubt), name und ordner (beliebig tief). */
function suchInfoFelder(a) {
  var fb = new IXC.FindByIndex(), keys = [];
  for (var k in (a.felder || {})) {
    var v = trim(a.felder[k]);
    if (v.replace(/[*?%]/g, "").length < 2) fail("Feld " + k + ": Wert zu unspezifisch (mindestens 2 Zeichen ohne Platzhalter).");
    if (trim(a.maske) && /[*?%]/.test(v)) {
      var zeilen = maskOf(a.maske).getLines();
      for (var i = 0; zeilen && i < zeilen.length; i++) {
        if (S(zeilen[i].getKey()).toUpperCase() !== k.toUpperCase()) continue;
        var typ = zeilen[i].getType();
        if (typ === T.TYPE_INTEGER || typ === T.TYPE_LONG || typ === T.TYPE_NUMBER || typ === T.TYPE_FLOAT ||
            typ === T.TYPE_DOUBLE || (typ >= T.TYPE_NUMBER_F0 && typ <= T.TYPE_NUMBER_F6))
          fail("Zahlenfeld " + k + ": keine Platzhalter. Exakten Betrag angeben oder ueber ein anderes Feld eng suchen und den Wert in spalten kontrollieren.");
      }
    }
    var ok = new IXC.ObjKey(); ok.setName(S(k)); ok.setData([v]); keys.push(ok);
  }
  var nm = trim(a.name);
  if (a.maske) fb.setMaskId(S(a.maske));
  if (keys.length) fb.setObjKeys(keys);
  if (nm) fb.setName(nm);
  var fi = new IXC.FindInfo(); fi.setFindByIndex(fb);
  if (a.ordner) { var fc = new IXC.FindChildren(); fc.setParentId(S(sordOf(a.ordner).getId())); fc.setEndLevel(-1); fi.setFindChildren(fc); }
  return fi;
}

function ersterWert(s, gruppe) {
  var keys = s.getObjKeys();
  for (var i = 0; keys && i < keys.length; i++) {
    if (S(keys[i].getName()).toUpperCase() !== gruppe) continue;
    var d = keys[i].getData(), w = [];
    for (var j = 0; d && j < d.length; j++) if (S(d[j]) !== "") w.push(S(d[j]));
    return w.join(" | ");
  }
  return "";
}

/* Zaehlt Treffer seitenweise und gruppiert nach bis zu zwei Feldern (ohne ELO testbar ueber ELO.ix). */
function bestandZaehlen(a) {
  if (!trim(a.maske)) fail("maske fehlt.");
  var gr = [], gf = [], i;
  if (a.gruppe !== undefined && a.gruppe !== null) {
    var g0 = typeof a.gruppe === "string" ? [a.gruppe] : a.gruppe;
    if (!(g0 instanceof Array) || g0.length > 2) fail("gruppe: eine oder zwei Feldgruppen.");
    for (i = 0; i < g0.length; i++) { if (!trim(g0[i])) fail("gruppe: leerer Eintrag."); gr.push(trim(g0[i]).toUpperCase()); }
  }
  if (a.gefuellt !== undefined && a.gefuellt !== null) {
    var f0 = typeof a.gefuellt === "string" ? [a.gefuellt] : a.gefuellt;
    if (!(f0 instanceof Array) || f0.length > 3) fail("gefuellt: hoechstens drei Feldgruppen.");
    for (i = 0; i < f0.length; i++) { if (!trim(f0[i])) fail("gefuellt: leerer Eintrag."); gf.push(trim(f0[i]).toUpperCase()); }
  }
  var vorab = findSeite(suchInfoFelder(a), 0, 1, IXC.SordC.mbMin, true), gesamt = vorab.gesamt;
  if (gesamt === null || isNaN(gesamt)) fail("Der Indexserver liefert keine Trefferzahl; eingrenzen und mit elo_find_by_fields blaettern.");
  var out = { maske: S(a.maske), gesamt: gesamt };
  if (a.felder) out.filter = a.felder;
  if (a.ordner) out.ordner = S(a.ordner);
  if (!gr.length && !gf.length) return out;
  if (gesamt > LIMIT.zaehlen) fail(gesamt + " Treffer - zum Gruppieren hoechstens " + LIMIT.zaehlen + ". Mit felder oder ordner eingrenzen (die Gesamtzahl allein liefert elo_count ohne gruppe und gefuellt).");
  var fi = suchInfoFelder(a), z = IXC.SordC.mbAllIndex, fr = ELO.ix().findFirstSords(fi, LIMIT.zaehlSeite, z), sid = fr.getSearchId(), idx = 0, gelesen = 0, geloescht = 0, je = {}, seiten = 1;
  try {
    while (true) {
      var arr = fr.getSords() || [];
      for (i = 0; i < arr.length; i++) {
        var s = arr[i];
        if (s.isDeleted && s.isDeleted()) { geloescht++; continue; }
        gelesen++;
        var werte = [], key;
        for (var g = 0; g < gr.length; g++) werte.push(ersterWert(s, gr[g]) || "(leer)");
        key = JSON.stringify(werte);
        var e = je[key] || (je[key] = { werte: werte, anzahl: 0, gefuellt: {} });
        e.anzahl++;
        for (var h = 0; h < gf.length; h++) if (ersterWert(s, gf[h]) !== "") e.gefuellt[gf[h]] = (e.gefuellt[gf[h]] || 0) + 1;
      }
      if (!fr.isMoreResults() || !arr.length) break;
      if (gelesen + geloescht > LIMIT.zaehlen) fail("Mehr als " + LIMIT.zaehlen + " Objekte gelesen - abgebrochen. Enger eingrenzen.");
      idx += arr.length; seiten++;
      try { java.lang.Thread.sleep(LIMIT.zaehlPauseMs); } catch (ePause) {}
      fr = ELO.ix().findNextSords(sid, idx, LIMIT.zaehlSeite, z);
    }
  } finally { try { ELO.ix().findClose(sid); } catch (eC) {} }
  var liste = [], k;
  for (k in je) liste.push(je[k]);
  liste.sort(function (x, y) { return y.anzahl - x.anzahl || (x.werte.join("\u0001") < y.werte.join("\u0001") ? -1 : 1); });
  out.gezaehlt = gelesen;
  if (geloescht) out.geloeschtUebersprungen = geloescht;
  out.seiten = seiten;
  if (gr.length) out.gruppiertNach = gr;
  out.gruppen = liste.slice(0, LIMIT.gruppen).map(function (e) {
    var o = {};
    for (var g = 0; g < gr.length; g++) o[gr[g]] = e.werte[g];
    o.anzahl = e.anzahl;
    for (var h = 0; h < gf.length; h++) o[gf[h] + "_gefuellt"] = e.gefuellt[gf[h]] || 0;
    return o;
  });
  if (liste.length > LIMIT.gruppen) out.weitereGruppen = liste.length - LIMIT.gruppen;
  if (gf.length) { var sum = {}; for (var h2 = 0; h2 < gf.length; h2++) { sum[gf[h2]] = 0; for (var q = 0; q < liste.length; q++) sum[gf[h2]] += liste[q].gefuellt[gf[h2]] || 0; } out.gefuelltGesamt = sum; }
  return out;
}

tool("elo_count",
  "Zaehlt Objekte einer Maske, nur Zahlen, keine Feldinhalte ausser den Gruppenwerten. Ohne gruppe/gefuellt nur die Gesamtzahl (eine Zaehlabfrage, auch fuer eine ganze Maske). " +
  "Mit gruppe (eine oder zwei Feldgruppen) Anzahl je Wert bzw. Wertepaar, mit gefuellt (bis drei Feldgruppen) je Gruppe, wie viele dieses Feld gefuellt haben. " +
  "Dafuer werden die Treffer in Seiten zu " + LIMIT.zaehlSeite + " mit Pause gelesen, hoechstens " + LIMIT.zaehlen + " - vorher prueft eine Zaehlabfrage die Menge und lehnt groessere ab. " +
  "Eingrenzen mit felder (Platzhalter * erlaubt) und ordner (beliebig tief). Als geloescht markierte Objekte zaehlen nicht.",
  { maske: { type: "string", description: "Maskenname oder -ID (Pflicht)" },
    felder: { type: "object", additionalProperties: { type: "string" }, description: "Optional: Feldgruppe -> Wert, z. B. {\"FIRMA\": \"Muster*\"}" },
    ordner: { type: "string", description: "Optional: nur unterhalb dieses Ordners (beliebig tief)" },
    gruppe: { type: "array", items: { type: "string" }, description: "Optional: eine oder zwei Feldgruppen, z. B. [\"FIRMA\", \"BELEGART\"]" },
    gefuellt: { type: "array", items: { type: "string" }, description: "Optional: bis drei Feldgruppen; je Gruppe die Zahl der Objekte, bei denen das Feld gefuellt ist" } },
  ["maske"], function (a) { return bestandZaehlen(a); });

tool("elo_find_by_fields",
  "Sucht ueber Indexfelder einer Maske (Datenbanksuche, exakt, Platzhalter * nur fuer Text). Mindestens ein Feld oder ein Name ist Pflicht - eine ganze Maske ohne Eingrenzung wird nicht gelistet. " +
  "Seitenweise: max Treffer je Seite (hoechstens " + LIMIT.suche + "), ab = Startindex der Seite (0, 50, 100 ... bis " + LIMIT.blaettern + "); naechsteSeite nennt den naechsten Wert. " +
  "gesamt=true zaehlt alle Treffer. spalten grenzt die gezeigten Indexfelder ein, mapFelder zeigt bis " + LIMIT.mapSpalten + " Map-Felder je Treffer (eine Abfrage je Treffer).",
  { maske: { type: "string", description: "Maskenname oder -ID, z. B. 'Rechnung'" },
    felder: { type: "object", additionalProperties: { type: "string" }, description: "Feldgruppe -> Wert, z. B. {\"NACHNAME\": \"Mustermann\"}" },
    name: { type: "string", description: "Kurzbezeichnung, Platzhalter * erlaubt" },
    ordner: { type: "string", description: "Optional: nur unterhalb dieses Ordners (beliebig tief)" },
    max: { type: "integer", description: "Treffer je Seite, Standard 20, hoechstens " + LIMIT.suche },
    ab: { type: "integer", description: "Startindex der Seite, Standard 0; fuer die naechste Seite den Wert aus naechsteSeite" },
    gesamt: { type: "boolean", description: "true = Gesamtzahl der Treffer mitliefern" },
    spalten: { type: "array", items: { type: "string" }, description: "Nur diese Indexfelder (Feldgruppen) zeigen; leer = alle gefuellten" },
    mapFelder: { type: "array", items: { type: "string" }, description: "Map-Felder je Treffer, exakte Schluessel, z. B. [\"IMP_NACHGEZOGEN\"]" } },
  [], function (a) {
    var nm = trim(a.name), keysN = 0;
    for (var k0 in (a.felder || {})) keysN++;
    if (keysN === 0 && nm.replace(/[*?%]/g, "").length < 3) fail("Bitte mindestens ein Feld oder einen Namen mit 3 Zeichen ohne Platzhalter angeben.");
    var ab = a.ab === undefined || a.ab === null ? 0 : parseInt(a.ab, 10);
    if (!(ab >= 0)) fail("ab: ganze Zahl ab 0.");
    if (ab > LIMIT.blaettern) fail("ab hoechstens " + LIMIT.blaettern + ". Die Suche enger fassen (Feld, Ordner).");
    var mk = [], sp = null, i;
    if (a.mapFelder !== undefined && a.mapFelder !== null) {
      if (!(a.mapFelder instanceof Array)) fail("mapFelder: Liste von Schluesseln.");
      for (i = 0; i < a.mapFelder.length; i++) { var t = trim(a.mapFelder[i]); if (!t || /[*?%]/.test(t)) fail("mapFelder: exakte Schluessel ohne Platzhalter."); mk.push(t); }
      if (mk.length > LIMIT.mapSpalten) fail("Hoechstens " + LIMIT.mapSpalten + " mapFelder.");
    }
    if (a.spalten !== undefined && a.spalten !== null) {
      if (!(a.spalten instanceof Array)) fail("spalten: Liste von Feldgruppen.");
      sp = {}; for (i = 0; i < a.spalten.length; i++) sp[trim(a.spalten[i]).toUpperCase()] = true;
    }
    var fi = suchInfoFelder(a);
    var max = cap(a.max, 20, LIMIT.suche), r = findSeite(fi, ab, max, IXC.SordC.mbAll, a.gesamt === true), res = [];
    var mkArr = mk.length ? java.lang.reflect.Array.newInstance(java.lang.String, mk.length) : null;
    for (i = 0; i < mk.length; i++) mkArr[i] = mk[i];
    for (i = 0; i < r.sords.length; i++) {
      var o = brief(r.sords[i]), f = indexFields(r.sords[i]);
      if (sp) f = f.filter(function (x) { return sp[S(x.feld).toUpperCase()]; });
      o.felder = f;
      if (mkArr) { try { o.map = mapSpalten(S(r.sords[i].getId()), mkArr); } catch (e) { if (isSessionError(e)) throw e; o.map = { fehler: errText(e) }; } }
      res.push(o);
    }
    var out = { treffer: res.length, ab: ab, mehrVorhanden: r.mehr };
    if (r.gesamt !== null) out.gesamt = r.gesamt;
    if (r.mehr) out.naechsteSeite = ab + res.length;
    if (r.mehr && ab + res.length > LIMIT.blaettern) out.hinweis = "Ab " + LIMIT.blaettern + " wird nicht weiter geblaettert; Suche enger fassen.";
    out.ergebnisse = res;
    return out;
  });

tool("elo_list", "Listet den direkten Inhalt eines Ordners (eine Ebene).",
  { ordner: P_OBJ, max: { type: "integer", description: "Standard 100, hoechstens " + LIMIT.liste } },
  ["ordner"], function (a) {
    var o = sordOf(a.ordner);
    if (!isFolder(o)) fail("Kein Ordner: " + S(o.getName()));
    var fi = new IXC.FindInfo(), fc = new IXC.FindChildren();
    fc.setParentId(S(o.getId())); fc.setEndLevel(1); fi.setFindChildren(fc);
    var r = findSords(fi, cap(a.max, 100, LIMIT.liste), IXC.SordC.mbLean), res = [];
    for (var i = 0; i < r.sords.length; i++) res.push(brief(r.sords[i]));
    return { ordner: S(o.getName()), id: S(o.getId()), pfad: pathOf(o), eintraege: res.length, mehrVorhanden: r.mehr, inhalt: res };
  });

tool("elo_get_object", "Metadaten eines Objekts: Name, Maske, Pfad, Eigentuemer, Daten, alle gefuellten Indexfelder, aktuelle Version, Link.",
  { objekt: P_OBJ }, ["objekt"], function (a) {
    var s = sordOf(a.objekt), o = brief(s);
    o.guid = S(s.getGuid()); o.pfad = pathOf(s); o.eigentuemer = S(s.getOwnerName()); o.ablagedatum = S(s.getIDateIso());
    o.zusatztext = S(s.getDesc()).substring(0, 2000); o.link = link(s); o.felder = indexFields(s);
    try { o.farbe = farbeKurz(s.getKind()); } catch (e) { o.farbe = { id: Number(s.getKind()) }; }
    var lock = S(s.getLockName()); if (lock) o.gesperrtVon = lock;
    if (!isFolder(s)) {
      var v = versionsOf(S(s.getId()));
      o.versionen = v.docs.length;
      for (var i = 0; i < v.docs.length; i++) if (v.docs[i].isWorkVersion()) o.aktuelleVersion = versionInfo(v.docs[i]);
    }
    return o;
  });

tool("elo_get_versions", "Versionsliste eines Dokuments, neueste zuerst.",
  { objekt: P_OBJ }, ["objekt"], function (a) {
    var v = versionsOf(a.objekt), res = [];
    if (isFolder(v.sord)) fail("Ordner haben keine Versionen.");
    for (var i = 0; i < v.docs.length; i++) res.push(versionInfo(v.docs[i]));
    return { id: S(v.sord.getId()), name: S(v.sord.getName()), versionen: res };
  });

/* Eine kurze Leseprobe nur auf Wunsch. Der IX garantiert fuer fulltextContent keine Groesse.
   Auch wenn der Server die Bereichsangabe ignoriert, nur den Anfang lesen. */
function volltextProbe(ft, max) {
  var limit = 4 * (max + 1) + 3;
  try {
    var stream = ELO.connect().download(ft.getUrl(), 0, limit), bytes;
    try { bytes = stream.readNBytes(limit); } finally { stream.close(); }
    var utf16 = bytes.length >= 2 && ((bytes[0] === -1 && bytes[1] === -2) || (bytes[0] === -2 && bytes[1] === -1));
    var text = S(new java.lang.String(bytes, utf16 ? "UTF-16" : "UTF-8")).replace(/^\ufeff/, "");
    var teil = text.substring(0, max).replace(/[\ud800-\udbff]$/, "");
    return { text: teil, abgeschnitten: teil.length < text.length };
  } catch (e) {
    // Downloadfehler koennen die URL mitsamt Sitzung enthalten. Keine Rohmeldung ausgeben.
    return { fehler: "ELO-Volltext nicht lesbar. Die Referenz allein belegt keinen abrufbaren Text." };
  }
}

tool("elo_get_fulltext",
  "Volltextdiagnose fuer ein Dokument: IX-Kennzeichen fulltext (Aufnahme) und fulltextDone (auch bei false sind Treffer moeglich) am Objekt, " +
  "ELO-Volltextreferenz der gewaehlten Version. Keine iSearch-Abfrage. Nur mit maxZeichen > 0 eine Leseprobe, nie die Originaldatei.",
  { objekt: P_OBJ,
    versionId: { type: "string", description: "Optional: Version aus elo_get_versions, sonst die Arbeitsversion. Objektkennzeichen gelten nicht je Version." },
    maxZeichen: { type: "integer", minimum: 0, maximum: 2000, description: "0 (Standard): nur Metadaten. 1 bis 2000: Anfang des unverschluesselten ELO-Volltexts mitlesen." } },
  ["objekt"], function (a) {
    var max = a.maxZeichen === undefined ? 0 : a.maxZeichen;
    if (typeof max !== "number" || max !== Math.floor(max) || max < 0 || max > 2000) fail("maxZeichen: ganze Zahl von 0 bis 2000.");
    var v = dokumentVersion(a), s = v.sord, d = v.doc, details = s.getDetails();
    var flags = { fulltext: details && details.isFulltext ? !!details.isFulltext() : null,
                  fulltextDone: details && details.isFulltextDone ? !!details.isFulltextDone() : null };
    var ft = d.getFulltextContent ? d.getFulltextContent() : undefined;
    var info = { referenz: ft === undefined ? null : !!ft };
    var out = { id: S(s.getId()), name: S(s.getName()), objektKennzeichen: flags,
                versionId: S(d.getId()), aktuell: !!d.isWorkVersion(), endung: S(d.getExt()),
                eloVolltext: info, iSearch: "nicht geprueft" };
    if (d.getLanguage && trim(d.getLanguage())) out.dokumentsprache = S(d.getLanguage());
    if (ft) {
      info.endung = S(ft.getExt());
      info.inhaltstyp = S(ft.getContentType());
      info.downloadAngeboten = !!trim(ft.getUrl());
      info.verschluesselt = !!(ft.getEncryptionSet() || d.getEncryptionSet());
      if (max && info.downloadAngeboten && !info.verschluesselt) info.leseprobe = volltextProbe(ft, max);
    }
    if (max && !info.leseprobe) info.leseprobe = { fehler: info.verschluesselt ? "Keine Leseprobe bei Verschluesselung." : "Kein Volltextdownload angeboten." };
    out.hinweis = (flags.fulltext === false ? "Volltextaufnahme am Objekt ausgeschaltet. " : "") +
      (info.referenz === false ? "IX liefert fuer diese Version keine Volltextreferenz. " : "") +
      "Die Kennzeichen gelten fuer das Objekt, nicht je Version. Auch bei fulltextDone=false sind Treffer moeglich. " +
      "Suchbarkeit separat mit elo_search im Bereich volltext pruefen.";
    return out;
  });

tool("elo_get_text",
  "Text aus der Originaldatei: PDF (mit Textebene), DOCX, XLSX, PPTX, XLS, EML und Textdateien. Kein OCR. " +
  "Fuer ELOs Volltext und Verarbeitungsstand elo_get_fulltext verwenden. Hoechstens " + LIMIT.textZeichen + " Zeichen.",
  { objekt: P_OBJ,
    versionId: { type: "string", description: "Optional: bestimmte Version aus elo_get_versions, sonst die aktuelle" },
    maxZeichen: { type: "integer", description: "Standard 20000, hoechstens " + LIMIT.textZeichen },
    abZeichen: { type: "integer", description: "Optional: ab dieser Stelle weiterlesen" } },
  ["objekt"], function (a) {
    var v = dokumentVersion(a), s = v.sord, d = v.doc;
    if (Number(S(d.getSize())) > LIMIT.dateiBytes) fail("Datei zu gross (" + S(d.getSize()) + " Bytes).");
    var bytes;
    try { bytes = readAll(ELO.connect().download(d.getUrl(), 0, -1), LIMIT.dateiBytes); }
    catch (e) {
      if (e && e.userError) throw e;
      fail("Datei auf dem Server nicht ladbar (Ablagepfad " + S(d.getPathId()) + "): " + errText(e));
    }
    var text = extractText(bytes, d.getExt());
    if (text === null) fail("Format ." + S(d.getExt()) + " wird nicht ausgelesen (moeglich: pdf, docx, xlsx, pptx, xls, eml, Textdateien).");
    text = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n");
    var ab = Math.max(0, parseInt(a.abZeichen, 10) || 0), max = cap(a.maxZeichen, 20000, LIMIT.textZeichen);
    var teil = text.substring(ab, ab + max);
    return { id: S(s.getId()), name: S(s.getName()), versionId: S(d.getId()), endung: S(d.getExt()),
             zeichenGesamt: text.length, ab: ab, bis: ab + teil.length, abgeschnitten: ab + teil.length < text.length,
             hinweis: trim(text) === "" ? "Kein Text gefunden - vermutlich Scan ohne Textebene." : "", text: teil };
  });

tool("elo_user_rights", "Wirksame Funktionsrechte eines ELO-Benutzers mit Herkunft (direkt oder ueber welche Gruppe), dazu alle Gruppen. Rechte nur ueber Gruppen sind markiert (nurUeberGruppe) und werden gewarnt. Ohne Angabe: eigenes Konto. Setzen: elo_user_rights_set.",
  { benutzer: { type: "string", description: "Name ('Nachname, Vorname'), Anmeldename oder ID" } },
  [], function (a) {
    var who = trim(a.benutzer) || S(ELO.connect().getLoginResult().getUser().getId()), u;
    try { u = ELO.ix().checkoutUser(who, IXC.CheckoutUsersC.BY_IDS_RAW, IXC.LockC.NO); }
    catch (e) { fail("Benutzer nicht gefunden: " + who); }
    var groups = allGroups(u), res = { benutzer: S(u.getName()), id: S(u.getId()), letzteAnmeldung: S(u.getLastLoginIso()), rechte: [], gruppen: [] };
    function collect(prefix, getter, direct, block) {
      var t = flagTable(prefix);
      for (var i = 0; i < t.length; i++) {
        var bit = t[i][1], src = [];
        if ((direct & bit) !== 0) src.push("direkt");
        for (var g = 0; g < groups.length; g++) if ((groups[g].info[getter]() & bit) !== 0) src.push(S(groups[g].info.getName()));
        if (src.length === 0) continue;
        var r = { recht: t[i][0].substring(prefix.length), herkunft: src };
        if ((block & bit) !== 0 && (direct & bit) === 0) r.hinweis = "wird laut ELO nicht von Gruppen geerbt";
        res.rechte.push(r);
      }
    }
    collect("FLAG_", "getFlags", u.getFlags(), notInherited("FLAGS_NOT_TO_INHERIT"));
    collect("FLAG2_", "getFlags2", u.getFlags2(), notInherited("FLAGS2_NOT_TO_INHERIT"));
    for (var i = 0; i < groups.length; i++) res.gruppen.push({ id: S(groups[i].info.getId()), name: S(groups[i].info.getName()), verschachtelt: groups[i].ueber });
    /* Rechte nur ueber Gruppen: dem Admin-Ticket der IX-Skripte (z. B. Dienstkonto) reicht das nicht immer. */
    var nurGruppe = [];
    for (var r = 0; r < res.rechte.length; r++) if (res.rechte[r].herkunft.indexOf("direkt") < 0) { res.rechte[r].nurUeberGruppe = true; nurGruppe.push(res.rechte[r].recht); }
    if (nurGruppe.length) res.warnung = nurGruppe.length + " Recht(e) nur ueber Gruppen (" + nurGruppe.slice(0, 12).join(", ") + (nurGruppe.length > 12 ? " ..." : "") + "). " +
      "Fuer normale Anmeldungen reicht das. IX-Skripte mit Admin-Ticket (Dienstkonto) pruefen manche Rechte aber nur direkt am Konto (Befund: Stichwortlisten bearbeiten, ix.log 'Access denied'). " +
      "Dann direkt setzen mit elo_user_rights_set; es wirkt nach dem Leeren des Benutzer-Zwischenspeichers.";
    return res;
  });

var NODE_TYPE = { 1: "Start", 2: "Person", 3: "Verteiler", 4: "Entscheidung", 5: "Sammler", 6: "Ende", 7: "Zyklus", 8: "Serveruebergabe", 9: "Subworkflow" };
var WF_ART = { vorlage: "TEMPLATE", aktiv: "ACTIVE", beendet: "FINISHED" };

tool("elo_workflow_templates", "Listet alle Workflow-Vorlagen (ID, Name, Eigentuemer).", {}, [], function () {
  var fwi = new IXC.FindWorkflowInfo(); fwi.setType(IXC.WFTypeC.TEMPLATE); fwi.setName("*");
  var fr = ELO.ix().findFirstWorkflows(fwi, 300, IXC.WFDiagramC.mbLean), res = [], begrenzt;
  try { begrenzt = workflowGrenze(fr); var w = fr.getWorkflows() || []; for (var i = 0; i < w.length; i++) res.push({ id: S(w[i].getId()), name: S(w[i].getName()), eigentuemer: S(w[i].getOwnerName()) }); }
  finally { try { ELO.ix().findClose(fr.getSearchId()); } catch (e) {} }
  res.sort(function (x, y) { return x.name < y.name ? -1 : (x.name > y.name ? 1 : 0); });
  return { vorlagen: res.length, liste: res, unvollstaendig: begrenzt };
});

function workflowDetail(id, art, ohneKonfig) {
  var wf = ELO.ix().checkoutWorkFlow(S(id), IXC.WFTypeC[WF_ART[art]], IXC.WFDiagramC.mbAll, IXC.LockC.NO);
  var res = { id: S(wf.getId()), name: S(wf.getName()), art: art, eigentuemer: S(wf.getOwnerName()), objekt: S(wf.getObjId()), knoten: [], verbindungen: [] };
  if (art !== "vorlage") { res.vorlage = S(wf.getTemplateId()); res.gestartet = S(wf.getStartDateIso()); }
  var nodes = wf.getNodes(), byId = {};
  for (var i = 0; i < nodes.length; i++) {
    var n = nodes[i]; if (n.getType() === 0) continue;
    byId[S(n.getId())] = S(n.getName());
    var k = { id: S(n.getId()), typ: NODE_TYPE[n.getType()] || ("Typ " + n.getType()), name: S(n.getName()) };
    if (S(n.getUserName())) k.bearbeiter = S(n.getUserName());
    if (S(n.getOnExit())) k.endeSkript = S(n.getOnExit());
    if (S(n.getOnEnter())) k.startSkript = S(n.getOnEnter());
    if (S(n.getFormSpec())) k.formular = S(n.getFormSpec());
    try { if (S(n.getYesNoCondition())) k.bedingung = S(n.getYesNoCondition()); } catch (e) {}
    try { if (n.getSubTemplateId() > 0) k.subworkflow = S(n.getSubTemplateId()); } catch (e) {}
    if (!ohneKonfig && trim(n.getProperties())) k.konfiguration = trim(n.getProperties()).substring(0, 4000);
    if (art !== "vorlage") {
      if (S(n.getEnterDateIso())) k.betreten = S(n.getEnterDateIso());
      if (S(n.getExitDateIso())) k.verlassen = S(n.getExitDateIso());
      k.aktiv = !!S(n.getEnterDateIso()) && !S(n.getExitDateIso());
      if (k.aktiv && n.getType() === IXC.WFNodeC.TYPE_PERSONNODE) k.personenKnoten = true;
    }
    res.knoten.push(k);
  }
  try {
    var as = wf.getMatrix().getAssocs();
    for (var j = 0; j < as.length; j++) res.verbindungen.push({ von: S(as[j].getNodeFrom()), nach: S(as[j].getNodeTo()) });
  } catch (e) {}
  return res;
}

tool("elo_workflow",
  "Zeigt einen Workflow im Detail: Knoten (Typ, Bearbeiter, Skripte, Formular, JSON-Konfiguration), Verbindungen; bei laufenden/beendeten zusaetzlich Ein- und Austrittszeiten.",
  { id: { type: "string", description: "Workflow- bzw. Vorlagen-ID (aus elo_workflow_templates, elo_workflows_of_object oder elo_my_tasks)" },
    art: { type: "string", enum: ["vorlage", "aktiv", "beendet"], description: "Standard vorlage" },
    ohneKonfiguration: { type: "boolean", description: "JSON-Konfiguration der Knoten weglassen (kuerzere Antwort)" } },
  ["id"], function (a) { return workflowDetail(a.id, a.art || "vorlage", !!a.ohneKonfiguration); });

tool("elo_workflows_of_object",
  "Workflows zu genau einem Objekt. Laufende mit ihren aktiven Knoten; beendete nur auf Wunsch. Abfragen ueber alle Workflows sind gesperrt, sie koennen den Indexserver ueberlasten.",
  { objekt: P_OBJ, beendete: { type: "boolean", description: "Beendete statt laufende Workflows" } },
  ["objekt"], function (a) {
    var s = sordOf(a.objekt);
    var fwi = new IXC.FindWorkflowInfo(); fwi.setType(a.beendete ? IXC.WFTypeC.FINISHED : IXC.WFTypeC.ACTIVE); fwi.setObjId(S(s.getId()));
    var fr = ELO.ix().findFirstWorkflows(fwi, LIMIT.workflows, IXC.WFDiagramC.mbLean), res = [];
    var unvollstaendig;
    try {
      unvollstaendig = workflowGrenze(fr);
      var w = fr.getWorkflows() || [];
      for (var i = 0; i < w.length; i++) res.push({ id: S(w[i].getId()), name: S(w[i].getName()), vorlage: S(w[i].getTemplateId()),
                                                    gestartet: S(w[i].getStartDateIso()), eigentuemer: S(w[i].getOwnerName()) });
    } finally { try { ELO.ix().findClose(fr.getSearchId()); } catch (e) {} }
    if (!a.beendete) {
      for (var j = 0; j < res.length && j < LIMIT.aktiveKnoten; j++) {
        var d = workflowDetail(res[j].id, "aktiv", true), akt = [];
        for (var k = 0; k < d.knoten.length; k++) if (d.knoten[k].aktiv) akt.push({ knoten: d.knoten[k].name, personenKnoten: d.knoten[k].personenKnoten, bearbeiter: d.knoten[k].bearbeiter || "", seit: d.knoten[k].betreten });
        res[j].aktiveKnoten = akt;
      }
    }
    return { objekt: S(s.getName()), id: S(s.getId()), art: a.beendete ? "beendet" : "aktiv", workflows: res, unvollstaendig: unvollstaendig };
  });

tool("elo_my_tasks", "Eigene offene Aufgaben wie im Aufgabenbereich des Clients (auch ueber Gruppen), neueste zuerst: Workflow-Aufgaben und Wiedervorlagen " +
  "(art workflow bzw. wiedervorlage; Wiedervorlagen auch kuenftige, mit faellig). wiedervorlagen=false nur Workflow-Aufgaben.",
  { max: { type: "integer", description: "Standard 30, hoechstens " + LIMIT.aufgaben },
    wiedervorlagen: { type: "boolean", description: "Wiedervorlagen mitliefern, Standard true" } },
  [], function (a) {
    var mitWv = a.wiedervorlagen !== false;
    var fti = new IXC.FindTasksInfo(); fti.setInclWorkflows(true); fti.setInclGroup(true); fti.setInclReminders(mitWv); alleTaskPrios(fti);
    if (mitWv) fti.setSordZ(IXC.SordC.mbMin);
    var fr = ELO.ix().findFirstTasks(fti, cap(a.max, 30, LIMIT.aufgaben)), res = [], nWf = 0, nWv = 0;
    try {
      var t = fr.getTasks();
      for (var i = 0; t && i < t.length; i++) {
        var n = t[i].getWfNode(), r = mitWv ? t[i].getReminder() : null;
        if (n) {
          nWf++;
          res.push({ art: "workflow", workflowId: S(n.getFlowId()), workflow: S(n.getFlowName()), knoten: S(n.getNodeName()), knotenId: S(n.getNodeId()),
                     objektId: S(n.getObjId()), objekt: S(n.getObjName()), bearbeiter: S(n.getUserName()),
                     seit: S(n.getActivateDateIso()), frist: S(n.getTimeLimitIso()), ueberfaellig: !!n.isOverTimeLimit() });
        } else if (r) {
          nWv++;
          var w = wvKurz(r, t[i].getSord()), e = { art: "wiedervorlage" };
          for (var k in w) e[k] = w[k];
          res.push(e);
        }
      }
      return { aufgaben: res.length, workflows: nWf, wiedervorlagen: mitWv ? nWv : undefined, mehrVorhanden: !!fr.isMoreResults(), liste: res };
    } finally { try { ELO.ix().findClose(fr.getSearchId()); } catch (e) {} }
  });

/* ---------- Ausfuehrung ---------- */

function errText(e) {
  if (e && e.userError) return e.userError;
  var s = S(e && e.javaException ? e.javaException : e);
  var m = /\[ELOIX:(\d+)\]([^\[]*)/.exec(s);
  return m ? "ELOIX:" + m[1] + " " + trim(m[2]) : s.substring(0, 500);
}

function isSessionError(e) { return /ELOIX:(2001|5005)|INVALID_SESSION|ticket.*(invalid|expired)|Session.*(expired|abgelaufen)/i.test(S(e && e.javaException ? e.javaException : e)); }

function callTool(name, args) {
  var h = HANDLERS[name];
  if (!h) return { content: [{ type: "text", text: "Unbekanntes Werkzeug: " + name }], isError: true };
  args = args || {};
  if (args.archiv !== undefined && args.archiv !== null) {
    // Den Parameter selbst sieht kein Werkzeug (und kein Token-Vergleich); hier nur pruefen, dass der Aufruf hierher gehoert.
    var gewuenscht = trim(args.archiv);
    delete args.archiv;
    if (gewuenscht && !mehrereArchive())
      return { content: [{ type: "text", text: "Fehler: Es ist nur ein Archiv eingerichtet, der Parameter archiv entfaellt." }], isError: true };
    if (gewuenscht && gewuenscht.toLowerCase() !== ARCHIV_NAME.toLowerCase())
      return { content: [{ type: "text", text: "Fehler: Dieser Prozess bedient das Archiv '" + ARCHIV_NAME + "', nicht '" + gewuenscht + "'." }], isError: true };
  }
  if (!stufeFrei(h.stufe)) return { content: [{ type: "text", text: "Fehler: Werkzeug " + name + freischaltHinweis(h.stufe) }], isError: true };
  var fn = h.fn;
  var t0 = java.lang.System.currentTimeMillis();
  try {
    var r;
    try { r = fn(args); }
    catch (e) {
      // Schreibende Werkzeuge nie automatisch wiederholen - sonst droht doppelte Ausfuehrung.
      if (h.schreibt || !isSessionError(e)) throw e;
      log("Sitzung abgelaufen, melde neu an");
      ELO.close(); r = fn(args);
    }
    log(name + " ok (" + (java.lang.System.currentTimeMillis() - t0) + " ms)");
    if (name === "elo_pdf_page") return { content: [{ type: "text", text: JSON.stringify(r.info) },
      { type: "image", mimeType: "image/png", data: r.png }] };
    return { content: [{ type: "text", text: JSON.stringify(r, null, 1) }] };
  } catch (e) {
    log(name + " FEHLER " + errText(e));
    return { content: [{ type: "text", text: "Fehler: " + errText(e) }], isError: true };
  }
}

function anweisungen() {
  var archiv = trim(java.lang.System.getenv("ELO_MCP_ARCHIV")), t;
  if (mehrereArchive()) {
    var teile = [];
    for (var i = 0; i < ARCHIVE.length; i++)
      teile.push("'" + S(ARCHIVE[i].name) + "'" + (i === 0 ? " (Standard)" : "") + (ARCHIVE[i].text ? " = " + S(ARCHIVE[i].text) : "") + ", Stufen " + S(ARCHIVE[i].stufen));
    t = ARCHIVE.length + " ELO-Archive, Zugriff mit den Rechten des angemeldeten Benutzers: " + teile.join("; ") + ". " +
        "Jedes Werkzeug hat den Parameter archiv, ohne Angabe gilt '" + S(ARCHIVE[0].name) + "'. Das Archiv nur wechseln, wenn der Anwender es will, " +
        "und in der Antwort nennen. Objekt-IDs, Masken und Vorlagen gelten nur im jeweiligen Archiv. " +
        "Eng suchen (Ordner, Maske, Felder), keine Massenabfragen. Workflows nur zu einem Objekt oder per ID.";
  } else {
    t = "ELO-Archiv" + (archiv ? " " + archiv : "") + ", Zugriff mit den Rechten des angemeldeten Benutzers (Stufen: " + stufenText() + "). " +
        "Eng suchen (Ordner, Maske, Felder), keine Massenabfragen. Workflows nur zu einem Objekt oder per ID.";
  }
  if (SCHREIBEN_ERLAUBT || BAUEN_ERLAUBT)
    t += " Schreibende Werkzeuge arbeiten zweistufig: erster Aufruf ohne token liefert eine Vorschau und ein token; " +
         "erst der zweite Aufruf mit denselben Argumenten plus token fuehrt aus. Die Vorschau dem Anwender zeigen " +
         "und seine Zustimmung abwarten, bevor das token benutzt wird.";
  return t;
}

function handle(msg) {
  var id = msg.id, m = S(msg.method);
  if (m === "initialize") {
    var pv = msg.params && msg.params.protocolVersion ? S(msg.params.protocolVersion) : "2025-06-18";
    return { jsonrpc: "2.0", id: id, result: { protocolVersion: pv, capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      instructions: anweisungen() } };
  }
  if (m === "ping") return { jsonrpc: "2.0", id: id, result: {} };
  if (m === "tools/list") return { jsonrpc: "2.0", id: id, result: { tools: freieWerkzeuge() } };
  if (m === "tools/call") return { jsonrpc: "2.0", id: id, result: callTool(S(msg.params.name), msg.params.arguments) };
  if (m.indexOf("notifications/") === 0) return null;
  if (id === undefined || id === null) return null;
  return { jsonrpc: "2.0", id: id, error: { code: -32601, message: "Methode nicht unterstuetzt: " + m } };
}
