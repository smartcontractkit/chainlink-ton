#!/usr/bin/env bash
# Checks that a tag @chainlink/<package>/v<version> can be released, and writes what the release
# needs as `key=value` lines to $GITHUB_OUTPUT (to stdout when it is not set):
#
#   name      the package name, @chainlink/ton-ccip-contracts
#   dir       its directory, packages/ton-ccip-contracts
#   version   0.1.0-rc.1
#   dist_tag  the npm dist-tag: the first identifier of a prerelease version (rc), `latest` otherwise
#
# The tag has to match the package's package.json, and the tagged commit has to be on main.
#
# Usage:        check-ts-package-tag.sh <tag>
# Environment:  GITHUB_SHA  the tagged commit (default: HEAD)
set -euo pipefail

TAG=${1:?usage: check-ts-package-tag.sh <tag>}
SHA=${GITHUB_SHA:-$(git rev-parse HEAD)}

fail() {
  echo "::error::$*"
  exit 1
}

# @chainlink/ton-ccip-contracts/v0.1.0-rc.1 -> name @chainlink/ton-ccip-contracts, version 0.1.0-rc.1
[[ $TAG =~ ^@chainlink/ton-[a-z-]+/v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] ||
  fail "the tag $TAG is not @chainlink/<package>/v<semver>"
NAME=${TAG%/v*}
VERSION=${TAG##*/v}
DIR=packages/${NAME#@chainlink/}

[ -f "$DIR/package.json" ] || fail "no package directory $DIR for the tag $TAG"
PACKAGE_NAME=$(node -p "require('./$DIR/package.json').name")
PACKAGE_VERSION=$(node -p "require('./$DIR/package.json').version")
[ "$PACKAGE_NAME" = "$NAME" ] || fail "$DIR is $PACKAGE_NAME, the tag names $NAME"
[ "$PACKAGE_VERSION" = "$VERSION" ] ||
  fail "$DIR/package.json is at $PACKAGE_VERSION, the tag is $VERSION"

git merge-base --is-ancestor "$SHA" origin/main || fail "$SHA is not on main"

# 0.1.0-rc.1 -> rc
if [[ $VERSION == *-* ]]; then
  PRERELEASE=${VERSION#*-}
  DIST_TAG=${PRERELEASE%%.*}
else
  DIST_TAG=latest
fi

emit() {
  if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "$1" >>"$GITHUB_OUTPUT"; else echo "$1"; fi
}
emit "name=$NAME"
emit "dir=$DIR"
emit "version=$VERSION"
emit "dist_tag=$DIST_TAG"
echo "Releasing $NAME@$VERSION under the dist-tag $DIST_TAG"
