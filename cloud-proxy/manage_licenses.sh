#!/usr/bin/env bash
# Lumus License Kill-Switch CLI
# Requires env vars: LUMUS_PROXY_URL and LUMUS_ADMIN_SECRET
#
# Usage:
#   ./manage_licenses.sh create "Bismi Cashew" 10 operations 35
#   ./manage_licenses.sh pause LUMUS-BISMI-A1B2C3D4
#   ./manage_licenses.sh resume LUMUS-BISMI-A1B2C3D4 30
#   ./manage_licenses.sh status LUMUS-BISMI-A1B2C3D4
#   ./manage_licenses.sh list

set -euo pipefail

if [[ -z "${LUMUS_PROXY_URL:-}" || -z "${LUMUS_ADMIN_SECRET:-}" ]]; then
  echo "Set LUMUS_PROXY_URL and LUMUS_ADMIN_SECRET first." >&2
  echo "Example: export LUMUS_PROXY_URL=https://lumus-cloud-proxy.<you>.workers.dev" >&2
  echo "         export LUMUS_ADMIN_SECRET=<your-admin-secret>" >&2
  exit 1
fi

CMD="${1:-}"
ENDPOINT="${LUMUS_PROXY_URL%/}/v1/admin/license"

case "$CMD" in
  create)
    COMPANY="${2:?Company name required}"
    SEATS="${3:-10}"
    PLAN="${4:-operations}"
    DAYS="${5:-35}"
    PAYLOAD=$(printf '{"action":"create","company":"%s","seats":%s,"plan":"%s","days":%s}' "$COMPANY" "$SEATS" "$PLAN" "$DAYS")
    ;;
  pause)
    KEY="${2:?License key required}"
    PAYLOAD=$(printf '{"action":"pause","key":"%s"}' "$KEY")
    ;;
  resume)
    KEY="${2:?License key required}"
    EXTEND="${3:-30}"
    PAYLOAD=$(printf '{"action":"resume","key":"%s","extendDays":%s}' "$KEY" "$EXTEND")
    ;;
  status)
    KEY="${2:?License key required}"
    PAYLOAD=$(printf '{"action":"status","key":"%s"}' "$KEY")
    ;;
  list)
    PAYLOAD='{"action":"list"}'
    ;;
  *)
    echo "Usage: $0 {create|pause|resume|status|list} ..." >&2
    exit 1
    ;;
esac

curl -sS -X POST "$ENDPOINT" \
  -H "Content-Type: application/json" \
  -H "X-Admin-Secret: $LUMUS_ADMIN_SECRET" \
  -d "$PAYLOAD" | python3 -m json.tool
