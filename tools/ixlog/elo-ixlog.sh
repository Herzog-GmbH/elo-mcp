#!/bin/bash
# elo-ixlog - liest Indexserver-Logs fuer den ELO-MCP (Werkzeug elo_ix_log), nur lesend.
#
# Gedacht als Zwangsbefehl in authorized_keys des Log-Servers, z. B.:
#   command="/usr/local/bin/elo-ixlog",restrict ssh-ed25519 AAAA... elo-mcp-ixlog
# Der Schluessel kann dann nichts anderes ausfuehren als dieses Skript.
#
# Welche Log-Ordner es gibt, steht in /etc/elo-ixlog.conf (oder in der Datei, die als
# erstes Argument im Zwangsbefehl steht), je Zeile  name=/pfad/zum/ix-log-ordner , z. B.
#   test=/var/log/elo-test/ix
#   prod=/var/log/elo-prod/ix
# Der Ordner enthaelt ix.log (heute) und ix-JJJJ-MM-TT.<n>.log (fruehere Tage).
#
# Anfrage ueber stdin, je Zeile schluessel=wert (hoechstens 8 KB):
#   log=<name>             Pflicht, ein Name aus der Konfiguration
#   tag=JJJJ-MM-TT         optional, sonst ix.log
#   von=HH:MM, bis=HH:MM   optional, Zeitraum innerhalb des Tags
#   text=<Base64>          bis zu 5, alle muessen in der Zeile stehen (fester Text, kein Muster)
#   fehler=1               nur Zeilen mit =excpt( , ERROR oder Exception
#   max=<1..500>           so viele letzte Treffer (Standard 100)
# Ausgabe: Kopfzeilen #DATEI, #GROESSE, danach die Treffer (je hoechstens 500 Zeichen,
# Tickets und Kennwoerter maskiert), am Ende #TREFFER <anzahl> und ggf. #ABBRUCH.
# Ohne text und ohne fehler nur mit von/bis und hoechstens 10 Minuten Spanne.

set -u
export LC_ALL=C
KONF="${1:-/etc/elo-ixlog.conf}"
LAUFZEIT=45

fehler() { echo "#FEHLER $*"; exit 2; }

[ -r "$KONF" ] || fehler "Konfiguration $KONF fehlt"

LOG="" TAG="" VON="" BIS="" NURFEHLER="" MAX=100
MUSTER=()
while IFS= read -r zeile; do
  zeile="${zeile%$'\r'}"
  [ -z "$zeile" ] && continue
  k="${zeile%%=*}"; v="${zeile#*=}"
  case "$k" in
    log)    [[ "$v" =~ ^[a-z0-9_-]{1,20}$ ]] || fehler "log ungueltig"; LOG="$v" ;;
    tag)    [[ "$v" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || fehler "tag: JJJJ-MM-TT"; TAG="$v" ;;
    von)    [[ "$v" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || fehler "von: HH:MM"; VON="$v" ;;
    bis)    [[ "$v" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || fehler "bis: HH:MM"; BIS="$v" ;;
    fehler) [ "$v" = "1" ] && NURFEHLER=1 ;;
    max)    [[ "$v" =~ ^[0-9]{1,3}$ ]] && [ "$v" -ge 1 ] && [ "$v" -le 500 ] || fehler "max: 1 bis 500"; MAX="$v" ;;
    text)   [[ "$v" =~ ^[A-Za-z0-9+/]+={0,2}$ ]] && [ "${#v}" -le 400 ] || fehler "text: Base64, hoechstens 400 Zeichen"
            [ "${#MUSTER[@]}" -lt 5 ] || fehler "hoechstens 5 Texte"
            t="$(printf '%s' "$v" | base64 -d 2>/dev/null)" || fehler "text: Base64"
            [ -n "$t" ] || fehler "text leer"
            MUSTER+=("$t") ;;
    *)      fehler "unbekannt: ${k:0:20}" ;;
  esac
done < <(head -c 8192)

[ -n "$LOG" ] || fehler "log fehlt"
ORDNER=""
while IFS= read -r z; do
  z="${z%$'\r'}"
  case "$z" in "$LOG="*) ORDNER="${z#*=}" ;; esac
done < "$KONF"
[ -n "$ORDNER" ] && [ -d "$ORDNER" ] || fehler "log '$LOG' nicht eingerichtet"

if [ -z "$TAG" ] || [ "$TAG" = "$(date +%F)" ]; then
  DATEI="$ORDNER/ix.log"
else
  DATEI="$(ls -1 "$ORDNER"/ix-"$TAG".*.log 2>/dev/null | sort | tail -n 1)"
  [ -n "$DATEI" ] || fehler "kein Log vom $TAG"
fi
[ -r "$DATEI" ] || fehler "Log nicht lesbar"

if [ -n "$VON" ] || [ -n "$BIS" ]; then
  [ -n "$VON" ] || VON="00:00"
  [ -n "$BIS" ] || BIS="23:59"
  [[ "$VON" > "$BIS" ]] && fehler "von nach bis"
fi
if [ "${#MUSTER[@]}" -eq 0 ] && [ -z "$NURFEHLER" ]; then
  [ -n "$VON" ] || fehler "ohne text/fehler nur mit von und bis (hoechstens 10 Minuten)"
  a=$((10#${VON:0:2} * 60 + 10#${VON:3:2})); b=$((10#${BIS:0:2} * 60 + 10#${BIS:3:2}))
  [ $((b - a)) -le 10 ] || fehler "ohne text/fehler hoechstens 10 Minuten"
fi

echo "#DATEI $(basename "$DATEI")"
echo "#GROESSE $(stat -c %s "$DATEI")"

kette() {
  if [ $# -eq 0 ]; then cat; return; fi
  local m="$1"; shift
  grep -a -F -e "$m" | kette "$@"
}
nurfehler() { if [ -n "$NURFEHLER" ]; then grep -a -E '=excpt\(|ERROR|Exception'; else cat; fi; }
zeitraum() {
  if [ -z "$VON" ]; then cat; return; fi
  awk -v von="$VON" -v bis="$BIS" '
    /^[0-9][0-9]:[0-9][0-9]:[0-9][0-9]/ { t = substr($0, 1, 5); drin = (t >= von && t <= bis) }
    drin { print }'
}
maske() {
  sed -E 's/((ticket|password|passwort|kennwort|pwd|secret|token)[=:] *)[^ ,;&"]+/\1***/Ig; s/(authorization:? *)[^ ].*$/\1***/I'
}
ende() {
  awk -v max="$MAX" '
    { if (length($0) > 500) $0 = substr($0, 1, 500) " ...(gekuerzt)"; puffer[NR % max] = $0 }
    END { s = NR - max + 1; if (s < 1) s = 1; for (i = s; i <= NR; i++) print puffer[i % max]; print "#TREFFER " NR }'
}

timeout "$LAUFZEIT" cat -- "$DATEI" | kette ${MUSTER[@]+"${MUSTER[@]}"} | nurfehler | zeitraum | maske | ende
[ "${PIPESTATUS[0]}" = "124" ] && echo "#ABBRUCH nach $LAUFZEIT s, Ergebnis unvollstaendig"
exit 0
