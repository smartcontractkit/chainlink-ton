#!/usr/bin/env bash
# Delete the cache entries on this run's ref that the entry it just saved
# supersedes. Run by the save-ci-caches action right after a save.
#
# Build-cache keys end in the run id, so every saving run adds an entry, and a
# restore takes the newest one under the prefix. The older entries on the same
# ref are never restored again, yet they count against the repository's cache
# limit until GitHub evicts them after seven days without access: a PR that
# pushes Go changes ten times would hold ten integration entries of ~0.85 GB.
# Deleting them keeps one entry per prefix and ref.
#
# Only entries created before the one this run saved go. A newer entry belongs
# to a later push whose run finished first, and it is the one the next restore
# should find.
#
# Usage: delete-superseded-caches.sh <key> <prefix>
#
#   <key>     the key this run just saved
#   <prefix>  the prefix its superseded entries share
#
#   GH_TOKEN           a token with `actions: write`
#   GITHUB_REF         the ref whose entries to consider
#   GITHUB_REPOSITORY  owner/repo
set -euo pipefail

key=${1:?usage: delete-superseded-caches.sh <key> <prefix>}
prefix=${2:?usage: delete-superseded-caches.sh <key> <prefix>}
: "${GH_TOKEN:?GH_TOKEN is unset}"
: "${GITHUB_REF:?GITHUB_REF is unset; this script runs in CI}"
: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is unset; this script runs in CI}"

if [[ "$key" != "$prefix"* ]]; then
  echo "::error::key '$key' does not start with prefix '$prefix'"
  exit 1
fi

entries=$(gh cache list --repo "$GITHUB_REPOSITORY" --ref "$GITHUB_REF" \
  --key "$prefix" --sort created_at --order desc --limit 100 \
  --json id,key,createdAt,sizeInBytes)

# The listing can lag the save by a moment. Without the new entry's creation
# time there is nothing to compare against, and deleting by prefix alone could
# take the entry a later push just saved.
saved_at=$(jq -r --arg key "$key" 'map(select(.key == $key)) | .[0].createdAt // empty' <<<"$entries")
if [[ -z "$saved_at" ]]; then
  echo "::warning::'$key' is not listed on $GITHUB_REF yet; leaving the older entries for the next run"
  exit 0
fi

# createdAt is ISO 8601 in UTC, so string order is time order.
superseded=$(jq -r --arg saved_at "$saved_at" --arg key "$key" '
  map(select(.key != $key and .createdAt < $saved_at))
  | .[] | "\(.id) \(.sizeInBytes) \(.key)"
' <<<"$entries")

if [[ -z "$superseded" ]]; then
  echo "No entries under '$prefix' on $GITHUB_REF older than '$key'"
  exit 0
fi

deleted=0
freed=0
failed=0
while read -r id size entry_key; do
  # A fork PR's token is read-only, so its deletes fail; the PR-close cleanup
  # workflow removes those entries instead.
  if gh cache delete "$id" --repo "$GITHUB_REPOSITORY" >/dev/null; then
    echo "Deleted $entry_key ($((size / 1048576)) MiB)"
    deleted=$((deleted + 1))
    freed=$((freed + size))
  else
    echo "::warning::could not delete $entry_key (id $id)"
    failed=$((failed + 1))
  fi
done <<<"$superseded"

echo "Deleted ${deleted} superseded entries under '$prefix' on $GITHUB_REF, $((freed / 1048576)) MiB in total; ${failed} failed"
