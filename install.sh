#!/usr/bin/env bash
# PNET Studio installer. Run it on the lab server as root:
#
#   curl -fsSL https://raw.githubusercontent.com/DexNevex/EVE-Studio/main/install.sh | sudo bash
#   sudo ./install.sh                 # from a clone or an unpacked release
#
# Works on EVE-NG (Community or Pro), PNET v8 and PNETLab 4.x; it detects which.
#
# Options:
#   --flavor eve|8|4   skip detection
#   --ref <branch|tag> what to download when not run from a copy (default: main)
#   --no-db            PNETLab 4.x: skip the read-only database account
#   --no-bridge        EVE-NG / 4.x: skip the console bridge (text consoles with
#                      highlighting); Studio then uses Guacamole consoles
#   --uninstall        remove Studio and its Apache config
#
# What it changes:
#   /opt/pnet-studio/                          the app (static files)
#   /etc/apache2/conf-available/pnet-studio.conf, enabled with a2enconf
#   EVE-NG / 4.x: /opt/pnet-studio-bridge and studio-bridge.service (runs as an
#   unprivileged dynamic user, listens on 127.0.0.1:47380 only); enables
#   Apache's proxy, proxy_http and proxy_wstunnel modules
#   PNETLab 4.x only: a read-only MySQL account for the Running labs list,
#   with its password in /etc/pnet-studio/db.ini (root:www-data, 0640)
set -euo pipefail

REPO="DexNevex/EVE-Studio"
DEST=/opt/pnet-studio
CONF=/etc/apache2/conf-available/pnet-studio.conf
FLAVOR="" REF=main DB=1 BRIDGE=1 UNINSTALL=0 SRC=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --flavor) FLAVOR="${2:-}"; shift 2 ;;
    --ref) REF="${2:-}"; shift 2 ;;
    --src) SRC="${2:-}"; shift 2 ;;
    --no-db) DB=0; shift ;;
    --no-bridge) BRIDGE=0; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) sed -n '2,26p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

[[ $(id -u) -eq 0 ]] || die "run as root (sudo)."
command -v apache2ctl >/dev/null || die "Apache (apache2) is not installed; is this an EVE-NG or PNET server?"

if [[ $UNINSTALL -eq 1 ]]; then
  say "Removing PNET Studio"
  a2disconf -q pnet-studio 2>/dev/null || true
  rm -f "$CONF"
  systemctl disable --now studio-bridge 2>/dev/null || true
  rm -f /etc/systemd/system/studio-bridge.service; rm -rf /opt/pnet-studio-bridge
  systemctl daemon-reload 2>/dev/null || true
  rm -rf "$DEST"
  systemctl reload apache2 || true
  echo "Removed. (A PNETLab 4.x database account, if any, is kept: DROP USER 'pnet_studio'@'localhost'; rm -r /etc/pnet-studio)"
  exit 0
fi

# ---- which platform ----
if [[ -z $FLAVOR ]]; then
  if dpkg-query -W -f='${Status}\n' eve-ng eve-ng-pro 2>/dev/null | grep -q "install ok installed"; then FLAVOR=eve
  elif [[ -d /opt/unetlab/html/store/public/react ]]; then FLAVOR=4
  elif [[ -d /opt/unetlab/html ]]; then FLAVOR=8
  else die "no EVE-NG or PNET found (/opt/unetlab is missing). Use --flavor to force."
  fi
fi
case "$FLAVOR" in eve) NAME="EVE-NG" ;; 8) NAME="PNET v8" ;; 4) NAME="PNETLab 4.x" ;; *) die "--flavor must be eve, 8 or 4" ;; esac
say "Platform: $NAME"

# ---- source files ----
TMP=""
cleanup() { [[ -n $TMP ]] && rm -rf "$TMP"; }
trap cleanup EXIT
if [[ -z $SRC ]]; then
  # Run from a copy? (Piped through curl, there is no script file.)
  if [[ -n ${BASH_SOURCE[0]:-} && -f ${BASH_SOURCE[0]} ]]; then
    HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    [[ -f $HERE/index.html && -d $HERE/js ]] && SRC="$HERE"
  fi
fi
if [[ -z $SRC ]]; then
  command -v curl >/dev/null || die "curl is needed to download Studio."
  TMP="$(mktemp -d)"
  say "Downloading $REPO ($REF)"
  curl -fsSL "https://codeload.github.com/$REPO/tar.gz/$REF" | tar -xz -C "$TMP" --strip-components=1 \
    || die "download failed. Check the server's internet access, or copy the files over and run ./install.sh."
  SRC="$TMP"
fi
[[ -f $SRC/index.html && -f $SRC/js/flavor.js ]] || die "$SRC does not look like PNET Studio."

# ---- app files ----
say "Installing to $DEST"
STAGE="$(mktemp -d)"
cp -r "$SRC/index.html" "$SRC/css" "$SRC/js" "$SRC/img" "$STAGE/"
[[ $FLAVOR == 4 ]] && cp -r "$SRC/api" "$STAGE/"
sed -i "s/^export const FLAVOR = '.*';/export const FLAVOR = '$FLAVOR';/" "$STAGE/js/flavor.js"
grep -q "FLAVOR = '$FLAVOR'" "$STAGE/js/flavor.js" || die "could not set the platform in js/flavor.js"
rm -rf "$DEST.new" && mv "$STAGE" "$DEST.new"
chown -R root:root "$DEST.new" && chmod -R u=rwX,go=rX "$DEST.new"
rm -rf "$DEST.old"; [[ -d $DEST ]] && mv "$DEST" "$DEST.old"
mv "$DEST.new" "$DEST" && rm -rf "$DEST.old"

# ---- console bridge (EVE-NG / 4.x) ----
if [[ $FLAVOR != 8 && $BRIDGE -eq 1 ]]; then
  if command -v python3 >/dev/null && python3 -c 'import sys; sys.exit(sys.version_info < (3, 6))'; then
    say "Installing the console bridge"
    install -d -m 0755 /opt/pnet-studio-bridge
    install -m 0644 "$SRC/deploy/bridge/studio-bridge.py" /opt/pnet-studio-bridge/studio-bridge.py
    cat > /etc/systemd/system/studio-bridge.service <<UNIT
[Unit]
Description=PNET Studio console bridge (WebSocket to node telnet consoles)
After=network.target apache2.service

[Service]
ExecStart=/usr/bin/python3 /opt/pnet-studio-bridge/studio-bridge.py --flavor $FLAVOR
DynamicUser=yes
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
MemoryMax=128M
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
    systemctl daemon-reload
    systemctl enable studio-bridge >/dev/null 2>&1
    systemctl restart studio-bridge
    a2enmod -q proxy proxy_http proxy_wstunnel >/dev/null
  else
    echo "Note: Python 3.6+ not found; skipping the console bridge (Studio uses Guacamole consoles)."
  fi
fi

# ---- Apache ----
case "$FLAVOR" in eve) C=eve.conf ;; 8) C=pnet8.conf ;; 4) C=pnet4.conf ;; esac
install -m 0644 "$SRC/deploy/apache/$C" "$CONF"
a2enconf -q pnet-studio >/dev/null
if ! apache2ctl configtest >/dev/null 2>&1; then
  apache2ctl configtest || true
  a2disconf -q pnet-studio; systemctl reload apache2 || true
  die "Apache rejected the Studio config; it has been disabled again."
fi
systemctl reload apache2

# ---- PNETLab 4.x: read-only DB account for the Running labs list ----
if [[ $FLAVOR == 4 && $DB -eq 1 ]]; then
  if [[ -f /etc/pnet-studio/db.ini ]]; then
    say "Database account already set up"
  elif [[ -f /etc/mysql/debian.cnf ]]; then
    say "Creating the read-only database account"
    PW="$(head -c 32 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c 32)"
    mysql --defaults-file=/etc/mysql/debian.cnf <<SQL
CREATE USER IF NOT EXISTS 'pnet_studio'@'localhost' IDENTIFIED BY '$PW';
ALTER USER 'pnet_studio'@'localhost' IDENTIFIED BY '$PW';
GRANT SELECT ON pnetlab_db.lab_sessions TO 'pnet_studio'@'localhost';
GRANT SELECT ON pnetlab_db.node_sessions TO 'pnet_studio'@'localhost';
GRANT SELECT (pod, username, name, role, cookie, online_time) ON pnetlab_db.users TO 'pnet_studio'@'localhost';
SQL
    ( umask 027; mkdir -p /etc/pnet-studio
      printf 'user = pnet_studio\npassword = %s\nname = pnetlab_db\n' "$PW" > /etc/pnet-studio/db.ini )
    chown -R root:www-data /etc/pnet-studio; chmod 750 /etc/pnet-studio; chmod 640 /etc/pnet-studio/db.ini
  else
    echo "Note: /etc/mysql/debian.cnf not found; the Running labs list stays empty. Re-run with MySQL available."
  fi
fi

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
SCHEME=http; apache2ctl -S 2>/dev/null | grep -q ':443' && SCHEME=https
VER="$(sed -n "s/.*STUDIO_VERSION = '\([^']*\)'.*/\1/p" "$DEST/js/settings.js")"
say "PNET Studio ${VER:-} is installed: ${SCHEME}://${IP:-<server>}/studio/"
[[ $FLAVOR == eve ]] && echo "Sign in with \"In the browser (HTML5)\" so console tabs work."
exit 0
