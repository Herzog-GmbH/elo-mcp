/*
 * elo-mcp-funktionsrechte.js - Funktionsrechte eines Kontos setzen, Zwischenspeicher des Indexservers leeren.
 * Wird nach elo-mcp-benutzer.js geladen (nutzt flagTable, allGroups aus elo-mcp.js; zweiSchritte, bauenPruefen,
 * jsonSichern, benutzerFinden, uTyp).
 *
 *   elo_user_rights_set (Stufe 3)   Funktionsrechte (AccessC.FLAG_..., FLAG2_...) direkt am Konto setzen oder entfernen,
 *                                   zweistufig, Sicherung vorher, zuruecklesen, danach Benutzer-Zwischenspeicher leeren
 *   elo_invalidate_cache (Stufe 3)  Zwischenspeicher des Indexservers leeren (InvalidateCacheC: USERS, MASKS, ...)
 *
 * Fallen (docs/FALLEN.md):
 *   - Ein Recht, das ein Konto nur ueber eine Gruppe hat (z. B. "Stichwortlisten bearbeiten" ueber Administratoren),
 *     reicht dem Admin-Ticket der IX-Skripte nicht immer (ix.log: Access denied, "Edit keyword lists"). Direkt am Konto
 *     setzen hilft.
 *   - Direkt gesetzte Rechte wirken im laufenden Indexserver erst, wenn sein Benutzer-Zwischenspeicher geleert ist
 *     (invalidateCache USERS) oder er neu startet. Deshalb leert elo_user_rights_set ihn standardmaessig gleich mit.
 *   - invalidateCache gibt es mit und ohne ClientInfo; Rhino findet nur die Variante ueber ELO.ix() (setzt die
 *     Verbindung selbst).
 */

var RECHT_STARK = /^FLAG_(ADMIN|EDITUSER|SUBADMIN|EDITCONFIG|IMPORT|EDITREPLSET|DELETE|PERMDELETE)/;

/* Alle Funktionsrechte: Name ohne Praefix -> { name, wert, feld } (FLAG_ in flags, FLAG2_ in flags2). */
function rechteKatalog() {
  var k = { liste: [] }, t1 = flagTable("FLAG_"), t2 = flagTable("FLAG2_"), i;
  for (i = 0; i < t1.length; i++) k.liste.push({ name: t1[i][0], kurz: t1[i][0].substring(5), wert: t1[i][1], feld: 1 });
  for (i = 0; i < t2.length; i++) k.liste.push({ name: t2[i][0], kurz: t2[i][0].substring(6), wert: t2[i][1], feld: 2 });
  return k;
}

function rechtFinden(kat, v) {
  var s = trim(v).toUpperCase().replace(/[\s-]+/g, "_"), treffer = [];
  if (!s) fail("Leerer Rechtename.");
  for (var i = 0; i < kat.liste.length; i++) {
    var r = kat.liste[i];
    if (r.name === s) return r;
    if (r.kurz === s) treffer.push(r);
  }
  if (treffer.length === 1) return treffer[0];
  if (treffer.length > 1) fail("Recht '" + v + "' ist mehrdeutig: " + treffer.map(function (r) { return r.name; }).join(", ") + ". Mit Praefix angeben.");
  fail("Unbekanntes Recht '" + v + "'. Bekannt (ohne FLAG_/FLAG2_): " + kat.liste.map(function (r) { return r.kurz; }).join(", ") + ".");
}

function hex(n) { return "0x" + (Number(n) >>> 0).toString(16); }

function rechtePlan(a) {
  var kat = rechteKatalog(), f = benutzerFinden(a.benutzer), u = f.u, warn = [], aend = [], setzen = a.setzen || [], entfernen = a.entfernen || [];
  if (f.mehrdeutig) fail("Mehrere Konten passen zu '" + a.benutzer + "': " + f.mehrdeutig.map(function (x) { return S(x.getName()) + " [" + S(x.getId()) + "]"; }).join(", ") + ". ID angeben.");
  if (!(setzen instanceof Array) || !(entfernen instanceof Array)) fail("setzen und entfernen sind Listen von Rechtenamen.");
  if (!setzen.length && !entfernen.length) fail("setzen oder entfernen angeben, z. B. setzen: [\"EDITSWL\"].");
  var f1 = Number(u.getFlags()), f2 = Number(u.getFlags2()), n1 = f1, n2 = f2, gesehen = {};
  var gruppen = allGroups(u);
  function viaGruppe(r) {
    var g = [];
    for (var i = 0; i < gruppen.length; i++) if (((r.feld === 1 ? gruppen[i].info.getFlags() : gruppen[i].info.getFlags2()) & r.wert) !== 0) g.push(S(gruppen[i].info.getName()));
    return g;
  }
  function eintrag(r, an) {
    if (gesehen[r.name]) fail("Recht " + r.name + " steht doppelt.");
    gesehen[r.name] = true;
    var alt = ((r.feld === 1 ? f1 : f2) & r.wert) !== 0, g = viaGruppe(r);
    if (alt === an) { warn.push(r.name + " ist schon " + (an ? "direkt gesetzt" : "nicht direkt gesetzt") + " - bleibt."); return; }
    if (r.feld === 1) n1 = an ? (n1 | r.wert) : (n1 & ~r.wert); else n2 = an ? (n2 | r.wert) : (n2 & ~r.wert);
    aend.push({ recht: r.name, direkt: (alt ? "ja" : "nein") + " -> " + (an ? "ja" : "nein"), ueberGruppe: g.length ? g : undefined });
    if (an && RECHT_STARK.test(r.name)) warn.push(r.name + " ist ein weitreichendes Recht. Nur setzen, wenn das Konto es wirklich braucht (z. B. ein Dienstkonto fuer IX-Skripte).");
    if (!an && g.length) warn.push(r.name + ": das Konto hat es danach weiter ueber " + g.join(", ") + ".");
  }
  for (var i = 0; i < setzen.length; i++) eintrag(rechtFinden(kat, setzen[i]), true);
  for (var j = 0; j < entfernen.length; j++) eintrag(rechtFinden(kat, entfernen[j]), false);
  if (!aend.length) fail("Keine Aenderung - die Rechte sind schon so.");
  if (u.getType() === IXC.UserInfoC.TYPE_GROUP) warn.push("'" + S(u.getName()) + "' ist eine Gruppe: Die Aenderung gilt fuer alle Mitglieder.");
  var cache = a.cacheLeeren !== false;
  warn.push(cache ? "Danach wird der Benutzer-Zwischenspeicher des Indexservers geleert (USERS), damit der Indexserver das Recht neu liest; angemeldete Benutzer bemerken davon nichts. IX-Skripte mit Admin-Ticket sahen ein direkt gesetztes Recht einmal erst nach einem Neustart des Indexservers - danach pruefen."
                  : "Ohne cacheLeeren wirkt die Aenderung im laufenden Indexserver erst nach elo_invalidate_cache (USERS) oder einem Neustart.");
  if (!testArchiv()) warn.unshift("ACHTUNG: Archiv '" + (ARCHIV_NAME || "ohne Namen") + "' ist kein Testarchiv (Produktiv).");
  return { u: u, id: S(u.getId()), f1: f1, f2: f2, n1: n1, n2: n2, aend: aend, warn: warn, cache: cache,
           fp: "rechte|" + S(u.getId()) + "|" + f1 + "|" + f2,
           vorschau: { aktion: "Funktionsrechte direkt am Konto", konto: S(u.getName()) + " [" + S(u.getId()) + "] (" + uTyp(u) + ")", aenderungen: aend,
                       flags: hex(f1) + " -> " + hex(n1), flags2: hex(f2) + " -> " + hex(n2), cacheLeeren: cache ? "ja (USERS)" : "nein" } };
}

tool("elo_user_rights_set",
  "Setzt oder entfernt Funktionsrechte direkt an einem ELO-Konto (AccessC.FLAG_... bzw. FLAG2_..., z. B. EDITSWL = Stichwortlisten bearbeiten), zweistufig, Stufe 3 bauen. " +
  "Die Vorschau zeigt je Recht bisher/neu (direkt) und ob das Konto es schon ueber eine Gruppe hat. Sicherung der Rechte vorher, danach zurueckgelesen. " +
  "Standardmaessig wird danach der Benutzer-Zwischenspeicher des Indexservers geleert (sonst wirkt ein direkt gesetztes Recht erst nach einem Neustart). " +
  "Anlass: Ein Recht nur ueber eine Gruppe reicht dem Admin-Ticket der IX-Skripte nicht immer. Gruppen und andere Kontodaten bleiben unberuehrt.",
  { benutzer: { type: "string", description: "ID, ELO-Name ('Nachname, Vorname'), Windows-Name oder Mail des Kontos" },
    setzen: { type: "array", items: { type: "string" }, description: "Rechte, die direkt gesetzt werden, z. B. [\"EDITSWL\"] (Name aus elo_user_rights, mit oder ohne FLAG_)" },
    entfernen: { type: "array", items: { type: "string" }, description: "Rechte, die direkt entfernt werden (ueber Gruppen geerbte bleiben)" },
    cacheLeeren: { type: "boolean", description: "Danach den Benutzer-Zwischenspeicher des Indexservers leeren, Standard ja" },
    token: P_TOKEN },
  ["benutzer"], function (a) {
    bauenPruefen();
    return zweiSchritte("elo_user_rights_set", a, function () {
      var p = rechtePlan(a);
      return { vorschau: p.vorschau, warnungen: p.warn, fp: p.fp };
    }, function () {
      var p = rechtePlan(a), id = p.id;
      var u = ELO.ix().checkoutUsers([id], IXC.CheckoutUsersC.BY_IDS_RAW, IXC.LockC.YES)[0];
      var sicherung = jsonSichern("rechte-" + id + "-vorher", { id: id, name: S(u.getName()), flags: Number(u.getFlags()), flags2: Number(u.getFlags2()),
                                                               flagsHex: hex(u.getFlags()), flags2Hex: hex(u.getFlags2()) });
      try {
        if (Number(u.getFlags()) !== p.f1 || Number(u.getFlags2()) !== p.f2) fail("Die Rechte des Kontos haben sich seit der Vorschau geaendert. Bitte neue Vorschau holen.");
        u.setFlags(p.n1); u.setFlags2(p.n2);
        ELO.ix().checkinUsers([u], IXC.CheckinUsersC.WRITE, IXC.LockC.YES);
      } catch (e) {
        try { ELO.ix().checkinUsers([u], IXC.CheckinUsersC.NOTHING, IXC.LockC.YES); } catch (e2) { /* Sperre ggf. schon frei */ }
        throw e;
      }
      var ist = ELO.ix().checkoutUser(id, IXC.CheckoutUsersC.BY_IDS_RAW, IXC.LockC.NO), i1 = Number(ist.getFlags()), i2 = Number(ist.getFlags2());
      var cache;
      if (p.cache) {
        try { ELO.ix().invalidateCache(Number(IXC.InvalidateCacheC.USERS)); cache = "geleert (USERS)"; }
        catch (e3) { cache = "FEHLER beim Leeren: " + errText(e3) + " - Recht wirkt erst nach elo_invalidate_cache oder einem Neustart des Indexservers."; }
      }
      return { konto: S(ist.getName()), id: id, aenderungen: p.aend, flags: hex(i1), flags2: hex(i2),
               rueckgelesen: i1 === (p.n1 | 0) && i2 === (p.n2 | 0) ? "ok, wie geplant" : "ABWEICHUNG: soll " + hex(p.n1) + "/" + hex(p.n2),
               zwischenspeicher: cache || "nicht geleert", sicherungVorher: sicherung,
               hinweis: "Zuruecknehmen: dasselbe Werkzeug mit setzen/entfernen vertauscht." };
    });
  }, 3);

/* ---------- Zwischenspeicher ---------- */

function cacheArten() {
  var fs = java.lang.Class.forName("de.elo.ix.client.InvalidateCacheC").getFields(), t = {};
  for (var i = 0; i < fs.length; i++) {
    var n = S(fs[i].getName()), v;
    if (!java.lang.reflect.Modifier.isStatic(fs[i].getModifiers()) || /^(ALL|NOTHING|NO_FORWARD_TO_OTHER_IXS)$/.test(n)) continue;
    try { v = fs[i].getInt(null); } catch (e) { continue; }
    if (v > 0 && (v & (v - 1)) === 0) t[n] = v;
  }
  return t;
}

tool("elo_invalidate_cache",
  "Leert Zwischenspeicher des Indexservers (invalidateCache), zweistufig, Stufe 3 bauen. Typisch: USERS nach geaenderten Rechten oder Gruppen, " +
  "MASKS nach Maskenaenderungen, KEYWORD_LISTS nach Stichwortlisten. Aendert keine Daten; der Indexserver laedt die Werte beim naechsten Zugriff neu (kurz langsamer).",
  { arten: { type: "array", items: { type: "string" }, description: "Welche Zwischenspeicher, z. B. [\"USERS\"]. Namen aus InvalidateCacheC (USERS, MASKS, KEYWORD_LISTS, WORKFLOWS, ...); ALL ist gesperrt" },
    token: P_TOKEN },
  ["arten"], function (a) {
    bauenPruefen();
    function plan() {
      var t = cacheArten(), liste = a.arten || [], wert = 0, namen = [];
      if (!(liste instanceof Array) || !liste.length) fail("arten fehlt, z. B. [\"USERS\"].");
      for (var i = 0; i < liste.length; i++) {
        var n = trim(liste[i]).toUpperCase();
        if (n === "ALL") fail("ALL ist gesperrt - die noetigen Arten einzeln nennen.");
        if (!hat(t, n)) { var alle = []; for (var k in t) alle.push(k); fail("Unbekannte Art '" + liste[i] + "'. Bekannt: " + alle.join(", ") + "."); }
        if (namen.indexOf(n) < 0) { namen.push(n); wert |= t[n]; }
      }
      var warn = [];
      if (!testArchiv()) warn.push("Archiv '" + (ARCHIV_NAME || "ohne Namen") + "' ist kein Testarchiv (Produktiv): Die ersten Zugriffe danach sind kurz langsamer.");
      return { wert: wert, namen: namen, warnungen: warn, fp: "cache|" + namen.join(","),
               vorschau: { aktion: "Zwischenspeicher des Indexservers leeren", arten: namen, wert: wert } };
    }
    return zweiSchritte("elo_invalidate_cache", a, plan, function (p) {
      var t0 = java.lang.System.currentTimeMillis();
      ELO.ix().invalidateCache(Number(p.wert));
      return { geleert: p.namen, dauerMs: Number(java.lang.System.currentTimeMillis() - t0) };
    });
  }, 3);
