#!/usr/bin/env bash
# Trim the Go caches to what this run used, and decide which entries to save.
# Run by the save-ci-caches action as the job's last step.
#
# setup-ci ages every restored file of the Go build cache and the golangci-lint
# cache, and drops a marker before the build starts. Go refreshes an entry's
# mtime on every use, but only when that mtime is more than an hour old, so after
# the build a file still older than the marker was not used by this run.
# golangci-lint's cache is a copy of Go's (internal/go/cache) with the same
# refresh rule. Dropping the unused files keeps an entry at the size of one
# build instead of every package and lint result the job group has ever produced.
#
# See tickets/cache-analysis.md for the sizes and the measurements behind them.
set -euo pipefail

: "${GITHUB_OUTPUT:?GITHUB_OUTPUT is unset; this script runs in CI}"

if [[ -z "${GOCACHE:-}" || -z "${GOMODCACHE:-}" ]]; then
  # setup-ci failed or was skipped, and the job is already reporting why. This
  # step only adds a second, less useful failure if it insists.
  echo "::warning::GOCACHE or GOMODCACHE is unset; setup-ci did not run, so there is nothing to save"
  printf 'save-build=false\nsave-modules=false\n' >>"$GITHUB_OUTPUT"
  exit 0
fi

# The module entry is keyed on go.sum alone, so it only needs writing when the
# restore missed it, and only by the one job that owns it.
save_modules=false
if [[ "${SAVE_GO_MODULES:-false}" == "true" && -n "${GO_MODULES_CACHE_KEY:-}" && "${GO_MODULES_CACHE_HIT:-}" != "true" ]]; then
  save_modules=true
fi

# The entry claims to hold everything go.sum resolves to. Integration alone
# covers about 450 of the repository's 512 module versions, and the jobs it does
# not cover then fetch the difference on every run, so a saver that missed the
# restore lists the test dependencies of every module first. `go mod download`
# would fetch more than a build needs; `go list -deps -test` fetches exactly what
# the build, vet and test steps reach for. `./...` leaves out the tools a go.mod
# declares, which check-tidy runs through `go tool`, so the `tool` pattern lists
# those as well; in a module without tools it only prints a warning. The listing
# succeeding is also what makes the entry safe to publish from a job that later
# failed.
if [[ "$save_modules" == true ]]; then
  module_dirs=()
  while IFS= read -r mod_file; do
    module_dirs+=("$(dirname "$mod_file")")
  done < <(find . -name go.mod -not -path './.git/*' | LC_ALL=C sort)

  echo "Fetching the dependencies of ${#module_dirs[@]} modules before the zips go"
  # shellcheck disable=SC2016 # expanded by the inner bash, not by this one
  if ! nix develop -c bash -c '
    set -euo pipefail
    for dir in "$@"; do
      (cd "$dir" && go list -deps -test ./... >/dev/null && go list -deps tool >/dev/null)
    done
  ' bash "${module_dirs[@]}"; then
    # A partial entry would be restored as an exact hit by every later run and
    # never completed, so the warning is the entry being skipped, not a retry.
    echo "::warning::could not list every module's dependencies; leaving the module cache alone"
    save_modules=false
  fi
fi

# Builds, `go vet`, `go list -m all` and `go mod tidy` read the extracted module
# directories; only `go mod download` needs the zips. The ticket's analysis
# measured every command CI runs against a module cache without them.
modules_before=$(du -sh "$GOMODCACHE" | cut -f1)
zips=0
if [[ -d "$GOMODCACHE/cache/download" ]]; then
  zips=$(find "$GOMODCACHE/cache/download" -type f -name '*.zip' -print -delete | wc -l | tr -d ' ')
fi
modules_after=$(du -sh "$GOMODCACHE" | cut -f1)

save_build=false
if [[ -n "${GO_CACHE_MARKER:-}" && -f "$GO_CACHE_MARKER" ]]; then
  # Both directories go into the build entry, so both are pruned and both count
  # towards whether it has anything new. The lint cache directory exists in
  # every job setup-ci gave a build cache; only lint jobs write to it.
  build_dirs=("$GOCACHE")
  if [[ -n "${GOLANGCI_LINT_CACHE:-}" && -d "$GOLANGCI_LINT_CACHE" ]]; then
    build_dirs+=("$GOLANGCI_LINT_CACHE")
  fi

  for dir in "${build_dirs[@]}"; do
    before=$(du -sh "$dir" | cut -f1)
    unused=$(find "$dir" -type f ! -newer "$GO_CACHE_MARKER" -print -delete | wc -l | tr -d ' ')
    echo "${dir}: ${before} at the end of the job, ${unused} unused files dropped, $(du -sh "$dir" | cut -f1) left"
  done

  # Entries the run added, as opposed to entries it reused. Go refreshes the
  # mtime of everything it uses, so a newer mtime alone would make every PR save
  # on every push; the names recorded at setup time are the ones the restore
  # provided, and a package that changed has an action id that was not in it.
  added=0
  if [[ -n "${GO_CACHE_FILELIST:-}" && -f "$GO_CACHE_FILELIST" ]]; then
    added=$(LC_ALL=C comm -13 "$GO_CACHE_FILELIST" <(find "${build_dirs[@]}" -type f | LC_ALL=C sort) | wc -l | tr -d ' ')
  else
    echo "::warning::no entry list at '${GO_CACHE_FILELIST:-<unset>}'; assuming the run added entries"
    added=1
  fi

  # main writes an entry after every successful run; a PR only when it compiled
  # something new. A run that did not succeed never writes: it may have stopped
  # before the build, and the prune above would have taken the entry down to
  # almost nothing.
  if [[ "${JOB_STATUS:-success}" == "success" ]]; then
    if [[ "$added" -gt 0 || "${GITHUB_REF:-}" == refs/heads/main ]]; then
      save_build=true
    fi
  else
    echo "Job status is '${JOB_STATUS}'; not saving the build cache, since a run that stopped early leaves it pruned"
  fi

  echo "Go build entry: ${added} new files"
else
  echo "::warning::no build-cache marker at '${GO_CACHE_MARKER:-<unset>}'; leaving the Go build cache as it is"
fi

echo "Go module cache: ${modules_before} at the end of the job, ${zips} zips dropped, ${modules_after} left"
echo "save-build=${save_build} save-modules=${save_modules}"

{
  echo "save-build=${save_build}"
  echo "save-modules=${save_modules}"
} >>"$GITHUB_OUTPUT"
