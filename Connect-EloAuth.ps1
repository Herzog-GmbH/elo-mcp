<#
.SYNOPSIS
  Meldet elo-mcp einmalig ueber ELOauth (Entra ID / OpenID Connect) am Indexserver an.

.DESCRIPTION
  Oeffnet den Browser wie der ELO Java Client. Nach der Anmeldung wird das Refresh-Token
  DPAPI-verschluesselt unter %LOCALAPPDATA%\elo-mcp abgelegt (nur dieses Windows-Konto).
  Danach holt sich elo-mcp.ps1 -EloAuth bei jedem Start selbst eine neue Sitzung.
  Laeuft das Refresh-Token ab, oeffnet elo-mcp.ps1 den Browser von selbst wieder.

.EXAMPLE
  .\Connect-EloAuth.ps1 -IxUrl "https://elo.example.com/ix-Archiv/ix"
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [string] $IxUrl,
  # Kennung des Identitaetsanbieters im Plugin auth2, falls dort mehrere eingerichtet sind.
  [string] $Provider,
  # Client-Kennung beim Plugin auth2, wie -EloAuthClientId von elo-mcp.ps1. Standard WCLB (ELO Java Client).
  [string] $ClientId
)

$ErrorActionPreference = "Stop"
function Log([string] $m) { Write-Host $m }
. (Join-Path $PSScriptRoot "src\eloauth.ps1")

$t = EloAuth-Sitzung $IxUrl $Provider $ClientId -Browser -Neu
Write-Host ""
Write-Host "Angemeldet$(if ($t.username) { " als $($t.username)" })."
if ($t.refresh_token) { Write-Host "Refresh-Token gespeichert: $(EloAuth-Datei $IxUrl)" }
else {
  Write-Host "Hinweis: Der Server hat kein Refresh-Token geliefert, elo-mcp oeffnet dann bei jedem Start den Browser."
  Write-Host "Felder der Antwort (ohne Werte): $(($t.PSObject.Properties | Where-Object { $_.Value } | ForEach-Object { $_.Name }) -join ', ')"
}
