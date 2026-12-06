#!/usr/bin/env bash
# Builds dist/pnet-studio_<version>_all.deb (needs dpkg-deb; CI runs it on
# Ubuntu). The package holds the files in /usr/share/pnet-studio and runs
# install.sh from there, so EVE-NG / PNET detection works the same way.
#   sudo apt install ./pnet-studio_2.0_all.deb       sudo apt remove pnet-studio
set -euo pipefail
cd "$(dirname "$0")/.."
VER="$(sed -n "s/.*STUDIO_VERSION = '\([^']*\)'.*/\1/p" js/settings.js)"
[[ -n $VER ]] || { echo "no STUDIO_VERSION in js/settings.js" >&2; exit 1; }
B="$(mktemp -d)"; trap 'rm -rf "$B"' EXIT
S="$B/usr/share/pnet-studio"
mkdir -p "$S/deploy" "$B/DEBIAN"
cp -r index.html css js img api install.sh "$S/"
cp -r deploy/apache deploy/bridge "$S/deploy/"
cat > "$B/DEBIAN/control" <<CTRL
Package: pnet-studio
Version: $VER
Architecture: all
Maintainer: DexNevex <https://github.com/DexNevex>
Depends: apache2, bash
Section: web
Priority: optional
Homepage: https://github.com/DexNevex/EVE-Studio
Description: Modern web UI for EVE-NG and PNETLab labs
 PNET Studio is a topology workbench, lab browser and tabbed console dock
 served at /studio/ next to the standard interface, using the same login.
 Works with EVE-NG Community/Pro, PNET v8 and PNETLab 4.x.
CTRL
cat > "$B/DEBIAN/postinst" <<'SH'
#!/bin/sh
set -e
if [ "$1" = configure ]; then bash /usr/share/pnet-studio/install.sh --src /usr/share/pnet-studio; fi
SH
cat > "$B/DEBIAN/prerm" <<'SH'
#!/bin/sh
set -e
if [ "$1" = remove ] || [ "$1" = purge ]; then bash /usr/share/pnet-studio/install.sh --uninstall || true; fi
SH
chmod 755 "$B/DEBIAN/postinst" "$B/DEBIAN/prerm"
find "$B/usr" -type d -exec chmod 755 {} +; find "$B/usr" -type f -exec chmod 644 {} +; chmod 755 "$S/install.sh"
mkdir -p dist
dpkg-deb --root-owner-group --build "$B" "dist/pnet-studio_${VER}_all.deb"
echo "Built dist/pnet-studio_${VER}_all.deb"
