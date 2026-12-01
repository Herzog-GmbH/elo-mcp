<#
  eloauth.ps1 - Anmeldung ueber das ELOauth-Plugin des Indexservers (REST-Plugin, auth2), wie der ELO Java Client
  sie bei Entra ID / OpenID Connect macht: Browser oeffnen, der Identitaetsanbieter meldet per SSO an,
  der Browser kommt mit einem Code auf http://localhost:<port>/ zurueck, der Code wird (PKCE) gegen eine
  ELO-Sitzung und ein Refresh-Token getauscht.

  Das Refresh-Token liegt DPAPI-verschluesselt unter %LOCALAPPDATA%\elo-mcp (nur dieses Windows-Konto).
  Damit holt der naechste Start eine neue Sitzung ohne Browser. Die zuletzt geholte Sitzung liegt ebenso
  verschluesselt daneben und wird wiederverwendet, solange der Indexserver sie annimmt (elo-mcp.ps1 prueft das
  beim Java-Start). Tokens und Sitzungen werden nie protokolliert.

  Wird von elo-mcp.ps1 und Connect-EloAuth.ps1 per Dot-Sourcing geladen und erwartet dort die Funktion Log.
#>

$ELOAUTH_CLIENT_ID = "WCLB"   # Client-Kennung des ELO Java Client beim Plugin auth2

function EloAuth-Basis([string] $ixUrl) {
  # https://server/ix-archiv/ix -> https://server/ix-archiv/plugin/de.elo.ix.plugin.rest/auth2/
  ($ixUrl.TrimEnd('/') -replace '/ix$', '') + '/plugin/de.elo.ix.plugin.rest/auth2/'
}

# $art "": Refresh-Token, "-sitzung": zuletzt geholte ELO-Sitzung
function EloAuth-Datei([string] $ixUrl, [string] $art = "") {
  $h = [System.Security.Cryptography.SHA256]::Create().ComputeHash([System.Text.Encoding]::UTF8.GetBytes($ixUrl.ToLowerInvariant()))
  Join-Path $env:LOCALAPPDATA ("elo-mcp\eloauth-" + (-join ($h[0..7] | ForEach-Object { $_.ToString("x2") })) + $art + ".txt")
}

# Gespeicherte Sitzung verwerfen, z. B. wenn der Indexserver sie nicht mehr annimmt.
function EloAuth-Verwerfen([string] $ixUrl) {
  Remove-Item (EloAuth-Datei $ixUrl "-sitzung") -Force -ErrorAction SilentlyContinue
}

function EloAuth-B64Url([byte[]] $b) { [Convert]::ToBase64String($b).TrimEnd('=').Replace('+', '-').Replace('/', '_') }
function EloAuth-Enc([string] $s) { [Uri]::EscapeDataString($s) }

# POST an <basis>token, Antwort als Objekt (refresh_token, jSession, ticket, username ...).
function EloAuth-Token([string] $basis, [string] $daten) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Method Post -Uri ($basis + "token") -ContentType "application/x-www-form-urlencoded" -Body $daten
  } catch [System.Net.WebException] {
    $status = if ($_.Exception.Response) { [int] $_.Exception.Response.StatusCode } else { "keine Antwort" }
    throw "ELOauth: Token-Abfrage fehlgeschlagen (HTTP $status)."
  }
  # Windows PowerShell liest Antworten ohne charset als ISO-8859-1; der Server schickt UTF-8.
  $t = [System.Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()) | ConvertFrom-Json
  if (-not ($t.jSession -or $t.ticket)) { throw "ELOauth: Antwort ohne Sitzung (Felder: $(($t.PSObject.Properties.Name) -join ', '))." }
  return $t
}

function EloAuth-Speichern([string] $datei, [string] $text) {
  $dir = Split-Path -Parent $datei
  if (-not (Test-Path $dir)) { [void](New-Item -ItemType Directory -Force $dir) }
  ConvertTo-SecureString $text -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -Path $datei -Encoding ASCII
  # Datei nur fuer den eigenen Benutzer lesbar machen (wie Set-EloCredential.ps1). Nur die DACL setzen:
  # Set-Acl schreibt auch die SACL zurueck und braucht dafuer bei bestehenden Dateien SeSecurityPrivilege.
  $ich = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
  $fi = Get-Item $datei
  # PowerShell 7 (.NET Core) hat GetAccessControl nicht mehr an FileInfo, sondern als FileSystemAclExtensions.
  $pwsh7 = -not $fi.PSObject.Methods["GetAccessControl"]
  $acl = if ($pwsh7) { [System.IO.FileSystemAclExtensions]::GetAccessControl($fi, [System.Security.AccessControl.AccessControlSections]::Access) }
         else { $fi.GetAccessControl("Access") }
  $acl.SetAccessRuleProtection($true, $false)
  $acl.Access | ForEach-Object { [void]$acl.RemoveAccessRule($_) }
  $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($ich, "FullControl", "Allow")))
  if ($pwsh7) { [System.IO.FileSystemAclExtensions]::SetAccessControl($fi, $acl) } else { $fi.SetAccessControl($acl) }
}

function EloAuth-Laden([string] $datei) {
  $s = (Get-Content -Path $datei -Raw).Trim() | ConvertTo-SecureString
  (New-Object System.Management.Automation.PSCredential("x", $s)).GetNetworkCredential().Password
}

# Anmeldung im Browser. Wartet hoechstens $sekunden auf den Rueckruf.
function EloAuth-Browser([string] $basis, [string] $provider, [int] $sekunden = 180) {
  $zufall = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($zufall)
  $verifier = EloAuth-B64Url $zufall
  $challenge = EloAuth-B64Url ([System.Security.Cryptography.SHA256]::Create().ComputeHash([System.Text.Encoding]::ASCII.GetBytes($verifier)))

  # Freien Port suchen, dann dort lauschen (localhost braucht keine Adminrechte)
  $tcp = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
  $tcp.Start(); $port = $tcp.LocalEndpoint.Port; $tcp.Stop()
  $redirect = "http://localhost:$port/"
  $http = New-Object System.Net.HttpListener
  $http.Prefixes.Add($redirect)
  $http.Start()
  try {
    $url = $basis + "authorize?client_id=" + $ELOAUTH_CLIENT_ID + "&response_type=code&scope=offline_access" +
           "&redirect_uri=" + (EloAuth-Enc $redirect) + "&ui_locales=de-DE" +
           $(if ($provider) { "&provider=" + (EloAuth-Enc $provider) } else { "" }) +
           "&code_challenge_method=S256&code_challenge=" + $challenge
    Log "ELOauth: Anmeldung im Browser geoeffnet, warte hoechstens $sekunden s"
    Start-Process $url
    $warten = $http.GetContextAsync()
    if (-not $warten.Wait($sekunden * 1000)) { throw "ELOauth: keine Anmeldung im Browser innerhalb von $sekunden s." }
    $ctx = $warten.Result
    $code = $ctx.Request.QueryString["code"]
    $fehler = $ctx.Request.QueryString["error"]
    $seite = [System.Text.Encoding]::UTF8.GetBytes("<!doctype html><meta charset=utf-8><title>elo-mcp</title><p style='font-family:sans-serif'>" +
             $(if ($code) { "elo-mcp ist angemeldet. Dieses Fenster kann geschlossen werden." } else { "Anmeldung fehlgeschlagen." }) + "</p>")
    $ctx.Response.ContentType = "text/html; charset=utf-8"
    $ctx.Response.OutputStream.Write($seite, 0, $seite.Length)
    $ctx.Response.Close()
    if (-not $code) { throw "ELOauth: Rueckruf ohne Code$(if ($fehler) { " ($fehler)" })." }
  } finally {
    $http.Stop(); $http.Close()
  }
  EloAuth-Token $basis ("client_id=" + $ELOAUTH_CLIENT_ID + "&grant_type=authorization_code&code=" + (EloAuth-Enc $code) +
                        "&code_verifier=" + $verifier + "&redirect_uri=" + (EloAuth-Enc $redirect))
}

# ELO-Sitzung: die zuletzt geholte (Feld ausZwischenspeicher, ob sie noch gilt, prueft der Aufrufer),
# sonst neu ueber das gespeicherte Refresh-Token, sonst (mit -Browser) im Browser.
# -OhneZwischenspeicher: gespeicherte Sitzung nicht verwenden. -Neu: weder Sitzung noch Refresh-Token verwenden.
function EloAuth-Sitzung([string] $ixUrl, [string] $provider, [switch] $Browser, [switch] $Neu, [switch] $OhneZwischenspeicher) {
  $basis = EloAuth-Basis $ixUrl
  $datei = EloAuth-Datei $ixUrl
  $sitzung = EloAuth-Datei $ixUrl "-sitzung"
  if (-not $Neu -and -not $OhneZwischenspeicher -and (Test-Path $sitzung)) {
    try {
      $s = EloAuth-Laden $sitzung | ConvertFrom-Json
      if ($s.jSession -or $s.ticket) {
        $s | Add-Member -NotePropertyName ausZwischenspeicher -NotePropertyValue $true
        return $s
      }
    } catch { Log "ELOauth: gespeicherte Sitzung nicht lesbar ($($_.Exception.Message))" }
  }
  $t = $null
  if (-not $Neu -and (Test-Path $datei)) {
    try {
      $t = EloAuth-Token $basis ("client_id=" + $ELOAUTH_CLIENT_ID + "&grant_type=refresh_token&refresh_token=" + (EloAuth-Enc (EloAuth-Laden $datei)))
    } catch { Log "ELOauth: Refresh-Token nicht mehr gueltig ($($_.Exception.Message))" }
  }
  if (-not $t) {
    if (-not $Browser) { throw "ELOauth: keine gueltige Anmeldung. Einmalig Connect-EloAuth.ps1 ausfuehren." }
    $t = EloAuth-Browser $basis $provider
  }
  if ($t.refresh_token) { EloAuth-Speichern $datei $t.refresh_token }
  EloAuth-Speichern $sitzung (@{ jSession = [string] $t.jSession; ticket = [string] $t.ticket; username = [string] $t.username } | ConvertTo-Json -Compress)
  return $t
}
