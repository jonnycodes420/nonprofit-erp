#!/usr/bin/env bash
# tests/shard.sh — CHORE-2. ONE SHARD: its own database, its own server, its
# own ports, and the suites it was given.
#
# run-all.sh is still the entry point. When it shards, it calls this file once
# per shard, in parallel, and then aggregates. Nothing here decides WHICH
# suites run — that is run-all.sh's job — so a sharded run and a serial run
# execute exactly the same list.
#
# WHY A DATABASE PER SHARD, AND NOT A SCHEMA PER SHARD
# Suites delete by `org_id` and several delete whole tables; two shards sharing
# one database would delete each other's fixtures and report it as a product
# bug. That failure mode is already documented (CLAUDE.md, "Separate database
# per worktree") and it is the same rule one level down.
#
# WHY A SERVER PER SHARD
# The suites talk to $BASE over HTTP and several of them drive ops routes that
# mutate server state. One server for six shards would serialise them behind
# its own event loop and interleave their sweeps.
#
# PORTS. Shard n (1-based) gets a block of ten from PORT_BASE (default 5700):
#   api = 5700+10n · sink = +1 · stripe = +2 · billing = +3 · preview = +4
# Nothing in the block collides with the documented worktree ports (5601,
# 59xx) or with the donor-accounts child server's fixed :5611.
#
# FIX-15 · TWO WORKTREES AT ONCE. The database prefix and the port base both
# come from run-all.sh, which derives them from the worktree (see its
# "WORKTREE IDENTITY" block). The defaults below are only for a hand-run shard.
#
# CI-SPEED-2 · TWO LANES ON ONE MACHINE. CI gives each shard a runner of its own, with four cores, and one suite at a
# time left most of them idle. run-all.sh (LANES=2) starts this file once per lane: SHARD_LANE of SHARD_LANES, each with
# its own database, server, preview and port block (SHARD_SLOT), and both take the next suite from the shard's one list,
# longest first. A `// battery: solo` suite (it measures time) waits until every other lane has stopped, its server
# too, and runs in lane 1 alone. FIX-129: in CI each lane has its own Postgres too (SHARD_PGPORT; tests/lib/lane-db.sh
# says why), and a lane whose server and suites don't name the same one refuses to start.
# Each suite's row says its lane and when it started, so a run's order can be read back.
#
# Usage (run-all.sh does this for you):
#   SHARD_N=1 SHARD_SUITES="tasks greeting" bash tests/shard.sh
#
# Emits: $SHARD_OUT/shard-<n>.json  — one line per suite: name, rc, secs, last
set -u
cd "$(dirname "$0")/.."

N="${SHARD_N:?SHARD_N is required}"
SUITES_IN="${SHARD_SUITES:-}"
OUT="${SHARD_OUT:-/tmp/steward-shards}"
PORT_BASE="${SHARD_PORT_BASE:-5700}"
PGHOSTP="${SHARD_PGPORT:-5544}"
PGUSER_="${SHARD_PGUSER:-steward}"
LANE="${SHARD_LANE:-1}"; LANES="${SHARD_LANES:-1}"
SLOT="${SHARD_SLOT:-$N}"                                  # which block of ten ports
TAG="$N"; [ "$LANE" -gt 1 ] && TAG="$N-lane$LANE"          # this lane's files
DBNAME="${SHARD_DB_PREFIX:-steward_shard_}$N"; [ "$LANE" -gt 1 ] && DBNAME="${DBNAME}_lane$LANE"
RESULT="$OUT/shard-$N.json"; [ "$LANES" -gt 1 ] && RESULT="$OUT/lane-$N-$LANE.json"
KEEP_DB="${SHARD_KEEP_DB:-0}"

api=$((PORT_BASE + 10 * SLOT))
sink=$((api + 1)); stripe=$((api + 2)); billing=$((api + 3)); preview=$((api + 4))
# FIX-11 Part 5 — the stand-in for Resend's RECEIVING api, which is a different
# API from the one RESEND_BASE_URL points at (that is the mail sink). Inside
# this shard's own block, so three shards do not fight over one port.
recv=$((api + 7))
# INT-BUILD-1 — the stand-in for Google Calendar, which intb1-calendar-store
# answers on. Inside this shard's block like every other mock.
cal=$((api + 8))
mkdir -p "$OUT"
LOGDIR="${SUITE_LOG_DIR:-/tmp/steward-suite-logs}/shard-$N"
mkdir -p "$LOGDIR"
[ "$LANES" -gt 1 ] || rm -f "$LOGDIR"/*.log 2>/dev/null || true   # (with lanes, run-all.sh clears it before the first starts)
SERVER_LOG="$OUT/server-$TAG.log"

say() { echo "[shard $TAG] $*"; }

# ── the database ───────────────────────────────────────────────────────────
# FRESH each run: a shard that inherits yesterday's rows is a shard whose
# green means nothing. `dropdb --if-exists` then `createdb`; the server's boot
# builds the whole schema and the demo seed (db.js's schema_meta fast path
# does NOT apply to a brand-new database, which is what we want here).
if [ "${SHARD_REUSE_DB:-0}" != "1" ]; then
  dropdb -h localhost -p "$PGHOSTP" -U "$PGUSER_" --if-exists "$DBNAME" >/dev/null 2>&1 || true
  createdb -h localhost -p "$PGHOSTP" -U "$PGUSER_" "$DBNAME" || { say "could not create $DBNAME"; exit 2; }
fi
DBURL="postgresql://${PGUSER_}@localhost:${PGHOSTP}/${DBNAME}"

# ── FIX-42 · THE TEST CLOCK ────────────────────────────────────────────────
# STEWARD_TEST_NOW=<ISO instant> runs this shard as if it were that instant:
# tests/clock.js is preloaded into the server and every suite (NODE_OPTIONS),
# and this shard's own database answers now() from the same clock (a now() in
# a schema that sits ahead of pg_catalog on the search_path). That is how a
# suite is proved at 00:30, 21:00 and noon New York without touching the
# machine's clock. CURRENT_DATE and CURRENT_TIMESTAMP are keywords, not
# functions, and still read the real clock. Unset: nothing changes.
if [ -n "${STEWARD_TEST_NOW:-}" ]; then
  off_ms=$(node -e 'const t=Date.parse(process.argv[1]);if(!Number.isFinite(t))process.exit(1);process.stdout.write(String(t-Date.now()))' "$STEWARD_TEST_NOW") \
    || { say "STEWARD_TEST_NOW is not an instant: $STEWARD_TEST_NOW"; exit 2; }
  psql -q -h localhost -p "$PGHOSTP" -U "$PGUSER_" -d "$DBNAME" -v ON_ERROR_STOP=1 >/dev/null <<SQL || { say "could not install the test clock in $DBNAME"; exit 2; }
CREATE SCHEMA IF NOT EXISTS testclock;
CREATE OR REPLACE FUNCTION testclock.now() RETURNS timestamptz LANGUAGE sql STABLE
  AS \$\$ SELECT pg_catalog.now() + interval '$off_ms milliseconds' \$\$;
-- FIX-57: the bid path reads clock_timestamp() (routes/auctions.js), and an
-- unmoved one read every pinned auction as "not open yet".
CREATE OR REPLACE FUNCTION testclock.clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE
  AS \$\$ SELECT pg_catalog.clock_timestamp() + interval '$off_ms milliseconds' \$\$;
ALTER DATABASE "$DBNAME" SET search_path = public, testclock, pg_catalog;
SQL
  export TEST_MODE=1 STEWARD_TEST_OFFSET_MS="$off_ms" NODE_OPTIONS="${NODE_OPTIONS:-} -r $(pwd)/tests/clock.js"
  say "test clock: $STEWARD_TEST_NOW (database offset ${off_ms}ms)"
fi
# CI's Postgres runs in UTC and the scratch one in New York; STEWARD_TEST_DB_TZ=UTC
# makes this shard's database answer the way CI's does (a session's TO_CHAR and
# ::date read this zone).
if [ -n "${STEWARD_TEST_DB_TZ:-}" ]; then
  psql -q -h localhost -p "$PGHOSTP" -U "$PGUSER_" -d "$DBNAME" -v ON_ERROR_STOP=1 \
    -c "ALTER DATABASE \"$DBNAME\" SET timezone = '$STEWARD_TEST_DB_TZ'" >/dev/null || { say "could not set the database zone"; exit 2; }
fi

# ── the server ─────────────────────────────────────────────────────────────
# The boot env is the one documented in this file's sibling run-all.sh header,
# with every port moved into this shard's block. CORS_ORIGIN points at THIS
# shard's preview, because the browser legs fetch cross-origin and a mismatch
# reads as a broken app rather than a missing variable.
start_server() {
  DATABASE_URL="$DBURL" DB_SSL="${DB_SSL:-disable}" JWT_SECRET=local-test-secret \
  PORT="$api" TEST_MODE=1 SESSION_CACHE_TTL_MS=0 RESEND_API_KEY=re_dummy_local \
  RESEND_BASE_URL="http://localhost:$sink" DEMO_SMTP_FROM=noreply@stewardapp.dev \
  STRIPE_SECRET_KEY=sk_test_dummy STRIPE_WEBHOOK_SECRET=whsec_localtest \
  INTUIT_API_BASE="http://localhost:$((api + 5))" XERO_API_BASE="http://localhost:$((api + 6))" \
  PAYPAL_WEBHOOK_ID="$(node -e 'process.stdout.write(require("./tests/fixtures/paypal-webhook-test-key").WEBHOOK_ID)')" \
  PAYPAL_WEBHOOK_TEST_CERT="$(node -e 'process.stdout.write(require("./tests/fixtures/paypal-webhook-test-key").PUBLIC_PEM)')" \
  RESEND_WEBHOOK_SECRET=whsec_YnVpbGQ5NC1sb2NhbC13ZWJob29rLXNlY3JldCE= \
  STRIPE_API_BASE="http://localhost:$stripe" \
  DONOR_ACCOUNTS_ENABLED=1 NETWORK_SIGNUP_ENABLED=1 \
  MIGC_CONTACT_EMAIL=migc-contact@example.org MIGC_EMAIL_FROM=noreply@stewardapp.dev \
  DISABLE_BACKGROUND_TICKS=1 CORS_ORIGIN="http://localhost:$preview" \
  STEWARD_CREDENTIAL_KEY="${STEWARD_CREDENTIAL_KEY:-local-scratch-credential-key-0123456789}" \
  FOUNDER_EMAIL=jonathan@stewardapp.dev \
  STRIPE_BILLING_SECRET_KEY=sk_test_dummy \
  STRIPE_BILLING_API_BASE="http://localhost:$billing" \
  STRIPE_PRICE_FOUNDING=price_test_founding STRIPE_PRICE_T1000_MONTHLY=price_test_t1000m \
  STRIPE_PRICE_B500_MONTHLY=price_test_b500m STRIPE_PRICE_B500_YEARLY=price_test_b500y STRIPE_PRICE_B500_SETUP=price_test_b500s STRIPE_PRICE_B1000_MONTHLY=price_test_b1000m STRIPE_PRICE_B1000_YEARLY=price_test_b1000y STRIPE_PRICE_B1000_SETUP=price_test_b1000s STRIPE_PRICE_B2500_MONTHLY=price_test_b2500m STRIPE_PRICE_B2500_YEARLY=price_test_b2500y STRIPE_PRICE_B2500_SETUP=price_test_b2500s \
  STRIPE_PRICE_R500_MONTHLY=price_test_r500m STRIPE_PRICE_R500_YEARLY=price_test_r500y STRIPE_PRICE_R500_SETUP=price_test_r500s STRIPE_PRICE_R2500_MONTHLY=price_test_r2500m STRIPE_PRICE_R2500_YEARLY=price_test_r2500y STRIPE_PRICE_R2500_SETUP=price_test_r2500s \
  STRIPE_PRICE_R10000_MONTHLY=price_test_r10000m STRIPE_PRICE_R10000_YEARLY=price_test_r10000y STRIPE_PRICE_R10000_SETUP=price_test_r10000s STRIPE_PRICE_R25000_MONTHLY=price_test_r25000m STRIPE_PRICE_R25000_YEARLY=price_test_r25000y STRIPE_PRICE_R25000_SETUP=price_test_r25000s \
  STRIPE_PRODUCT_B500=prod_test_steward STRIPE_PRODUCT_B1000=prod_test_steward STRIPE_PRODUCT_B2500=prod_test_steward STRIPE_PRODUCT_R500=prod_test_steward STRIPE_PRODUCT_R2500=prod_test_steward STRIPE_PRODUCT_R10000=prod_test_steward \
  STRIPE_PRICE_CORE=price_test_core STRIPE_PRICE_TEAM=price_test_team \
  INBOUND_EMAIL_ENABLED=1 INBOUND_EMAIL_DOMAIN=log.stewardapp.dev \
  INBOUND_EMAIL_SECRET=local-inbound-secret \
  FLEET_WALK_KEY_SHA256=dab1ab2996b2c252ae832c9c2bbd0002d7395caf1b2d294f530321f1404170d0 \
  RESEND_RECEIVING_BASE_URL="http://localhost:$recv" \
  GOOGLE_CALENDAR_API_BASE="http://localhost:$cal" \
  GMAIL_API_BASE="http://localhost:$cal" GRAPH_API_BASE="http://localhost:$cal" \
  MAILCHIMP_API_BASE="http://localhost:$cal/mailchimp/3.0" \
  GIVEBUTTER_API_BASE="http://localhost:$cal/givebutter/v1" ZEFFY_API_BASE="http://localhost:$cal/zeffy/api/v1" \
  SQUARE_API_BASE="http://localhost:$cal/square/v2" \
  PAYPAL_API_BASE="http://localhost:$cal/paypal" \
  CONSTANT_CONTACT_API_BASE="http://localhost:$cal/constantcontact/v3" \
  HUBSPOT_API_BASE="http://localhost:$cal/hubspot" HUBSPOT_PRIVATE_APP_TOKEN=hs_test_local \
  STALL_WATCH_FILE="$OUT/requests-$TAG.json" node -r ./tests/lib/openRequests.js server.js >"$SERVER_LOG" 2>&1 &
  echo $!
}
SRV_PID=$(start_server)

PREV_PID=""
# The browser legs need the built client served on this shard's own port, with
# the API rewrites pointed at this shard's API. CI-2: the dist is this shard's
# own, built for its API (run-all.sh says where, in STEWARD_DIST), and the
# suites read the same variable (tests/lib/dist.js).
export STEWARD_DIST="${STEWARD_DIST:-client/dist}"
if [ -f "$STEWARD_DIST/index.html" ] && [ "${SHARD_PREVIEW:-1}" = "1" ]; then
  API="http://localhost:$api" PORT="$preview" node scripts/ci/local-preview.js >"$OUT/preview-$TAG.log" 2>&1 &
  PREV_PID=$!
fi

# stop_server PID: ask, give it five seconds to finish what it is doing, ask again (server/shared/lifecycle.js: a second
# signal ends it at once), and return when it has GONE. `wait` can't do this: the server was started inside $( ), so it is
# not this shell's child and `wait` came straight back. On a slow machine the server was then still building its indexes,
# the database could not be dropped, and the next run under the same name found it there (fix15-two-worktrees, main, 28 Dec).
running() { case "$(ps -o stat= -p "$1" 2>/dev/null)" in ""|Z*) return 1;; esac; }
stop_server() {
  local i
  kill "$1" 2>/dev/null || true
  for i in $(seq 1 100); do
    running "$1" || return 0
    [ "$i" = 50 ] && { kill "$1" 2>/dev/null || true; }
    sleep 0.1
  done
  kill -9 "$1" 2>/dev/null || true
}

cleanup() {
  # Quietly: a killed background job prints "Terminated" to the shell's own
  # stderr, which in a six-way parallel run is six lines of noise around the
  # one summary that matters.
  [ -n "${SRV_PID:-}" ] && stop_server "$SRV_PID"
  [ -n "${PREV_PID:-}" ] && { kill "$PREV_PID" 2>/dev/null || true; }
  wait "$PREV_PID" 2>/dev/null || true
  if [ "$KEEP_DB" != "1" ] && [ "${SHARD_REUSE_DB:-0}" != "1" ]; then
    dropdb -h localhost -p "$PGHOSTP" -U "$PGUSER_" --if-exists "$DBNAME" >/dev/null || say "could not drop $DBNAME; it is still there"
  fi
}
trap cleanup EXIT

# Wait for the schema build. A brand-new database runs the full DDL, which is
# the slowest part of a shard's start-up; 180s is generous on purpose, because
# a timeout here would be reported as a suite failure and it is not one.
ready=0
for _ in $(seq 1 180); do
  if curl -sf "http://localhost:$api/health" >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
if [ "$ready" -ne 1 ]; then
  say "server did not come up on :$api — see $SERVER_LOG"
  tail -30 "$SERVER_LOG" || true
  printf '{"shard":%s,"error":"server did not start","suites":[]}\n' "$N" >"$RESULT"
  exit 2
fi

export BASE="http://localhost:$api"
export APP_URL="http://localhost:$preview"
# What a stalled suite's report asks (tests/lib/stallReport.js): this lane's server.
export STALL_SERVER_PID="$SRV_PID" STALL_WATCH_FILE="$OUT/requests-$TAG.json"

# FLAKE-3 · NEVER HALF-READY. A browser suite started before this shard's
# preview answers fails with "connection refused", which reads as a broken app
# (CI-SPEED-1 found `npm run affected` doing exactly that). The preview gets
# 60 s to answer. Under `npm run affected` (SHARD_BROWSER_SUITES names its
# browser suites), a browser suite with no ready preview is skipped, saying so,
# and CI runs it; anywhere else the suite runs and its own failure says why.
browser_unready=""
if [ -n "$PREV_PID" ]; then
  pready=0
  for _ in $(seq 1 60); do
    if curl -sf -o /dev/null "http://localhost:$preview/" 2>/dev/null; then pready=1; break; fi
    kill -0 "$PREV_PID" 2>/dev/null || break
    sleep 1
  done
  if [ "$pready" -ne 1 ]; then browser_unready="the client preview on :$preview never answered (see $OUT/preview-$TAG.log)"; say "$browser_unready"; fi
else
  browser_unready="no client preview was started for it (no build at $STEWARD_DIST, or SHARD_PREVIEW=0)"
fi
export DATABASE_URL="$DBURL"
. tests/lib/lane-db.sh
if ! lane_why=$(lane_db_agrees "$DBURL" "$DATABASE_URL"); then
  say "refusing to start: $lane_why"
  printf '{"shard":%s,"error":"refused to start: %s","suites":[]}\n' "$N" "$lane_why" >"$RESULT"
  exit 2
fi
# FIX-11 Part 5 — the inbound suite stands up its own Resend-receiving mock and
# binds THIS port, which is the one the server above was told to call. Without
# these three the suite skips, and a suite that skips in CI is coverage that is
# not there (GTM-1a A).
export INBOUND_EMAIL_SECRET=local-inbound-secret
export INBOUND_EMAIL_DOMAIN=log.stewardapp.dev
export RESEND_RECV_PORT="$recv"
export DB_SSL="${DB_SSL:-disable}"
export SINK_PORT="$sink"
export STRIPE_MOCK_PORT="$stripe"
export BILLING_MOCK_PORT="$billing"
# INT-2 — the accounting-system mock this shard's server was told to call. It
# lives inside the shard's own block of ten (+5/+6), like every other mock.
export BOOKKEEPING_MOCK_PORT="$((api + 5))"
export XERO_MOCK_PORT="$((api + 6))"
export CALENDAR_MOCK_PORT="$cal"
# MAILCHIMP-1: the Mailchimp stand-in shares the calendar mock's port (suites
# in a shard run one at a time) under its own /mailchimp path.
export MAILCHIMP_MOCK_PORT="$cal"
# CONNECT-2: Givebutter, Zeffy, Square and Constant Contact stand-ins share it
# too, each under its own path (tests/connect2/).
export CONSTANT_CONTACT_MOCK_PORT="$cal"
export HUBSPOT_MOCK_PORT="$cal"   # CLOSE-1: the HubSpot stand-in (tests/close1-hubspot.test.js)
# FIX-15 — the two suites that boot server.js IN-PROCESS (tenant-matrix,
# fix11-audit-trail) used fixed ports, :5697 and :5698, which two worktrees'
# batteries both bound. Suites run serially inside a shard, so both share the
# last free port of this shard's block.
export MATRIX_PORT="$((api + 9))"
export AUDIT_PORT="$((api + 9))"

# ── THE DEMO SEED ──────────────────────────────────────────────────────────
# FIVE suites read the demo org, not one: demo-shape, fix3-c-demo-people,
# fix3-c-demo-giving, fix1-walk and script-guards. Serially they all shared
# the single seed run-all.sh did up front; sharded, each shard has its OWN
# database, so EVERY shard holding any of them has to seed its own.
#
# The first cut of this seeded only for demo-shape, and fix3-c-demo-giving
# landed in another shard and failed with "the demo org is not seeded" —
# which reads as a product bug and was an environment one.
#
# The list is derived, not hand-kept: a suite needs the demo if it names the
# demo org or says so itself. A seed that fails is a loud line, never a skip.
needs_demo=0
for name in $SUITES_IN; do
  f="tests/${name%@*}.test.js"
  [ -f "$f" ] || continue
  if grep -qE 'org_b72demo|the demo org is not seeded|run-all seeds it before the battery|seed-demo' "$f" 2>/dev/null; then needs_demo=1; break; fi
done
if [ "$needs_demo" -eq 1 ] && [ "${DEMO_SEEDED:-}" != "1" ]; then
  if node scripts/ci/seed-demo.js >"$LOGDIR/seed-demo-$TAG.log" 2>&1; then
    say "seeded the demo org"
  else
    say "seed-demo FAILED — see $LOGDIR/seed-demo-$TAG.log"
    tail -5 "$LOGDIR/seed-demo-$TAG.log" || true
  fi
fi

# NUMBERS-6: the orgs that exist before the first suite (the boot fixture and the
# demo), so the after-battery check reads only the orgs the suites made.
psql -q -At -h localhost -p "$PGHOSTP" -U "$PGUSER_" -d "$DBNAME" -c "SELECT id FROM orgs" >"$OUT/orgs-before-$TAG.txt" 2>/dev/null || : >"$OUT/orgs-before-$TAG.txt"

# ── the suites ─────────────────────────────────────────────────────────────
# Serial within a shard, deliberately: the parallelism is the shard, and two
# suites in one process tree sharing one database is the collision this whole
# file exists to avoid.
#
# FLAKE-4 · ONE RETRY, NAMED. A suite that fails runs once more, here, in the
# same shard (tests/lib/run-suite.sh). A real bug fails twice and the job is
# red as before; a flake passes the second time, the job is green, and the
# suite is written down ("flaky": true in this shard's result, then flaky.json,
# the PR comment and the nightly list). Never retried: tenant-matrix, security,
# any suite tagged @no-retry (tests/lib/retryPolicy.js), or anything under
# SHARD_RETRY=0.
. tests/lib/run-suite.sh
rows=""
# The lanes share one list. A lane takes suite k by making its folder, which only one of them can.
CLAIMS="$OUT/claims-$N"
take() { [ "$LANES" -eq 1 ] || mkdir "$CLAIMS/$1" 2>/dev/null; }
others_over() { local l; for l in $(seq 2 "$LANES"); do [ -e "$OUT/lane-$N-$l.over" ] || return 1; done; }
k=0; alone=0
for name in $SUITES_IN; do
  k=$((k + 1))
  if [ "$LANES" -gt 1 ] && [[ " ${SHARD_SOLO:-} " == *" $name "* ]]; then
    [ "$LANE" -eq 1 ] || continue
    if [ "$alone" -eq 0 ]; then until others_over; do sleep 1; done; alone=1; say "every other lane has stopped; the timed suites run alone"; fi
  fi
  take "$k" || continue
  file="tests/${name%@*}.test.js"                          # import-systems@neon is one part of import-systems
  if [ -n "$browser_unready" ] && [ -n "${SHARD_BROWSER_SUITES:-}" ] && [[ " $SHARD_BROWSER_SUITES " == *" $name "* ]]; then
    say "skip $name: a browser suite, and $browser_unready. CI will run it."
    rows="$rows{\"name\":\"$name\",\"rc\":0,\"secs\":0,\"skips\":1,\"legSkips\":1,\"last\":\"skipped: $browser_unready. CI will run it.\"},"
    continue
  fi
  if [ ! -f "$file" ]; then
    rows="$rows{\"name\":\"$name\",\"rc\":0,\"secs\":0,\"missing\":true,\"last\":\"missing\"},"
    continue
  fi
  log="$LOGDIR/${name}.log"
  t0=$(date +%s)
  run_suite "$name" "$file" "$log"
  rc=$SUITE_RC
  t1=$(date +%s)
  secs=$((t1 - t0))
  last=$(tail -1 "$log" | tr -d '\r' | sed 's/\\/\\\\/g; s/"/\\"/g' | cut -c1-300)
  # `grep -c` PRINTS 0 and EXITS 1 when it matches nothing, so `|| echo 0`
  # appends a SECOND zero and the JSON line below becomes unparseable — the
  # shard then reads to the reporter as "produced no result" and a green run
  # is announced as a broken one. `|| true` keeps the count it already printed.
  skips=$(grep -c "SKIP" "$log" 2>/dev/null || true); skips=${skips:-0}
  # GTM-1a A — a LEG skip is the whole browser half of a suite not running,
  # and it is the only kind that makes a pass count incomparable. An
  # informational SKIP inside a suite (smoke-walk names a tab hidden from the
  # CRM for that org) is the suite working, and must not buy an exemption
  # from the count ratchet. helpers' browserLegOrSkip prints the marker.
  legskips=$(grep -c "\[leg-skip\]" "$log" 2>/dev/null || true); legskips=${legskips:-0}
  # ONE SUMMARY. scripts/ci/shard-report.js prints every suite once, at the end,
  # in name order — six shards interleaving their own PASS lines is not a
  # summary, it is six of them. A FAILURE still shows the moment it happens,
  # because waiting six minutes to learn something broke in the first ten
  # seconds is its own kind of slow.
  if [ "$rc" -ne 0 ]; then
    printf "  \033[31mFAIL\033[0m  [%s] %-26s %4ss  %s\n" "$N" "$name" "$secs" "$last"
    # FLAKE-3: a suite named more than once (the Repeat workflow) keeps each red run's log
    reds=$((${reds:-0} + 1)); cp "$log" "$LOGDIR/${name}.red-${reds}.log" 2>/dev/null || true
  fi
  retry=""
  if [ "$SUITE_TRIES" -gt 1 ]; then
    first=$(printf '%s' "$SUITE_FIRST_LAST" | sed 's/\\/\\\\/g; s/"/\\"/g')
    retry=",\"tries\":$SUITE_TRIES,\"flaky\":$([ "$SUITE_FLAKY" -eq 1 ] && echo true || echo false),\"firstLast\":\"$first\""
  fi
  [ "$LANES" -gt 1 ] && retry="$retry,\"lane\":$LANE,\"at\":$t0"
  # SIGNAL-1: the first run's first failing line (already JSON-safe), and a red
  # suite's own, so the merge report names the error, not only the tally.
  [ -n "$SUITE_FIRST_ERR" ] && retry="$retry,\"firstErr\":\"$SUITE_FIRST_ERR\""
  [ "$rc" -ne 0 ] && retry="$retry,\"err\":\"$(first_err "$log")\""
  [ "$SUITE_STALLED" -eq 1 ] && retry="$retry,\"stalled\":true"
  rows="$rows{\"name\":\"$name\",\"rc\":$rc,\"secs\":$secs,\"skips\":$skips,\"legSkips\":$legskips,\"last\":\"$last\"$retry},"
done

# NUMBERS-6 · after the suites, every org they made still adds up: the stored
# totals, First/Largest/Last and no row pointing at a removed gift
# (scripts/ci/after-battery-numbers.js). Red here fails the shard. SHARD_NUMBERS_CHECK=0 skips it.
nb='"numbers":null'
if [ "${SHARD_NUMBERS_CHECK:-1}" = "1" ]; then
  nb_rc=0
  node scripts/ci/after-battery-numbers.js --before "$OUT/orgs-before-$TAG.txt" >"$LOGDIR/after-battery-numbers${TAG#$N}.log" 2>&1 || nb_rc=$?
  nb_last=$(tail -1 "$LOGDIR/after-battery-numbers${TAG#$N}.log" | tr -d '\r' | sed 's/\\/\\\\/g; s/"/\\"/g' | cut -c1-300)
  [ "$nb_rc" -ne 0 ] && printf "  \033[31mFAIL\033[0m  [%s] %-26s %s\n" "$N" "after-battery numbers" "$nb_last"
  nb="\"numbers\":{\"rc\":$nb_rc,\"last\":\"$nb_last\"}"
fi
printf '{"shard":%s,"api":%s,"db":"%s","suites":[%s],%s}\n' "$N" "$api" "$DBNAME" "${rows%,}" "$nb" >"$RESULT"
