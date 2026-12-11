/* elo-mcp-ixlog.js - Werkzeug elo_ix_log: Indexserver-Log lesen (Stufe 1).
 *
 * Der MCP liest das Log nicht selbst, sondern ueber SSH beim Log-Server. Dort laeuft fuer den
 * Schluessel nur das Skript tools/ixlog/elo-ixlog.sh als Zwangsbefehl (authorized_keys
 * command="...",restrict). Es nimmt eine Anfrage ueber stdin an (schluessel=wert, Suchtexte als
 * Base64), sucht mit grep -F im Log des Tages und gibt hoechstens 500 Zeilen zurueck.
 *
 * Eingerichtet je Archiv im Starter: -IxLog "<ssh-host>:<log-name>" (bzw. -IxLog2), z. B.
 * -IxLog "elo-log:test". <ssh-host> ist ein Host-Alias aus ~/.ssh/config (Schluessel, Benutzer,
 * Server stehen dort) oder benutzer@server; <log-name> ein Eintrag der Konfiguration auf dem Log-Server.
 * -IxLogKey <pfad>: eigener Schluessel fuer diesen Zweck (ssh -i, IdentitiesOnly), z. B. ausserhalb von ~/.ssh.
 * Ohne Einstellung meldet das Werkzeug, wie es eingerichtet wird.
 */

var LIMIT_IXLOG = { zeilen: 100, zeilenMax: 500, texte: 5, textZeichen: 300, laufzeitMs: 60000, antwortBytes: 400000 };
var IXLOG_KONFIG = trim(java.lang.System.getenv("ELO_MCP_IXLOG")), IXLOG_SCHLUESSEL = trim(java.lang.System.getenv("ELO_MCP_IXLOG_KEY"));

function ixLogKonfig() {
  var k = IXLOG_KONFIG;
  if (!k) fail("elo_ix_log ist fuer dieses Archiv nicht eingerichtet. Im Starter -IxLog \"<ssh-host>:<log-name>\" (zweites Archiv: -IxLog2) angeben; " +
               "auf dem Log-Server das Skript tools/ixlog/elo-ixlog.sh als Zwangsbefehl des Schluessels einrichten (README, Abschnitt IX-Log).");
  var m = /^([A-Za-z0-9._@-]{1,100}):([a-z0-9_-]{1,20})$/.exec(k);
  if (!m) fail("-IxLog '" + k + "' ungueltig, erwartet <ssh-host>:<log-name>, z. B. elo-log:test.");
  return { host: m[1], log: m[2] };
}

/* Anfrage an elo-ixlog.sh aus den Werkzeug-Argumenten. */
function ixLogAnfrage(a, log) {
  var z = ["log=" + log], texte = [], i;
  var t = a.text === undefined || a.text === null ? [] : (a.text instanceof Array ? a.text : [a.text]);
  for (i = 0; i < t.length; i++) texte.push(S(t[i]));
  if (a.skript !== undefined && a.skript !== null && trim(a.skript)) texte.push(trim(a.skript));
  if (texte.length > LIMIT_IXLOG.texte) fail("Hoechstens " + LIMIT_IXLOG.texte + " Suchtexte (text und skript zusammen).");
  for (i = 0; i < texte.length; i++) {
    if (!trim(texte[i])) fail("Leerer Suchtext.");
    if (texte[i].length > LIMIT_IXLOG.textZeichen) fail("Suchtext hat " + texte[i].length + " Zeichen, hoechstens " + LIMIT_IXLOG.textZeichen + ".");
    if (/[\r\n]/.test(texte[i])) fail("Suchtext ohne Zeilenumbruch angeben.");
    z.push("text=" + S(java.util.Base64.getEncoder().encodeToString(new java.lang.String(texte[i]).getBytes("UTF-8"))));
  }
  if (a.tag !== undefined && a.tag !== null && trim(a.tag)) {
    var tag = trim(a.tag);
    if (tag === "heute") tag = S(new java.text.SimpleDateFormat("yyyy-MM-dd").format(new java.util.Date()));
    else if (tag === "gestern") tag = S(new java.text.SimpleDateFormat("yyyy-MM-dd").format(new java.util.Date(java.lang.System.currentTimeMillis() - 86400000)));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(tag)) fail("tag als JJJJ-MM-TT, 'heute' oder 'gestern'.");
    z.push("tag=" + tag);
  }
  ["von", "bis"].forEach(function (k) {
    if (a[k] === undefined || a[k] === null || !trim(a[k])) return;
    var v = trim(a[k]);
    if (/^\d:\d\d$/.test(v)) v = "0" + v;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) fail(k + " als HH:MM.");
    z.push(k + "=" + v);
  });
  if (a.nurFehler) z.push("fehler=1");
  if (!texte.length && !a.nurFehler && !(trim(a.von) && trim(a.bis))) fail("Ohne text, skript oder nurFehler nur mit von und bis (hoechstens 10 Minuten).");
  z.push("max=" + cap(a.max, LIMIT_IXLOG.zeilen, LIMIT_IXLOG.zeilenMax));
  return { zeilen: z, texte: texte };
}

/* Antwort von elo-ixlog.sh zerlegen; Masken noch einmal (falls der Server aelter ist). */
function ixLogAntwort(text) {
  var r = { zeilen: [] }, l = S(text).split(/\r?\n/);
  for (var i = 0; i < l.length; i++) {
    var z = l[i];
    if (z === "" && i === l.length - 1) continue;
    var m = /^#(DATEI|GROESSE|TREFFER|ABBRUCH|FEHLER) ?(.*)$/.exec(z);
    if (m) {
      if (m[1] === "DATEI") r.datei = m[2];
      else if (m[1] === "GROESSE") r.groesseMB = Math.round(Number(m[2]) / 104857.6) / 10;
      else if (m[1] === "TREFFER") r.treffer = Number(m[2]);
      else if (m[1] === "ABBRUCH") r.abbruch = m[2];
      else r.fehler = m[2];
      continue;
    }
    r.zeilen.push(ixLogMaske(z));
  }
  return r;
}

function ixLogMaske(z) {
  return S(z).replace(/((ticket|password|passwort|kennwort|pwd|secret|token)[=:] *)[^ ,;&"]+/gi, "$1***")
             .replace(/(authorization:? *)[^ ].*$/i, "$1***");
}

function ixLogSsh() {
  var f = new java.io.File(S(java.lang.System.getenv("SystemRoot") || "C:\\Windows"), "System32\\OpenSSH\\ssh.exe");
  return f.isFile() ? S(f.getPath()) : "ssh";
}

/* Ein SSH-Aufruf: Anfrage nach stdin, Antwort von stdout (begrenzt), Fehlerausgabe getrennt. */
function ixLogAufruf(k, anfrage) {
  var befehl = new java.util.ArrayList();
  var teile = [ixLogSsh(), "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10"];
  if (IXLOG_SCHLUESSEL) teile.push("-i", IXLOG_SCHLUESSEL, "-o", "IdentitiesOnly=yes");
  teile.push(k.host);
  teile.forEach(function (x) { befehl.add(x); });
  var pb = new java.lang.ProcessBuilder(befehl);
  var p = pb.start();
  var w = new java.io.OutputStreamWriter(p.getOutputStream(), "UTF-8");
  w.write(anfrage.zeilen.join("\n") + "\n"); w.close();
  var aus = new java.io.ByteArrayOutputStream(), err = new java.io.ByteArrayOutputStream();
  function sammeln(strom, ziel, max) {
    return new java.lang.Thread(new java.lang.Runnable({ run: function () {
      var buf = java.lang.reflect.Array.newInstance(java.lang.Byte.TYPE, 8192), n;
      try { while ((n = strom.read(buf)) > 0) if (ziel.size() < max) ziel.write(buf, 0, Math.min(n, max - ziel.size())); } catch (e) {}
    } }));
  }
  var t1 = sammeln(p.getInputStream(), aus, LIMIT_IXLOG.antwortBytes), t2 = sammeln(p.getErrorStream(), err, 4000);
  t1.start(); t2.start();
  var fertig = p.waitFor(LIMIT_IXLOG.laufzeitMs, java.util.concurrent.TimeUnit.MILLISECONDS);
  if (!fertig) { p.destroyForcibly(); fail("IX-Log: keine Antwort von " + k.host + " nach " + (LIMIT_IXLOG.laufzeitMs / 1000) + " s."); }
  t1.join(5000); t2.join(5000);
  var r = { code: p.exitValue(), aus: S(new java.lang.String(aus.toByteArray(), "UTF-8")), err: S(new java.lang.String(err.toByteArray(), "UTF-8")) };
  if (aus.size() >= LIMIT_IXLOG.antwortBytes) r.gekuerzt = true;
  return r;
}

tool("elo_ix_log",
  "Liest das Log des Indexservers dieses Archivs (nur lesen, ueber SSH beim Log-Server, nur wenn eingerichtet). Sucht festen Text (kein Muster), mehrere Texte = alle muessen in der Zeile stehen; " +
  "skript sucht den Namen eines IX-Skripts oder einer registrierten Funktion. Standard ist das Log von heute, mit tag ein frueherer Tag (eine Datei je Aufruf). " +
  "von/bis grenzen die Uhrzeit ein (Folgezeilen wie Stacktraces gehoeren zur Zeile davor). nurFehler: Zeilen mit =excpt(, ERROR oder Exception (Fehler in Skripten stehen oft als INFO mit =excpt(). " +
  "Ohne Suchtext und ohne nurFehler nur fuer hoechstens 10 Minuten. Liefert die letzten Treffer (Standard " + LIMIT_IXLOG.zeilen + ", hoechstens " + LIMIT_IXLOG.zeilenMax + "), je Zeile hoechstens 500 Zeichen, " +
  "Tickets und Kennwoerter maskiert. Das Log enthaelt Namen und Dokumenttitel: eng suchen.",
  { text: { type: "array", items: { type: "string" }, description: "Suchtexte (fest, Gross-/Kleinschreibung zaehlt), alle muessen vorkommen, hoechstens 5" },
    skript: { type: "string", description: "Name eines IX-Skripts oder einer registrierten Funktion, z. B. RF_meine_Funktion" },
    tag: { type: "string", description: "JJJJ-MM-TT, 'heute' (Standard) oder 'gestern'" },
    von: { type: "string", description: "Uhrzeit HH:MM (Serverzeit)" },
    bis: { type: "string", description: "Uhrzeit HH:MM (Serverzeit)" },
    nurFehler: { type: "boolean", description: "Nur Fehlerzeilen" },
    max: { type: "integer", description: "So viele letzte Treffer, Standard " + LIMIT_IXLOG.zeilen + ", hoechstens " + LIMIT_IXLOG.zeilenMax } },
  [], function (a) {
    var k = ixLogKonfig(), anfrage = ixLogAnfrage(a, k.log);
    var r = ixLogAufruf(k, anfrage);
    var res = ixLogAntwort(r.aus);
    try { protokoll({ werkzeug: "elo_ix_log", argumente: a, ergebnis: res.fehler ? "Fehler: " + res.fehler : (res.treffer + " Treffer") }); } catch (e) {}
    if (res.fehler) fail("IX-Log (" + k.host + ", " + k.log + "): " + res.fehler);
    if (res.treffer === undefined) {
      var e = trim(r.err).split(/\r?\n/).slice(-3).join(" | ");
      fail("IX-Log: keine gueltige Antwort von " + k.host + " (Exit " + r.code + ")" + (e ? ": " + e : "") +
           ". Pruefen: Host-Alias in ~/.ssh/config, Schluessel ohne Passwortabfrage, Zwangsbefehl elo-ixlog auf dem Server.");
    }
    var out = { archiv: ARCHIV_NAME || undefined, log: k.log, datei: res.datei, groesseMB: res.groesseMB, treffer: res.treffer,
                gezeigt: res.zeilen.length, zeilen: res.zeilen };
    if (res.treffer > res.zeilen.length) out.hinweis = "Nur die letzten " + res.zeilen.length + " von " + res.treffer + " Treffern; enger suchen (text, von/bis) oder max erhoehen.";
    if (res.abbruch) out.abbruch = res.abbruch;
    if (r.gekuerzt) out.gekuerzt = "Antwort nach " + LIMIT_IXLOG.antwortBytes + " Bytes abgeschnitten.";
    return out;
  });
