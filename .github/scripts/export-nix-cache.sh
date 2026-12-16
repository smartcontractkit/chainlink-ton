#!/usr/bin/env bash
# Collect the store paths this job built into the local Nix binary cache, so that
# main can publish them and later runs substitute them instead of building.
#
# "Built here" is a path with no cache.nixos.org signature: what that cache
# serves is already a free download. Nix will not add a path to a binary cache
# whose references are not in it (`addToStoreCommon`), so `nix copy` brings the
# signed dependencies along; on the final call the narinfos of everything that
# is not one of this job's own builds are dropped again, NARs included. A
# reference is then resolved through the substituter chain, which finds the
# signed half on cache.nixos.org.
#
# Usage: export-nix-cache.sh [--dry-run] [--final]
#
#   --final  prune the directory down to the paths this job built. Only the last
#            call of a job passes it: what integration exports before its
#            disk-cache GC is still needed by everything that runs afterwards.
#
#   NIX_CACHE_DIR           the file:// cache directory (required)
#   NIX_CACHE_ADDED_FILE    running total of added narinfos for this job
#   NIX_CACHE_SELECTED_FILE store paths this job selected, across its calls
#   NIX_PATH_INFO_JSON      rehearse the selection against a saved
#                           `nix path-info --all --json` listing
set -euo pipefail

: "${NIX_CACHE_DIR:?NIX_CACHE_DIR is unset; run this after the setup-ci action}"

dry_run=false
final=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry_run=true ;;
    --final) final=true ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

mkdir -p "$NIX_CACHE_DIR"
added_file=${NIX_CACHE_ADDED_FILE:-${RUNNER_TEMP:-/tmp}/nix-cache-added}
selected_file=${NIX_CACHE_SELECTED_FILE:-${RUNNER_TEMP:-/tmp}/nix-cache-selected}

count_narinfos() {
  find "$NIX_CACHE_DIR" -maxdepth 1 -name '*.narinfo' | wc -l | tr -d ' '
}

# Outputs whose source is the whole repo, plus the flake's own source: their
# store paths change on every commit, so they never hit on a later run. So does
# anything that references them -- the ccip-e2e dev shell lists chainlink-ton
# among its inputs -- so those are skipped with them.
#
# The dev shell environments are skipped too. `nix develop` builds one per shell
# as a tree of symlinks to the shell's inputs, so its closure is the entire
# toolchain (3.2 GiB for the default shell) while its own rebuild takes seconds.
#
# Flake input trees (`*-source`) are skipped: they are build-time only, no
# runtime path references them, and Nix fetches them by their own hash.
skip=()
if source_path=$(nix flake metadata --json . 2>/dev/null | jq -r '.path // empty'); then
  if [[ -n "$source_path" ]]; then
    skip+=("$source_path")
  fi
fi
for attr in chainlink-ton chainlink-ton-extras oplint; do
  if out_path=$(nix eval --raw ".#${attr}.outPath" 2>/dev/null); then
    skip+=("$out_path")
  fi
done
system=$(nix eval --raw --impure --expr builtins.currentSystem)
if shell_paths=$(nix eval --json ".#devShells.${system}" \
  --apply 'shells: builtins.mapAttrs (name: shell: shell.outPath) shells' 2>/dev/null); then
  while IFS= read -r p; do
    skip+=("$p")
  done <<<"$(jq -r '.[]' <<<"$shell_paths")"
fi
skip_json=$(printf '%s\n' "${skip[@]}" | jq -R . | jq -s .)
echo "Skipping ${#skip[@]} paths: the repo source, its whole-repo outputs and the dev shells"

path_info_json=${NIX_PATH_INFO_JSON:-}
if [[ -n "$path_info_json" ]]; then
  candidate_json=$(cat "$path_info_json")
else
  candidate_json=$(nix path-info --all --json)
fi

# jq's `index` returns 0 for a match at the front, so compare against null.
selected=$(jq -r --argjson skip "$skip_json" '
  to_entries
  | map(select((.key | endswith(".drv")) | not))
  | map(select((.key | endswith("-source")) | not))
  | map(select(((.value.signatures // []) | map(startswith("cache.nixos.org-1:")) | any) | not))
  | map(select(.key as $p | ($skip | index($p)) == null))
  | map(select(((.value.references // []) | map(. as $r | ($skip | index($r)) != null) | any) | not))
  | .[].key
' <<<"$candidate_json")

paths=()
while IFS= read -r p; do
  if [[ -n "$p" ]]; then
    paths+=("$p")
  fi
done <<<"$selected"

before=$(count_narinfos)
if ((${#paths[@]} == 0)); then
  # An empty selection on an empty cache is a bug in the filter, not a quiet
  # run: on a fresh runner the shells alone have built something. Failing here
  # is what stops a change to `nix path-info --json` from emptying the cache.
  if [[ "$before" -eq 0 ]]; then
    echo "::error::selected no locally built paths with an empty cache; check that 'nix path-info --json' still reports 'signatures' the way this filter expects"
    exit 1
  fi
  echo "Nothing new to export"
fi

if ((${#paths[@]} > 0)); then
  sel_json=$(printf '%s\n' "${paths[@]}" | jq -R . | jq -s .)

  # The largest first, so the log answers whether something big that the other
  # substituters already serve, such as a flake input tree, slipped in.
  echo "Selected ${#paths[@]} locally built paths, largest first:"
  jq -r --argjson sel "$sel_json" '
    to_entries
    | map(select(.key as $k | $sel | index($k) != null))
    | sort_by(-.value.narSize)
    | .[0:10][] | "  \((.value.narSize / 1048576) | floor) MiB  \(.key)"
  ' <<<"$candidate_json"
  echo "  ($(jq -r --argjson sel "$sel_json" '
    to_entries
    | map(select(.key as $k | $sel | index($k) != null))
    | ((map(.value.narSize) | add) / 1048576) | floor
  ' <<<"$candidate_json") MiB in total)"

  # A selected path that references a *-source path at runtime is the case the
  # reachability prune exists for: the source is skipped from selection but its
  # narinfo has to survive, or the entry looks incomplete and Nix rebuilds.
  source_refs=$(jq -r --argjson sel "$sel_json" '
    to_entries
    | map(select(.key as $k | $sel | index($k) != null))
    | map(. as $e | (($e.value.references // []) | map(select(endswith("-source")))) as $r
        | select(($r | length) > 0) | "  \($e.key) -> \($r | join(", "))")
    | .[]
  ' <<<"$candidate_json")
  echo "Selected paths that reference a *-source path: $(grep -c . <<<"$source_refs")"
  if [[ -n "$source_refs" ]]; then
    echo "$source_refs"
  fi

  # Record the whole set for the final prune and for the next call.
  if [[ "$dry_run" == false ]]; then
    printf '%s\n' "${paths[@]}" >>"$selected_file"
    LC_ALL=C sort -u -o "$selected_file" "$selected_file"
  fi

  # Only what the directory does not hold yet: copying an entry again rewrites
  # its whole closure, and nothing about it changed.
  to_copy=()
  skipped_cached=0
  for p in "${paths[@]}"; do
    if [[ -f "$NIX_CACHE_DIR/$(basename "$p" | cut -c1-32).narinfo" ]]; then
      skipped_cached=$((skipped_cached + 1))
    else
      to_copy+=("$p")
    fi
  done

  if [[ "$dry_run" == true ]]; then
    echo "Would copy ${#to_copy[@]} paths (${skipped_cached} already cached)"
  elif ((${#to_copy[@]} > 0)); then
    # NARs are stored as they are: actions/cache compresses the tarball with
    # zstd, and the default xz here is single-threaded.
    nix copy --to "file://$NIX_CACHE_DIR?compression=none" "${to_copy[@]}"
  else
    echo "All ${#paths[@]} paths are already in the cache"
  fi
fi

after=$(count_narinfos)
added=$((after - before))

if [[ "$final" == true && "$dry_run" == false ]]; then
  # Keep the selected paths and whatever they reach through References: lines,
  # as long as cache.nixos.org did not sign it. Pruning to the selected set
  # alone would drop an unsigned reference of one of this job's builds -- a path
  # the build mentions at runtime -- and Nix would then treat the entry as
  # incomplete and build it from source. Signed paths go: the substituter chain
  # serves them for free.
  work=$(mktemp -d)
  keep="$work/keep"
  queue="$work/queue"
  next="$work/next"
  frontier="$work/frontier"
  # Neither call selected anything, which also means this job publishes nothing;
  # the walk just needs the file to exist.
  [[ -f "$selected_file" ]] || : >"$selected_file"
  LC_ALL=C sort -u "$selected_file" >"$queue"
  : >"$keep"
  while [[ -s "$queue" ]]; do
    : >"$next"
    while IFS= read -r p; do
      printf '%s\n' "$p" >>"$next"
      narinfo="$NIX_CACHE_DIR/$(basename "$p" | cut -c1-32).narinfo"
      if [[ -f "$narinfo" ]]; then
        # shellcheck disable=SC2013 # References is one line of refs, space-separated
        for ref in $(sed -n 's/^References: //p' "$narinfo"); do
          printf '/nix/store/%s\n' "$ref" >>"$next"
        done
      fi
    done <"$queue"
    LC_ALL=C sort -u -o "$next" "$next"
    LC_ALL=C comm -13 "$keep" "$next" >"$frontier"
    cat "$next" >>"$keep"
    LC_ALL=C sort -u -o "$keep" "$keep"
    cp "$frontier" "$queue"
  done

  pruned=0
  signed=0
  for narinfo in "$NIX_CACHE_DIR"/*.narinfo; do
    [[ -e "$narinfo" ]] || continue
    store_path=$(sed -n 's/^StorePath: //p' "$narinfo")
    if ! grep -qxF "$store_path" "$keep"; then
      rm -f "$narinfo"
      pruned=$((pruned + 1))
    elif grep -q '^Sig: cache.nixos.org-1:' "$narinfo"; then
      rm -f "$narinfo"
      signed=$((signed + 1))
    fi
  done
  rm -rf "$work"

  orphaned=0
  referenced=""
  if compgen -G "$NIX_CACHE_DIR/*.narinfo" >/dev/null; then
    referenced=$(sed -n 's|^URL: nar/||p' "$NIX_CACHE_DIR"/*.narinfo | LC_ALL=C sort -u)
  fi
  if [[ -d "$NIX_CACHE_DIR/nar" ]]; then
    for nar in "$NIX_CACHE_DIR"/nar/*; do
      [[ -e "$nar" ]] || continue
      if ! grep -qxF "$(basename "$nar")" <<<"$referenced"; then
        rm -f "$nar"
        orphaned=$((orphaned + 1))
      fi
    done
  fi
  echo "Pruned ${pruned} unreachable narinfos and ${signed} signed ones, plus ${orphaned} unreferenced NARs"
fi

previous=0
if [[ -f "$added_file" ]]; then
  previous=$(cat "$added_file")
fi
total=$((previous + added))
if [[ "$dry_run" == false ]]; then
  echo "$total" >"$added_file"
fi

echo "Nix cache: ${#paths[@]} locally built paths, ${added} new narinfos in this step, ${total} in this job, $(du -sh "$NIX_CACHE_DIR" | cut -f1) in $NIX_CACHE_DIR"

if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  {
    echo "added=$([[ $total -gt 0 ]] && echo true || echo false)"
    echo "paths=${#paths[@]}"
  } >>"$GITHUB_OUTPUT"
fi
