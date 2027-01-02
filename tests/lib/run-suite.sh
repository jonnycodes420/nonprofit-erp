# tests/lib/run-suite.sh · FLAKE-4. RUN ONE SUITE, AND A FAILED ONE ONCE MORE.
#
# Sourced by tests/shard.sh. `run_suite <name> <file> <log>` runs the suite
# with its output in <log>. If it fails and tests/lib/retryPolicy.js allows it,
# the first run's log is kept as <name>.try1.log and the suite runs again in
# the same shard, against the same server and database:
#   · passes the second time → green, and named: SUITE_FLAKY=1 and the line
#     "FLAKY: <name> passed on retry" (flaky.json and the PR comment read it)
#   · fails the second time  → red, as before
# Never retried: tenant-matrix, security, any suite tagged @no-retry, and
# anything at all when SHARD_RETRY=0 (the Repeat workflow counts every red).
# A suite tagged @retry-reseeds-demo writes to the demo org (smoke-walk's
# every-control leg clicks, and its clicks save), so its second run would read
# the first run's leftovers, not the demo as seeded. Before that suite's retry
# the demo is seeded again (scripts/ci/seed-demo.js drops and rebuilds it, and
# the shard's suites run one at a time, so nothing else is reading it). A seed
# that fails is said, and the retry still runs. RETRY_RESEED_CMD overrides the
# command (tests/flake4-retry.test.js uses it).
#
# A suite that hangs is stopped at its own time limit (tests/lib/suiteLimit.js):
# SUITE_RC=124, SUITE_STALLED=1, never retried, and its log's last line is
# "STALLED: <name> ...". The limit covers the retry too.
#
# Sets: SUITE_RC SUITE_TRIES SUITE_FLAKY SUITE_FIRST_LAST SUITE_FIRST_ERR SUITE_NO_RETRY SUITE_STALLED
#
# SIGNAL-1: SUITE_FIRST_ERR is the first run's first failing line (a FAIL
# assertion or a thrown error), so the merge report can show what went wrong
# the first time, not only the tally. A pass on the retry is red in the report.
RUN_SUITE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# The first failing line of a suite's log, one line, no colour, JSON-safe. script-guards marks a failure with ✗.
first_err() {
  sed $'s/\033\\[[0-9;]*m//g' "$1" 2>/dev/null \
    | grep -m1 -E '(^|[^A-Za-z])FAIL[[:space:]]|^[[:space:]]*✗ |SUITE ERROR|Error:|Timeout [0-9]+ms' \
    | tr -d '\000-\010\013-\037' | tr '\t' ' ' \
    | sed 's/^[[:space:]]*//' | cut -c1-300 | sed 's/\\/\\\\/g; s/"/\\"/g'
}

# Every failing line of a log (30 at most), for the job's own log: the retry overwrites the suite's log, and the kept copy is
# only in the artifact. import4-layers failed one check of 79 on 29 Dec, and nobody could read which.
first_fails() {
  sed $'s/\033\\[[0-9;]*m//g' "$1" 2>/dev/null | grep -a -E '(^|[^A-Za-z])FAIL[[:space:]]|^[[:space:]]*✗ |SUITE ERROR|Error:|Timeout [0-9]+ms' | head -30 | cut -c1-1500 | sed 's/^[[:space:]]*/    first run: /'
}

run_suite() {
  local name="$1" file="$2" log="$3" why t0
  t0=$(date +%s); SUITE_STALLED=0
  SUITE_TRIES=1; SUITE_FLAKY=0; SUITE_FIRST_LAST=""; SUITE_FIRST_ERR=""; SUITE_NO_RETRY=""
  node "$RUN_SUITE_DIR/suiteLimit.js" "$name" "$file" 0 "$log" >"$log" 2>&1
  SUITE_RC=$?
  [ "$SUITE_RC" -eq 0 ] && return 0
  SUITE_FIRST_ERR=$(first_err "$log")
  if [ "$SUITE_RC" -eq 124 ]; then SUITE_STALLED=1; SUITE_NO_RETRY="it stalled"; return 0; fi
  if [ "${SHARD_RETRY:-1}" != "1" ]; then SUITE_NO_RETRY="SHARD_RETRY=0"; return 0; fi
  if ! why=$(node "$RUN_SUITE_DIR/retryPolicy.js" "$name" "$file"); then
    SUITE_NO_RETRY="${why:-the retry policy said no}"
    return 0
  fi
  SUITE_FIRST_LAST=$(tail -1 "$log" | tr -d '\r' | cut -c1-300)
  cp "$log" "${log%.log}.try1.log" 2>/dev/null || true
  echo "  retry [${SHARD_N:-?}] $name failed once ($SUITE_FIRST_LAST); running it again"
  first_fails "$log"
  if grep -q '@retry-reseeds-demo' "$file" 2>/dev/null; then
    if bash -c "${RETRY_RESEED_CMD:-node \"$RUN_SUITE_DIR/../../scripts/ci/seed-demo.js\"}" >"${log%.log}.reseed.log" 2>&1; then
      echo "  retry [${SHARD_N:-?}] $name: the demo seeded again first (it writes to the demo)"
    else
      echo "  retry [${SHARD_N:-?}] $name: seeding the demo again FAILED (see ${log%.log}.reseed.log); retrying on the demo as it is"
    fi
  fi
  SUITE_TRIES=2
  node "$RUN_SUITE_DIR/suiteLimit.js" "$name" "$file" "$(( $(date +%s) - t0 ))" "$log" >"$log" 2>&1
  SUITE_RC=$?
  [ "$SUITE_RC" -eq 124 ] && SUITE_STALLED=1
  if [ "$SUITE_RC" -eq 0 ]; then
    SUITE_FLAKY=1
    echo "FLAKY: $name passed on retry"
  fi
  return 0
}
