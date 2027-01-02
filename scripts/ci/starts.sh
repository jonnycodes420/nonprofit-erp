#!/usr/bin/env bash
# scripts/ci/starts.sh · THE WEB SERVER AND THE WORKER START ON THE NODE IN PATH, AND ANSWER /health.
#
# Railway runs the newest LTS Node and the suites run on 22. On 2 Jan 2027 a file order that Node 22 allows ended the
# server at start-up on Node 26, and every deploy to staging was refused with GitHub all green. ci.yml's `starts` job runs
# this on Railway's Node before a change merges. The worker is the same files entered by another door, so both are started.
#
# Usage: DATABASE_URL=<a scratch database on this machine> bash scripts/ci/starts.sh
# Fails when either one ends, or gives no /health within 90 seconds, and prints what it said.
set -uo pipefail
cd "$(dirname "$0")/../.."
case "${DATABASE_URL:-}" in
  *@localhost:*|*@127.0.0.1:*) ;;
  *) echo "starts: DATABASE_URL must be a scratch database on this machine"; exit 2 ;;
esac
PORT="${STARTS_PORT:-5690}"
LOG=$(mktemp)
echo "Node $(node -v)"
for entry in server.js worker.js; do
  PORT=$PORT DB_SSL=disable TEST_MODE=1 DISABLE_BACKGROUND_TICKS=1 JWT_SECRET=starts-only \
    RESEND_API_KEY=re_dummy_local RESEND_BASE_URL=http://localhost:5602 \
    STRIPE_SECRET_KEY=sk_test_dummy STRIPE_API_BASE=http://localhost:5603 \
    STRIPE_BILLING_SECRET_KEY=sk_test_dummy STRIPE_BILLING_API_BASE=http://localhost:5604 \
    node "$entry" > "$LOG" 2>&1 &
  pid=$!
  up=""
  for _ in $(seq 90); do
    kill -0 "$pid" 2>/dev/null || break
    if curl -fsS --noproxy localhost -o /dev/null "http://localhost:$PORT/health" 2>/dev/null; then up=1; break; fi
    sleep 1
  done
  # Up, and still up a moment later: what it loads after it starts to listen counts too.
  [ -n "$up" ] && sleep 3 && { kill -0 "$pid" 2>/dev/null || up=""; }
  kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
  if [ -z "$up" ]; then
    tail -60 "$LOG"
    echo "::error title=$entry does not start on Node $(node -v)::Railway runs this Node, so staging would refuse this build. What it said is above."
    exit 1
  fi
  echo "$entry starts and answers /health"
done
