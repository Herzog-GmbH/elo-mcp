<#
.SYNOPSIS
  Prueft den ELO-MCP ohne ELO-Verbindung (Protokoll, Stufen, Datum, Bauplan- und Skriptpruefungen).

.DESCRIPTION
  Laedt die Quellen unter Rhino aus dem ELO Client (bzw. ELO Java Client) und dazu test\offline.js.
  Laeuft zweimal: nur lesen, und mit allen Stufen.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File test\offline.ps1
#>
param([string] $ClientDir)

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$kandidaten = @()
if ($ClientDir) { $kandidaten += $ClientDir }
$kandidaten += @((Join-Path $env:ProgramFiles "ELO Client"), (Join-Path $env:ProgramFiles "ELO Java Client"))
$clientDir = $kandidaten | Where-Object { Test-Path (Join-Path $_ "jre\bin\java.exe") } | Select-Object -First 1
if (-not $clientDir) { Write-Host "ELO Client (bzw. ELO Java Client) nicht gefunden, -ClientDir angeben."; exit 2 }

$java = Join-Path $clientDir "jre\bin\java.exe"
$jvmArgs = @("-XX:+UseSerialGC", "-Dfile.encoding=UTF-8", "-cp", (Join-Path $clientDir "lib\*"), "org.mozilla.javascript.tools.shell.Main")
foreach ($s in "elo.js", "elo-mcp.js", "elo-mcp-schreiben.js", "elo-mcp-bauen.js", "elo-mcp-masken.js", "elo-mcp-benutzer.js", "elo-mcp-rechte.js", "elo-mcp-vorgaenge.js", "elo-mcp-notizen.js", "elo-mcp-ergaenzungen.js", "elo-mcp-ablage.js", "elo-mcp-wiedervorlagen.js", "elo-mcp-anzeigeprofile.js", "elo-mcp-skripte.js", "elo-mcp-funktionsrechte.js", "elo-mcp-ixlog.js", "elo-mcp-pruefen.js") { $jvmArgs += "-f", (Join-Path $root "src\$s") }
$jvmArgs += "-f", (Join-Path $root "test\offline.js")

# Dritter Lauf wie ein Java-Prozess fuer das zweite von zwei Archiven (so startet ihn elo-mcp.ps1 mit -IxUrl2).
$zweiArchive = '[{"name":"Prod","stufen":"1 lesen","schreiben":false,"bauen":false,"text":""},' +
               '{"name":"Test","stufen":"1 lesen, 2 arbeiten, 3 bauen","schreiben":true,"bauen":true,"text":"Testarchiv"}]'
$fehler = 0
foreach ($lauf in @(@{ name = "nur lesen"; an = $null },
                    @{ name = "lesen, schreiben, bauen"; an = "1" },
                    @{ name = "zwei Archive, dieses ist 'Test' mit allen Stufen"; an = "1"; archive = $zweiArchive; archiv = "Test" })) {
  Write-Host ""
  Write-Host "=== $($lauf.name) ==="
  $env:ELO_MCP_SCHREIBEN = $lauf.an
  $env:ELO_MCP_BAUEN = $lauf.an
  $env:ELO_MCP_ARCHIVE = $lauf.archive
  $env:ELO_MCP_ARCHIV_NAME = $lauf.archiv
  & $java @jvmArgs 2>$null   # stderr ist das Log des Servers
  if ($LASTEXITCODE -ne 0) { $fehler++ }
}
$env:ELO_MCP_SCHREIBEN = $null
$env:ELO_MCP_BAUEN = $null
$env:ELO_MCP_ARCHIVE = $null
$env:ELO_MCP_ARCHIV_NAME = $null

# ---------- Anmeldung (ELOauth, SSO) ohne ELO ----------
Write-Host ""
Write-Host "=== Anmeldung: ELOauth und Schalter ==="
$psFehler = 0
function Pruefe([string] $name, [bool] $ok) {
  if ($ok) { Write-Host "ok     $name" } else { Write-Host "FEHLER $name"; $script:psFehler++ }
}
function Log([string] $m) {}
. (Join-Path $root "src\eloauth.ps1")

Pruefe "EloAuth-Basis: /ix am Ende" ((EloAuth-Basis "https://elo.example.com:9093/ix-Archiv/ix") -eq "https://elo.example.com:9093/ix-Archiv/plugin/de.elo.ix.plugin.rest/auth2/")
Pruefe "EloAuth-Basis: Schraegstrich am Ende" ((EloAuth-Basis "https://elo.example.com/ix-Archiv/ix/") -eq "https://elo.example.com/ix-Archiv/plugin/de.elo.ix.plugin.rest/auth2/")
$d1 = EloAuth-Datei "https://ELO.example.com/ix-Archiv/ix"
Pruefe "EloAuth-Datei: Gross-/Kleinschreibung egal" ($d1 -eq (EloAuth-Datei "https://elo.example.com/ix-archiv/ix"))
Pruefe "EloAuth-Datei: je Server verschieden" ($d1 -ne (EloAuth-Datei "https://elo-test.example.com/ix-archiv/ix"))
Pruefe "EloAuth-Datei: unter %LOCALAPPDATA%\elo-mcp" ($d1.StartsWith((Join-Path $env:LOCALAPPDATA "elo-mcp\eloauth-")) -and $d1.EndsWith(".txt"))
Pruefe "EloAuth-Datei: Sitzung daneben" ((EloAuth-Datei "https://x/ix" "-sitzung") -eq ((EloAuth-Datei "https://x/ix") -replace '\.txt$', '-sitzung.txt'))
Pruefe "Client-Kennung: Standard WCLB" ($ELOAUTH_CLIENT_ID_STANDARD -eq "WCLB")

$ok = '{"jsonrpc":"2.0","id":"p","result":{"content":[{"type":"text","text":"{}"}]}}'
$abgelaufen = '{"jsonrpc":"2.0","id":"p","result":{"content":[{"type":"text","text":"Fehler: ELOIX:2001 The session has expired or is no longer valid. Please log in again."}],"isError":true}}'
$netz = '{"jsonrpc":"2.0","id":"p","result":{"content":[{"type":"text","text":"Fehler: ELOIX:2 Send message failed, url=https://elo.example.com/ix-Archiv/byps"}],"isError":true}}'
Pruefe "Probe: gueltige Sitzung" ((EloAuth-Probe $ok "p") -eq "gueltig")
Pruefe "Probe: ELOIX:2001 heisst neu anmelden" ((EloAuth-Probe $abgelaufen "p") -eq "abgelehnt")
Pruefe "Probe: Netzfehler (ELOIX:2) nicht neu anmelden" ((EloAuth-Probe $netz "p") -eq "fehler")
Pruefe "Probe: keine Antwort nicht neu anmelden" ((EloAuth-Probe $null "p") -eq "fehler")
Pruefe "Probe: fremde id" ((EloAuth-Probe $ok "q") -eq "fehler")
$art = try { throw (EloAuth-Fehler "x" "netz") } catch { EloAuth-Art $_ }
Pruefe "Fehlerart bleibt am Fehler" ($art -eq "netz")
$art = try { throw "ohne Art" } catch { EloAuth-Art $_ }
Pruefe "Fehler ohne Art" ($art -eq "")

# Ungueltige Schalter: elo-mcp.ps1 bricht vor dem Start ab, ohne ELO und ohne Browser.
$url = "https://elo.example.com/ix-Archiv/ix"
foreach ($fall in @(
    @{ name = "Export ohne Bauen"; args = @("-IxUrl", $url, "-OriginalExportKonto", "77", "-OriginalExportZiel", "C:\Test"); text = "Originalexport erfordert" },
    @{ name = "Export ohne Konto"; args = @("-IxUrl", $url, "-Bauen", "-OriginalExportZiel", "C:\Test"); text = "Originalexport erfordert" },
    @{ name = "Export im zweiten Archiv ohne IxUrl2"; args = @("-IxUrl", $url, "-OriginalExportKonto2", "77"); text = "ohne -IxUrl2" },
    @{ name = "-Sso und -EloAuth schliessen sich aus"; args = @("-IxUrl", $url, "-Sso", "-EloAuth"); text = "schliessen sich aus" },
    @{ name = "-Sso2 und -EloAuth2 schliessen sich aus"; args = @("-IxUrl", $url, "-IxUrl2", "$url-2", "-Sso2", "-EloAuth2"); text = "schliessen sich aus" },
    @{ name = "-Sso2 ohne -IxUrl2"; args = @("-IxUrl", $url, "-Sso2"); text = "ohne -IxUrl2" },
    @{ name = "-EloAuth2 ohne -IxUrl2"; args = @("-IxUrl", $url, "-EloAuth2"); text = "ohne -IxUrl2" },
    @{ name = "-EloAuthProvider2 ohne -IxUrl2"; args = @("-IxUrl", $url, "-EloAuthProvider2", "p"); text = "ohne -IxUrl2" },
    @{ name = "-EloAuthClientId2 ohne -IxUrl2"; args = @("-IxUrl", $url, "-EloAuthClientId2", "c"); text = "ohne -IxUrl2" })) {
  $aus = & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "elo-mcp.ps1") @($fall.args) 2>&1 | ForEach-Object { "$_" }
  Pruefe "Schalter: $($fall.name)" ($LASTEXITCODE -eq 1 -and (($aus -join "`n") -match [regex]::Escape($fall.text)))
}
Write-Host ""
Write-Host "$(if ($psFehler) { "$psFehler Fehler" } else { 'alle ok' })"
if ($psFehler) { $fehler++ }

Write-Host ""
if ($fehler) { Write-Host "Offline-Test FEHLGESCHLAGEN"; exit 1 }
Write-Host "Offline-Test bestanden"
