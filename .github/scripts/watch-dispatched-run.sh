#!/usr/bin/env bash
#
# Waits for a freshly dispatched workflow run to become visible through the GitHub
# API, then watches it to completion.
#
# `gh workflow run` returns as soon as the dispatch request is accepted, but the run
# itself is often not queryable yet. Calling `gh run watch` right away then fails with
# "failed to get run: HTTP 404: Not Found" before any job has started. Transient API
# errors (5xx, rate limits, a freshly minted token that is not propagated yet) have the
# same effect, so every API call here is retried with exponential backoff.
#
# Usage: watch-dispatched-run.sh <run-id> <owner/repo>
#
# Environment overrides:
#   VISIBILITY_TIMEOUT  seconds to wait for the run to show up (default 300)
#   WATCH_ATTEMPTS      retries of `gh run watch` on transient errors (default 5)
#   WATCH_INTERVAL      seconds between `gh run watch` polls (default 15)
#   INITIAL_DELAY       first backoff delay in seconds (default 2)
#   MAX_DELAY           backoff cap in seconds (default 15)
#   GH_BIN              gh binary to use (default "gh"; overridable for testing)

set -euo pipefail

USAGE="usage: $(basename "$0") <run-id> <owner/repo>"

RUN_ID=${1:?$USAGE}
REPO=${2:?$USAGE}

GH_BIN=${GH_BIN:-gh}
VISIBILITY_TIMEOUT=${VISIBILITY_TIMEOUT:-300}
WATCH_ATTEMPTS=${WATCH_ATTEMPTS:-5}
WATCH_INTERVAL=${WATCH_INTERVAL:-15}
INITIAL_DELAY=${INITIAL_DELAY:-2}
MAX_DELAY=${MAX_DELAY:-15}

log() {
  printf '[watch-dispatched-run] %s\n' "$*" >&2
}

# Warning as a GitHub annotation so retries are visible without digging into the log.
warn() {
  local message=${*//$'\n'/ }
  if [[ -n "${GITHUB_ACTIONS:-}" ]]; then
    printf '::warning::%s\n' "$message"
  else
    log "WARNING: $message"
  fi
}

next_delay() {
  local delay=$(($1 * 2))
  if ((delay > MAX_DELAY)); then
    delay=$MAX_DELAY
  fi
  printf '%s\n' "$delay"
}

# Blocks until the dispatched run is readable through the API. The run is re-read on
# every attempt, so a token that is rejected at first (401) is picked up once it is
# valid instead of failing the job.
wait_for_run_visible() {
  local deadline=$((SECONDS + VISIBILITY_TIMEOUT))
  local delay=$INITIAL_DELAY
  local output

  while true; do
    if output=$("$GH_BIN" run view "$RUN_ID" --repo "$REPO" --json status --jq '.status' 2>&1); then
      log "run $RUN_ID is visible (status: $output)"
      return 0
    fi

    if ((SECONDS >= deadline)); then
      log "run $RUN_ID is still not readable after ${VISIBILITY_TIMEOUT}s, giving up"
      printf '%s\n' "$output" >&2
      return 1
    fi

    warn "run $RUN_ID is not readable yet, retrying in ${delay}s: $output"
    sleep "$delay"
    delay=$(next_delay "$delay")
  done
}

# Watches the run, retrying transient API failures. `gh run watch` also exits non-zero
# when the run concludes unsuccessfully, so the conclusion is looked up before a retry:
# a run that reached a conclusion is reported as is, anything else is retried.
watch_run() {
  local attempt=1
  local delay=$INITIAL_DELAY
  local conclusion

  while true; do
    if "$GH_BIN" run watch "$RUN_ID" --repo "$REPO" --interval "$WATCH_INTERVAL" --exit-status; then
      log "run $RUN_ID finished successfully"
      return 0
    fi

    conclusion=$("$GH_BIN" run view "$RUN_ID" --repo "$REPO" --json status,conclusion \
      --jq 'select(.status == "completed") | .conclusion' 2>/dev/null || true)
    if [[ -n "$conclusion" ]]; then
      if [[ "$conclusion" == "success" ]]; then
        log "run $RUN_ID finished successfully"
        return 0
      fi
      log "run $RUN_ID finished with conclusion: $conclusion"
      return 1
    fi

    if ((attempt >= WATCH_ATTEMPTS)); then
      log "gh run watch failed ${attempt} times with transient errors, giving up"
      return 1
    fi

    warn "gh run watch failed (attempt ${attempt}/${WATCH_ATTEMPTS}), retrying in ${delay}s"
    sleep "$delay"
    delay=$(next_delay "$delay")
    attempt=$((attempt + 1))
  done
}

wait_for_run_visible
watch_run
