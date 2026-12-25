#!/bin/sh
# Wispbyte runs this before every install/start:
#   if [ -f .wispbyte/deploy.sh ]; then sh .wispbyte/deploy.sh || exit 1; fi
#
# Purpose: repair a node_modules tree left inconsistent by an interrupted
# install. On the free tier a native build can be OOM-killed, and the panel
# also runs `npm install` from its own deploy step, so two installs can
# collide and fail with:
#   ENOTEMPTY: directory not empty, rename '.../@noble/curves'
set -u

echo "[vortex] deploy.sh: checking node_modules integrity"

wipe() {
  echo "[vortex] deploy.sh: $1 - removing node_modules for a clean install"
  rm -rf node_modules
}

# Hidden npm rename temp directories (e.g. .curves-XM9RFwC5) are the ENOTEMPTY
# signature. Checked as directories so .package-lock.json never matches.
junk=0
for d in node_modules/.*-* node_modules/*/.*-*; do
  if [ -d "$d" ]; then junk=1; break; fi
done

if [ -d node_modules ]; then
  if [ "$junk" = "1" ]; then
    wipe "leftover npm rename temp directories"
  elif [ ! -f node_modules/.package-lock.json ]; then
    wipe "install did not complete (missing .package-lock.json)"
  elif [ -d node_modules/sqlite3 ] && [ ! -f node_modules/sqlite3/build/Release/node_sqlite3.node ]; then
    wipe "sqlite3 native binding missing"
  fi
fi

echo "[vortex] deploy.sh: node_modules state OK"
exit 0
