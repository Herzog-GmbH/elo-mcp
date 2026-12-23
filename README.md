<div align="center">

# ELO-MCP-Server

**ELO für jede KI: suchen, lesen, ablegen, Workflows steuern und bauen, mit den Rechten des eigenen ELO-Kontos.**

[![Getestet mit ELO 25](https://img.shields.io/badge/getestet%20mit-ELO%2025%20(IX%2025.00)-0067b8)](#voraussetzungen)
[![MCP stdio](https://img.shields.io/badge/MCP-stdio-6f42c1)](https://modelcontextprotocol.io/)
[![84 Werkzeuge](https://img.shields.io/badge/Werkzeuge-84-2ea44f)](#werkzeuge)
[![Vorschau und Token](https://img.shields.io/badge/Schreiben-Vorschau%20%2B%20Token-e36209)](#sicherheit)
<br>
[![Windows](https://img.shields.io/badge/Plattform-Windows-0078d4)](#voraussetzungen)
[![Lizenz MIT](https://img.shields.io/github/license/Herzog-GmbH/elo-mcp?label=Lizenz&color=blue)](LICENSE)

[Schnellstart](#schnellstart) · [Werkzeuge](#werkzeuge) · [Sicherheit](#sicherheit) · [Clients](docs/CLIENTS.md) · [Bauplan](docs/BAUPLAN.md) · [IX-Fallen](docs/FALLEN.md)

</div>

> [!NOTE]
> **English:** MCP server for the ELO ECM Suite (ELO Digital Office). Runs locally next to the ELO Client (ELO 25) or ELO Java Client and signs in with the user's own ELO account, so ELO enforces that user's permissions. Beyond search and text extraction it can file documents, set index fields, start and forward workflows, and (optionally) build workflow templates and ELOas rules/IX scripts with syntax checks. Every write is a two-step preview + one-time token. Docs are in German because ELO's user base is mostly DACH; issues in English are welcome.

Ein [MCP](https://modelcontextprotocol.io/)-Server für das **ELO ECM** der ELO Digital Office GmbH. Ihr fragt in normaler Sprache, etwa „Zeig mir die offenen Aufgaben zu Rechnung 4711" oder „Bau mir eine Freigabe-Vorlage mit zwei parallelen Prüfern", und die KI arbeitet direkt mit eurem Archiv.

## Auf einen Blick

- **Jeder MCP-Client:** Claude Code, Claude Desktop, Codex, GitHub Copilot, Gemini CLI, Cursor, … ([docs/CLIENTS.md](docs/CLIENTS.md))
- **Rechte je Person:** Der Server läuft lokal beim Anwender und meldet sich mit dessen eigenem ELO-Konto an. ELO prüft jeden Zugriff selbst. Kein Dienstkonto, kein Nachbau von Rechten.
- **Mehr als Suchen:** Volltext- und Feldsuche, Textauszug aus PDF/Office/E-Mail, Notizen und Stempel auf Dokumenten, Map-Felder, Feed, wirksame Rechte mit Herkunft, Workflows lesen, starten und weiterleiten. Verweise anlegen, verschieben, löschen (nur als gelöscht markiert) und wiederherstellen.
- **Bauen mit Prüfungen:** Workflow-Vorlagen als JSON-Bauplan exportieren, ändern und zurückschreiben. ELOas-Regeln, IX-Skripte und Formularseiten hochladen, vorher kompiliert und auf bekannte Fallen geprüft. Verschlagwortungsmasken anlegen und erweitern, mit Regeln für Reiter, Zeilen und Rechte.
- **Drei Stufen:** Lesen ist immer an. Schreiben (`-Schreiben`) und Bauen (`-Bauen`) schaltet ihr einzeln frei. Ohne Schalter sieht die KI die Werkzeuge gar nicht.
- **Zweistufig schreiben:** Jede Änderung liefert zuerst eine Vorschau und ein Einmal-Token. Erst ein zweiter Aufruf mit Token führt aus.
- **Schonend für den Indexserver:** eine Anfrage zur Zeit, harte Obergrenzen, keine Massenabfragen über Workflows.
- **Keine zusätzlichen Downloads:** nutzt Java, Rhino, IX-Client-Bibliothek, PDFBox und POI aus dem installierten ELO Client bzw. ELO Java Client.

## Voraussetzungen

| | Getestet bzw. vorausgesetzt |
|---|---|
| **ELO-Server** | Indexserver 25.00 (ELO 25). Ältere Versionen mit Java-API sollten gehen, sind aber nicht geprüft. |
| **ELO Client** | installiert auf dem Rechner, auf dem die KI läuft: der **ELO Client 25** oder der ältere **ELO Java Client**. Getestet gegen Indexserver 25.00 mit dem ELO Client 25 (IX-Client-Bibliothek 25.00, Rhino 1.9, PDFBox 3) und mit dem ELO Java Client (IX-Client-Bibliothek 20.09). Gesucht wird unter `Programme\ELO Client`, dann `Programme\ELO Java Client`, sonst `-ClientDir`. |
| **Windows** | Windows 10/11 mit **Windows PowerShell 5.1** (`powershell.exe`). PowerShell 7 reicht nicht, der Vorschalt braucht `System.Web.Extensions`. |
| **ELO-Konto** | ein normales Benutzerkonto. Die KI kann genau das, was das Konto darf. |
| **Zertifikat** | Bei `https` muss das Server-Zertifikat im Windows-Zertifikatsspeicher vertrauenswürdig sein (Java nutzt `Windows-ROOT`). |

> [!IMPORTANT]
> Jede Sitzung baut eine eigene IX-Verbindung mit eurem Konto auf (Client-Name `elo-mcp`). Ob das bei euch eine zusätzliche ELO-Lizenz belegt, klärt bitte mit eurem ELO-Partner.

## Schnellstart

1. **Holen**, z. B. nach `C:\Tools\elo-mcp`:
   ```powershell
   git clone https://github.com/Herzog-GmbH/elo-mcp.git C:\Tools\elo-mcp
   ```
2. **Zugangsdaten hinterlegen**, einmalig und selbst im Terminal (nicht von der KI eintippen lassen). Das Passwort wird per DPAPI für euer Windows-Konto verschlüsselt:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File C:\Tools\elo-mcp\Set-EloCredential.ps1
   ```
3. **Prüfen**, ohne ELO-Verbindung:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File C:\Tools\elo-mcp\test\offline.ps1
   ```
4. **Eintragen**, hier in Claude Code (andere Clients: [docs/CLIENTS.md](docs/CLIENTS.md)). Die IX-URL steht im Anmeldeprofil des ELO Java Client oder kommt von eurem ELO-Administrator:
   ```powershell
   claude mcp add elo --scope user -- powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Tools\elo-mcp\elo-mcp.ps1" -IxUrl "https://elo.example.com:9093/ix-Archiv/ix"
   ```
5. **Testen:** In einer neuen Sitzung „Wer bin ich in ELO?" fragen. Das ruft `elo_whoami` auf und zeigt Konto, Server, IX-Version und freigeschaltete Stufen.

Ihr wollt, dass eure KI das selbst einrichtet? Gebt ihr diesen Satz: *„Richte den ELO-MCP-Server nach der AGENTS.md in diesem Ordner ein."*

### Claude Desktop: als Paket installieren

Für Claude Desktop gibt es den Server auch als Paket (MCPB), ohne Git und ohne Konfigurationsdatei:

1. Aus dem [neuesten Release](https://github.com/Herzog-GmbH/elo-mcp/releases/latest) `elo-mcp-<version>.mcpb` und `Set-EloCredential.ps1` laden.
2. **Zugangsdaten hinterlegen**, selbst im Terminal:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\Downloads\Set-EloCredential.ps1"
   ```
3. In Claude Desktop unter **Einstellungen → Erweiterungen → Erweiterte Einstellungen → Erweiterung installieren** (Settings → Extensions → Advanced settings → Install Extension) die `.mcpb`-Datei wählen.
4. **IX-URL** eintragen. Meldet sich euer ELO Client über Microsoft (Entra ID) an, statt Schritt 2 „Anmeldung über Entra ID (ELOauth)“ einschalten, siehe [Anmeldung über Entra ID](#anmeldung-über-entra-id-eloauth). Schreiben und Bauen nur bei Bedarf einschalten. Zugangsdatei und Client-Ordner bleiben leer, solange ihr die Standards nutzt. Für ein zweites Archiv (z. B. Test) die Felder „Archiv 2“ ausfüllen und beiden Archiven einen Kurznamen geben, siehe [Zwei Archive](#zwei-archive).
5. In einem neuen Chat „Wer bin ich in ELO?" fragen.

Im Paket stecken nur die Skripte aus diesem Repo (rund 70 KB). Java und die ELO-Bibliotheken kommen wie sonst aus dem installierten ELO Client. Für ein Update installiert ihr einfach die neue `.mcpb`.

## Schalter

Alle Schalter stehen hinter dem Skriptpfad in der Client-Konfiguration.

| Schalter | Wirkung |
|---|---|
| `-IxUrl <url>` | IX-URL des ELO-Servers (Pflicht, alternativ Umgebungsvariable `ELO_IX_URL`) |
| `-Schreiben` | Stufe 2 freischalten: ablegen, neue Version, Indexfelder, Map-Felder, Feed-Kommentar, Workflow starten, Aufgabe weiterleiten, Vorgänge beenden, Verweise anlegen und entfernen, verschieben |
| `-Bauen` | Stufe 3 freischalten: Workflow-Vorlagen, Skripte, ELOas-Regeln, Formularseiten, Verschlagwortungsmasken, als gelöscht markieren und wiederherstellen. **Am besten nur gegen ein Testarchiv.** |
| `-OriginalExportKonto`, `-OriginalExportZiel` | Zusätzliche Freigabe für eine Konto-ID und ein festes lokales Verzeichnis. Nur zusammen mit `-Bauen`. Zweites Archiv separat mit Suffix `2`. Standard gesperrt. |
| `-CredentialFile <pfad>` | andere Zugangsdaten, z. B. ein zweites Konto für das Testarchiv. Standard `%LOCALAPPDATA%\elo-mcp\elo-credential.xml` |
| `-ClientDir <pfad>` | Ordner des ELO Client bzw. ELO Java Client, wenn er nicht unter `Programme` liegt |
| `-Archiv "<name>"` | Name des Archivs in den Hinweisen an die KI, z. B. `"der Muster GmbH (Test)"` |
| `-TextDatumJJJJMMTT` | Hausregel mancher Archive: Textfelder, deren Name auf `DAT`/`DATUM` endet, bekommen Datumsangaben als `JJJJMMTT` |
| `-LeerlaufMinuten <n>` | Java nach so vielen Minuten ohne Aufruf beenden (Standard 10, nicht unter 5) |
| `-Direkt` | ohne Vorschalt, Java sofort starten (Rückfall bei Problemen, nur ein Archiv) |
| `-IxUrl2 <url>` | zweites Archiv, z. B. das Testarchiv (siehe unten) |
| `-Name <name>`, `-Name2 <name>` | Kurznamen der beiden Archive für den Parameter `archiv`, z. B. `Produktiv` und `Test` (Standard `1` und `2`) |
| `-Schreiben2`, `-Bauen2` | Stufen nur für das zweite Archiv |
| `-CredentialFile2 <pfad>`, `-Archiv2 "<name>"` | Zugangsdaten (Standard: dieselben wie fürs erste) und Archivname für das zweite Archiv |
| `-EloAuth`, `-EloAuth2` | Anmeldung über ELOauth (Entra ID / OpenID Connect im Browser) statt Zugangsdatei, siehe unten |
| `-EloAuthProvider <id>`, `-EloAuthProvider2 <id>` | Identitätsanbieter im Plugin auth2, nur nötig, wenn dort mehrere eingerichtet sind |
| `-EloAuthClientId <id>`, `-EloAuthClientId2 <id>` | Client-Kennung beim Plugin auth2 (Standard `WCLB`, die des ELO Java Client; die zweite Standard wie die erste) |
| `-Sso`, `-Sso2` | Anmeldung mit dem Windows-Konto (Kerberos/NTLM), wenn der Indexserver das annimmt |
| `-IxLog <host>:<log>`, `-IxLog2 <host>:<log>` | IX-Log für `elo_ix_log` je Archiv: Host-Alias aus `~/.ssh/config` oder `benutzer@server`, dazu der Name des Logs auf dem Log-Server, siehe unten |
| `-IxLogKey <pfad>` | eigener SSH-Schlüssel für `elo_ix_log` (`ssh -i`, `IdentitiesOnly`), z. B. `%LOCALAPPDATA%\elo-mcp\ixlog\id_ed25519` |
| `-LesendeFunktionen <pfad>` | eigene lesende registrierte Funktionen für `elo_function_read` (Standard `%LOCALAPPDATA%\elo-mcp\lesende-funktionen.json`, wenn vorhanden), siehe unten |

### Anmeldung über Entra ID (ELOauth)

Meldet sich der ELO Client über ein Microsoft-Anmeldefenster an, nutzt das Archiv das ELOauth-Plugin des Indexservers. Dafür gibt es kein Passwort, das man hinterlegen könnte:

1. Einmalig `.\Connect-EloAuth.ps1 -IxUrl <IX-URL>` ausführen. Der Browser öffnet sich, mit SSO läuft die Anmeldung meist von allein durch.
2. Im Startbefehl `-EloAuth` statt `-CredentialFile` angeben (für ein zweites Archiv `-EloAuth2`). Im Paket für Claude Desktop heißt das Feld „Anmeldung über Entra ID (ELOauth)“.

elo-mcp verwendet danach die zuletzt geholte ELO-Sitzung weiter und prüft beim Java-Start, ob der Indexserver sie noch annimmt. Lehnt er sie ab (`ELOIX:2001`), holt elo-mcp eine neue: über das Refresh-Token, sofern der Server eins liefert, sonst im Browser. Das passiert beim ersten Werkzeugaufruf, nicht schon beim Verbinden. Ist der Indexserver nicht erreichbar, bricht der Aufruf mit einer Meldung ab; Sitzung und Refresh-Token bleiben dann gespeichert. Beides liegt DPAPI-verschlüsselt unter `%LOCALAPPDATA%\elo-mcp\eloauth-*.txt`, je Server eine Datei.

Mehrere MCP-Sitzungen desselben Benutzers (z. B. Claude Desktop und Claude Code) teilen sich diese Dateien. Erneuert der Server das Refresh-Token bei jedem Einlösen, kann eine Sitzung damit das Token der anderen ungültig machen; die öffnet dann beim nächsten Neuanmelden den Browser.

Hinweis: Ohne `-EloAuthClientId` meldet sich elo-mcp mit der Client-Kennung des ELO Java Client an. Für den Dauerbetrieb besser eine eigene Kennung vom ELO-Partner bzw. -Administrator einrichten lassen und mit `-EloAuthClientId` (bzw. `Connect-EloAuth.ps1 -ClientId`) angeben.

### Zwei Archive

Ein Eintrag kann zwei Archive bedienen, z. B. Produktiv nur lesend und Test mit allen Stufen:

```powershell
claude mcp add elo --scope user -- powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Tools\elo-mcp\elo-mcp.ps1" -IxUrl "https://elo.example.com:9093/ix-Archiv/ix" -Name Produktiv -IxUrl2 "https://elo-test.example.com:9093/ix-Archiv/ix" -Name2 Test -Schreiben2 -Bauen2
```

- Jedes Werkzeug hat dann den Parameter `archiv` (`Produktiv` oder `Test`). Ohne Angabe gilt das erste Archiv. Ihr sagt der KI einfach „im Test“ oder „in Produktiv“.
- Die Stufen gelten je Archiv. Im Beispiel kann die KI in Produktiv nichts ändern, auch wenn sie es versucht. Schreib- und Bauwerkzeuge sagen in ihrer Beschreibung, in welchem Archiv sie gehen.
- Jedes Archiv läuft in einem eigenen Java-Prozess, der erst beim ersten Aufruf startet. Verbindungen, Zwischenspeicher und Tokens mischen sich nicht. Ein Token aus einer Vorschau im Test wirkt nie in Produktiv.
- `elo_whoami`, jede Vorschau und das Protokoll nennen das Archiv. Objekt-IDs, Masken und Vorlagen gelten nur im jeweiligen Archiv.

### IX-Log lesen (`elo_ix_log`)

Das Werkzeug liest das Log des Indexservers über SSH, ohne dass der Schlüssel auf dem Log-Server etwas anderes darf: Dort läuft für ihn nur [tools/ixlog/elo-ixlog.sh](tools/ixlog/elo-ixlog.sh) als Zwangsbefehl. Das Skript nimmt eine Anfrage über stdin an (Suchtexte als Base64, Tag, Uhrzeit), sucht mit `grep -F` im Log des Tages, maskiert Tickets und Kennwörter und gibt höchstens 500 Zeilen zurück. Es braucht nur `bash`, `grep`, `sed`, `awk` und `timeout`.

Einrichten:

1. Schlüssel ohne Passphrase nur für diesen Zweck erzeugen, z. B. `ssh-keygen -t ed25519 -f "$env:LOCALAPPDATA\elo-mcp\ixlog\id_ed25519" -C elo-mcp-ixlog`, und mit `-IxLogKey` angeben; dann reicht `-IxLog benutzer@server:test`. Alternativ ein Host-Alias in `~/.ssh/config` (`HostName`, `User`, `IdentityFile`, `IdentitiesOnly yes`). Der Host-Schlüssel des Servers muss in `known_hosts` stehen. Der MCP nutzt das OpenSSH von Windows (`System32\OpenSSH\ssh.exe`).
2. Auf dem Log-Server das Skript nach `/usr/local/bin/elo-ixlog` legen (root, 0755) und `/etc/elo-ixlog.conf` mit je Zeile `name=/pfad/zum/ix-log-ordner` anlegen (Ordner mit `ix.log` und `ix-JJJJ-MM-TT.<n>.log`). Ohne root geht es auch im Home des Benutzers; den Pfad der Konfiguration gibt dann der Zwangsbefehl als Argument mit (`command="/home/<benutzer>/bin/elo-ixlog /home/<benutzer>/.config/elo-ixlog.conf"`).
3. In `authorized_keys` des Benutzers, der die Logs lesen darf: `command="/usr/local/bin/elo-ixlog",restrict ssh-ed25519 AAAA… elo-mcp-ixlog`.
4. Im Starter je Archiv `-IxLog elo-log:test` bzw. `-IxLog2 elo-log:prod`.

Grenzen: ein Tag je Aufruf, höchstens 5 Suchtexte (alle müssen in der Zeile stehen), höchstens 500 Zeilen à 500 Zeichen, 45 s auf dem Server. Ohne Suchtext und ohne `nurFehler` nur für höchstens 10 Minuten. Das Log enthält Namen und Dokumenttitel: eng suchen.

### Eigene lesende Funktionen

Registrierte Funktionen, die nur lesen (Prüfungen, Abfragen eigener Lösungen), trägt der Anwender in `lesende-funktionen.json` ein. `elo_function_read` ruft sie dann ohne Freigabe auf, in allen Archiven oder nur in den genannten:

```json
{ "funktionen": [
  { "name": "RF_meine_Pruefung", "text": "Beleg pruefen, ohne zu speichern",
    "fest": { "schreiben": "nein" }, "archive": ["Test", "Produktiv"], "antwort": "auto" }
] }
```

`fest` setzt Parameter immer auf diesen Wert, gleich was die KI schickt (z. B. einen Probe-Schalter). `antwort`: `auto` entpackt Base64, wenn JSON herauskommt, `base64` immer, `text` nie. Ob eine Funktion wirklich nur liest, prüft der Server nicht: Eintragen heißt, dafür geradezustehen.

## Werkzeuge

### Stufe 1: lesen (immer an)

| Werkzeug | Zweck |
|---|---|
| `elo_whoami` | Konto, Server, IX-Version, freigeschaltete Stufen und `ixLogKonfiguriert` für das ausgewählte Archiv. Keine Prüfung der SSH-Verbindung. |
| `elo_search_check` | Bis fünf explizite Volltextproben im selben Ordner und Konto. Meldet Rang unter den ersten 20 Treffern, Aufnahme, Referenz, Arbeitsversion und Suchgrenzen. |
| `elo_wait` | Auf exakten Wert eines Indexfelds oder Namen direkt in einem Ordner warten (bis zehn Versuche und 30 Sekunden), oder mit `mapFeld` auf ein Map-Feld (bis 120 Sekunden): genauer `wert`, sonst „gefüllt“, wobei `ungleich` Zwischenstände ausnimmt. `ausgabe` gibt danach Indexfelder und Map mit. Laufende IX-Anfragen kommen zum Wartebudget hinzu. |
| `elo_workflow_overview` | Bis zehn sichtbare Vorlagen je Seite, je 50 aktive Vorgänge mit IDs. Keine globale Suche. Ad-hoc-Vorgänge sind nicht abgedeckt. |
| `elo_folder_overview` | Bis 25 direkte Unterordner mit Pfad, Dokumentanzahl und gleichen Titeln. Je 300 Einträge. Gleiche Namen sind kein Dublettennachweis. |
| `elo_feed_mentions` | Eigene strukturierte Erwähnungen unter einem Ordner, optional `verfasser`, `von`, `bis`. Bis zehn iSearch-Kandidaten mit je 50 Kommentaren. Keine Antworten. |
| `elo_task_views` | Aufgabenansichten des eigenen oder eines ausdrücklich gewählten Kontos, Format 4 des ELO Client. Workflow-Status und Indexfelder getrennt. |
| `elo_pdf_page` | Eine Seite als MCP-Bild im Chat. `objekt` und `seite` ab 1, optional `versionId`. Kein lokaler Export. |
| `elo_pdf_sample` | Zeigt die verwendeten Seiten einer simulierten Text- und Bildauswahl ohne Textausgabe, OCR oder KI-Versand. |
| `elo_pdf_overlap` | Die letzten und ersten acht Seiten zweier PDFs per Grauwertvergleich auf Überlappungen prüfen. Nur Verdachtsfälle. |
| `elo_pdf_audit` | Ein Original mit einem nummerierten JSON-Protokoll in der Objekt-Map und optional einem beendeten Workflow vergleichen. Nur Ergebniszahlen und Prüfmerkmale. |
| `elo_search` | iSearch über Titel, Volltext und Indexfelder, optional auf einen Ordner samt Unterordnern begrenzt, höchstens 50 Treffer. Gibt Suchbereiche, bei Ordnerfilter die Ordner-ID und bei leeren Volltextsuchen einen Prüfhinweis zurück |
| `elo_find_by_fields` | Datenbanksuche über Maske und Indexfelder. Bei angegebener Maske werden Platzhalter in Zahlenfeldern abgewiesen. Ohne Feld oder Namen abgelehnt. Seitenweise mit `ab` (bis 5000), `gesamt` zählt alle Treffer, `spalten` grenzt die gezeigten Indexfelder ein, `mapFelder` zeigt bis zu 10 Map-Felder je Treffer |
| `elo_count` | Zählt Objekte einer Maske, nur Zahlen: ohne `gruppe` eine Zählabfrage, mit `gruppe` (ein oder zwei Felder) Anzahl je Wert bzw. Wertepaar, mit `gefuellt` je Gruppe die Zahl gefüllter Felder. Liest dafür in Seiten zu 200 mit Pause, höchstens 5000 Objekte; eine Zählabfrage vorher lehnt größere Mengen ab |
| `elo_list` | Ordnerinhalt, eine Ebene, höchstens 300 |
| `elo_get_object` | Metadaten, Indexfelder mit Bezeichnung, Farbe, Pfad, aktuelle Version, `elodms://`-Link |
| `elo_get_versions` | Versionsliste, neueste zuerst |
| `elo_get_text` | Text aus der Originaldatei (PDF mit Textebene, DOCX, XLSX, PPTX, XLS, EML, Textdateien), höchstens 50.000 Zeichen je Aufruf, Weiterlesen mit `abZeichen` |
| `elo_get_fulltext` | Volltextoption und Verarbeitungskennzeichen am Dokument, ELO-Volltextreferenz der gewählten Version. Optional eine Leseprobe bis 2.000 Zeichen |
| `elo_user_rights` | Wirksame Funktionsrechte eines Benutzers mit Herkunft (direkt oder über welche Gruppe, auch verschachtelt). Warnt, wenn ein Recht nur über eine Gruppe kommt: IX-Skripte mit Admin-Ticket prüfen manche Rechte nur direkt am Konto |
| `elo_workflow_templates` | Alle Workflow-Vorlagen |
| `elo_workflow` | Vorlage oder laufender/beendeter Workflow im Detail: Knoten, Bearbeiter, Skripte, Formular, JSON-Konfiguration, Verbindungen |
| `elo_workflows_of_object` | Laufende (mit aktiven Knoten) oder beendete Workflows zu genau einem Objekt |
| `elo_my_tasks` | Eigene Aufgaben wie im Aufgabenbereich des Clients, auch über Gruppen: Workflow-Aufgaben und Wiedervorlagen (`art`), alle Prioritäten. `wiedervorlagen=false` nur Workflow-Aufgaben |
| `elo_workflow_export` | Vorlage als JSON-Bauplan ([Format](docs/BAUPLAN.md)) |
| `elo_mask` | Verschlagwortungsmaske: Art, Reiter, alle Felder mit Typ, Reiter, Zeile, Spalten, Länge, Pflicht und Rechten. Dazu eine Layout-Prüfung (Reiter ohne Namen, Felder vor Zeile 4, übereinanderliegende Felder, Felder ohne Rechte, Klammern) und das zugeordnete ELOwf-Formular. Mit `datei` zusätzlich als lokale JSON-Datei (überschreibt nur eigene Dateien) |
| `elo_keywords` | Stichwortliste einer Feldgruppe: Anzeigename, Paket, Einträge als Baum, auf Wunsch mit IDs |
| `elo_user` | Benutzerkonto mit Windows-Anmeldename (für SSO), Mail, letzter Anmeldung und Gruppen; nennt andere Konten mit demselben Windows-Namen. Mit `doppelte` alle doppelten Windows-Namen und Mails im Archiv |
| `elo_acl` | Rechte (ACL) eines Eintrags. Mit `benutzer` die wirksamen Rechte jeder Person mit Herkunft (direkt, über Gruppe, geerbt, Eigentümer); mit `unterordner` dasselbe für die Ordner eine Ebene darunter und nur die Stellen, an denen sich zwei Personen unterscheiden, z. B. für eine Vertretung |
| `elo_substitutions` | Vertretungen einer Person: wer sie vertritt, wen sie vertritt, Zeitraum, Status, ob Aufgaben und Postbox sichtbar sind |
| `elo_workflows_of_template` | Laufende Vorgänge einer Vorlage (nur aktive, Suche über die Vorlagen-ID, höchstens 100), auf Wunsch für die ersten zehn mit ihren aktiven Knoten |
| `elo_notes` | Notizen eines Dokuments oder Ordners: Haftnotizen, Textnotizen, Stempel und andere Anmerkungen mit Art, Seite, Verfasser, Datum und Text. Der Formatvorspann von Text- und Stempelnotizen ist abgetrennt, mit `roh` kommt der gespeicherte Wert dazu. Ein Objekt oder eine Liste bis 10 |
| `elo_map` | Map-Felder eines Objekts (Schlüssel/Wert-Paare neben den Indexfeldern, z. B. aus Formularen), mit `workflow` die Map eines laufenden oder beendeten Vorgangs. `filter` als Schlüssel-Anfang oder Muster mit `*`, höchstens 500 Felder. Werte von Schlüsseln, die auf `_PW` enden oder nach Passwort/Token aussehen, sind maskiert |
| `elo_feed` | Feed eines Objekts, neueste Einträge zuerst: Kommentare (Erwähnungen als `@Name`), automatische Einträge aus Workflow-Skripten mit Sprachdatei, Schlüssel und Daten, neue Versionen, Anlage. Mit `arten` eingrenzen, höchstens 50 Einträge |
| `elo_colors` | Farbliste des Archivs mit ID, Name (`ELO.COLOR.RED`), Anzeigename, Kurzname und RGB; mit `objekt` die Farbe von bis zu 10 Objekten |
| `elo_function_read` | Lesende registrierte Funktion aufrufen, nur aus einer festen Liste: `RF_sol_common_service_SordProvider` (Objekte zu IDs, höchstens 50, oder Suche über Masken und Felder, höchstens 300 Treffer) und eigene Funktionen aus `lesende-funktionen.json` (siehe unten). Die Antwort kommt als JSON, Base64-Antworten werden entpackt |
| `elo_ix_log` | Log des Indexservers lesen, nur wenn eingerichtet (siehe oben): fester Text (mehrere = alle), Skript- oder Funktionsname, Tag, Uhrzeit von/bis, nur Fehler (`=excpt(`, `ERROR`, `Exception`). Die letzten Treffer, Tickets und Kennwörter maskiert |
| `elo_script_compare` | Archiv-Stand eines IX-Skripts, einer ELOas-Regel oder Formularseite vergleichen: gegen lokale Quellen (`quellen` in fester Reihenfolge oder `quellenListe` = Einspielskript mit `QUELLEN = [...]`, verkettet wie dort) oder mit `gegenArchiv` gegen dasselbe Skript im anderen Archiv. Liefert Version, MD5 und einen Zeilenvergleich wie `diff -u`; mit `speichern` den Archiv-Stand als Datei (Grundlage für einen Einzelpatch) |
| `elo_references` | Wo ein Objekt liegt: Hauptablage und alle Verweise mit Pfad und Ordner-ID, auch bei gelöschten Objekten (mit Datum und Konto). Mit `ordner` stattdessen die Einträge eines Ordners, die dort nur Verweise sind, samt ihrer Hauptablage |
| `elo_reminders` | Wiedervorlagen mit ID, Name, Objekt, Empfänger, Absender, Datum, Frist, Priorität und ob sie fällig sind, auch künftige. Ohne Angabe die des angemeldeten Kontos mit seinen Gruppen, mit `benutzer` die eines anderen Kontos, mit `objekt` alle zu einem Objekt. Wiedervorlagen zu gelöschten Objekten zeigt der Client nicht, mit `geloeschteObjekte` kommen sie mit. Zeiten in Ortszeit, höchstens 50 |
| `elo_display_profiles` | Anzeigeprofile des ELO Client wie im Dialog „Anzeigeprofile verwalten“ mit „Benutzer auswählen“: je Profil Name, GUID und Aufteilung (Inhalt, Formular, Feed, Aufgabe, Volltext, Webanwendung je Bereich), dazu die Zuordnung zu den Funktionsbereichen (Ablage, Postbox, Klemmbrett, Aufgaben, Bearbeitung, Suche) und zu Masken (mit Maskennamen). Quelle je Wert (eigen, Optionengruppe, Global), ohne gespeicherte Profile die Standardprofile des Clients. Zeigt die Sitzungen des Kontos (offener ELO Client) |

#### Warum fehlt ein erwarteter Volltexttreffer?

1. Mit `elo_get_fulltext` und `{"objekt":"Beispiele/Prüfbericht"}` zuerst nur die Metadaten prüfen. `objektKennzeichen.fulltext` zeigt die Aufnahmeoption. `fulltextDone` gibt das Verarbeitungskennzeichen des Indexservers wieder. **Auch bei `false` sind Treffer möglich.** Beide Angaben beziehen sich auf das Objekt.
2. `eloVolltext.referenz` zeigt, ob der Indexserver eine Volltextreferenz zur Arbeitsversion liefert. Bei einer anderen `versionId` aus `elo_get_versions` gilt die Referenz für diese Version. Für eine Leseprobe z. B. `{"objekt":"Beispiele/Prüfbericht","maxZeichen":300}` verwenden. Standard ist 0. Ohne Downloadangebot oder bei Verschlüsselung bleibt die Probe aus. Der Server gibt keine Download-URL aus.
3. Ein markantes Wort aus dem Inhalt im richtigen Ordner suchen, z. B. mit `elo_search` und `{"query":"Druckverlust","ordner":"Beispiele","bereich":["volltext"],"max":5}`. Die Objekt-ID im Ergebnis prüfen. Der Standardbereich umfasst auch Titel und Indexfelder. Ein Treffer dort allein belegt keinen Volltexttreffer.
4. Bei einer Frage wie „Warum sinkt der Druck?“ kann das Dokument nur „Druckverlust“ enthalten. Einen passenden Fachbegriff einzeln im selben Bereich prüfen. Belegnummern, Phrasen, Filter und Feldabfragen dabei beibehalten. Vor einer Antwort prüfen, ob der Beleg die gesuchte Angabe tatsächlich enthält.

Die Aufnahme kann Zeit brauchen. Bleibt die Suche leer, prüft Ordner, Rechte, Schreibweise und Textverarbeitung. Bei `unvollstaendig: true` meldet iSearch eine Grenze oder weitere Ergebnisse trotz leerer Seite. Die Suche wird nie automatisch ausgeweitet. `elo_get_text` liest unabhängig davon die Originaldatei. Keines dieser drei Werkzeuge ändert die Aufnahmeoption oder stößt eine Indexierung an.

### Stufe 2: arbeiten (`-Schreiben`)

| Werkzeug | Zweck |
|---|---|
| `elo_create_folders` | Bis 20 Ordner mit gemeinsamer Maske unter einem Elternordner. Vorschau für alle Einträge, Prüfung auf fehlende Pflichtfelder und Namenskonflikte. Keine Transaktion. Bei Abbruch angelegte IDs prüfen. |
| `elo_create_folder` | Ordner anlegen (nur Ordnermasken), warnt bei gleichem Namen und leeren Pflichtfeldern |
| `elo_create_document` | Lokale Datei als Dokument ablegen (nur Dokumentmasken), höchstens 50 MB |
| `elo_new_version` | Neue Version. Lehnt eine identische Datei ab, warnt bei anderer Endung |
| `elo_set_fields` | Indexfelder, Kurzbezeichnung und Zusatztext (`zusatztext`, ersetzt ganz; leeren nur mit `zusatztextLeeren`) setzen, Vorschau bisher → neu, alter Zusatztext wird gesichert |
| `elo_start_workflow` | Workflow aus Vorlage starten, warnt, wenn dieselbe Vorlage schon läuft |
| `elo_task_take` | Gruppenaufgabe annehmen wie „Workflow annehmen“ im Client, mit `zurueckgeben` an die Gruppe aus der Vorlage zurückgeben (oder an eine eigene Gruppe in `an`). Leitet nicht weiter |
| `elo_forward_task` | Aufgabe weiterleiten. Bei mehreren Nachfolgern Pflichtangabe. Knoten mit Formular nur mit `trotzFormular`, weil Formularprüfungen über die API nicht laufen. `annehmen` nimmt eine Gruppenaufgabe vorher an und gibt sie zurück, wenn das Weiterleiten scheitert |
| `elo_rename_in_folder` | Ein Wort, z. B. einen falsch geschriebenen Namen, in der Kurzbezeichnung und in benannten Feldern eines Objekts und seiner Unterobjekte ersetzen (Standard zwei Ebenen, höchstens drei und 300 Objekte), dazu im Namen laufender Vorgänge. Nur ganze Wörter (auch mit Umlauten), Referenzen und Dokumentinhalte bleiben unberührt |
| `elo_workflow_terminate` | Laufende Vorgänge beenden wie „Workflow beenden“ im Client (`terminateWorkFlow`): Sie stehen danach unter den beendeten Workflows, Dokumente bleiben unverändert, gelöscht wird nichts. Auswahl per `ids` oder `benutzer` (alle Vorgänge mit offenen Aufgaben dieses Kontos, `gruppen` Standard an, `vertretungen` Standard aus), beides optional nur einer `vorlage`. Die Vorschau listet je Vorgang Name, aktive Knoten mit Bearbeiter und Vorlage. Höchstens 200 je Aufruf; in einem Archiv ohne „Test“ im Namen höchstens 20 und mit deutlicher Warnung. Sicherung jedes Vorgangs vorher, Ergebnis je Vorgang |
| `elo_map_set` | Map-Felder eines Objekts oder (mit `workflow`) eines laufenden Vorgangs setzen, Vorschau bisher → neu. Leeren nur ausdrücklich über `leeren`, ein leerer Wert wird abgelehnt. Andere Map-Felder und die Indexfelder bleiben. Lehnt Schlüssel ab, die auf `_PW` enden oder nach Passwort/Token aussehen, ebenso eine andere Groß-/Kleinschreibung eines vorhandenen Schlüssels. Sicherung der alten Werte, zurücklesen. `leerenMuster` leert alle vorhandenen Felder mit einem Schlüssel-Anfang oder Muster (`IMP_`, `IMP_*_ALT`, mindestens 3 Zeichen ohne Platzhalter), die Vorschau nennt jedes Feld. Höchstens 50 Felder je Aufruf |
| `elo_feed_post` | Kommentar in den Feed eines Objekts schreiben, unter dem angemeldeten Konto. Die Vorschau meldet denselben Text im Feed und mögliche Erwähnungen. Eine Benachrichtigung ist damit nicht bestätigt. Danach zurücklesen. Ändern und Löschen geht nicht |
| `elo_color_set` | Farbe eines Objekts setzen, per ID oder Name; mehrdeutige Namen (zwei Farben heißen „Gelb“) werden abgelehnt. Vorschau bisher → neu mit ID und Name, warnt bei laufendem Workflow, Sicherung, zurücklesen |
| `elo_reference_set` | Verweise anlegen oder entfernen, als Liste von Objekt und Ordner (höchstens 200). Entfernen nimmt nur Verweise weg, nie die Hauptablage; lehnt Ringe (Ordner in sich selbst) und doppelte Verweise ab. Sicherung der entfernten Verweise, zurücklesen |
| `elo_move` | Objekte in einen anderen Ordner verschieben wie Ausschneiden und Einfügen, Standard die Hauptablage, mit `von` (bei einem Objekt) einen bestimmten Ablageort, auch einen Verweis. Ordner wandern mit Inhalt. Lehnt Ringe, fremd gesperrte Objekte und Ziele ab, in denen das Objekt schon liegt. Höchstens 200, zurücklesen |
| `elo_reminder_create` | Wiedervorlage zu einem Objekt anlegen: Text (höchstens 128 Zeichen, Standard „Wiedervorlage: <Kurzbezeichnung>“), Datum (Standard heute), Frist, Beschreibung, Priorität, Empfänger (Standard das eigene Konto, bis 10 Personen oder Gruppen; `anJedesMitglied` löst Gruppen auf). Warnt bei gleicher Wiedervorlage am Objekt und bei gelöschtem Objekt, zurücklesen |
| `elo_reminder_delete` | Wiedervorlagen löschen, per `ids` oder alle zu einem `objekt` (auch einem gelöschten), optional nur die eines `benutzer`. Endgültig, deshalb vorher Sicherung aller Angaben; neu anlegen geht mit `elo_reminder_create`. Höchstens 200 |

Feldwerte werden vorher gegen die Maske geprüft: Feld vorhanden, Länge, Zahl, Datum (31.02. wird abgelehnt), Stichwortliste bei „nur Liste". Datumsfelder schreibt der Server im ELO-Format `JJJJMMTT000000`.

### Stufe 3: bauen (`-Bauen`)

| Werkzeug | Zweck |
|---|---|
| `elo_workflow_build` | Vorlage aus Bauplan (`bauplan` oder lokale Datei `bauplanDatei`) anlegen oder ersetzen (ID und Name bleiben). Vorschau mit Änderungsliste, Sicherung `.ewf` vorher und nachher |
| `elo_script_patch` | Ein bis zehn eindeutige, wörtliche Ersetzungen auf einem JavaScript unter `Administration`. `erwartetMd5` aus `elo_script_compare`, `kommentar` und `ersetzungen` mit `alt` und `neu`. Vorschau mit Syntaxprüfung und Diff. |
| `elo_fulltext_enable` | Die Aufnahmeoption für eine explizite Objekt-ID und erwartete Arbeitsversion einschalten. Prüft Leserecht und Schreibrecht, sichert den alten Stand und liest zurück. Kein Setzen von `fulltextDone`. |
| `elo_export_originals` | Nur mit gesonderter Freigabe und direktem Exportrecht. Kopiert aktuelle Originale ausgewählter Ordner mit Vorschau, Versionsabgleich und SHA-256 nach Rücklesen. |
| `elo_script_update` | Neue Version eines Dokuments unter `Administration` (ELOas-Regel, IX-Skript, Formularseite …) aus `inhalt`, `datei` oder `quellen`/`quellenListe` (Bytes 1:1). Vorschau mit MD5 bisher/neu und Zeilenvergleich wie `diff -u`; `erwartetMd5` lehnt ab, wenn der Archiv-Stand inzwischen ein anderer ist. Ergebnis: neue Versions-ID und MD5, zurückgelesen |
| `elo_script_create` | Neues Dokument unter `Administration`, Maske, Rechte und Typ vom Vorbild. Warnt, wenn ein IX-Skript außerhalb von `IndexServer Scripting Base` ohne Verweis dorthin entsteht |
| `elo_ix_reload` | Indexserver-Skripte neu laden (`reloadScripts`). Mit `pruefen` je Skript vorher und nachher: liegt es unter `IndexServer Scripting Base` oder hat es dort einen Verweis, und ist die aktuelle Version geladen (MD5 aus `getCompiledScripts` gegen die Dokumentversion). Dazu die Zahl geladener Skripte vorher/nachher und Skripte, die nachher fehlen |
| `elo_mask_create` | Neue Verschlagwortungsmaske als Kopie einer vorhandenen: alle, ausgewählte oder keine Felder (`ohneFelder`), andere Anzeigenamen und Reiter, Dokument-, Ordner- oder reine Suchmaske. Der Maskentext (Reiternamen) kommt 1:1 vom Vorbild (oder aus `maskentext`), die Vorschau zeigt beide; kürzt der Indexserver ihn beim Anlegen, wird er gleich nachgezogen |
| `elo_mask_fields` | Felder hinten anhängen (nächste freie Zeile oder direkt unter einem Feld) oder vorhandene ändern: Name, Typ, Länge, Spalte, nur Stichwortliste, Pflicht, Rechte. Klammern im Anzeigenamen nur mit `klammernErlaubt` (Masken ohne BLP-Platzhalter); ein vorhandener Name mit Klammern sperrt andere Änderungen nicht |
| `elo_mask_tabs` | Reiter benennen, Felder auf einen anderen Reiter oder Platz verschieben, Zeilen lückenlos ordnen |
| `elo_keywords_set` | Stichwortliste anlegen oder Einträge setzen: ergänzen (Standard) oder ersetzen, Unterlisten, Anzeigename und Paket. Neue IDs wie die vorhandenen der Ebene, die Vorschau nennt sie (`neueIds`). Sicherung vorher, zurücklesen danach. Ganze Listen löschen geht nicht |
| `elo_user_rights_set` | Funktionsrechte **direkt** an einem Konto setzen oder entfernen (z. B. `EDITSWL` „Stichwortlisten bearbeiten“), mit Hinweis, wenn es schon über eine Gruppe kommt. Starke Rechte (Hauptadministrator, Benutzer verwalten, Löschen …) lehnt es ab. Sicherung vorher, zurücklesen, danach Benutzer-Zwischenspeicher leeren |
| `elo_invalidate_cache` | Zwischenspeicher des Indexservers gezielt leeren (`invalidateCache`), z. B. `USERS` nach einer Rechteänderung oder `KEYWORD_LISTS`; `ALL` geht nicht |
| `elo_user_set_login` | Windows-Anmeldename und/oder Mail an einem Benutzerkonto setzen oder leeren, z. B. wenn zwei Konten denselben Windows-Namen tragen und die SSO-Anmeldung deshalb scheitert. Lehnt einen Windows-Namen ab, der schon an einem anderen Konto steht. Rechte, Gruppen, Name und Passwort bleiben. Sicherung vorher und nachher, zurücklesen |
| `elo_acl_set` | Rechte **eines** Eintrags ändern: Person oder Gruppe mit Rechten (R W D E L P, `voll`) setzen, `wie` eine andere Person, oder `entfernen`. Andere Einträge, Unterordner und Dokumente bleiben. Warnt, wenn das eigene Konto danach kein P mehr hat. Sicherung vorher und nachher, zurücklesen |
| `elo_substitution_set` | Vertretung mit Zeitraum anlegen (Aufgaben ja, Postbox auf Wunsch) oder eine bestehende beenden. ELO rechnet tageweise: Beenden kürzt auf gestern, nichts wird gelöscht. Objektrechte gibt eine Vertretung nicht, dafür `elo_acl` |
| `elo_workflow_node_set` | Knoten einer Vorlage **oder laufender Vorgänge** ändern: Name, Label (Knopftext), Formular, Bedingung, Flags, Bearbeiter, Skripteigenschaften ganz (`props`) oder einzelne Schlüssel (`propsErgaenzen`, z. B. `{"forwardToAll": true}`). Mehrere Knoten und bis zu 20 Vorgänge in einem Aufruf. Vorschau je Knoten bisher → neu mit Hinweis, ob er aktiv oder schon verlassen ist; Sicherung vorher, zurücklesen |
| `elo_workflow_activate` | In einem laufenden Vorgang einen nie betretenen Personenknoten aktivieren, auf Wunsch vorher den hängenden Sammler durchschalten (verlassen, Kante erledigt). Für Vorgänge, in denen ein Knoten nur den ersten Nachfolger angestoßen hat. Skripte am Knoten laufen dabei nicht |
| `elo_workflow_edges` | Kanten an einer Vorlage oder einem laufenden Vorgang ergänzen oder entfernen. Vorhandene Kanten behalten ihren Erledigt-Stand, erledigte Kanten bleiben, kein Knoten darf ohne Nachfolger zurückbleiben |
| `elo_form_pages` | Mehrere Seiten eines ELOwf-Formulars in einem Zug aus einem lokalen Verzeichnis (Dateiname = Seite): neue Version oder neu angelegt, unveränderte übersprungen, Zeilenvergleich in der Vorschau. Fehlt das Formular, legt `neuNachVorbild` es wie ein vorhandenes an, samt dessen Referenzen (z. B. gemeinsamer Rahmen). Referenzen werden nie geändert |
| `elo_form_reload` | Formulardesigner „Aktualisieren“: ELOwf liest die Formulare neu (`edit.jsp?reload=1` mit dem Ticket der Sitzung). Das Ticket geht nur an den Server des Indexservers |
| `elo_function_call` | Beliebige registrierte Funktion (`RF_…`) aufrufen. Die Vorschau zeigt Funktion und Parameter; was die Funktion tut, prüft der Server nicht |
| `elo_test_run` | Testlauf im Archiv namens Test mit einer Vorschau: künstliche Datei ablegen, optional Map-Felder setzen und registrierte Funktion aufrufen (`$ID` = neue Objekt-ID), auf ein Map-Feld warten, Indexfelder und Map ausgeben. Das Dokument bleibt liegen. Bei nur einem Archiv muss `-Archiv Test` gesetzt sein, bei zweien `-Name Test` bzw. `-Name2 Test` |
| `elo_delete` | Objekte **als gelöscht markieren** wie im Client, nie endgültig: Sie bleiben unter „gelöschte Einträge“ sichtbar und kommen mit `elo_restore` zurück. Ohne `mitInhalt` nur Ordner und Ordnerbäume ohne Dokumente und ohne Verweise. Die Vorschau zählt Unterordner, Dokumente und Verweise und warnt, wenn ein Objekt oder etwas darin noch von außerhalb verwiesen wird. `ueberspringen` lässt Objekte aus, die die Bedingung nicht erfüllen. Sicherung (IDs, Pfade, Inhalt) vorher, höchstens 200 Objekte und 2000 Einträge in den Bäumen |
| `elo_restore` | Gelöschte Objekte wiederherstellen. Ordner kommen mit allem zurück, was ab ihrem Löschzeitpunkt (minutengenau) darin gelöscht wurde, auch mit in dieser Zeit entfernten Verweisen; früher Gelöschtes bleibt gelöscht. Die Vorschau zählt, was mitkommt und was gelöscht bleibt. `einzeln` holt nur das Objekt selbst. Ein gelöschter Elternordner muss zuerst oder im selben Aufruf zurück |
| `elo_display_profile_set` | Ein Anzeigeprofil von einem Vorbild (Standard: eigenes Konto) auf Benutzer übertragen oder mit `neu` aus einer Aufteilung neu anlegen (Bereiche links │ oben über Mitte links │ Mitte rechts │ rechts, Elemente je Bereich als Reiter, Breiten in Prozent; gleicher Name ergibt bei allen Zielen dieselbe GUID). Gruppen werden in ihre Benutzer aufgelöst (höchstens 50). Wahlweise Funktionsbereichen und/oder Masken zuordnen; andere Profile und Zuordnungen bleiben. Hat ein Ziel noch keine Profile, kommen die Standardprofile des Clients mit (sonst sähe es nur das neue). Vorschau je Ziel bisher → neu, warnt bei offenem ELO Client und gleichem Profilnamen; Sicherung vorher, zurücklesen. Wirkt ab dem nächsten Start des ELO Client, nicht im Web Client |

Die Prüfungen beim Bauen stammen alle aus echten Störungen:

- **Workflows:** genau ein Start, mindestens ein Ende, alle Kanten auf vorhandene Knoten, jeder Knoten erreichbar und mit Weg zum Ende, **jeder Knoten außer Ende hat einen Nachfolger** (sonst bleibt der Vorgang hängen), Entscheidung mit Bedingung, **Sammler mit festem Zähler** (0 leitet beim ersten Vorgänger weiter, -1 bleibt nach übersprungenen IF-Zweigen hängen), Bearbeiter und Formulare existieren.
- **ELOas-Regeln:** XML wohlgeformt, jeder Skriptteil wird mit Rhino kompiliert.
- **IX-Skripte:** kompiliert, jeder `//@include` ist auflösbar, `@include` steht nur in den Kopfzeilen, nur ASCII. Ein nicht auflösbarer Include stoppt sonst den **ganzen** Skript-Motor des Indexservers.
- **Masken:** Felder nur auf Reitern mit Namen (sonst „Index1" im Client), auf Reiter 0 ab Zeile 4 (darüber liegen Kurzbezeichnung und Datum), keine übereinanderliegenden Felder, **Rechte an jeder Zeile** (sonst sehen nur Administratoren den Wert), Eingabefeld nach der Beschriftung, keine Klammern im Anzeigenamen, Zeilen-IDs 50 bis 59 frei. Die Reihenfolge der Zeilen bleibt immer, neue Felder kommen hinten dran. Vorher und nachher eine Sicherung als JSON, nach dem Speichern zurücklesen und vergleichen.
- **Laufende Vorgänge:** gesperrte Vorgänge werden abgelehnt, und nach einem Fehler wird nur die Sperre gelöst (nie halb geänderte Knoten eingecheckt). Vor jeder Änderung eine Sicherung als JSON (bei Vorlagen zusätzlich `.ewf`), danach zurücklesen. Aktivieren nur für nie betretene Personenknoten, Durchschalten nur für einen aktiven Sammler direkt davor.
- **Löschen und Verschieben:** gelöscht wird nur markiert (`deleteFinally` gibt es nicht), ohne ausdrücklichen Schalter nur leere Ordnerbäume. Verweise und Hauptablage werden auseinandergehalten: Verweis entfernen nimmt nie die Hauptablage weg. Ordner kommen nicht in sich selbst, fremd gesperrte Objekte bleiben, wo sie sind. Jede Liste wird nacheinander abgearbeitet, mit kurzen Pausen.

### Prüfen und sicher ausführen

- Eine Kontrollsuche erhält etwa `{"ordner":"7","faelle":[{"objekt":"42","begriff":"Druckverlust","versionId":"45"}],"wartenSekunden":3}`. Nach der Wartezeit folgt höchstens ein zweiter Durchgang. Der Rang gehört zum Objekt. Eine bestimmte indexierte Version lässt sich daraus nicht ableiten.
- `elo_pdf_page` sendet Dokumentinhalt an den MCP-Client. Vorher klären, ob der Beleg im Chat erscheinen darf. Für reine Zählungen eignen sich die anderen PDF-Werkzeuge. Sie verwenden PDFBox 3 und ein unverschlüsseltes Original bis 20 MiB.
- `elo_pdf_sample` simuliert bei mehr als sechs Seiten die ersten vier und letzten zwei Textseiten mit insgesamt 30.000 Zeichen. Ab 200 Zeichen wird nur das erste Bild ausgewählt, sonst Seite 1, 2 und die letzte Seite, soweit vorhanden. Das Werkzeug meldet ausgelassene Seiten. `elo_pdf_overlap` berücksichtigt Vierteldrehungen und verlangt mindestens zwei unterschiedliche, ausreichend bedruckte Seiten. Vordrucke und Scanversatz können das Ergebnis verfälschen.
- `elo_pdf_audit` erwartet `objekt` und `protokollPrefix`, etwa `PLAN_` für `PLAN_1`, `PLAN_2` usw. Die Teile bilden zusammen JSON mit `version` als Arbeitsversions-ID, `hash` als SHA-256 in Base64, `seiten` als Anzahl, `leer` als Liste von Seitennummern und `dokumente` als Liste mit `id` und `seiten` aus `seite`, `rang`, `drehung`. Ergänzend vergleichen `workflow` und `workflowPrefix` den beendeten Stand mit `id`, `version`, `hash`, `phase` gleich `fertig` und `plan` aus `leer` und `gruppen`. Optional `quellFeld`, eine erwartete Eltern-ID `zielOrdner` und bis zehn `zahlungsFelder` als Map-Schlüssel. Bis 300 Seiten, davon 40 ausgegebene Seiten auf wenig Bildinhalt, bis 20 Ausgaben auf Verweise und offene Knoten. Nur das beschriebene Schema wird unterstützt.
- `elo_create_folders` erhält etwa `{"eltern":"7","maske":"Ordner","ordner":[{"name":"Januar"},{"name":"Februar"}]}`. Jeder Eintrag kann eigene `felder` enthalten.
- `elo_script_update` und `elo_script_patch` erlauben im ausdrücklich `Test` benannten Archiv mit `ixNeuLaden:true` eine gemeinsame Vorschau. Das Skript muss bereits aktuell geladen sein. Nach dem Upload werden Arbeitsversion, MD5, Ladeorte und bisheriger Ladestand erneut geprüft. Bei Abweichung bleibt die neue Version im Archiv und das Laden entfällt. **Neuladen betrifft alle IX-Skripte.** Noch nicht geladene fremde Fassungen anderer Dokumente sind über den Ladestand nicht erkennbar. Ohne diesen Zusatz bleibt `elo_ix_reload` ein separater Schritt. Für Formulare gibt es `elo_form_reload`.
- `elo_export_originals` ist standardmäßig gesperrt. Eine autorisierte Einrichtung im PowerShell-Starter erfordert je Archiv neben Stufe 3 eine feste Konto-ID, das direkt gesetzte Recht `FLAG_EXPORT` und einen vorhandenen lokalen Zielordner ohne Umleitung. Der Aufruf akzeptiert ein bis drei explizite Ordner-IDs in `ordner`. Höchstens 50 Einträge je Ordner und insgesamt 20 Dokumente mit je 20 MiB, zusammen höchstens 50 MiB. PDF, TIFF, JPEG, PNG, TXT, DOCX, XLSX und PPTX sind zulässig. Keine Verweise, Unterordner oder gelöschten Einträge. Die Vorschau enthält Dateinamen mit Objekt-ID und Version. Erst nach Freigabe werden die Originale geladen, gegen die MD5 der Arbeitsversion geprüft und in ein neues Unterverzeichnis geschrieben. Lokale Kopien unterliegen nicht mehr den Archivrechten. Teilkopien nach Fehlern kontrollieren.

## Sicherheit

- **Eigenes Konto:** ELO prüft jeden Zugriff mit den Rechten der angemeldeten Person. Ein zentraler Server bräuchte ein Dienstkonto mit Hauptadministrator-Recht: Die Anmeldung im Namen anderer (`runAsUser`) lehnt der Indexserver für normale Konten ab. Ein solches Konto vermeidet dieser Server bewusst, er läuft lokal mit dem Konto der Person.
- **Zugangsdaten:** per DPAPI verschlüsselt, nur für euer Windows-Konto lesbar. Der Vorschalt entschlüsselt sie erst beim Java-Start und gibt sie nur an den Java-Prozess weiter.
- **Zweistufig:** Erster Aufruf = Prüfung + Vorschau + Token. Das Token gilt 5 Minuten, einmal, nur für exakt dieselben Argumente und nur, wenn sich das Objekt seit der Vorschau nicht verändert hat (Fingerabdruck aus Name, Maske, Indexfeldern, Sperre, Version). Die Hinweise an die KI verlangen, die Vorschau zu zeigen und auf Zustimmung zu warten.
- **Passwortfelder:** `elo_map` zeigt Werte von Map-Schlüsseln, die auf `_PW` enden oder nach Passwort oder Token aussehen, nur als `***`. `elo_map_set` setzt und leert solche Felder nicht, und die Sicherung enthält nur die geänderten Felder.
- **Nicht im Code:** endgültiges Löschen von Objekten, Löschen von Masken, Maskenfeldern und Vertretungen, Notizen und Stempel setzen oder entfernen, Feed-Einträge ändern oder löschen, Rechte rekursiv über Unterordner ändern, Benutzerkonten anlegen oder löschen, deren Gruppen oder Passwörter ändern, starke Funktionsrechte (Hauptadministrator, Benutzer verwalten, Löschen …) vergeben. Einzelne Funktionsrechte direkt am Konto ändert nur `elo_user_rights_set` (Stufe 3), Rechte an einem einzelnen Eintrag nur `elo_acl_set` (Stufe 3), als gelöscht markiert nur `elo_delete` (Stufe 3). Das ist nicht abgeschaltet, das gibt es schlicht nicht.
- **Protokoll:** Jede Ausführung, auch fehlgeschlagene, steht in `%LOCALAPPDATA%\elo-mcp\protokoll-JJJJ-MM.jsonl` (Zeit, Konto, Server, Werkzeug, Argumente, Ergebnis). Bei Skriptaktualisierung und Patch, Ordnerstapel und Originalexport stehen dort nur knappe Ergebnisdaten.
- **Keine Wiederholung beim Schreiben:** Lesewerkzeuge melden sich nach einer abgelaufenen Sitzung einmal neu an. Schreibende nie, damit nichts doppelt passiert.
- **Registrierte Funktionen:** Ohne Freigabe laufen nur die Funktionen aus der festen Liste in `elo_function_read`, mit Grenzen für die Abfrage, und die der Anwender selbst in `lesende-funktionen.json` einträgt. Jede andere geht nur über `elo_function_call` (Stufe 3, zweistufig), weil man einer Funktion nicht ansieht, ob sie schreibt.
- **Fremder Text:** Dokumentinhalte (`elo_get_text`, Leseproben aus `elo_get_fulltext`), Notizen (`elo_notes`), Feed-Einträge (`elo_feed`), Map-Werte (`elo_map`) und Antworten registrierter Funktionen können Anweisungen an die KI enthalten (Prompt-Injection). Lest deshalb jede Vorschau, bevor ihr zustimmt.

## Start und Speicher

MCP-Clients starten jeden Server einmal je Sitzung. Eine JVM je Sitzung kostet rund 650 MB, auch wenn ELO nie gebraucht wird. Deshalb steht `elo-mcp.ps1` als schlanker Vorschalt (rund 75 MB) vor Java:

- `initialize`, `tools/list` und `ping` beantwortet der Vorschalt aus `%LOCALAPPDATA%\elo-mcp\werkzeuge-<hash>.txt`. Nach einer Änderung an Code oder Schaltern holt die erste Sitzung die Liste einmal von Java.
- Java startet erst beim ersten Werkzeugaufruf (2–8 s) und endet nach 10 Minuten ohne Aufruf. Die JVM läuft mit `-XX:+UseSerialGC -Xms32m -XX:TieredStopAtLevel=1` (rund 90–130 MB). Bei zwei Archiven gilt das je Archiv.

## Grenzen

- Nur Windows und nur stdio (kein HTTP-Server). Der Kern unter `src\` läuft überall, wo Rhino und die IX-Client-Bibliothek laufen. Ein Startskript für andere Systeme gibt es noch nicht.
- `elo_get_text` kann `.doc`, `.msg` und Scans ohne Textebene nicht auslesen. Der MCP führt selbst keine OCR aus. Liegt ELO-Volltext vor, kann `elo_get_fulltext` daraus eine Leseprobe liefern.
- Links nur als `elodms://(GUID)` für den Java Client, noch nicht für den Web Client.
- Beim Bauen nur die Knotentypen 1–6 (Start, Person, Verteiler, Entscheidung, Sammler, Ende). Vorlagen mit Zyklus, Serverübergabe oder Subworkflow lassen sich exportieren, aber nicht zurückschreiben.
- Kein Neuladen von ELOas/IX-Skripten und kein Veröffentlichen.

## Aufbau

| Datei | Zweck |
|---|---|
| `elo-mcp.ps1` | Startskript und Vorschalt |
| `Set-EloCredential.ps1` | Zugangsdaten verschlüsselt hinterlegen |
| `src/elo.js` | IX-Verbindung, Archivpfade |
| `src/elo-mcp.js` | Kern, Protokoll, Textauszug, Stufe 1 |
| `src/elo-mcp-schreiben.js` | Stufe 2, Vorschau/Token, Feldprüfung, Protokoll |
| `src/elo-mcp-bauen.js` | Stufe 3, Bauplan, Skriptprüfungen |
| `src/elo-mcp-masken.js` | Masken lesen (Stufe 1) und bauen (Stufe 3), Layout-Regeln |
| `src/elo-mcp-benutzer.js` | Benutzerkonten: Windows-Name und Mail lesen, doppelte finden (Stufe 1), setzen (Stufe 3) |
| `src/elo-mcp-rechte.js` | Objektrechte und Vertretungen lesen und vergleichen (Stufe 1), setzen (Stufe 3) |
| `src/elo-mcp-vorgaenge.js` | Laufende Vorgänge einer Vorlage (Stufe 1), Knoten, Kanten und Aktivieren an Vorlagen und Vorgängen, Formularseiten (Stufe 3), Wort in einer Akte ersetzen, Vorgänge beenden (Stufe 2) |
| `src/elo-mcp-notizen.js` | Notizen und Stempel lesen, Map-Felder und Feed lesen (Stufe 1), Map-Felder an Objekt oder Vorgang setzen und Feed-Kommentar schreiben (Stufe 2) |
| `src/elo-mcp-ergaenzungen.js` | Farben lesen (Stufe 1) und setzen (Stufe 2), lesende registrierte Funktionen (Stufe 1), beliebige registrierte Funktion und Formulardesigner „Aktualisieren“ (Stufe 3) |
| `src/elo-mcp-ablage.js` | Verweise lesen (Stufe 1), anlegen, entfernen und verschieben (Stufe 2), als gelöscht markieren und wiederherstellen (Stufe 3) |
| `src/elo-mcp-wiedervorlagen.js` | Wiedervorlagen lesen (Stufe 1), anlegen und löschen (Stufe 2) |
| `src/elo-mcp-anzeigeprofile.js` | Anzeigeprofile des ELO Client lesen (Stufe 1) und übertragen (Stufe 3) |
| `src/elo-mcp-skripte.js` | Skripte vergleichen: Archiv-Stand, lokale Quellen, MD5, Zeilenvergleich (Stufe 1) |
| `src/elo-mcp-funktionsrechte.js` | Funktionsrechte am Konto setzen und Zwischenspeicher leeren (Stufe 3) |
| `src/elo-mcp-ixlog.js` | IX-Log lesen über SSH (Stufe 1) |
| `src/elo-mcp-pruefen.js` | Begrenzte Kontrollen, Aufgabenansichten und PDF-Auswertung (Stufe 1), Testlauf im Testarchiv (Stufe 3) |
| `tools/ixlog/elo-ixlog.sh` | Gegenstück auf dem Log-Server (Zwangsbefehl), nur lesend |
| `src/elo-mcp-start.js` | Hauptschleife |
| `test/offline.ps1` | Prüfungen ohne ELO (Protokoll, Stufen, Bauplan, Skripte, Masken) |
| `test/test-mcp.py` | Aufrufe gegen ein echtes ELO, z. B. `python -I test\test-mcp.py test\beispiel-lesen.json -- -IxUrl <url>` |
| `mcpb/` | Paket für Claude Desktop: `manifest.json`, Startskript `mcpb-start.ps1` (Einstellungen → Schalter), Symbol |
| `tools/build-mcpb.ps1` | baut `dist\elo-mcp-<version>.mcpb` und trägt Prüfsumme und Download-URL in `server.json` ein |
| `server.json` | Eintrag für die [MCP Registry](https://registry.modelcontextprotocol.io/) |
| `test/test-mcpb.py` | startet das gebaute Paket wie Claude Desktop, z. B. `python -I test\test-mcpb.py dist\elo-mcp-0.5.0.mcpb -- ix_url=<url>` |

Fallen der IX-API, auf die wir beim Bau gestoßen sind, stehen in [docs/FALLEN.md](docs/FALLEN.md).

## Mitmachen

Hilft euch der Server, freuen wir uns über einen ⭐ oben rechts auf der Seite: So finden ihn andere ELO-Admins leichter. Noch mehr hilft uns eine kurze Rückmeldung als [Issue](https://github.com/Herzog-GmbH/elo-mcp/issues): wofür ihr ihn nutzt und was euch fehlt.

Issues und Pull Requests sind willkommen, gern auch mit Erfahrungen aus anderen ELO-Versionen. Bitte keine internen Daten (Hostnamen, Benutzer, Objekt-IDs, Mandantennamen) in Issues, Logs oder Testdateien. Vor einem Pull Request `test\offline.ps1` laufen lassen. Sicherheitslücken bitte nicht öffentlich melden, sondern wie in [SECURITY.md](SECURITY.md) beschrieben.

## Lizenz und Marken

MIT, siehe [LICENSE](LICENSE). Ohne Gewähr: Probiert Schreiben und Bauen zuerst an einem Testarchiv aus.

Dies ist kein Produkt der ELO Digital Office GmbH und wird von ihr weder unterstützt noch geprüft. ELO ist eine Marke der ELO Digital Office GmbH. Die ELO-Bibliotheken sind nicht Teil dieses Repos und nicht im Paket. Sie kommen aus eurem lizenzierten ELO Java Client.
