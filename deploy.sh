#!/bin/zsh
# Developer shortcut: copies this checkout to a server over SSH and runs
# install.sh there. PNET_SSH picks the ssh host (default "pnet").
#   ./deploy.sh                 PNET_SSH=pnet4 ./deploy.sh        PNET_SSH=eve ./deploy.sh
set -euo pipefail
cd "${0:A:h}"
HOST="${PNET_SSH:-pnet}"
rsync -a --delete --exclude .git --exclude dev --exclude watch4 --exclude .claude --exclude .DS_Store ./ "$HOST:/tmp/pnet-studio-src/"
ssh "$HOST" 'bash /tmp/pnet-studio-src/install.sh; rm -rf /tmp/pnet-studio-src'
