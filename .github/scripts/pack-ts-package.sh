#!/usr/bin/env bash
# Builds one package under packages/ and packs it into a tarball, then writes the tarball's file
# name to $GITHUB_OUTPUT as `tarball=<file>` (to stdout when it is not set).
#
# Run it inside the contracts dev shell, which provides Node and Yarn:
#   nix develop .#contracts -c .github/scripts/pack-ts-package.sh packages/ton-ccip-contracts out
#
# Usage: pack-ts-package.sh <package-dir> <out-dir>
set -euo pipefail

PACKAGE_DIR=${1:?usage: pack-ts-package.sh <package-dir> <out-dir>}
OUT_DIR=${2:?usage: pack-ts-package.sh <package-dir> <out-dir>}
ROOT=$(git rev-parse --show-toplevel)

mkdir -p "$OUT_DIR"
OUT_DIR=$(cd "$OUT_DIR" && pwd)

# `build:packages` takes the package's directory name and cleans its dist before building.
(cd "$ROOT/contracts" && yarn --frozen-lockfile && yarn build:packages "$(basename "$PACKAGE_DIR")")

# npm prints the tarball's file name last; its notices go to stderr.
TARBALL=$(cd "$ROOT" && npm pack "./$PACKAGE_DIR" --pack-destination "$OUT_DIR" | tail -n 1)
[ -f "$OUT_DIR/$TARBALL" ] || {
  echo "::error::npm pack did not write $OUT_DIR/$TARBALL"
  exit 1
}

if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "tarball=$TARBALL" >>"$GITHUB_OUTPUT"; else echo "tarball=$TARBALL"; fi
echo "Packed $OUT_DIR/$TARBALL"
