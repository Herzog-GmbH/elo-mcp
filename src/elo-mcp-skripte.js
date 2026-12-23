/*
 * elo-mcp-skripte.js - Skriptdokumente vergleichen (Stufe 1) und Hilfen fuer elo_script_update.
 * Wird nach elo-mcp-bauen.js geladen (nutzt versionsOf, dekodiere, readAll, unterAdministration, lokaleDatei, testArchiv).
 *
 *   elo_script_compare   Archiv-Stand eines Skript-/Regel-/Formulardokuments gegen lokale Quellen (eine Datei oder
 *                        eine Liste in fester Reihenfolge, verkettet wie ein Einspielskript) oder gegen das andere
 *                        Archiv (gegenArchiv, nur mit zwei Archiven ueber den Vorschalt): MD5 und Zeilenvergleich.
 *
 * Verkettung wie die Einspielskripte (z. B. tools\<thema>\ix-einspielen.js): die Bytes jeder Datei, danach der
 * Trenner (Standard ein Zeilenumbruch "\n"), in der angegebenen Reihenfolge. So stimmt die MD5 mit der Version im
 * Archiv ueberein, wenn genau dieser Stand eingespielt wurde.
 *
 * Falle (Doku FALLEN.md): Liegt ein Archiv (meist Produktiv) bewusst hinter dem Test, ist der Archiv-Stand dort nicht
 * gleich den lokalen Quellen. Dann nie aus den lokalen Quellen einspielen (das nimmt alles Ungepruefte mit), sondern
 * einen Einzelpatch auf den Archiv-Stand: Inhalt mit speichern holen, nur die gewollte Aenderung einbauen, mit
 * elo_script_update (erwartetMd5 = bisheriger Stand) einspielen.
 */

var LIMIT_SKRIPT = { quellen: 30, diffZeilen: 200, diffMax: 1000, zeileZeichen: 300, kontext: 2, schritte: 1500 };

function md5Hex(bytes) { return S(java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("MD5").digest(bytes))).toUpperCase(); }

/* Liste der Quellen aus einer Datei: ein Einspielskript mit "QUELLEN = [ ... ]" oder eine Textdatei mit einem Pfad je Zeile
   (# leitet einen Kommentar ein). Relative Pfade gelten ab dem Ordner der Datei, sonst ab dessen Elternordner
   (so liegen sie in tools\<thema>\ix-einspielen.js: "<thema>/datei.js"). */
function quellenAusListe(pfad) {
  var f = new java.io.File(S(pfad));
  if (!f.isAbsolute()) fail("quellenListe: absoluten Pfad angeben.");
  if (!f.isFile()) fail("quellenListe: Datei nicht gefunden: " + S(pfad));
  var text = S(new java.lang.String(java.nio.file.Files.readAllBytes(f.toPath()), "UTF-8")).replace(/^\ufeff/, ""), namen = [];
  var m = /QUELLEN\s*=\s*\[([\s\S]*?)\]/.exec(text);
  if (m) {
    var rx = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g, t;
    while ((t = rx.exec(m[1])) !== null) namen.push(t[1] !== undefined ? t[1] : t[2]);
  } else if (/\.(js|ps1|py)$/i.test(S(f.getName()))) {
    fail("quellenListe: in " + S(f.getName()) + " steht keine Liste 'QUELLEN = [...]'.");
  } else {
    var zeilen = text.split(/\r?\n/);
    for (var i = 0; i < zeilen.length; i++) { var z = trim(zeilen[i].replace(/#.*$/, "")); if (z) namen.push(z); }
  }
  if (!namen.length) fail("quellenListe: keine Dateien gefunden in " + S(pfad));
  var basis = f.getAbsoluteFile().getParentFile(), oben = basis.getParentFile(), out = [];
  for (var k = 0; k < namen.length; k++) {
    var n = namen[k].replace(/\\\\/g, "\\"), d = new java.io.File(n);
    if (!d.isAbsolute()) {
      var a1 = new java.io.File(basis, n), a2 = oben ? new java.io.File(oben, n) : null;
      d = a1.isFile() ? a1 : (a2 && a2.isFile() ? a2 : a1);
    }
    out.push(S(d.getAbsolutePath()));
  }
  return out;
}

/* Lokale Quellen zu einem Byte-Block verketten. Liefert { bytes, text, dateien: [{pfad, bytes, md5}], md5 }. */
function quellenLesen(a) {
  var liste = [];
  if (a.quellenListe) { if (a.quellen && a.quellen.length) fail("Entweder quellen oder quellenListe."); liste = quellenAusListe(a.quellenListe); }
  else if (a.quellen) { if (!(a.quellen instanceof Array)) fail("quellen ist eine Liste von Dateipfaden."); liste = a.quellen; }
  if (!liste.length) return null;
  if (liste.length > LIMIT_SKRIPT.quellen) fail("Hoechstens " + LIMIT_SKRIPT.quellen + " Quelldateien.");
  var trenner = a.trenner === undefined || a.trenner === null ? "\n" : S(a.trenner);
  var tb = new java.lang.String(trenner).getBytes("UTF-8"), out = new java.io.ByteArrayOutputStream(), dateien = [];
  for (var i = 0; i < liste.length; i++) {
    var f = new java.io.File(S(liste[i]));
    if (!f.isAbsolute()) fail("quellen: absolute Pfade angeben (" + S(liste[i]) + ").");
    var d = lokaleDatei(S(liste[i])), b = java.nio.file.Files.readAllBytes(d.file.toPath());
    out.write(b, 0, b.length);
    if (tb.length) out.write(tb, 0, tb.length);
    dateien.push({ pfad: S(d.file.getAbsolutePath()), bytes: d.bytes, md5: d.md5 });
    if (out.size() > LIMIT.dateiBytes) fail("Quellen zusammen groesser als " + (LIMIT.dateiBytes / 1048576) + " MB.");
  }
  var bytes = out.toByteArray();
  return { bytes: bytes, text: dekodiere(bytes).text, dateien: dateien, md5: md5Hex(bytes), trenner: trenner };
}

/* Aktuelle Version eines Skriptdokuments mit Inhalt. */
function skriptStand(objekt) {
  var v = versionsOf(objekt), s = v.sord, akt = null;
  if (isFolder(s)) fail(S(s.getName()) + " [" + S(s.getId()) + "] ist ein Ordner, kein Dokument.");
  for (var i = 0; i < v.docs.length; i++) if (v.docs[i].isWorkVersion()) akt = v.docs[i];
  if (!akt) fail("Keine aktuelle Version: " + S(s.getName()) + " [" + S(s.getId()) + "]");
  var bytes = readAll(ELO.connect().download(akt.getUrl(), 0, -1), LIMIT.dateiBytes), dk = dekodiere(bytes);
  return { sord: s, akt: akt, bytes: bytes, text: dk.text, charset: dk.charset, bom: dk.bom, md5: md5Hex(bytes), md5Elo: S(akt.getMd5()).toUpperCase() };
}

/* ---------- Zeilenvergleich (Myers, mit gemeinsamem Anfang und Ende vorweg) ---------- */

function zeilenOps(a, b) {
  var p = 0, s = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  var A = a.slice(p, a.length - s), B = b.slice(p, b.length - s), N = A.length, M = B.length, max = N + M, ops = [], i;
  for (i = 0; i < p; i++) ops.push("=");
  if (N === 0 || M === 0) {
    for (i = 0; i < N; i++) ops.push("-");
    for (i = 0; i < M; i++) ops.push("+");
  } else {
    var v = {}, spur = [], d, k, x, y, gefunden = false;
    v[1] = 0;
    for (d = 0; d <= max && d <= LIMIT_SKRIPT.schritte; d++) {
      var kopie = {};
      for (k = -d; k <= d; k += 2) {
        x = (k === -d || (k !== d && v[k - 1] < v[k + 1])) ? v[k + 1] : v[k - 1] + 1;
        y = x - k;
        while (x < N && y < M && A[x] === B[y]) { x++; y++; }
        v[k] = x; kopie[k] = x;
        if (x >= N && y >= M) { gefunden = true; break; }
      }
      spur.push(kopie);
      if (gefunden) break;
    }
    if (!gefunden) return null;   /* zu viele Unterschiede fuer einen Zeilenvergleich */
    var mitte = [];
    x = N; y = M;
    for (d = spur.length - 1; d > 0; d--) {
      var vp = spur[d - 1]; k = x - y;
      var pk = (k === -d || (k !== d && vp[k - 1] < vp[k + 1])) ? k + 1 : k - 1, px = vp[pk], py = px - pk;
      while (x > px && y > py) { mitte.push("="); x--; y--; }
      if (x === px) { mitte.push("+"); y--; } else { mitte.push("-"); x--; }
    }
    while (x > 0 && y > 0) { mitte.push("="); x--; y--; }
    for (i = mitte.length - 1; i >= 0; i--) ops.push(mitte[i]);
  }
  for (i = 0; i < s; i++) ops.push("=");
  return ops;
}

function zeileKurz(z) { z = S(z); return z.length > LIMIT_SKRIPT.zeileZeichen ? z.substring(0, LIMIT_SKRIPT.zeileZeichen) + " ...(" + z.length + " Zeichen)" : z; }

/* Vergleich alt -> neu als Bloecke wie "diff -u" ("@@ -a,b +c,d @@", Kontextzeilen, - entfernt, + neu). */
function zeilenVergleich(altText, neuText, kontext, maxZeilen) {
  var a = S(altText).split(/\r?\n/), b = S(neuText).split(/\r?\n/);
  kontext = kontext === undefined || kontext === null ? LIMIT_SKRIPT.kontext : Math.max(0, Math.min(10, parseInt(kontext, 10) || 0));
  maxZeilen = cap(maxZeilen, LIMIT_SKRIPT.diffZeilen, LIMIT_SKRIPT.diffMax);
  var res = { zeilenAlt: a.length, zeilenNeu: b.length };
  var crlfA = /\r\n/.test(altText), crlfB = /\r\n/.test(neuText);
  if (crlfA !== crlfB) res.zeilenende = "alt " + (crlfA ? "CRLF" : "LF") + ", neu " + (crlfB ? "CRLF" : "LF");
  var ops = zeilenOps(a, b);
  if (!ops) {
    var z = zeilenDiff(altText, neuText);
    res.entfernt = z.entfernt; res.eingefuegt = z.eingefuegt; res.ersteAbweichung = z.ab;
    res.hinweis = "Zu viele Unterschiede fuer einen Zeilenvergleich (mehr als " + LIMIT_SKRIPT.schritte + " Schritte); gezeigt ist der Bereich zwischen erster und letzter Abweichung.";
    res.diff = "@@ ab Zeile " + z.ab + " @@\n" + z.alt.split("\n").map(function (l) { return "-" + zeileKurz(l); }).join("\n") + "\n" + z.neu.split("\n").map(function (l) { return "+" + zeileKurz(l); }).join("\n");
    return res;
  }
  /* Positionen je Op */
  var pos = [], ia = 0, ib = 0, ent = 0, ein = 0, i;
  for (i = 0; i < ops.length; i++) {
    pos.push([ia, ib]);
    if (ops[i] === "=") { ia++; ib++; } else if (ops[i] === "-") { ia++; ent++; } else { ib++; ein++; }
  }
  res.entfernt = ent; res.eingefuegt = ein;
  if (!ent && !ein) { res.diff = ""; res.bloecke = 0; return res; }
  /* Bloecke: zusammenhaengende Aenderungen mit Kontext, nahe Bloecke verschmelzen */
  var bloecke = [], start = -1, ende = -1;
  for (i = 0; i < ops.length; i++) {
    if (ops[i] === "=") continue;
    var von = Math.max(0, i - kontext), bis = Math.min(ops.length - 1, i + kontext);
    if (start >= 0 && von <= ende + 1) ende = Math.max(ende, bis);
    else { if (start >= 0) bloecke.push([start, ende]); start = von; ende = bis; }
  }
  if (start >= 0) bloecke.push([start, ende]);
  res.bloecke = bloecke.length;
  res.ersteAbweichung = null;
  var zeilen = [], gekuerzt = false;
  for (var bl = 0; bl < bloecke.length && !gekuerzt; bl++) {
    var s0 = bloecke[bl][0], e0 = bloecke[bl][1], na = 0, nb = 0;
    for (i = s0; i <= e0; i++) { if (ops[i] !== "+") na++; if (ops[i] !== "-") nb++; }
    zeilen.push("@@ -" + (pos[s0][0] + 1) + "," + na + " +" + (pos[s0][1] + 1) + "," + nb + " @@");
    for (i = s0; i <= e0; i++) {
      if (zeilen.length >= maxZeilen) { gekuerzt = true; break; }
      if (ops[i] === "=") zeilen.push(" " + zeileKurz(a[pos[i][0]]));
      else if (ops[i] === "-") { zeilen.push("-" + zeileKurz(a[pos[i][0]])); if (res.ersteAbweichung === null) res.ersteAbweichung = pos[i][0] + 1; }
      else { zeilen.push("+" + zeileKurz(b[pos[i][1]])); if (res.ersteAbweichung === null) res.ersteAbweichung = pos[i][0] + 1; }
    }
  }
  res.diff = zeilen.join("\n");
  if (gekuerzt) res.gekuerzt = "Ausgabe nach " + maxZeilen + " Zeilen abgeschnitten (maxZeilen bis " + LIMIT_SKRIPT.diffMax + ").";
  return res;
}

/* ---------- Datei speichern (Archiv-Stand fuer einen Einzelpatch oder den Vergleich mit dem anderen Archiv) ---------- */

function standSpeichern(pfad, bytes, ueberschreiben) {
  var f = new java.io.File(S(pfad));
  if (!f.isAbsolute()) fail("speichern: absoluten Pfad angeben.");
  var ordner = f.getAbsoluteFile().getParentFile();
  if (!ordner || !ordner.isDirectory()) fail("speichern: Ordner " + S(ordner) + " gibt es nicht.");
  if (f.exists() && !ueberschreiben) fail("speichern: " + S(pfad) + " gibt es schon (ueberschreiben=true setzen, wenn das gewollt ist).");
  java.nio.file.Files.write(f.toPath(), bytes);
  return S(f.getAbsolutePath());
}

/* ---------- elo_script_compare ---------- */

tool("elo_script_compare",
  "Vergleicht den Archiv-Stand eines Skript-, Regel- oder Formulardokuments (aktuelle Version) mit lokalen Quellen oder mit dem anderen Archiv: MD5 beider Seiten, gleich/ungleich und die Unterschiede als Zeilenvergleich (Bloecke wie diff -u, alt = Archiv, neu = Vergleich). " +
  "Lokale Quellen: eine Datei oder mehrere in fester Reihenfolge, verkettet wie ein Einspielskript (Datei, Zeilenumbruch, naechste Datei). " +
  "gegenArchiv (nur mit zwei Archiven): holt die aktuelle Version von gegenObjekt (Standard dieselbe ID/Pfad) im anderen Archiv. " +
  "speichern legt den Archiv-Stand als lokale Datei ab, z. B. als Grundlage fuer einen Einzelpatch. Aendert in ELO nichts.",
  { objekt: P_OBJ, quellen: P_QUELLEN, quellenListe: P_QUELLENLISTE, trenner: P_TRENNER,
    gegenArchiv: { type: "string", description: "Name des anderen Archivs (nur mit zwei Archiven): vergleicht mit dessen aktueller Version von gegenObjekt" },
    gegenObjekt: { type: "string", description: "Mit gegenArchiv: das Skript im anderen Archiv (ID, GUID oder Pfad). Standard: wie objekt (IDs unterscheiden sich meist, dann Pfad nehmen)" },
    vergleichName: { type: "string", description: "Bezeichnung der Vergleichsseite in der Ausgabe (setzt der Vorschalt bei gegenArchiv)" },
    speichern: { type: "string", description: "Optional: absoluter Pfad, unter dem der Archiv-Stand (Bytes der aktuellen Version) gespeichert wird" },
    ueberschreiben: { type: "boolean", description: "Mit speichern: eine vorhandene Datei ueberschreiben" },
    kontext: { type: "integer", description: "Kontextzeilen je Block, Standard 2, hoechstens 10" },
    maxZeilen: { type: "integer", description: "Hoechstens so viele Zeilen Vergleich ausgeben, Standard " + LIMIT_SKRIPT.diffZeilen + ", bis " + LIMIT_SKRIPT.diffMax } },
  ["objekt"], function (a) {
    if (trim(a.gegenArchiv)) fail("gegenArchiv geht nur ueber den Vorschalt mit zwei Archiven (elo-mcp.ps1 mit -IxUrl2). Sonst: hier mit speichern den Stand ablegen und im anderen Archiv mit quellen=[Datei], trenner=\"\" vergleichen.");
    var st = skriptStand(a.objekt), s = st.sord, res = {};
    res.objekt = S(s.getName()) + " [" + S(s.getId()) + "]";
    res.archiv = ARCHIV_NAME || undefined;
    res.pfad = pathOf(s);
    res.archivStand = { versionId: S(st.akt.getId()), angelegt: S(st.akt.getCreateDateIso()), von: S(st.akt.getOwnerName()), kommentar: S(st.akt.getComment()) || undefined,
                        bytes: st.bytes.length, md5: st.md5, zeichensatz: st.charset + (st.bom ? " mit BOM" : "") };
    if (st.md5Elo && st.md5Elo !== st.md5) res.archivStand.md5LautElo = st.md5Elo + " (weicht von der MD5 der geladenen Bytes ab)";
    if (trim(a.speichern)) res.gespeichert = standSpeichern(a.speichern, st.bytes, !!a.ueberschreiben);
    var q = quellenLesen(a);
    if (!q) {
      if (!res.gespeichert) res.hinweis = "Ohne quellen/quellenListe/gegenArchiv nur der Archiv-Stand. Inhalt ablegen mit speichern.";
      return res;
    }
    res.vergleich = { quelle: trim(a.vergleichName) || (q.dateien.length === 1 ? q.dateien[0].pfad : q.dateien.length + " Dateien, verkettet mit " + JSON.stringify(q.trenner)),
                      dateien: trim(a.vergleichName) ? undefined : q.dateien, bytes: q.bytes.length, md5: q.md5 };
    res.gleich = q.md5 === st.md5;
    if (res.gleich) { res.ergebnis = "gleich (MD5 " + st.md5 + ")"; return res; }
    var u = zeilenVergleich(st.text, q.text, a.kontext, a.maxZeilen);
    res.ergebnis = u.entfernt || u.eingefuegt ? "ungleich: " + u.entfernt + " Zeile(n) nur im Archiv, " + u.eingefuegt + " nur im Vergleich" + (u.bloecke ? ", " + u.bloecke + " Block/Bloecke" : "")
                                              : "ungleich, aber zeilengleich (Zeilenenden, BOM, Leerzeichen am Ende oder Zeichensatz)";
    res.unterschiede = u;
    if (!testArchiv()) res.warnung = "Archiv '" + (ARCHIV_NAME || "ohne Namen") + "' ist kein Testarchiv. Liegt es bewusst hinter dem Test, nicht aus den lokalen Quellen einspielen (nimmt alles Ungepruefte mit), " +
                                     "sondern einen Einzelpatch auf diesen Stand: mit speichern holen, nur die gewollte Aenderung einbauen, elo_script_update mit erwartetMd5=\"" + st.md5 + "\".";
    return res;
  });

function skriptErsetzen(text, liste) {
  if (!(liste instanceof Array) || !liste.length || liste.length>10) fail("1 bis 10 Ersetzungen angeben.");
  var stellen=liste.map(function (e) {
    if (!e || typeof e.alt!=="string" || !e.alt || typeof e.neu!=="string" ||
        e.alt.length>20000 || e.neu.length>20000 || e.alt===e.neu) fail("Literale, verschiedene Ersetzungen bis 20000 Zeichen angeben.");
    var pos=text.indexOf(e.alt);
    if (pos<0 || text.indexOf(e.alt,pos+1)>=0) fail("Jeder alte Abschnitt muss genau einmal in der Archivfassung stehen.");
    return { start:pos, ende:pos+e.alt.length, neu:e.neu };
  }).sort(function (a,b) { return b.start-a.start; });
  var grenze=text.length;
  stellen.forEach(function (s) {
    if (s.ende>grenze) fail("Ersetzungen ueberlappen.");
    text=text.substring(0,s.start)+s.neu+text.substring(s.ende);
    grenze=s.start;
  });
  return text;
}

function ladeSignatur(komp) {
  return JSON.stringify(Object.keys(komp.md5).sort().map(function (k) { return [k,komp.md5[k]]; }));
}

function skriptLaden(p,id,neueId,res) {
  var r={ neuGeladen:false, hinweis:"Neue Version angelegt. Ladestand oder Version abweichend, kein Neuladen." };
  try {
    if (!neueId || neueId===res.vorherigeVersionId || res.neueVersionId!==neueId || res.md5!==p.md5Neu) return r;
    var ix=ixSkriptLesen(id), komp=ixKompiliert();
    if (ix.md5!==p.md5Neu || JSON.stringify(ix.ueber)!==p.orte || ladeSignatur(komp)!==p.ladestand ||
        S(dokumentVersion({objekt:id}).doc.getId())!==neueId) return r;
    r.neuGeladen=null;
    ELO.ix().reloadScripts();
    r.neuGeladen=true;
    var nach=ixKompiliert();
    r.aktuell=nach.md5[id]===p.md5Neu;
    delete komp.md5[id]; delete nach.md5[id];
    r.andereGeladeneGeaendert=ladeSignatur(komp)!==ladeSignatur(nach);
    r.hinweis=r.aktuell && !r.andereGeladeneGeaendert ? "Ladestand geprueft." : "Abweichung. IX-Log pruefen.";
  } catch (e) { r.hinweis="Version angelegt. Ladestand unklar. Nicht wiederholen, IX-Log pruefen."; }
  return r;
}

tool("elo_script_patch","Einzelne literale, eindeutige Ersetzungen auf der Archivfassung eines JavaScripts unter Administration. Syntax und Diff vor Freigabe. Alte Version bleibt erhalten.",
  { objekt:P_OBJ, kommentar:{type:"string"}, erwartetMd5:{type:"string"}, ixNeuLaden:{type:"boolean"},
    ersetzungen:{ type:"array",minItems:1,maxItems:10,items:{type:"object",properties:{alt:{type:"string"},neu:{type:"string"}},required:["alt","neu"],additionalProperties:false} }, token:P_TOKEN },
  ["objekt","kommentar","erwartetMd5","ersetzungen"], function (a) {
    bauenPruefen();
    if (!/^[0-9a-f]{32}$/i.test(S(a.erwartetMd5)) || !(a.ersetzungen instanceof Array)) fail("erwartetMd5 aus elo_script_compare und ersetzungen angeben.");
    if (a.datei!==undefined || a.quellen!==undefined || a.inhalt!==undefined || a.quellenListe!==undefined) fail("Nur Ersetzungen auf der Archivfassung.");
    return zweiSchritte("elo_script_patch",a,function () { return skriptPlan(a,a.ersetzungen); },skriptAusfuehren);
  },3);
