/*
 * elo-mcp-bauen.js - Stufe 3 des ELO-MCP-Servers: Eigenentwicklungen bauen.
 * Wird nach elo-mcp-schreiben.js geladen (nutzt zweiSchritte, protokoll, ...).
 *
 *   elo_workflow_export      Vorlage als Bauplan (JSON, Format in docs/BAUPLAN.md)
 *   elo_workflow_build       Vorlage aus Bauplan anlegen oder ersetzen (ID bleibt), mit Pruefungen
 *   elo_script_update        Neue Version eines Skript-/Regel-/Formulardokuments unter Administration
 *   elo_script_create        Neues Skript-/Regel-/Formulardokument unter Administration
 *
 * Nur mit ELO_MCP_BAUEN=1 (Schalter -Bauen in elo-mcp.ps1), am besten nur gegen ein
 * Testarchiv. Neu laden (ELOas, IX-Skripte) und Formulardesigner "Aktualisieren" bleiben
 * Handarbeit.
 *
 * Eingebaute Pruefungen, alle aus echten Stoerungen:
 *   - Sammelknoten ohne festen Zaehler (0 leitet beim ersten Vorgaenger weiter, -1 haengt bei IF-Zweigen)
 *   - Personenknoten ohne Weiterleitungs-Kante (der Vorgang bleibt dort haengen)
 *   - IX-Skript mit nicht aufloesbarem Include oder "//@include" ausserhalb der Kopfzeilen
 *     stoppt den ganzen Skript-Motor des Indexservers
 *   - IX-Skripte werden als cp1252 gelesen: Nicht-ASCII nur als \uXXXX
 */
var WFC = IXC.WFNodeC;
var FUNC_ICON = "(B7E96A85-0C63-B6AD-42E5-BA9F0018F01F)";
var PERSON_ICON = "(E10E1000-E100-E100-E100-E10E10E10EE2)";

/* Parameter fuer verkettete Quellen (elo_script_update hier, elo_script_compare in elo-mcp-skripte.js). */
var P_QUELLEN = { type: "array", items: { type: "string" }, description: "Lokale Dateien (absolute Pfade) in der Reihenfolge, in der sie verkettet eingespielt werden, z. B. die QUELLEN eines Einspielskripts" };
var P_QUELLENLISTE = { type: "string", description: "Alternativ: Einspielskript mit 'QUELLEN = [...]' (z. B. tools\\<thema>\\ix-einspielen.js) oder Textdatei mit einem Pfad je Zeile; relative Pfade ab dem Ordner der Datei bzw. dessen Elternordner" };
var P_TRENNER = { type: "string", description: "Was nach jeder Quelldatei angehaengt wird, Standard \"\\n\" (wie die Einspielskripte); \"\" = nur aneinanderhaengen" };

function bauenPruefen() {
  if (!BAUEN_ERLAUBT) fail("Bauen" + freischaltHinweis(3));
}

function sicherungsOrdner() {
  var d = new java.io.File(new java.io.File(S(java.lang.System.getenv("LOCALAPPDATA")) || S(java.lang.System.getProperty("java.io.tmpdir")), "elo-mcp"), "sicherung");
  d.mkdirs();
  return d;
}
function zeitstempel() { return S(new java.text.SimpleDateFormat("yyyyMMdd-HHmmss").format(new java.util.Date())); }

/* ---------- Workflow: Vorlage <-> Bauplan ---------- */

function parseProps(p) {
  p = trim(p);
  if (!p) return undefined;
  try { return JSON.parse(p); } catch (e) { return p; }
}

function specFromWf(wf) {
  var spec = { name: S(wf.getName()), nodes: [], assocs: [] }, nicht = [];
  var nodes = wf.getNodes();
  for (var i = 0; i < nodes.length; i++) {
    var n = nodes[i], t = n.getType();
    if (t === 0) continue;
    if (t > 6) nicht.push(S(n.getId()) + " " + (NODE_TYPE[t] || ("Typ " + t)));
    var o = { id: n.getId(), type: t, name: S(n.getName()) };
    if (S(n.getLabel())) o.label = S(n.getLabel());
    try { if (trim(n.getComment())) o.comment = S(n.getComment()); } catch (e) {}
    if (t === WFC.TYPE_PERSONNODE) { o.user = S(n.getUserName()); o.userId = n.getUserId(); }
    if (S(n.getFormSpec())) o.form = S(n.getFormSpec());
    if (S(n.getOnEnter())) o.onEnter = S(n.getOnEnter());
    if (S(n.getOnExit())) o.onExit = S(n.getOnExit());
    if (S(n.getYesNoCondition())) o.cond = S(n.getYesNoCondition());
    var pr = parseProps(n.getProperties()); if (pr !== undefined) o.props = pr;
    var tl = n.getTimeLimit();
    if (tl > 0) o.timeLimitDays = Math.round(tl / 1440 * 100) / 100;
    try {
      var es = n.getTimeLimitEscalations();
      if (es && es.length && es[0].getUserId() >= 0 && S(es[0].getUserName())) o.escalateTo = [S(es[0].getUserName()), es[0].getUserId()];
    } catch (e) {}
    var fl = n.getFlags() & ~WFC.FLAG_WORKINGDAYS;
    if (fl) o.flags = fl;
    if (t === WFC.TYPE_COLLECTNODE || n.getNbOfDonesToExit() !== 0) o.dones = n.getNbOfDonesToExit();
    o.x = n.getPosX(); o.y = n.getPosY();
    spec.nodes.push(o);
  }
  var as = wf.getMatrix() ? wf.getMatrix().getAssocs() : [];
  for (var j = 0; as && j < as.length; j++) {
    var e = [as[j].getNodeFrom(), as[j].getNodeTo()], ty = -3;
    try { ty = as[j].getType(); } catch (x) {}
    if (ty === -1) e.push("ja"); else if (ty === -2) e.push("nein");
    spec.assocs.push(e);
  }
  return { spec: spec, nichtUnterstuetzt: nicht };
}

function vorlageNachName(name) {
  var fwi = new IXC.FindWorkflowInfo(); fwi.setType(IXC.WFTypeC.TEMPLATE); fwi.setName(name);
  var fr = ELO.ix().findFirstWorkflows(fwi, 10, IXC.WFDiagramC.mbLean), ids = [];
  try { var w = fr.getWorkflows(); for (var i = 0; i < w.length; i++) if (S(w[i].getName()) === name) ids.push(S(w[i].getId())); }
  finally { try { ELO.ix().findClose(fr.getSearchId()); } catch (e) {} }
  return ids;
}

var benutzerCache = {};
function benutzerName(id) {
  var k = S(id);
  if (benutzerCache[k] === undefined) {
    try { benutzerCache[k] = S(ELO.ix().checkoutUser(k, IXC.CheckoutUsersC.BY_IDS_RAW, IXC.LockC.NO).getName()); }
    catch (e) { benutzerCache[k] = null; }
  }
  return benutzerCache[k];
}

function formularName(form) {
  var m = /^\[?\s*([A-Za-z0-9_\-.]+)\s*\(/.exec(S(form));
  return m ? m[1] : null;
}

/* Prueft den Bauplan. Liefert { fehler: [], warn: [] } */
function pruefePlan(spec) {
  var f = [], w = [], byId = {}, succ = {}, pred = {};
  if (!spec || typeof spec !== "object") return { fehler: ["Bauplan fehlt."], warn: w };
  if (!trim(spec.name)) f.push("name fehlt.");
  if (!spec.nodes || !spec.nodes.length) f.push("nodes fehlt oder leer.");
  if (!spec.assocs) f.push("assocs fehlt.");
  if (f.length) return { fehler: f, warn: w };
  var starts = 0, enden = 0;
  for (var i = 0; i < spec.nodes.length; i++) {
    var n = spec.nodes[i];
    if (typeof n.id !== "number" || n.id < 0 || n.id > 999 || n.id !== Math.floor(n.id)) { f.push("Knoten-ID ungueltig: " + JSON.stringify(n.id)); continue; }
    if (byId[n.id]) f.push("Knoten-ID doppelt: " + n.id);
    byId[n.id] = n; succ[n.id] = []; pred[n.id] = [];
    if (!(n.type >= 1 && n.type <= 6)) f.push("Knoten " + n.id + ": Typ " + n.type + " wird nicht unterstuetzt (1 Start, 2 Person, 3 Verteiler, 4 Entscheidung, 5 Sammler, 6 Ende).");
    if (n.type === 1) starts++;
    if (n.type === 6) enden++;
    if (!trim(n.name)) f.push("Knoten " + n.id + " ohne Namen.");
    if (n.props !== undefined && typeof n.props === "string") { try { JSON.parse(n.props); } catch (e) { w.push("Knoten " + n.id + ": props ist kein gueltiges JSON und wird als Text gespeichert."); } }
  }
  if (starts !== 1) f.push("Genau ein Startknoten (Typ 1) noetig, gefunden: " + starts + ".");
  if (enden < 1) f.push("Mindestens ein Endknoten (Typ 6) noetig.");
  for (var a = 0; a < spec.assocs.length; a++) {
    var e = spec.assocs[a];
    if (!e || e.length < 2 || !byId[e[0]] || !byId[e[1]]) { f.push("Verbindung auf unbekannten Knoten: " + JSON.stringify(e)); continue; }
    if (e[2] !== undefined && e[2] !== "ja" && e[2] !== "nein") f.push("Verbindung " + JSON.stringify(e) + ": dritter Wert nur \"ja\" oder \"nein\".");
    if (e[0] === e[1]) w.push("Knoten " + e[0] + " verweist auf sich selbst.");
    succ[e[0]].push(e); pred[e[1]].push(e[0]);
  }
  if (f.length) return { fehler: f, warn: w };

  for (var id in byId) {
    var n = byId[id], s = succ[id];
    if (n.type !== 6 && s.length === 0) f.push("Knoten " + id + " '" + n.name + "' hat keinen Nachfolger - der Vorgang bleibt dort haengen.");
    if (n.type === 6 && s.length) w.push("Endknoten " + id + " hat Nachfolger.");
    if (s.length > 20) f.push("Knoten " + id + " hat mehr als 20 Nachfolger.");
    if (n.type === 4) {
      if (!trim(n.cond)) f.push("Entscheidung " + id + " '" + n.name + "' ohne Bedingung (cond).");
      var ja = 0, nein = 0; for (var k = 0; k < s.length; k++) { if (s[k][2] === "ja") ja++; if (s[k][2] === "nein") nein++; }
      if (!ja || !nein) w.push("Entscheidung " + id + " '" + n.name + "': " + (!ja ? "keine ja-Kante" : "keine nein-Kante") + ".");
      for (var k2 = 0; k2 < s.length; k2++) if (byId[s[k2][1]].type === 5) w.push("Entscheidung " + id + " haengt direkt am Sammler " + s[k2][1] + " - besser einen leeren Verteiler 'Uebersprungen' dazwischen (Zaehler-Falle).");
    }
    if (n.type === 5) {
      if (typeof n.dones !== "number" || n.dones === 0) f.push("Sammler " + id + " '" + n.name + "' braucht dones = Zahl der Zweige (" + pred[id].length + " Vorgaenger). Ohne Zaehler leitet ELO beim ersten fertigen Vorgaenger weiter.");
      else if (n.dones === -1) w.push("Sammler " + id + ": dones -1 wartet auch auf Knoten, die ein IF uebersprungen hat, und bleibt dann stehen. Fester Zaehler ist sicherer.");
      else if (n.dones > pred[id].length) f.push("Sammler " + id + ": dones " + n.dones + " ist groesser als die Zahl der Vorgaenger (" + pred[id].length + ") - wuerde nie weiterleiten.");
    }
    if (n.type === 2) {
      if (!trim(n.user)) f.push("Personenknoten " + id + " '" + n.name + "' ohne Bearbeiter (user).");
      else if (typeof n.userId === "number" && n.userId < -1) { /* Sonderbearbeiter: -2 Eigentuemer, -3 ignorieren, -4 Vorgesetzter */ }
      else if (typeof n.userId === "number" && n.userId >= 0) {
        var nm = benutzerName(n.userId);
        if (nm === null) f.push("Personenknoten " + id + ": Benutzer-ID " + n.userId + " gibt es nicht.");
        else if (nm !== S(n.user)) w.push("Personenknoten " + id + ": ID " + n.userId + " ist '" + nm + "', im Bauplan steht '" + n.user + "'. ID gilt.");
      } else {
        try { n.userId = ELO.ix().checkoutUser(S(n.user), IXC.CheckoutUsersC.BY_IDS_RAW, IXC.LockC.NO).getId(); w.push("Personenknoten " + id + ": Benutzer-ID " + n.userId + " zu '" + n.user + "' ergaenzt."); }
        catch (e) { f.push("Personenknoten " + id + ": Benutzer '" + n.user + "' nicht gefunden."); }
      }
    }
    if (n.escalateTo && benutzerName(n.escalateTo[1]) === null) f.push("Knoten " + id + ": Eskalation an unbekannte Benutzer-ID " + n.escalateTo[1] + ".");
    if (n.form) {
      var fn = formularName(n.form);
      if (!fn) w.push("Knoten " + id + ": Formularangabe '" + n.form + "' nicht im Muster [name(seite,...)].");
      else { try { sordOf("Administration/ELOwf Base/Forms/" + fn); } catch (e) { w.push("Knoten " + id + ": Formular '" + fn + "' unter Administration/ELOwf Base/Forms nicht gefunden."); } }
    }
    if (n.type === 3 && n.onExit && !/^sol\./.test(S(n.onExit))) w.push("Verteiler " + id + ": Ende-Skript '" + n.onExit + "' ist kein sol.*-Baustein.");
  }
  // Erreichbarkeit
  var startId = null; for (var id2 in byId) if (byId[id2].type === 1) startId = id2;
  var seen = {}, todo = [startId];
  while (todo.length) { var x = todo.pop(); if (seen[x]) continue; seen[x] = true; for (var q = 0; q < succ[x].length; q++) todo.push(S(succ[x][q][1])); }
  for (var id3 in byId) if (!seen[id3]) w.push("Knoten " + id3 + " '" + byId[id3].name + "' ist vom Start aus nicht erreichbar.");
  var back = {}, todo2 = [];
  for (var id4 in byId) if (byId[id4].type === 6) todo2.push(id4);
  while (todo2.length) { var y = todo2.pop(); if (back[y]) continue; back[y] = true; for (var r = 0; r < pred[y].length; r++) todo2.push(S(pred[y][r])); }
  for (var id5 in byId) if (!back[id5] && seen[id5]) f.push("Von Knoten " + id5 + " '" + byId[id5].name + "' fuehrt kein Weg zu einem Ende.");
  return { fehler: f, warn: w };
}

function norm(o) {
  var c = {};
  for (var k in o) if (k !== "x" && k !== "y") c[k] = o[k];
  return JSON.stringify(c, Object.keys(c).sort());
}

function planDiff(alt, neu) {
  var a = {}, n = {}, res = { neueKnoten: [], entfernteKnoten: [], geaenderteKnoten: [], neueKanten: [], entfernteKanten: [] };
  for (var i = 0; i < alt.nodes.length; i++) a[alt.nodes[i].id] = alt.nodes[i];
  for (var j = 0; j < neu.nodes.length; j++) n[neu.nodes[j].id] = neu.nodes[j];
  for (var k in n) {
    if (!a[k]) { res.neueKnoten.push(k + " " + n[k].name); continue; }
    var felder = [], keys = {};
    for (var f1 in a[k]) keys[f1] = 1; for (var f2 in n[k]) keys[f2] = 1;
    for (var f in keys) if (f !== "x" && f !== "y" && JSON.stringify(a[k][f]) !== JSON.stringify(n[k][f])) felder.push(f);
    if (felder.length) res.geaenderteKnoten.push(k + " " + n[k].name + ": " + felder.join(", "));
  }
  for (var k2 in a) if (!n[k2]) res.entfernteKnoten.push(k2 + " " + a[k2].name);
  function kanten(s) { var m = {}; for (var i = 0; i < s.assocs.length; i++) m[s.assocs[i][0] + ">" + s.assocs[i][1] + (s.assocs[i][2] ? " " + s.assocs[i][2] : "")] = 1; return m; }
  var ka = kanten(alt), kn = kanten(neu);
  for (var e in kn) if (!ka[e]) res.neueKanten.push(e);
  for (var e2 in ka) if (!kn[e2]) res.entfernteKanten.push(e2);
  return res;
}

function eskalationen(spec) {
  var arr = java.lang.reflect.Array.newInstance(java.lang.Class.forName("de.elo.ix.client.WFTimeLimit"), 2);
  for (var i = 0; i < 2; i++) {
    var e = new IXC.WFTimeLimit(); e.setUserId(-1); e.setUserName(""); e.setTimeLimit(0); e.setTimeLimitIso(""); arr[i] = e;
  }
  if (spec && spec.escalateTo && spec.timeLimitDays) {
    arr[0].setUserName(S(spec.escalateTo[0])); arr[0].setUserId(spec.escalateTo[1]); arr[0].setTimeLimit(Math.round(spec.timeLimitDays * 1440));
  }
  return arr;
}

/* Baut einen Knoten aus dem Bauplan. Bei Aktualisierung wird der vorhandene Knoten weiterverwendet,
   damit Eigenschaften ausserhalb des Bauplans (z. B. aus dem Designer) erhalten bleiben. */
function knotenBauen(spec, n) {
  n.setType(spec.type);
  n.setName(S(spec.name)); n.setLabel(S(spec.label || "")); n.setComment(S(spec.comment || ""));
  n.setOnEnter(S(spec.onEnter || "")); n.setOnExit(S(spec.onExit || "")); n.setYesNoCondition(S(spec.cond || ""));
  n.setFormSpec(S(spec.form || ""));
  n.setProperties(spec.props === undefined ? "" : (typeof spec.props === "string" ? spec.props : JSON.stringify(spec.props, null, 2)));
  n.setPosX(spec.x || 0); n.setPosY(spec.y || 0);
  var flags = spec.flags || 0;
  if (spec.type === WFC.TYPE_PERSONNODE) { n.setUserName(S(spec.user || "")); n.setUserId(typeof spec.userId === "number" ? spec.userId : -1); }
  else if (spec.type === WFC.TYPE_BEGINNODE) { n.setUserName("Eigent\u00fcmer"); n.setUserId(WFC.USERID_OWNER); }
  else { n.setUserName(""); n.setUserId(-1); }
  if (spec.type === WFC.TYPE_SPLITNODE && spec.onExit) n.setIconId(FUNC_ICON);
  else if (spec.type === WFC.TYPE_PERSONNODE) n.setIconId(PERSON_ICON);
  n.setTimeLimitEscalations(eskalationen(spec));
  if (spec.timeLimitDays) { n.setTimeLimit(Math.round(spec.timeLimitDays * 1440)); flags = flags | WFC.FLAG_WORKINGDAYS; } else n.setTimeLimit(0);
  n.setAllowActivate(true); n.setTag(-1); n.setDepartment2(-1);
  n.setFlags(flags);
  n.setNbOfDonesToExit(typeof spec.dones === "number" ? spec.dones : 0);
  return n;
}

function leererKnoten(i) {
  var n = new IXC.WFNode(); n.setId(i); n.setType(WFC.TYPE_NOTHING); n.setName(""); n.setUserId(-1); n.setUserName("");
  n.setTimeLimitEscalations(eskalationen(null)); n.setTag(-1); n.setDepartment2(-1);
  return n;
}

function sichereVorlage(id, suffix) {
  var opts = new IXC.WorkflowExportOptions(); opts.setFlowId(S(id)); opts.setCharacterSet("UTF-8");
  var fd = ELO.ix().exportWorkflow(opts);
  var f = new java.io.File(sicherungsOrdner(), "wf-" + id + "-" + zeitstempel() + suffix + ".ewf");
  var os = new java.io.FileOutputStream(f); try { os.write(fd.getData()); } finally { os.close(); }
  return S(f.getAbsolutePath());
}

function vorlageSchreiben(spec, updateId) {
  var wf, alt = null;
  if (updateId) {
    wf = ELO.ix().checkoutWorkFlow(S(updateId), IXC.WFTypeC.TEMPLATE, IXC.WFDiagramC.mbAll, IXC.LockC.YES);
    alt = wf.getNodes();
  } else {
    wf = ELO.ix().createWorkFlow(S(spec.name), IXC.WFTypeC.TEMPLATE);
  }
  try {
    var maxId = 0;
    for (var i = 0; i < spec.nodes.length; i++) if (spec.nodes[i].id > maxId) maxId = spec.nodes[i].id;
    if (alt) for (var i2 = 0; i2 < alt.length; i2++) if (alt[i2].getId() > maxId) maxId = alt[i2].getId();
    var size = maxId + 1, byId = {};
    for (var j = 0; j < spec.nodes.length; j++) byId[spec.nodes[j].id] = spec.nodes[j];
    var altById = {}; if (alt) for (var a = 0; a < alt.length; a++) altById[alt[a].getId()] = alt[a];
    var arr = java.lang.reflect.Array.newInstance(java.lang.Class.forName("de.elo.ix.client.WFNode"), size);
    for (var k = 0; k < size; k++) {
      var s = byId[k], vorhanden = altById[k];
      if (!s) { arr[k] = leererKnoten(k); continue; }
      var n = (vorhanden && vorhanden.getType() === s.type) ? vorhanden : leererKnoten(k);
      arr[k] = knotenBauen(s, n);
    }
    wf.setNodes(arr);
    var as = java.lang.reflect.Array.newInstance(java.lang.Class.forName("de.elo.ix.client.WFNodeAssoc"), spec.assocs.length);
    for (var e = 0; e < spec.assocs.length; e++) {
      var x = spec.assocs[e];
      as[e] = new IXC.WFNodeAssoc(x[0], x[1], x[2] === "ja" ? -1 : (x[2] === "nein" ? -2 : -3));
    }
    var m = new IXC.WFNodeMatrix(); m.setAssocs(as); wf.setMatrix(m);
    return S(ELO.ix().checkinWorkFlow(wf, IXC.WFDiagramC.mbAll, updateId ? IXC.LockC.YES : IXC.LockC.NO));
  } catch (err) {
    if (updateId) { try { ELO.ix().checkinWorkFlow(wf, IXC.WFDiagramC.mbOnlyLock, IXC.LockC.YES); } catch (e2) { log("Vorlage " + updateId + " entsperren fehlgeschlagen: " + e2); } }
    throw err;
  }
}

tool("elo_workflow_export",
  "Liest eine Workflow-Vorlage als Bauplan (JSON) im Format von elo_workflow_build: name, nodes (id, type, name, user/userId, form, onExit, cond, props, timeLimitDays, escalateTo, dones, x, y), assocs [von, nach, 'ja'|'nein']. Zum Aendern exportieren, anpassen, mit elo_workflow_build zurueckschreiben.",
  { vorlage: { type: "string", description: "Vorlagen-ID oder exakter Name" } }, ["vorlage"], function (a) {
    var wf = ELO.ix().checkoutWorkFlow(trim(a.vorlage), IXC.WFTypeC.TEMPLATE, IXC.WFDiagramC.mbAll, IXC.LockC.NO);
    var r = specFromWf(wf);
    var res = { vorlageId: S(wf.getId()), bauplan: r.spec };
    if (r.nichtUnterstuetzt.length) res.warnung = "Knotentypen ohne Bauunterstuetzung: " + r.nichtUnterstuetzt.join(", ") + " - diese Vorlage nicht mit elo_workflow_build zurueckschreiben.";
    return res;
  });

/* Bauplan aus dem Argument oder aus einer lokalen Datei. Der Inhalt geht in den Fingerabdruck:
   aendert sich die Datei zwischen Vorschau und Ausfuehrung, wird abgelehnt. */
function bauplanLesen(a) {
  if (a.bauplan !== undefined && a.bauplanDatei) fail("Entweder bauplan oder bauplanDatei angeben, nicht beides.");
  if (a.bauplanDatei) {
    var d = lokaleDatei(a.bauplanDatei), t = S(new java.lang.String(java.nio.file.Files.readAllBytes(d.file.toPath()), "UTF-8")).replace(/^\ufeff/, "");
    try { return JSON.parse(t); } catch (e) { fail("bauplanDatei ist kein gueltiges JSON: " + S(e.message || e)); }
  }
  if (a.bauplan === undefined || a.bauplan === null) fail("bauplan oder bauplanDatei fehlt.");
  return JSON.parse(JSON.stringify(a.bauplan));
}

tool("elo_workflow_build",
  "Legt eine Workflow-Vorlage aus einem Bauplan an oder ersetzt eine vorhandene (vorlageId; ID und Name bleiben, Sicherung vorher). Zweistufig. Prueft Start/Ende, Erreichbarkeit, Kanten, Personen, Formulare, Sammler-Zaehler. Laufende Vorgaenge behalten ihre alte Kopie der Vorlage. Nur mit -Bauen.",
  { bauplan: { type: "object", description: "Bauplan wie aus elo_workflow_export" },
    bauplanDatei: { type: "string", description: "Alternativ: lokale JSON-Datei mit dem Bauplan (UTF-8)" },
    vorlageId: { type: "string", description: "Zum Ersetzen einer vorhandenen Vorlage; leer = neu anlegen" },
    token: P_TOKEN },
  [], function (a) {
    bauenPruefen();
    return zweiSchritte("elo_workflow_build", a, function () {
      var spec = bauplanLesen(a), p = pruefePlan(spec), warn = p.warn.slice(), fp, diff = null, aktuell = null;
      if (p.fehler.length) fail("Bauplan fehlerhaft:\n- " + p.fehler.join("\n- ") + (warn.length ? "\nHinweise:\n- " + warn.join("\n- ") : ""));
      var gleich = vorlageNachName(S(spec.name));
      if (a.vorlageId) {
        var wf = ELO.ix().checkoutWorkFlow(trim(a.vorlageId), IXC.WFTypeC.TEMPLATE, IXC.WFDiagramC.mbAll, IXC.LockC.NO);
        if (S(wf.getName()) !== S(spec.name)) fail("Vorlage " + a.vorlageId + " heisst '" + S(wf.getName()) + "', der Bauplan '" + spec.name + "'. Umbenennen geht hier nicht.");
        if (S(wf.getLockName())) fail("Vorlage ist gesperrt von " + S(wf.getLockName()) + ".");
        aktuell = specFromWf(wf);
        if (aktuell.nichtUnterstuetzt.length) fail("Vorlage enthaelt Knotentypen ohne Bauunterstuetzung: " + aktuell.nichtUnterstuetzt.join(", "));
        diff = planDiff(aktuell.spec, spec);
        if (!diff.neueKnoten.length && !diff.entfernteKnoten.length && !diff.geaenderteKnoten.length && !diff.neueKanten.length && !diff.entfernteKanten.length) {
          warn.push("Keine inhaltliche Aenderung (hoechstens Positionen).");
        }
        warn.push("Laufende Vorgaenge dieser Vorlage aendern sich nicht - sie laufen mit ihrer Kopie der alten Vorlage weiter.");
        fp = "upd|" + S(wf.getId()) + "|" + norm({ s: JSON.stringify(aktuell.spec) });
      } else {
        if (gleich.length) fail("Es gibt schon eine Vorlage '" + spec.name + "' (" + gleich.join(", ") + "). Zum Ersetzen vorlageId angeben.");
        fp = "neu|" + S(spec.name);
      }
      var knoten = [];
      for (var k = 0; k < spec.nodes.length; k++) { var n = spec.nodes[k]; knoten.push(n.id + " " + (NODE_TYPE[n.type] || n.type) + " " + n.name + (n.user ? " (" + n.user + ")" : "") + (n.onExit ? " [" + n.onExit + "]" : "") + (n.form ? " " + n.form : "")); }
      var forms = []; for (var k2 = 0; k2 < spec.nodes.length; k2++) if (spec.nodes[k2].form) forms.push(spec.nodes[k2].form);
      if (forms.length) warn.push("Neue oder geaenderte Formulare erst nach 'Aktualisieren' im Formulardesigner sichtbar.");
      return { vorschau: { aktion: a.vorlageId ? "Vorlage ersetzen" : "Vorlage anlegen", vorlage: S(spec.name) + (a.vorlageId ? " [" + a.vorlageId + "]" : ""),
                           knoten: knoten, kanten: spec.assocs.length, aenderungen: diff },
               warnungen: warn, fp: fp + "|" + JSON.stringify(spec), spec: spec, updateId: a.vorlageId ? trim(a.vorlageId) : null };
    }, function (p) {
      var sich = p.updateId ? sichereVorlage(p.updateId, "-vorher") : null;
      var id = vorlageSchreiben(p.spec, p.updateId);
      var nach = sichereVorlage(id, "-nachher");
      var chk = ELO.ix().checkoutWorkFlow(id, IXC.WFTypeC.TEMPLATE, IXC.WFDiagramC.mbAll, IXC.LockC.NO), cn = chk.getNodes(), real = 0;
      for (var i = 0; i < cn.length; i++) if (cn[i].getType() !== 0) real++;
      return { vorlageId: id, name: S(chk.getName()), knotenGelesen: real, kantenGelesen: chk.getMatrix().getAssocs().length,
               sicherungVorher: sich, sicherungNachher: nach };
    });
  }, 3);

/* ---------- Skripte, Regeln, Formulare ---------- */

function dekodiere(bytes) {
  var dec = java.nio.charset.StandardCharsets.UTF_8.newDecoder();
  try { var s = S(dec.decode(java.nio.ByteBuffer.wrap(bytes)).toString()); return { text: s.replace(/^\ufeff/, ""), charset: "UTF-8", bom: s.charAt(0) === "\ufeff" }; }
  catch (e) { return { text: S(new java.lang.String(bytes, "windows-1252")), charset: "windows-1252", bom: false }; }
}

function kompiliere(src, name) {
  // ToolErrorReporter schreibt jede Meldung mit Zeile in den Puffer (eigener JavaAdapter-Reporter fuehrte zu StackOverflow).
  var cx = Packages.org.mozilla.javascript.Context.enter(), alt = cx.getErrorReporter();
  var puffer = new java.io.ByteArrayOutputStream();
  cx.setErrorReporter(new Packages.org.mozilla.javascript.tools.ToolErrorReporter(false, new java.io.PrintStream(puffer, true, "UTF-8")));
  try { cx.compileString(src, name, 1, null); return null; }
  catch (e) {
    var m = trim(S(puffer.toString("UTF-8"))).split(/\r?\n/).filter(function (l) { return trim(l) && !/^(js:)?\s*\.*\^\s*$/.test(l); }).slice(0, 6).join(" | ");
    return m || S(e.message || e).replace(/^.*?EvaluatorException:\s*/, "");
  }
  finally { cx.setErrorReporter(alt); Packages.org.mozilla.javascript.Context.exit(); }
}

function includePruefen(text, f, w) {
  var lines = text.split(/\r?\n/), kopf = true, incs = [];
  for (var i = 0; i < lines.length; i++) {
    var l = trim(lines[i]);
    if (kopf && (l === "" || /^\/\//.test(l))) { var m = /^\/\/@include\s+(\S+)/.exec(l); if (m) incs.push(m[1]); continue; }
    kopf = false;
    if (lines[i].indexOf("@include") >= 0) f.push("Zeile " + (i + 1) + ": '@include' ausserhalb der Kopfzeilen - der Indexserver liest das ueberall als Include und stoppt bei Fehlern den ganzen Skript-Motor.");
  }
  for (var k = 0; k < incs.length; k++) {
    var nm = incs[k].replace(/\.js$/i, ""), fi = new IXC.FindInfo(), fb = new IXC.FindByIndex(), fc = new IXC.FindChildren();
    fb.setName(nm); fi.setFindByIndex(fb);
    fc.setParentId(S(sordOf("Administration").getId())); fc.setEndLevel(-1); fi.setFindChildren(fc);
    var r = findSords(fi, 3, IXC.SordC.mbLean), da = false;
    for (var j = 0; j < r.sords.length; j++) if (S(r.sords[j].getName()) === nm) da = true;
    if (!da) f.push("Include '" + incs[k] + "' unter Administration nicht gefunden - wuerde den Skript-Motor stoppen.");
  }
  if (incs.length) w.push("Includes: " + incs.join(", ") + " (gefunden; ob sie aus diesem Ordner aufloesbar sind, haengt vom Paket ab - eigene Skripte gehoeren in ein Paket unter Business Solutions Custom mit Referenz in IndexServer Scripting Base/_ALL/business_solutions).");
}

/* Prueft Inhalt je nach Art. Liefert { fehler, warn, art } */
function pruefeSkript(text, ext, pfad) {
  var f = [], w = [], art = "Text";
  ext = S(ext).toLowerCase();
  if (/<ruleset[\s>]/.test(text)) {
    art = "ELOas-Regel";
    try {
      var dbf = javax.xml.parsers.DocumentBuilderFactory.newInstance();
      dbf.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
      var doc = dbf.newDocumentBuilder().parse(new org.xml.sax.InputSource(new java.io.StringReader(text)));
      var tags = ["script", "onstart", "onend", "condition"], n = 0;
      for (var t = 0; t < tags.length; t++) {
        var nl = doc.getElementsByTagName(tags[t]);
        for (var i = 0; i < nl.getLength(); i++) {
          var src = S(nl.item(i).getTextContent()); if (!trim(src)) continue; n++;
          var err = kompiliere(src, tags[t] + "#" + (i + 1)); if (err) f.push("<" + tags[t] + "> Nr. " + (i + 1) + ": " + err);
        }
      }
      w.push(n + " Skriptteile kompiliert (nur Syntax).");
    } catch (e) { f.push("XML nicht wohlgeformt: " + S(e.message || e)); }
  } else if (ext === "js" || /IndexServer Scripting Base|Business Solutions/.test(pfad) && /function|var |sol\.define/.test(text)) {
    art = "JavaScript";
    var err2 = kompiliere(text, "skript.js"); if (err2) f.push("Syntaxfehler: " + err2);
  } else if (ext === "json") {
    art = "JSON";
    try { JSON.parse(text); } catch (e) { f.push("JSON ungueltig: " + S(e.message || e)); }
  }
  if (/IndexServer Scripting Base|Business Solutions/.test(pfad) && art === "JavaScript") {
    includePruefen(text, f, w);
    if (/[^\x00-\x7f]/.test(text)) f.push("Nicht-ASCII-Zeichen gefunden: IX-Skripte werden als cp1252 gelesen - Umlaute als \\uXXXX schreiben.");
  }
  return { fehler: f, warn: w, art: art };
}

function zeilenDiff(alt, neu) {
  var a = alt.split(/\r?\n/), b = neu.split(/\r?\n/), p = 0, s = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  var raus = a.slice(p, a.length - s), rein = b.slice(p, b.length - s);
  return { zeilenAlt: a.length, zeilenNeu: b.length, ab: p + 1, entfernt: raus.length, eingefuegt: rein.length,
           alt: raus.slice(0, 30).join("\n") + (raus.length > 30 ? "\n..." : ""), neu: rein.slice(0, 30).join("\n") + (rein.length > 30 ? "\n..." : "") };
}

function nachArbeit(pfad) {
  if (/ELOas Base/.test(pfad)) return "ELOas-Regel neu laden (ELOas-Statusseite).";
  if (/ELOwf Base\/Forms/.test(pfad)) return "Formulardesigner 'Aktualisieren'.";
  if (/IndexServer Scripting Base|Business Solutions/.test(pfad)) return "IX-Skripte neu laden: elo_ix_reload mit pruefen = [dieses Objekt] (zeigt vorher und nachher, ob die neue Fassung geladen ist).";
  return "";
}

function inhaltLesen(a) {
  if (a.inhalt !== undefined && a.datei) fail("Entweder inhalt oder datei angeben, nicht beides.");
  if (a.datei) { var d = lokaleDatei(a.datei); return S(new java.lang.String(java.nio.file.Files.readAllBytes(d.file.toPath()), "UTF-8")).replace(/^\ufeff/, ""); }
  if (a.inhalt === undefined) fail("inhalt oder datei fehlt.");
  return S(a.inhalt);
}

function textBytes(text, charset, bom) {
  var b = new java.lang.String(text).getBytes(charset);
  if (!bom) return b;
  var out = new java.io.ByteArrayOutputStream(); out.write(0xEF); out.write(0xBB); out.write(0xBF); out.write(b, 0, b.length);
  return out.toByteArray();
}

function tempBytes(bytes, ext) {
  var f = java.io.File.createTempFile("elo-mcp-", "." + (ext || "txt"));
  f.deleteOnExit();
  java.nio.file.Files.write(f.toPath(), bytes);
  return f;
}

function tempDatei(text, charset, bom, ext) {
  var f = java.io.File.createTempFile("elo-mcp-", "." + (ext || "txt"));
  f.deleteOnExit();
  var os = new java.io.FileOutputStream(f);
  try { if (bom) { os.write(0xEF); os.write(0xBB); os.write(0xBF); } os.write(new java.lang.String(text).getBytes(charset)); } finally { os.close(); }
  return f;
}

function unterAdministration(s) {
  var p = pathOf(s);
  if (!/^Administration(\/|$)/.test(p)) fail("Nur Objekte unter Administration (ELOas Base, ELOwf Base, IndexServer Scripting Base, Business Solutions ...). Pfad: " + p);
  return p;
}

tool("elo_script_update",
  "Neue Version eines Skript-, Regel- oder Formulardokuments unter Administration (zweistufig). Inhalt aus inhalt, datei oder mehreren lokalen Quellen in fester Reihenfolge (quellen/quellenListe, verkettet wie ein Einspielskript; hochgeladen werden genau diese Bytes). " +
  "Prueft vorher: ELOas-Regeln (XML + alle Skriptteile kompilieren), JavaScript (Syntax), IX-Skripte (Includes, @include nur in Kopfzeilen, nur ASCII), JSON. Die Vorschau zeigt den Zeilenvergleich (Bloecke wie diff -u) und die MD5 vorher/nachher; " +
  "erwartetMd5 schuetzt davor, einen anderen als den erwarteten Archiv-Stand zu ueberschreiben. Das Ergebnis nennt die neue Versions-ID und die MD5 laut ELO. Neu laden: elo_ix_reload bzw. elo_form_reload. Nur mit -Bauen.",
  { objekt: P_OBJ, inhalt: { type: "string", description: "Neuer vollstaendiger Inhalt (Text)" },
    datei: { type: "string", description: "Alternativ: lokale Datei mit dem neuen Inhalt" },
    quellen: P_QUELLEN, quellenListe: P_QUELLENLISTE, trenner: P_TRENNER,
    ixNeuLaden: { type:"boolean", description:"Optional im Test: anschliessend alle IX-Skripte neu laden, mit gemeinsamer Vorschau und Ladekontrolle" },
    erwartetMd5: { type: "string", description: "Optional: MD5 der aktuellen Archiv-Version, wie elo_script_compare sie zeigt. Weicht der Stand ab (jemand hat dazwischen eingespielt), wird abgelehnt" },
    kommentar: { type: "string", description: "Versionskommentar, Pflicht, max. 64 Zeichen" }, token: P_TOKEN },
  ["objekt", "kommentar"], function (a) {
    bauenPruefen();
    return zweiSchritte("elo_script_update", a, function () { return skriptPlan(a); }, skriptAusfuehren);
  }, 3);

function skriptPlan(a, ersetzungen) {
      var st = skriptStand(a.objekt), s = st.sord, akt = st.akt;
      var pfad = unterAdministration(s) + "/" + S(s.getName());
      var kommentar = trim(a.kommentar); if (!kommentar) fail("kommentar ist Pflicht."); if (kommentar.length > 64) fail("Versionskommentar hoechstens 64 Zeichen.");
      if (S(s.getLockName())) fail("Dokument ist gesperrt von " + S(s.getLockName()) + ".");
      if (trim(a.erwartetMd5) && trim(a.erwartetMd5).toUpperCase() !== st.md5)
        fail("Archiv-Stand ist nicht der erwartete: MD5 jetzt " + st.md5 + ", erwartet " + trim(a.erwartetMd5).toUpperCase() + " (Version " + S(akt.getId()) + " vom " + S(akt.getCreateDateIso()) + " von " + S(akt.getOwnerName()) + "). Neu vergleichen (elo_script_compare).");
      var q = ersetzungen ? null : quellenLesen(a), neu, bytes = null;
      if (ersetzungen) {
        if (S(akt.getExt()).toLowerCase() !== "js") fail("Einzelpatch nur fuer JavaScript.");
        neu = skriptErsetzen(st.text, ersetzungen);
        bytes = textBytes(neu, st.charset, st.bom);
        if (dekodiere(bytes).text !== neu) fail("Zeichensatz nicht verlustfrei.");
      } else if (q) { if (a.inhalt !== undefined || a.datei) fail("Entweder inhalt, datei oder quellen/quellenListe."); neu = q.text; bytes = q.bytes; }
      else neu = inhaltLesen(a);
      if (bytes ? md5Hex(bytes) === st.md5 : neu === st.text) fail("Inhalt ist identisch mit der aktuellen Version (MD5 " + st.md5 + ").");
      var chk = pruefeSkript(neu, akt.getExt(), pfad);
      if (chk.fehler.length) fail(chk.art + " fehlerhaft, nichts hochgeladen:\n- " + chk.fehler.join("\n- "));
      var warn = chk.warn.slice(), na = nachArbeit(pfad); if (na) warn.push("Danach: " + na);
      if (!bytes && st.charset !== "UTF-8") warn.push("Bisherige Version ist " + st.charset + " - neue wird ebenso gespeichert.");
      if (bytes && dekodiere(bytes).charset !== "UTF-8") warn.push("Quellen sind kein gueltiges UTF-8 - hochgeladen werden die Bytes wie sie sind.");
      if (!trim(a.erwartetMd5)) warn.push("Ohne erwartetMd5: Es gilt der Stand dieser Vorschau (MD5 " + st.md5 + "). Liegt das Archiv bewusst hinter dem Test, nur einen Einzelpatch auf diesen Stand einspielen, nicht die lokalen Quellen.");
      if (!testArchiv()) warn.unshift("ACHTUNG: Archiv '" + (ARCHIV_NAME || "ohne Namen") + "' ist kein Testarchiv (Produktiv).");
      var md5Neu = bytes ? md5Hex(bytes) : md5Hex(textBytes(neu, st.charset, st.bom));
      var plan = { vorschau: { aktion: ersetzungen ? "Skript patchen" : "Skript/Regel/Formular aktualisieren", objekt: S(s.getName()) + " [" + S(s.getId()) + "]", pfad: pfad, art: chk.art,
                           kommentar: kommentar, quelle: ersetzungen ? "Archiv und Ersetzungen" : q ? (q.dateien.length + " Datei(en): " + q.dateien.map(function (d) { return d.pfad; }).join(", ")) : (a.datei ? S(a.datei) : "inhalt"),
                           bisher: { versionId: S(akt.getId()), angelegt: S(akt.getCreateDateIso()), md5: st.md5, bytes: st.bytes.length },
                           neu: { md5: md5Neu, bytes: bytes ? bytes.length : textBytes(neu, st.charset, st.bom).length },
                           aenderung: zeilenVergleich(st.text, neu) },
               warnungen: warn, fp: fingerprintSord(s) + "|" + S(akt.getId()) + "|" + st.md5 + "|" + md5Neu + "|" + pfad, sord: s, akt: akt, neu: neu, bytes: bytes, alt: st, kommentar: kommentar, md5Neu: md5Neu };
      if (a.ixNeuLaden === true) {
        if (!testArchiv() || !/^test$/i.test(ARCHIV_NAME || trim(java.lang.System.getenv("ELO_MCP_ARCHIV"))) || chk.art !== "JavaScript")
          fail("Gemeinsames Laden nur fuer IX-JavaScript im ausdruecklich Test genannten Archiv.");
        var ix = ixSkriptLesen(S(s.getId())), komp = ixKompiliert();
        if (!ix.ueber.length || ix.md5 !== st.md5 || ixStand(ix,komp) !== "aktuell geladen") fail("IX-Skript nicht eindeutig aktuell geladen.");
        plan.vorschau.ixNeuLaden = { umfang:"Alle IX-Skripte", geladen:komp.anzahl, vorher:ix.md5, erwartet:md5Neu };
        plan.warnungen.push("Archivweites Neuladen kann Funktionen unterbrechen. Fremde, noch nicht geladene Aenderungen anderer Dokumente sind nicht erkennbar.");
        plan.ladestand = ladeSignatur(komp);
        plan.fp += "|" + plan.ladestand + "|" + JSON.stringify(ix.ueber);
        plan.orte = JSON.stringify(ix.ueber);
      }
      return plan;
}

function skriptAusfuehren(p) {
      var id = S(p.sord.getId()), f = p.bytes ? tempBytes(p.bytes, S(p.akt.getExt())) : tempDatei(p.neu, p.alt.charset, p.alt.bom, S(p.akt.getExt()));
      var neueId, bisherigeId = S(p.akt.getId());
      try {
        var ed = ELO.ix().checkoutDoc(id, null, IXC.EditInfoC.mbAll, IXC.LockC.YES);
        try {
          if (S(ed.getSord().getDoc()) !== S(p.akt.getId()) || ed.getSord().isDeleted()) fail("Arbeitsversion vor der Sperre geaendert.");
          if (p.ladestand && ladeSignatur(ixKompiliert()) !== p.ladestand) fail("IX-Ladestand geaendert.");
          var dv = new IXC.DocVersion(); dv.setExt(S(p.akt.getExt())); dv.setComment(p.kommentar); dv.setPathId(p.akt.getPathId());
          var arr = java.lang.reflect.Array.newInstance(java.lang.Class.forName("de.elo.ix.client.DocVersion"), 1); arr[0] = dv;
          var doc = ed.getDocument(); doc.setDocs(arr);
          doc = ELO.ix().checkinDocBegin(doc);
          doc.getDocs()[0].setUploadResult(ELO.connect().upload(doc.getDocs()[0].getUrl(), f));
          doc = ELO.ix().checkinDocEnd(ed.getSord(), IXC.SordC.mbAll, doc, IXC.LockC.YES);
          neueId = S(doc.getDocs()[0].getId());
        } catch (e) { unlockSord(id); throw e; }
      } finally { f["delete"](); }
      /* Zuruecklesen: aktuelle Version und ihre MD5 laut ELO gegen die hochgeladenen Bytes. */
      var v = versionsOf(id), akt = null;
      for (var i = 0; i < v.docs.length; i++) if (v.docs[i].isWorkVersion()) akt = v.docs[i];
      var md5Elo = akt ? S(akt.getMd5()).toUpperCase() : "";
      var ergebnis = { id: id, name: S(p.sord.getName()), neueVersionId: akt ? S(akt.getId()) : neueId, vorherigeVersionId: bisherigeId,
               md5: md5Elo, md5Erwartet: p.md5Neu, rueckgelesen: md5Elo === p.md5Neu ? "ok, MD5 wie hochgeladen" : "ABWEICHUNG: MD5 laut ELO " + md5Elo + ", hochgeladen " + p.md5Neu,
               danach: nachArbeit(pathOf(p.sord)) };
      if (p.ladestand) {
        delete ergebnis.danach;
        ergebnis.ladestand = skriptLaden(p, id, neueId, ergebnis);
      }
      return ergebnis;
}

tool("elo_script_create",
  "Legt ein neues Skript-, Regel- oder Formulardokument in einem Ordner unter Administration an (zweistufig). Maske, Rechte, Typ und Endung kommen von einem Geschwisterdokument, sonst angeben. Gleiche Pruefungen wie elo_script_update. Nur mit -Bauen.",
  { ordner: { type: "string", description: "Zielordner unter Administration" }, name: { type: "string" },
    inhalt: { type: "string" }, datei: { type: "string" },
    endung: { type: "string", description: "Dateiendung, Standard: die des Vorbilds" },
    wie: { type: "string", description: "Vorbild-Objekt fuer Maske/Rechte/Typ, Standard: erstes Dokument im Ordner" },
    kommentar: { type: "string" }, token: P_TOKEN },
  ["ordner", "name"], function (a) {
    bauenPruefen();
    return zweiSchritte("elo_script_create", a, function () {
      var o = ordnerPruefen(a.ordner), opfad = unterAdministration(o) + "/" + S(o.getName()), name = trim(a.name), warn = [];
      if (!name) fail("name ist leer.");
      var gleich = namensgleiche(o.getId(), name); if (gleich.length) fail("Im Ordner gibt es schon '" + name + "' (" + gleich.join(", ") + "). Dafuer elo_script_update nehmen.");
      var vorbild = null;
      if (a.wie) vorbild = sordOf(a.wie);
      else { var k = ELO.children(S(o.getId()), 50); for (var i = 0; i < k.length; i++) if (!isFolder(k[i])) { vorbild = k[i]; break; } }
      if (!vorbild) fail("Kein Vorbilddokument im Ordner - bitte wie angeben.");
      var vv = versionsOf(S(vorbild.getId())), vext = "";
      for (var j = 0; j < vv.docs.length; j++) if (vv.docs[j].isWorkVersion()) vext = S(vv.docs[j].getExt());
      var ext = trim(a.endung) || vext || "txt", neu = inhaltLesen(a);
      var chk = pruefeSkript(neu, ext, opfad);
      if (chk.fehler.length) fail(chk.art + " fehlerhaft, nichts angelegt:\n- " + chk.fehler.join("\n- "));
      warn = warn.concat(chk.warn);
      if (/IndexServer Scripting Base\/_ALL\/(?!business_solutions)/.test(opfad + "/")) warn.push("Direkt unter IndexServer Scripting Base/_ALL werden Includes aus Business-Solutions-Paketen nicht aufgeloest, und ein nicht aufloesbarer Include stoppt den ganzen Skript-Motor. Eigene Skripte besser in ein Paket unter Business Solutions Custom.");
      if (/IndexServer Scripting Base/.test(opfad) && !ixUnterBasis(opfad)) warn.push("Der Indexserver laedt nur, was unter " + IX_BASIS + " liegt oder dort einen Verweis hat. Nach dem Anlegen den Verweis setzen (elo_reference_set, ueblich nach " + IX_BASIS + "/_ALL/business_solutions), dann elo_ix_reload.");
      var na = nachArbeit(opfad); if (na) warn.push("Danach: " + na);
      var kommentar = trim(a.kommentar) || "angelegt ueber ELO-MCP"; if (kommentar.length > 64) fail("Versionskommentar hoechstens 64 Zeichen.");
      return { vorschau: { aktion: "Skript/Regel/Formular anlegen", in: opfad + " [" + S(o.getId()) + "]", name: name, endung: ext, art: chk.art,
                           vorbild: S(vorbild.getName()) + " [" + S(vorbild.getId()) + "], Maske " + S(vorbild.getMaskName()), zeilen: neu.split(/\r?\n/).length },
               warnungen: warn, fp: S(o.getId()) + "|" + gleich.join(",") + "|" + S(vorbild.getId()), ordner: o, vorbild: vorbild, ext: ext, neu: neu, name: name, kommentar: kommentar };
    }, function (p) {
      var f = tempDatei(p.neu, "UTF-8", false, p.ext);
      try {
        var ed = ELO.ix().createDoc(S(p.ordner.getId()), S(p.vorbild.getMask()), null, IXC.EditInfoC.mbSordDoc), s = ed.getSord();
        s.setName(p.name); s.setType(p.vorbild.getType()); s.setAclItems(p.vorbild.getAclItems());
        var dv = new IXC.DocVersion(); dv.setExt(p.ext); dv.setComment(p.kommentar);
        var arr = java.lang.reflect.Array.newInstance(java.lang.Class.forName("de.elo.ix.client.DocVersion"), 1); arr[0] = dv;
        var doc = ed.getDocument(); doc.setDocs(arr);
        doc = ELO.ix().checkinDocBegin(doc);
        doc.getDocs()[0].setUploadResult(ELO.connect().upload(doc.getDocs()[0].getUrl(), f));
        doc = ELO.ix().checkinDocEnd(s, IXC.SordC.mbAll, doc, IXC.LockC.NO);
        return { id: S(doc.getObjId()), name: p.name, danach: nachArbeit(pathOf(p.ordner) + "/" + S(p.ordner.getName())) };
      } finally { f["delete"](); }
    });
  }, 3);

/* ---------- IX-Skripte neu laden ---------- */

/* getCompiledScripts liefert je Objekt-ID die MD5 der Fassung, die der Skript-Motor gerade geladen hat. Sie ist gleich
   der MD5 der aktuellen Dokumentversion; daran sieht man vorher und nachher, ob eine neue Fassung wirklich geladen ist. */
var IX_BASIS = "Administration/IndexServer Scripting Base";
var LIMIT_IX = { pruefen: 20, namen: 10 };

function ixUnterBasis(pfad) { pfad = S(pfad); return pfad === IX_BASIS || pfad.indexOf(IX_BASIS + "/") === 0; }

function ixKompiliert() {
  var m = ELO.ix().getCompiledScripts(), out = {}, n = 0, it = m ? m.entrySet().iterator() : null;
  while (it && it.hasNext()) { var e = it.next(); out[S(e.getKey())] = S(e.getValue()).toUpperCase(); n++; }
  return { md5: out, anzahl: n };
}

function ixSkriptLesen(obj) {
  var s = sordOf(obj);
  if (isFolder(s)) fail(S(s.getName()) + " [" + S(s.getId()) + "] ist ein Ordner, kein Skript.");
  var orte = ablageOrte(s), alle = [orte.haupt].concat(orte.verweise), ueber = [], akt = null, v = versionsOf(S(s.getId()));
  for (var i = 0; i < alle.length; i++) if (ixUnterBasis(alle[i].pfad)) ueber.push((i === 0 ? "Hauptablage " : "Verweis ") + alle[i].pfad);
  for (var j = 0; j < v.docs.length; j++) if (v.docs[j].isWorkVersion()) akt = v.docs[j];
  return { id: S(s.getId()), name: S(s.getName()), hauptablage: orte.haupt.pfad, ueber: ueber,
           md5: akt ? S(akt.getMd5()).toUpperCase() : "", stand: akt ? S(akt.getCreateDateIso()) : "" };
}

function ixStand(sk, komp) {
  var g = hat(komp.md5, sk.id) ? komp.md5[sk.id] : null;
  if (g === null) return "nicht geladen";
  return g === sk.md5 ? "aktuell geladen" : "aeltere Fassung geladen";
}

tool("elo_ix_reload",
  "Laedt die Indexserver-Skripte neu (reloadScripts, wie 'Skripte neu laden' auf der Statusseite des Indexservers), zweistufig. " +
  "Mit pruefen (Skriptdokumente, hoechstens " + LIMIT_IX.pruefen + ") zeigt die Vorschau je Skript, ob es unter " + IX_BASIS + " liegt oder dort einen Verweis hat (sonst laedt der Indexserver es nie) " +
  "und ob gerade die aktuelle Version geladen ist (MD5 aus getCompiledScripts gegen die Dokumentversion). Nach dem Neuladen dasselbe noch einmal, dazu die Zahl der geladenen Skripte vorher/nachher " +
  "und Skripte, die vorher geladen waren und nachher fehlen (meist Kompilierfehler, Grund im IX-Log). Aendert keine Dokumente. Nur mit -Bauen.",
  { pruefen: { type: "array", items: { type: "string" }, description: "Skriptdokumente (ID, GUID oder Pfad), deren Ladestand vorher und nachher gezeigt wird, z. B. das gerade mit elo_script_update geaenderte" },
    token: P_TOKEN },
  [], function (a) {
    bauenPruefen();
    return zweiSchritte("elo_ix_reload", a, function () {
      var liste = a.pruefen || [], sk = [], warn = [], fp = [], gesehen = {};
      if (!(liste instanceof Array)) fail("pruefen ist eine Liste.");
      if (liste.length > LIMIT_IX.pruefen) fail("Hoechstens " + LIMIT_IX.pruefen + " Skripte in pruefen.");
      var komp = ixKompiliert();
      for (var i = 0; i < liste.length; i++) {
        var x = ixSkriptLesen(liste[i]);
        if (hat(gesehen, x.id)) continue;
        gesehen[x.id] = true;
        x.vorher = ixStand(x, komp);
        if (!x.ueber.length) warn.push(x.name + " [" + x.id + "] liegt nicht unter " + IX_BASIS + " und hat dort keinen Verweis: der Indexserver laedt es auch nach dem Neuladen nicht. " +
                                       "Erst Verweis anlegen (elo_reference_set, ueblich nach " + IX_BASIS + "/_ALL/business_solutions).");
        else if (x.vorher === "aktuell geladen") warn.push(x.name + " [" + x.id + "] ist schon in der aktuellen Version geladen.");
        sk.push(x); fp.push(x.id + ":" + x.md5);
      }
      if (!sk.length) warn.push("Ohne pruefen zeigt das Ergebnis nur die Gesamtzahl; ob eine bestimmte Fassung geladen ist, sieht man nur mit pruefen.");
      if (!testArchiv()) warn.unshift("ACHTUNG: Archiv '" + (ARCHIV_NAME || "ohne Namen") + "' ist kein Testarchiv (Produktiv). Waehrend des Neuladens koennen registrierte Funktionen, Aktionen und Sidebar-Aufrufe kurz scheitern; " +
                                      "stoppt ein fehlerhafter Include den Skript-Motor, fallen alle IX-Skripte aus, bis der Fehler behoben und neu geladen ist.");
      return { vorschau: { aktion: "Indexserver-Skripte neu laden", geladenJetzt: komp.anzahl,
                           skripte: sk.map(function (x) { return { skript: x.name + " [" + x.id + "]", hauptablage: x.hauptablage, geladenUeber: x.ueber.length ? x.ueber : "KEIN Ort unter " + IX_BASIS,
                                                                   aktuelleVersion: x.stand + ", MD5 " + x.md5, jetzt: x.vorher }; }) },
               warnungen: warn, fp: fp.join(";"), skripte: sk, vorher: komp };
    }, function (p) {
      var t0 = java.lang.System.currentTimeMillis();
      ELO.ix().reloadScripts();
      var dauer = java.lang.System.currentTimeMillis() - t0, nach = ixKompiliert(), fehlen = [], neu = 0, k;
      for (k in p.vorher.md5) if (!hat(nach.md5, k)) fehlen.push(k);
      for (k in nach.md5) if (!hat(p.vorher.md5, k) || p.vorher.md5[k] !== nach.md5[k]) neu++;
      var fehltNamen = fehlen.slice(0, LIMIT_IX.namen).map(function (id) { try { return S(sordOf(id).getName()) + " [" + id + "]"; } catch (e) { return "[" + id + "]"; } });
      if (fehlen.length > LIMIT_IX.namen) fehltNamen.push("... und " + (fehlen.length - LIMIT_IX.namen) + " weitere");
      var skripte = p.skripte.map(function (x) { var st = ixStand(x, nach); return { skript: x.name + " [" + x.id + "]", vorher: x.vorher, nachher: st, ok: st === "aktuell geladen" }; });
      var schlecht = skripte.filter(function (x) { return !x.ok; }).length;
      return { neuGeladen: true, dauerMs: Number(dauer), geladenVorher: p.vorher.anzahl, geladenNachher: nach.anzahl, geaendertOderNeu: neu,
               fehlenNachher: fehltNamen.length ? fehltNamen : undefined, skripte: skripte.length ? skripte : undefined,
               ergebnis: fehlen.length || schlecht ? "PRUEFEN: " + (schlecht ? schlecht + " Skript(e) nicht in der aktuellen Version geladen. " : "") + (fehlen.length ? fehlen.length + " vorher geladene Skript(e) fehlen. " : "") +
                                                     "Grund steht im IX-Log (Kompilier- oder Include-Fehler)." : "ok",
               hinweis: "Formulare und ELOas laden getrennt: elo_form_reload bzw. ELOas-Statusseite." };
    });
  }, 3);
