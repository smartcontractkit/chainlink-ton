#!/usr/bin/env bash
# Builds one package under packages/ and packs it into a tarball, then writes the tarball's file
# name to $GITHUB_OUTPUT as `tarball=<file>` (to stdout when it is not set).
#
# The packages keep `"private": true` in the repository because changesets.yml runs
# `changeset publish` on main once its version PR is merged, and that publishes every package that
# is not private.
# With `private`, Changesets only versions and tags them, and publish-ts-packages.yml is the one
# publisher (environment reviewers, npm trusted publishing). npm refuses to publish a private
# package, so the tarball is packed from a copy of the package without the `private` field.
# packages/README.md (Versioning) has the full release flow.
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

# The packages are workspace members: one install from contracts/ links them all. The package's
# `build` script cleans its dist and runs tsc.
(cd "$ROOT/contracts" && yarn --frozen-lockfile)
(cd "$ROOT/$PACKAGE_DIR" && yarn build)

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
cp -R "$ROOT/$PACKAGE_DIR/." "$STAGE"
rm -rf "$STAGE/node_modules"
(cd "$STAGE" && npm pkg delete private)

# npm prints the tarball's file name last; its notices go to stderr.
TARBALL=$(cd "$STAGE" && npm pack --pack-destination "$OUT_DIR" | tail -n 1)
[ -f "$OUT_DIR/$TARBALL" ] || {
  echo "::error::npm pack did not write $OUT_DIR/$TARBALL"
  exit 1
}

if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "tarball=$TARBALL" >>"$GITHUB_OUTPUT"; else echo "tarball=$TARBALL"; fi
echo "Packed $OUT_DIR/$TARBALL"
