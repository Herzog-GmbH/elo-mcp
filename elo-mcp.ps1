<#
.SYNOPSIS
  Startet den ELO-MCP-Server (stdio) mit den eigenen ELO-Zugangsdaten.

.DESCRIPTION
  Wird vom MCP-Client (Claude Code, Claude Desktop, VS Code, Codex ...) gestartet, nicht von Hand.
  Der eigentliche Server (src\*.js unter Rhino) laeuft in der Java-VM des ELO Client (ELO 25) bzw.
  ELO Java Client.

  Dieses Skript steht als schlanker Vorschalt davor. MCP-Clients starten jeden Server einmal je
  Sitzung; eine JVM je Sitzung kostet rund 650 MB Commit, auch wenn ELO nie gebraucht wird.
    - initialize, tools/list und ping beantwortet der Vorschalt selbst, aus dem Zwischenspeicher
      %LOCALAPPDATA%\elo-mcp\werkzeuge-<schluessel>.txt. Den holt er einmalig von Java, wenn
      sich Skripte, Server oder Schalter geaendert haben (Schluessel = Hash darueber).
    - Java startet erst beim ersten tools/call und endet nach -LeerlaufMinuten ohne Aufruf
      (stdin zu, elo-mcp-start.js meldet sich ab). Der naechste Aufruf startet es neu.
    - Die JVM laeuft mit SerialGC und kleinem Start-Heap (rund 130 statt 650 MB Commit).
  Die Zugangsdaten (DPAPI, angelegt mit Set-EloCredential.ps1) liest er erst beim Java-Start
  und gibt sie nur an Java weiter.

  Zwei Archive (-IxUrl2): Jedes Archiv bekommt einen eigenen Java-Prozess mit eigenen Zugangsdaten
  und Stufen; Zwischenspeicher, Tokens und Verbindungen mischen sich nie. Jedes Werkzeug hat dann den
  Parameter archiv (Name des Archivs, ohne Angabe das erste), danach leitet der Vorschalt weiter.
  Die Werkzeugliste umfasst alle Werkzeuge, die in mindestens einem Archiv frei sind; ob ein
  Aufruf im gewaehlten Archiv erlaubt ist, prueft dessen Java-Prozess.

  -Direkt: ohne Vorschalt, Java sofort, stdin/stdout direkt durchgereicht (Rueckfall, nur ein Archiv).

  Benoetigt Windows PowerShell 5.1 (powershell.exe), nicht PowerShell 7.

.EXAMPLE
  claude mcp add elo --scope user -- powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Tools\elo-mcp\elo-mcp.ps1" -IxUrl "https://elo.example.com:9093/ix-Archiv/ix"
.EXAMPLE
  ... -File "C:\Tools\elo-mcp\elo-mcp.ps1" -IxUrl "https://elo.example.com:9093/ix-Archiv/ix" -Name Produktiv -IxUrl2 "https://elo-test.example.com:9093/ix-Archiv/ix" -Name2 Test -Schreiben2 -Bauen2
#>
[CmdletBinding()]
param(
  # IX-URL des ELO-Servers, z. B. https://elo.example.com:9093/ix-Archiv/ix (alternativ Umgebungsvariable ELO_IX_URL).
  [string] $IxUrl = $env:ELO_IX_URL,
  # Stufe 2 freischalten: ablegen, neue Version, Indexfelder, Map-Felder, Farbe, Feed-Kommentar, Workflow starten, Aufgabe annehmen und weiterleiten.
  [switch] $Schreiben,
  # Stufe 3 freischalten: Workflow-Vorlagen, Skripte, ELOas-Regeln, Formularseiten bauen, Formulardesigner aktualisieren, registrierte Funktionen. Am besten nur gegen ein Testarchiv.
  [switch] $Bauen,
  # Zugangsdaten (DPAPI-verschluesselt), angelegt mit Set-EloCredential.ps1.
  [string] $CredentialFile = (Join-Path $env:LOCALAPPDATA "elo-mcp\elo-credential.xml"),
  # Anmeldung per SSO mit dem Windows-Konto statt mit Zugangsdaten (-CredentialFile wird ignoriert). Fuer Archiv 2: -Sso2.
  [switch] $Sso,
  # Anmeldung ueber ELOauth (Entra ID / OpenID Connect im Browser, wie der ELO Java Client). Fuer Archiv 2: -EloAuth2.
  # Einmalig Connect-EloAuth.ps1 ausfuehren; danach verwendet elo-mcp die gespeicherte Sitzung bzw. meldet sich neu an.
  [switch] $EloAuth,
  # Nur mit -EloAuth: Kennung des Identitaetsanbieters im Plugin auth2, falls dort mehrere eingerichtet sind.
  [string] $EloAuthProvider,
  # Nur mit -EloAuth: Client-Kennung beim Plugin auth2. Standard WCLB, die Kennung des ELO Java Client.
  # Eine eigene richtet der ELO-Partner bzw. -Administrator ein.
  [string] $EloAuthClientId,
  # Ordner des ELO Client bzw. ELO Java Client (mit jre\bin\java.exe und lib\). Standard: unter Programme suchen.
  [string] $ClientDir,
  # Optionaler Name des Archivs fuer die Hinweise an die KI, z. B. "der Muster GmbH (Test)".
  [string] $Archiv,
  # Nur mit -IxUrl2: Kurzname des ersten Archivs fuer den Parameter archiv, z. B. "Produktiv". Standard "1".
  [string] $Name,
  # Zweites Archiv (optional), z. B. das Testarchiv. Die Schalter mit 2 gelten nur dafuer.
  [string] $IxUrl2,
  # Kurzname des zweiten Archivs, z. B. "Test". Standard "2".
  [string] $Name2,
  [switch] $Schreiben2,
  [switch] $Bauen2,
  # Zugangsdaten fuer das zweite Archiv. Standard: dieselbe Datei wie fuer das erste.
  [string] $CredentialFile2,
  [switch] $Sso2,
  [switch] $EloAuth2,
  # Identitaetsanbieter fuer das zweite Archiv (Standard: keiner).
  [string] $EloAuthProvider2,
  # Client-Kennung fuer das zweite Archiv. Standard: dieselbe wie fuer das erste.
  [string] $EloAuthClientId2,
  [string] $Archiv2,
  # Hausregel mancher Archive: Textfelder, deren Name auf DAT/DATUM endet, bekommen Datumsangaben als JJJJMMTT.
  [switch] $TextDatumJJJJMMTT,
  # Eigene lesende registrierte Funktionen fuer elo_function_read (ohne Freigabe), JSON-Datei. Standard:
  # %LOCALAPPDATA%\elo-mcp\lesende-funktionen.json, wenn es sie gibt. Format in README ("Lesende Funktionen").
  [string] $LesendeFunktionen,
  # IX-Log fuer elo_ix_log: "<ssh-host>:<log-name>", ssh-host = Alias aus ~/.ssh/config, log-name = Eintrag in der
  # Konfiguration von elo-ixlog.sh auf dem Log-Server (README, Abschnitt IX-Log). Fuer Archiv 2: -IxLog2.
  [string] $IxLog,
  [string] $IxLog2,
  # Eigener SSH-Schluessel fuer elo_ix_log (ssh -i, IdentitiesOnly), fuer beide Archive. Ohne Angabe gilt ~/.ssh/config.
  [string] $IxLogKey,
  # Originaldateien: gesonderte Freigabe je Archiv und genau eine Konto-ID. Standard gesperrt.
  [string] $OriginalExportKonto,
  [string] $OriginalExportZiel,
  [string] $OriginalExportKonto2,
  [string] $OriginalExportZiel2,
  # Java nach so vielen Minuten ohne Werkzeugaufruf beenden. Nicht unter 5: so lange gilt ein
  # Vorschau-Token der schreibenden Werkzeuge, und es lebt nur in der JVM.
  [double] $LeerlaufMinuten = 10,
  # Ohne Vorschalt: Java sofort starten und stdin/stdout direkt durchreichen.
  [switch] $Direkt
)

$ErrorActionPreference = "Stop"
function Log([string] $m) { [Console]::Error.WriteLine("[elo-mcp] $m") }

$mcpDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$srcDir = Join-Path $mcpDir "src"

if (-not $IxUrl) { Log "Keine IX-URL. -IxUrl https://<server>:<port>/ix-<archiv>/ix angeben (oder ELO_IX_URL setzen)."; exit 1 }

# ---------- Archive ----------
$archive = New-Object System.Collections.ArrayList
[void] $archive.Add(@{ Name = $(if ($Name) { $Name.Trim() } else { "1" }); IxUrl = $IxUrl; CredentialFile = $CredentialFile
                       Schreiben = [bool] $Schreiben; Bauen = [bool] $Bauen; Text = $Archiv; Sso = [bool] $Sso; EloAuth = [bool] $EloAuth
                       Provider = $EloAuthProvider; ClientId = $EloAuthClientId; IxLog = $IxLog
                       ExportKonto = $OriginalExportKonto; ExportZiel = $OriginalExportZiel })
if ($IxUrl2) {
  [void] $archive.Add(@{ Name = $(if ($Name2) { $Name2.Trim() } else { "2" }); IxUrl = $IxUrl2
                         CredentialFile = $(if ($CredentialFile2) { $CredentialFile2 } else { $CredentialFile })
                         Schreiben = [bool] $Schreiben2; Bauen = [bool] $Bauen2; Text = $Archiv2; Sso = [bool] $Sso2; EloAuth = [bool] $EloAuth2
                         Provider = $EloAuthProvider2; ClientId = $(if ($EloAuthClientId2) { $EloAuthClientId2 } else { $EloAuthClientId }); IxLog = $IxLog2
                         ExportKonto = $OriginalExportKonto2; ExportZiel = $OriginalExportZiel2 })
} elseif ($Name2 -or $Schreiben2 -or $Bauen2 -or $CredentialFile2 -or $Archiv2 -or $Sso2 -or $EloAuth2 -or $EloAuthProvider2 -or $EloAuthClientId2 -or $IxLog2 -or $OriginalExportKonto2 -or $OriginalExportZiel2) {
  Log "Angaben fuer das zweite Archiv ohne -IxUrl2."; exit 1
}
$mehrere = $archive.Count -gt 1
if ($mehrere) {
  if ($archive[0].Name -eq $archive[1].Name) { Log "Beide Archive heissen '$($archive[0].Name)'. -Name und -Name2 verschieden setzen."; exit 1 }
  if ($Direkt) { Log "-Direkt geht nur mit einem Archiv."; exit 1 }
}
foreach ($a in $archive) {
  if ($a.ExportKonto -or $a.ExportZiel) {
    if (-not $a.Bauen -or $a.ExportKonto -notmatch '^[1-9]\d*$' -or $a.ExportZiel -notmatch '^[A-Za-z]:[\\/]') {
      Log "Originalexport erfordert Bauen, eine Konto-ID und ein lokales Ziel im selben Archiv."; exit 1
    }
    try {
      $laufwerk = New-Object System.IO.DriveInfo ([IO.Path]::GetPathRoot($a.ExportZiel))
      if ($laufwerk.DriveType -ne [IO.DriveType]::Fixed) { throw "Kein lokales Festlaufwerk" }
      $ordner = New-Object System.IO.DirectoryInfo $a.ExportZiel
      while ($ordner) {
        if (-not $ordner.Exists -or ($ordner.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Ordner fehlt oder ist umgeleitet" }
        $ordner = $ordner.Parent
      }
    } catch { Log "Originalexport erfordert einen vorhandenen lokalen Ordner ohne Umleitung."; exit 1 }
  }
  if ($a.Sso -and $a.EloAuth) { Log "SSO und ELOauth schliessen sich aus$(if ($mehrere) { " (Archiv '$($a.Name)')" })."; exit 1 }
  if ($a.Sso -or $a.EloAuth) { $a.CredentialFile = $null }
}
# ELOauth nur laden, wenn ein Archiv es nutzt.
$mitEloAuth = [bool] ($archive | Where-Object { $_.EloAuth })
if ($mitEloAuth) { . (Join-Path $srcDir "eloauth.ps1") }

$kandidaten = @()
if ($ClientDir) { $kandidaten += $ClientDir }
# Zuerst der neuere "ELO Client" (ab ELO 25), dann der alte "ELO Java Client": Sind beide da, bringt der
# alte oft noch eine aeltere IX-Client-Bibliothek mit.
$kandidaten += @((Join-Path $env:ProgramFiles "ELO Client"), (Join-Path $env:ProgramFiles "ELO Java Client"))
if (${env:ProgramFiles(x86)}) { $kandidaten += @((Join-Path ${env:ProgramFiles(x86)} "ELO Client"), (Join-Path ${env:ProgramFiles(x86)} "ELO Java Client")) }
$clientDir = $kandidaten | Where-Object { Test-Path (Join-Path $_ "jre\bin\java.exe") } | Select-Object -First 1
if (-not $clientDir) { Log "ELO Client (bzw. ELO Java Client) nicht gefunden (gesucht: $($kandidaten -join '; ')). Mit -ClientDir angeben."; exit 1 }

foreach ($a in $archive) {
  if ($a.CredentialFile -and -not (Test-Path $a.CredentialFile)) {
    Log "Keine Zugangsdaten unter $($a.CredentialFile)$(if ($mehrere) { " (Archiv '$($a.Name)')" }). Einmalig ausfuehren: $mcpDir\Set-EloCredential.ps1"
    exit 1
  }
}

$javaExe = Join-Path $clientDir "jre\bin\java.exe"
$skripte = @("elo.js", "elo-mcp.js", "elo-mcp-schreiben.js", "elo-mcp-bauen.js", "elo-mcp-masken.js", "elo-mcp-benutzer.js", "elo-mcp-rechte.js", "elo-mcp-vorgaenge.js", "elo-mcp-notizen.js", "elo-mcp-ergaenzungen.js", "elo-mcp-ablage.js", "elo-mcp-wiedervorlagen.js", "elo-mcp-anzeigeprofile.js", "elo-mcp-skripte.js", "elo-mcp-funktionsrechte.js", "elo-mcp-ixlog.js", "elo-mcp-pruefen.js", "elo-mcp-start.js") | ForEach-Object { Join-Path $srcDir $_ }
# G1 legt sonst sofort 1/64 des RAM als Heap fest (508 MB bei 32 GB). Der C2-Compiler lohnt sich
# fuer eine JVM, die nur Minuten laeuft und meist auf den IX wartet, nicht.
$argList = @("-XX:+UseSerialGC", "-Xms32m", "-XX:TieredStopAtLevel=1",
             "-Djavax.net.ssl.trustStoreType=Windows-ROOT", "-Dfile.encoding=UTF-8",
             "-cp", "`"$(Join-Path $clientDir 'lib\*')`"", "org.mozilla.javascript.tools.shell.Main")
foreach ($s in $skripte) { $argList += "-f", "`"$s`"" }

function Stufen($a) { "1 lesen" + $(if ($a.Schreiben) { ", 2 arbeiten" } else { "" }) + $(if ($a.Bauen) { ", 3 bauen" } else { "" }) }
function JsonText([string] $s) { '"' + $s.Replace('\', '\\').Replace('"', '\"') + '"' }

# Liste aller Archive fuer Java (Parameter archiv, Hinweise an die KI), nur bei mehreren.
$archivListe = $null
if ($mehrere) {
  $teile = foreach ($a in $archive) {
    '{"name":' + (JsonText $a.Name) + ',"stufen":' + (JsonText (Stufen $a)) +
    ',"schreiben":' + $(if ($a.Schreiben) { "true" } else { "false" }) + ',"bauen":' + $(if ($a.Bauen) { "true" } else { "false" }) +
    ',"text":' + (JsonText ([string] $a.Text)) + '}'
  }
  $archivListe = "[" + ($teile -join ",") + "]"
}

if (-not $LesendeFunktionen) {
  $std = Join-Path (Join-Path $env:LOCALAPPDATA "elo-mcp") "lesende-funktionen.json"
  if (Test-Path $std) { $LesendeFunktionen = $std }
} elseif (-not (Test-Path $LesendeFunktionen)) { Log "-LesendeFunktionen: Datei $LesendeFunktionen nicht gefunden."; exit 1 }

# Alles, was Java ausser den Zugangsdaten bekommt. Geht auch in den Schluessel des Zwischenspeichers ein.
foreach ($a in $archive) {
  $a.Umgebung = [ordered]@{
    ELO_IX_URL          = $a.IxUrl
    ELO_MCP_SCHREIBEN   = if ($a.Schreiben) { "1" } else { $null }
    ELO_MCP_BAUEN       = if ($a.Bauen) { "1" } else { $null }
    ELO_MCP_ARCHIV      = if ($a.Text) { $a.Text } else { $null }
    ELO_MCP_TEXTDATUM   = if ($TextDatumJJJJMMTT) { "JJJJMMTT" } else { $null }
    ELO_MCP_ARCHIV_NAME = if ($mehrere) { $a.Name } else { $null }
    ELO_MCP_ARCHIVE     = $archivListe
    ELO_MCP_RF_LESEND   = if ($LesendeFunktionen) { $LesendeFunktionen } else { $null }
    ELO_MCP_EXPORT_UID  = if ($a.ExportKonto) { $a.ExportKonto } else { $null }
    ELO_MCP_EXPORT_DIR  = if ($a.ExportZiel) { $a.ExportZiel } else { $null }
    ELO_MCP_IXLOG       = if ($a.IxLog) { $a.IxLog.Trim() } else { $null }
    ELO_MCP_IXLOG_KEY   = if ($a.IxLog -and $IxLogKey) { $IxLogKey } else { $null }
  }
}
# Werkzeugliste und Hinweise: bei einem Archiv von dessen Java, bei mehreren von einem eigenen Java ohne
# Zugangsdaten mit allen Stufen, die irgendwo frei sind. Der bedient nie einen Werkzeugaufruf.
if ($mehrere) {
  $katalog = [ordered]@{
    ELO_IX_URL          = $archive[0].IxUrl
    ELO_MCP_SCHREIBEN   = if ($archive | Where-Object { $_.Schreiben }) { "1" } else { $null }
    ELO_MCP_BAUEN       = if ($archive | Where-Object { $_.Bauen }) { "1" } else { $null }
    ELO_MCP_ARCHIV      = $null
    ELO_MCP_TEXTDATUM   = if ($TextDatumJJJJMMTT) { "JJJJMMTT" } else { $null }
    ELO_MCP_ARCHIV_NAME = $null
    ELO_MCP_ARCHIVE     = $archivListe
    ELO_MCP_RF_LESEND   = if ($LesendeFunktionen) { $LesendeFunktionen } else { $null }
  }
} else {
  $katalog = $archive[0].Umgebung
}
$archivNach = @{}   # Name -> Archiv, Gross-/Kleinschreibung egal
foreach ($a in $archive) { $archivNach[$a.Name] = $a }

# Anmeldedaten fuer Java: Benutzer/Passwort, ELOauth-Sitzung oder nichts (SSO, Katalog).
$ANMELDE_VARS = @("ELO_USER", "ELO_PASS", "ELO_JSESSION", "ELO_TICKET")
# -Frisch: bei ELOauth keine gespeicherte Sitzung verwenden. Zwischenspeicher = $true, wenn die Sitzung von dort kam.
function Anmeldung($a, [switch] $Frisch) {
  if ($a -and $a.EloAuth) {
    $t = EloAuth-Sitzung $a.IxUrl $a.Provider $a.ClientId -Browser -OhneZwischenspeicher:$Frisch
    Log "ELOauth: Sitzung $(if ($t.ausZwischenspeicher) { 'aus dem Zwischenspeicher' } else { 'neu geholt' })$(if ($t.username) { " fuer $($t.username)" })$(Zusatz $a.Name)"
    return @{ ELO_JSESSION = [string] $t.jSession; ELO_TICKET = [string] $t.ticket; Zwischenspeicher = [bool] $t.ausZwischenspeicher }
  }
  if ($a -and $a.CredentialFile) {
    $cred = Import-CliXml $a.CredentialFile
    return @{ ELO_USER = $cred.UserName; ELO_PASS = $cred.GetNetworkCredential().Password }
  }
  return @{}
}
function Zusatz([string] $schluessel) { if ($mehrere) { " (Archiv '$schluessel')" } else { "" } }

if ($Direkt) {
  $umgebung = $archive[0].Umgebung
  foreach ($k in $umgebung.Keys) {
    if ($null -ne $umgebung[$k]) { Set-Item "env:$k" $umgebung[$k] } else { Remove-Item "env:$k" -ErrorAction SilentlyContinue }
  }
  # Ohne Vorschalt laesst sich eine gespeicherte Sitzung nicht vorab pruefen, also immer eine neue holen.
  $anmeldung = Anmeldung $archive[0] -Frisch
  foreach ($k in $ANMELDE_VARS) { if ($anmeldung[$k]) { Set-Item "env:$k" $anmeldung[$k] } else { Remove-Item "env:$k" -ErrorAction SilentlyContinue } }
  try {
    # Start-Process -NoNewWindow: stdin/stdout gehen direkt an Java, PowerShell kodiert und puffert nichts.
    $p = Start-Process -FilePath $javaExe -ArgumentList $argList -NoNewWindow -Wait -PassThru
    exit $p.ExitCode
  }
  finally {
    foreach ($k in $ANMELDE_VARS) { Remove-Item "env:$k" -ErrorAction SilentlyContinue }
  }
}

# ---------- Vorschalt ----------

Add-Type -AssemblyName System.Web.Extensions
$JSON = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$JSON.MaxJsonLength = [int]::MaxValue
$JSON.RecursionLimit = 1000
$utf8 = New-Object System.Text.UTF8Encoding $false
# Mit "UTF-8 weltweit" (Codepage 65001) ist [Console]::InputEncoding UTF-8 mit BOM, und .NET schreibt das BOM
# beim Anlegen von Process.StandardInput sofort in die Pipe; Rhino haelt die erste Zeile dann fuer kaputtes JSON.
try { [Console]::InputEncoding = $utf8 } catch { Log "InputEncoding nicht setzbar: $($_.Exception.Message)" }
$PV_STANDARD = "2025-06-18"   # wie elo-mcp.js, wenn der Client keine Version nennt
$RX_PV = New-Object System.Text.RegularExpressions.Regex('"protocolVersion":"[^"]*"')

function Text-Umgebung($u) { ($u.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join '|' }

# Zwischenspeicher fuer initialize/tools/list; Schluessel ueber alles, was die beiden Antworten bestimmt.
$cacheDir = Join-Path $env:LOCALAPPDATA "elo-mcp"
$puffer = New-Object System.IO.MemoryStream
# Auch dieses Skript selbst: Es bestimmt mit, wie die Werkzeugliste entsteht (Katalog bei mehreren Archiven).
# Die Liste lesender Funktionen steht in der Werkzeugbeschreibung von elo_function_read.
foreach ($s in @($skripte) + $MyInvocation.MyCommand.Path + @($LesendeFunktionen | Where-Object { $_ })) { $b = [System.IO.File]::ReadAllBytes($s); $puffer.Write($b, 0, $b.Length) }
$b = $utf8.GetBytes("|$javaExe|$(Text-Umgebung $katalog)|$(($archive | ForEach-Object { Text-Umgebung $_.Umgebung }) -join '||')|$($argList -join ' ')")
$puffer.Write($b, 0, $b.Length)
$hash = [System.Security.Cryptography.SHA256]::Create().ComputeHash($puffer.ToArray())
$cacheFile = Join-Path $cacheDir ("werkzeuge-" + (-join ($hash[0..7] | ForEach-Object { $_.ToString("x2") })) + ".txt")

# Laufende Java-Prozesse: Schluessel = Archivname (bzw. "#katalog"), Wert = @{ p; w; zuletzt }.
$script:laeufe = @{}
$script:cache = $null
$KATALOG_NAME = "#katalog"   # nicht $KATALOG: PowerShell-Variablen sind nicht case-sensitiv, das waere $katalog

# Eine Anfrage an Java, eine Antwortzeile zurueck ($null, wenn Java weg ist).
function An-Java($l, [string] $zeile) {
  try { $l.w.WriteLine($zeile); return $l.p.StandardOutput.ReadLine() }
  catch { Log "Java nicht erreichbar: $($_.Exception.Message)"; return $null }
}

# Rohes "result" aus einer Antwort von Java (elo-mcp.js schreibt jsonrpc, id, result in dieser Reihenfolge).
function Ergebnis([string] $zeile, [string] $id) {
  $vorn = '{"jsonrpc":"2.0","id":"' + $id + '","result":'
  if ($zeile -and $zeile.StartsWith($vorn, [StringComparison]::Ordinal) -and $zeile.EndsWith("}")) {
    return $zeile.Substring($vorn.Length, $zeile.Length - $vorn.Length - 1)
  }
  throw "unerwartete Antwort von Java auf $id`: $(if ($zeile) { $zeile.Substring(0, [Math]::Min(200, $zeile.Length)) } else { '(keine)' })"
}

# $a leer: ohne Anmeldung (nur fuer den Katalog, der nie an ELO geht).
# -Frisch: bei ELOauth keine gespeicherte Sitzung verwenden (zweiter Versuch, wenn sie abgelaufen war).
function Start-Java([string] $schluessel, $umgebung, $a, [switch] $Frisch) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $javaExe
  $psi.Arguments = $argList -join " "
  $psi.UseShellExecute = $false
  $psi.RedirectStandardInput = $true
  $psi.RedirectStandardOutput = $true      # stderr nicht: das bleibt das Log des MCP-Servers im Client
  $psi.StandardOutputEncoding = $utf8
  $e = $psi.EnvironmentVariables
  foreach ($k in $umgebung.Keys) { if ($null -ne $umgebung[$k]) { $e[$k] = $umgebung[$k] } else { $e.Remove($k) } }
  $anmeldung = Anmeldung $a -Frisch:$Frisch
  foreach ($k in $ANMELDE_VARS) { if ($anmeldung[$k]) { $e[$k] = $anmeldung[$k] } else { $e.Remove($k) } }
  $p = [System.Diagnostics.Process]::Start($psi)
  foreach ($k in $ANMELDE_VARS) { $e.Remove($k) }
  # Process.StandardInput nimmt [Console]::InputEncoding; deshalb eigener UTF-8-Schreiber auf denselben Strom.
  $w = New-Object System.IO.StreamWriter($p.StandardInput.BaseStream, $utf8)
  $w.AutoFlush = $true
  $w.NewLine = "`n"
  $l = @{ p = $p; w = $w; zuletzt = [DateTime]::UtcNow }
  $script:laeufe[$schluessel] = $l
  try {
    # Hat .NET schon ein BOM in die Pipe geschrieben (siehe InputEncoding oben), steht es so allein in
    # einer Zeile: Java ueberspringt sie oder meldet "Kein gueltiges JSON" mit id null, das unten verworfen wird.
    if ($p.StandardInput.Encoding.GetPreamble().Length -gt 0) { $w.WriteLine("") }
    # Handshake wie ein Client, damit Java denselben Stand hat wie bei direktem Start.
    $antwort = An-Java $l ('{"jsonrpc":"2.0","id":"vorschalt-start","method":"initialize","params":{"protocolVersion":"' + $PV_STANDARD +
                           '","capabilities":{},"clientInfo":{"name":"elo-mcp-vorschalt","version":"1"}}}')
    if ($antwort -and $antwort.StartsWith('{"jsonrpc":"2.0","id":null,')) { $antwort = $p.StandardOutput.ReadLine() }
    [void](Ergebnis $antwort "vorschalt-start")
    $w.WriteLine('{"jsonrpc":"2.0","method":"notifications/initialized"}')
    # Gespeicherte ELOauth-Sitzung: einmal pruefen, ob der Indexserver sie noch annimmt.
    $probe = "gueltig"
    if ($anmeldung.Zwischenspeicher) {
      $antwort = An-Java $l '{"jsonrpc":"2.0","id":"vorschalt-pruefen","method":"tools/call","params":{"name":"elo_whoami","arguments":{}}}'
      $probe = EloAuth-Probe $antwort "vorschalt-pruefen"
    }
  } catch { Stop-Java $schluessel "Start fehlgeschlagen"; throw }
  if ($probe -eq "abgelehnt") {
    # Nur wenn der Indexserver die Sitzung ablehnt: verwerfen und neu holen (Refresh-Token, sonst Browser).
    Stop-Java $schluessel "gespeicherte Sitzung abgelaufen"
    EloAuth-Verwerfen $a.IxUrl
    return Start-Java $schluessel $umgebung $a -Frisch
  }
  if ($probe -ne "gueltig") {
    # Anderer Fehler (Indexserver nicht erreichbar, Zeitueberschreitung): Sitzung behalten, nicht in den Browser.
    Stop-Java $schluessel "Pruefung der Sitzung fehlgeschlagen"
    $m = [regex]::Match([string] $antwort, '"text":"((?:[^"\\]|\\.){0,300})')
    throw "ELOauth: Pruefung der gespeicherten Sitzung fehlgeschlagen ($(if ($m.Success) { $m.Groups[1].Value } else { 'keine Antwort von Java' })). Die Sitzung bleibt gespeichert, spaeter erneut versuchen."
  }
  Log "Java gestartet (PID $($p.Id))$(Zusatz $schluessel)"
  return $l
}

function Stop-Java([string] $schluessel, [string] $grund) {
  $l = $script:laeufe[$schluessel]
  if (-not $l) { return }
  $script:laeufe.Remove($schluessel)
  try { $l.w.Close() } catch {}
  # Bei stdin-Ende meldet sich elo-mcp-start.js beim IX ab und ruft System.exit(0).
  if (-not $l.p.WaitForExit(15000)) { try { $l.p.Kill() } catch {}; Log "Java reagierte nicht, hart beendet$(Zusatz $schluessel)" }
  Log "Java beendet ($grund)$(Zusatz $schluessel)"
  $l.p.Dispose()
}

# Java fuer ein Archiv bereitstellen (laeuft schon oder wird gestartet).
function Java-Bereit($a) {
  $l = $script:laeufe[$a.Name]
  if ($l -and $l.p.HasExited) { Log "Java unerwartet beendet (Exit $($l.p.ExitCode))$(Zusatz $a.Name)"; $script:laeufe.Remove($a.Name); $l = $null }
  if (-not $l) { $l = Start-Java $a.Name $a.Umgebung $a }
  return $l
}

function Cache {
  if ($script:cache) { return $script:cache }
  if (Test-Path $cacheFile) {
    $z = [System.IO.File]::ReadAllLines($cacheFile, $utf8)
    if ($z.Count -eq 2 -and $z[0].StartsWith('{"protocolVersion":') -and $z[1].StartsWith('{"tools":[')) {
      $script:cache = @{ init = $z[0]; tools = $z[1] }
      return $script:cache
    }
  }
  # Fehlt oder ist veraltet: einmal bei Java holen. Bei einem Archiv mit Zugangsdatei oder SSO bleibt
  # Java danach bis zum Leerlauf stehen. Bei mehreren Archiven und bei ELOauth holt ein Java ohne Anmeldung
  # die Liste und endet sofort: Sonst oeffnete sich mit abgelaufener Sitzung schon beim Verbinden der Browser.
  Log "Werkzeugliste neu von Java holen: $cacheFile"
  $ohneAnmeldung = $mehrere -or $archive[0].EloAuth
  if ($ohneAnmeldung) { $l = Start-Java $KATALOG_NAME $katalog $null } else { $l = Java-Bereit $archive[0] }
  try {
    $init  = Ergebnis (An-Java $l ('{"jsonrpc":"2.0","id":"vorschalt-init","method":"initialize","params":{"protocolVersion":"' + $PV_STANDARD +
                       '","capabilities":{},"clientInfo":{"name":"elo-mcp-vorschalt","version":"1"}}}')) "vorschalt-init"
    $tools = Ergebnis (An-Java $l '{"jsonrpc":"2.0","id":"vorschalt-tools","method":"tools/list"}') "vorschalt-tools"
  } finally {
    if ($ohneAnmeldung) { Stop-Java $KATALOG_NAME "Werkzeugliste geholt" }
  }
  $script:cache = @{ init = $init; tools = $tools }
  $tmp = "$cacheFile.$PID.tmp"
  try {
    [void](New-Item -ItemType Directory -Force $cacheDir)
    [System.IO.File]::WriteAllLines($tmp, [string[]] @($init, $tools), $utf8)
    if (Test-Path $cacheFile) { Remove-Item $cacheFile -Force }
    [System.IO.File]::Move($tmp, $cacheFile)   # erst komplett schreiben, dann umbenennen: parallele Sitzungen lesen nie halbe Dateien
  } catch {
    Log "Zwischenspeicher nicht geschrieben: $($_.Exception.Message)"
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
  }
  return $script:cache
}

function Antwort([string] $zeile) { $stdout.WriteLine($zeile) }
function Ok([string] $id, [string] $result) { Antwort ('{"jsonrpc":"2.0","id":' + $id + ',"result":' + $result + '}') }
function Fehler([string] $id, [int] $code, [string] $text) {
  Antwort ('{"jsonrpc":"2.0","id":' + $id + ',"error":{"code":' + $code + ',"message":' + $JSON.Serialize($text) + '}}')
}
function Werkzeugfehler([string] $id, [string] $text) {
  Ok $id ('{"content":[{"type":"text","text":' + $JSON.Serialize("Fehler: " + $text) + '}],"isError":true}')
}

# Ziel eines Werkzeugaufrufs: Parameter archiv, ohne Angabe das erste Archiv. $null bei unbekanntem Namen.
function Ziel($msg) {
  if (-not $mehrere) { return $archive[0] }
  $par = if ($msg.ContainsKey("params")) { $msg["params"] } else { $null }
  $arg = if ($par -is [System.Collections.IDictionary] -and $par.ContainsKey("arguments")) { $par["arguments"] } else { $null }
  if ($arg -isnot [System.Collections.IDictionary] -or -not $arg.ContainsKey("archiv") -or -not "$($arg['archiv'])".Trim()) { return $archive[0] }
  return $archivNach["$($arg['archiv'])".Trim()]
}

# elo_script_compare mit gegenArchiv: Der Vorschalt holt die aktuelle Version im anderen Archiv als Datei
# (elo_script_compare mit speichern dort) und gibt sie dem Ziel-Archiv als Vergleichsquelle. Liefert $null (nichts zu tun),
# "FEHLER:<Text>" oder @{ zeile = <neue Anfrage>; datei = <Zwischendatei> }.
function Vergleich-Vorbereiten($msg, $ziel) {
  $par = $msg["params"]
  if ($par -isnot [System.Collections.IDictionary] -or [string] $par["name"] -ne "elo_script_compare") { return $null }
  $arg = $par["arguments"]
  if ($arg -isnot [System.Collections.IDictionary] -or -not $arg.ContainsKey("gegenArchiv") -or -not "$($arg['gegenArchiv'])".Trim()) { return $null }
  if (-not $mehrere) { return "FEHLER:gegenArchiv geht nur mit zwei Archiven (-IxUrl2)." }
  $anderes = $archivNach["$($arg['gegenArchiv'])".Trim()]
  if (-not $anderes) { return "FEHLER:Unbekanntes Archiv '$($arg['gegenArchiv'])'. Moeglich: " + (($archive | ForEach-Object { "'" + $_.Name + "'" }) -join ", ") + "." }
  if ($anderes.Name -eq $ziel.Name) { return "FEHLER:gegenArchiv ist dasselbe Archiv wie archiv ('$($ziel.Name)')." }
  foreach ($k in "quellen", "quellenListe") { if ($arg.ContainsKey($k)) { return "FEHLER:gegenArchiv und $k zusammen geht nicht." } }
  $obj = if ($arg.ContainsKey("gegenObjekt") -and "$($arg['gegenObjekt'])".Trim()) { "$($arg['gegenObjekt'])".Trim() } else { "$($arg['objekt'])" }
  # [string]: Join-Path liefert ein PSObject, das JavaScriptSerializer nicht serialisieren kann (Zirkelverweis)
  $datei = [string] (Join-Path ([System.IO.Path]::GetTempPath()) ("elo-mcp-vergleich-" + [Guid]::NewGuid().ToString("N") + ".bin"))
  $l2 = Java-Bereit $anderes
  $frage = @{ jsonrpc = "2.0"; id = "vorschalt-vergleich"; method = "tools/call"
              params = @{ name = "elo_script_compare"; arguments = @{ objekt = $obj; speichern = $datei; ueberschreiben = $true } } }
  $antwort = An-Java $l2 ($JSON.Serialize($frage))
  $l2.zuletzt = [DateTime]::UtcNow
  if ($null -eq $antwort) { Stop-Java $anderes.Name "keine Antwort"; return "FEHLER:Archiv '$($anderes.Name)' hat nicht geantwortet." }
  $r = $JSON.DeserializeObject($antwort)
  $res = $r["result"]
  $text = [string] $res["content"][0]["text"]
  if ($res["isError"]) { Remove-Item -LiteralPath $datei -ErrorAction SilentlyContinue; return "FEHLER:Im Archiv '$($anderes.Name)': $text" }
  $info = $JSON.DeserializeObject($text)
  $neu = @{}
  foreach ($k in $arg.Keys) { if ($k -ne "gegenArchiv" -and $k -ne "gegenObjekt") { $neu[$k] = $arg[$k] } }
  $neu["quellen"] = @($datei)
  $neu["trenner"] = ""
  $neu["vergleichName"] = "Archiv '$($anderes.Name)': $($info['objekt']), Version $($info['archivStand']['versionId']) vom $($info['archivStand']['angelegt'])"
  $par["arguments"] = $neu
  return @{ zeile = $JSON.Serialize($msg); datei = $datei }
}

function Behandle([string] $zeile) {
  if (-not $zeile.Trim()) { return }
  $msg = $null
  try { $msg = $JSON.DeserializeObject($zeile) } catch { Fehler "null" -32700 "Kein gueltiges JSON"; return }
  if ($msg -isnot [System.Collections.IDictionary]) { Log "Nachricht ist kein Objekt, ignoriert"; return }
  # Benachrichtigungen (ohne id) wertet elo-mcp.js nicht aus; sie brauchen keine JVM.
  if (-not $msg.ContainsKey("id") -or $null -eq $msg["id"]) { return }
  $id = $JSON.Serialize($msg["id"])
  $m = if ($msg.ContainsKey("method")) { [string] $msg["method"] } else { "" }
  try {
    switch -CaseSensitive ($m) {
      "initialize" {
        $pv = $PV_STANDARD
        $par = if ($msg.ContainsKey("params")) { $msg["params"] } else { $null }
        if ($par -is [System.Collections.IDictionary] -and $par.ContainsKey("protocolVersion") -and $par["protocolVersion"]) { $pv = [string] $par["protocolVersion"] }
        $c = Cache
        # elo-mcp.js nennt die Protokollversion, die der Client geschickt hat.
        Ok $id ($RX_PV.Replace($c.init, ('"protocolVersion":' + $JSON.Serialize($pv)).Replace('$', '$$'), 1))
      }
      "tools/list" { $c = Cache; Ok $id $c.tools }
      "ping"       { Ok $id "{}" }
      "tools/call" {
        $a = Ziel $msg
        if (-not $a) {
          Werkzeugfehler $id ("Unbekanntes Archiv. Moeglich: " + (($archive | ForEach-Object { "'" + $_.Name + "'" }) -join ", ") + ".")
          return
        }
        $tmpStand = $null
        try {
          $vg = Vergleich-Vorbereiten $msg $a
          if ($vg -is [string] -and $vg.StartsWith("FEHLER:")) { Werkzeugfehler $id $vg.Substring(7); return }
          if ($vg) { $zeile = $vg.zeile; $tmpStand = $vg.datei }
        } catch { Werkzeugfehler $id "gegenArchiv: $($_.Exception.Message)"; return }
        try { $l = Java-Bereit $a }
        catch { Log "Java-Start fehlgeschlagen$(Zusatz $a.Name): $($_.Exception.Message)"; Werkzeugfehler $id "ELO-MCP konnte Java nicht starten: $($_.Exception.Message)"; if ($tmpStand) { Remove-Item -LiteralPath $tmpStand -ErrorAction SilentlyContinue }; return }
        $antwort = An-Java $l $zeile
        if ($tmpStand) { Remove-Item -LiteralPath $tmpStand -ErrorAction SilentlyContinue }
        $l.zuletzt = [DateTime]::UtcNow
        if ($null -eq $antwort) {
          Stop-Java $a.Name "keine Antwort"
          Werkzeugfehler $id ("Der ELO-MCP-Server (Java) hat sich waehrend des Aufrufs beendet. Bei schreibenden Werkzeugen " +
                              "erst pruefen, ob die Aenderung angekommen ist, bevor erneut aufgerufen wird.")
          return
        }
        Antwort $antwort
      }
      default { Fehler $id -32601 "Methode nicht unterstuetzt: $m" }
    }
  } catch {
    Log "Fehler bei ${m}: $($_.Exception.Message)"
    Fehler $id -32603 "elo-mcp: $($_.Exception.Message)"
  }
}

# stdin/stdout selbst als UTF-8 oeffnen; [Console]::In/Out nutzen sonst die OEM-Codepage.
$stdin  = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$stdout = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), $utf8)
$stdout.AutoFlush = $true
$stdout.NewLine = "`n"
$leerlaufMs = [Math]::Max(1000, $LeerlaufMinuten * 60000)

$bereit = ($archive | ForEach-Object {
  $(if ($mehrere) { "Archiv '$($_.Name)': " } else { "" }) + "Server $($_.IxUrl), Stufen: lesen" +
  $(if ($_.Schreiben) { ", schreiben" } else { "" }) + $(if ($_.Bauen) { ", bauen" } else { "" })
}) -join "; "
Log "Vorschalt bereit ($bereit), Java erst beim ersten Werkzeugaufruf, Ende nach $LeerlaufMinuten min Leerlauf"
try {
  $lesen = $stdin.ReadLineAsync()
  while ($true) {
    # Laufende Java-Prozesse nach Leerlauf beenden; bis zum naechsten Ablauf auf stdin warten.
    $warte = -1
    foreach ($k in @($script:laeufe.Keys)) {
      $rest = $leerlaufMs - ([DateTime]::UtcNow - $script:laeufe[$k].zuletzt).TotalMilliseconds
      if ($rest -le 0) { Stop-Java $k "$LeerlaufMinuten min ohne Aufruf"; continue }
      if ($warte -lt 0 -or $rest -lt $warte) { $warte = $rest }
    }
    if ($warte -ge 0) {
      if (-not $lesen.Wait([int] [Math]::Ceiling($warte))) { continue }
    } else {
      [void] $lesen.Wait()
    }
    $zeile = $lesen.Result
    if ($null -eq $zeile) { break }
    $lesen = $stdin.ReadLineAsync()
    Behandle $zeile
  }
}
finally {
  foreach ($k in @($script:laeufe.Keys)) { Stop-Java $k "stdin geschlossen" }
}
exit 0
