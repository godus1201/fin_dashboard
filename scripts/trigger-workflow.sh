#!/usr/bin/env bash
# Ask GitHub to run the update-data workflow now (workflow_dispatch).
# GitHub's own cron schedule is best-effort and was not firing, so aiserver's cron calls this.
#
#   trigger-workflow.sh live    today's intraday snapshot + deploy   (every 10 min)
#   trigger-workflow.sh full    daily closes + data commit + deploy  (06:20, 07:20, 09:30, 14:20 KST Tue–Sat)
#   trigger-workflow.sh check   verify the token can see the workflow
#
# The token (fine-grained, this repository only, "Actions: Read and write") is read from
# $FIN_DASHBOARD_TOKEN_FILE or ~/.config/fin_dashboard/github_token and is passed to curl
# through stdin, so it never appears in the process list or the log.
set -euo pipefail

MODE="${1:-live}"
REPO="godus1201/fin_dashboard"
WORKFLOW="update-data.yml"
TOKEN_FILE="${FIN_DASHBOARD_TOKEN_FILE:-$HOME/.config/fin_dashboard/github_token}"

log() { echo "$(date '+%F %T %Z') $MODE: $*"; }

if [ ! -r "$TOKEN_FILE" ]; then
  log "token file not found: $TOKEN_FILE"
  exit 2
fi

api() {  # api METHOD PATH [JSON_BODY]  -> prints body, then HTTP status on the last line
  local method="$1" path="$2" body="${3:-}"
  local args=(-sS -K - -X "$method" -w '\n%{http_code}'
    -H "Accept: application/vnd.github+json" -H "X-GitHub-Api-Version: 2022-11-28")
  [ -n "$body" ] && args+=(-H "Content-Type: application/json" --data-raw "$body")
  printf 'header = "Authorization: Bearer %s"\n' "$(tr -d '[:space:]' < "$TOKEN_FILE")" |
    curl "${args[@]}" "https://api.github.com/repos/$REPO/$path"
}

case "$MODE" in
  check)
    out="$(api GET "actions/workflows/$WORKFLOW")"
    code="${out##*$'\n'}"
    if [ "$code" = "200" ]; then log "ok (token can see $WORKFLOW)"; else log "failed: HTTP $code ${out%$'\n'*}"; exit 1; fi
    ;;
  live|full)
    out="$(api POST "actions/workflows/$WORKFLOW/dispatches" "{\"ref\":\"main\",\"inputs\":{\"mode\":\"$MODE\"}}")"
    code="${out##*$'\n'}"
    if [ "$code" = "204" ]; then log "dispatched"; else log "failed: HTTP $code ${out%$'\n'*}"; exit 1; fi
    ;;
  *)
    echo "usage: $0 live|full|check" >&2
    exit 64
    ;;
esac
