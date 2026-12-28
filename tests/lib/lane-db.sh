#!/usr/bin/env bash
# tests/lib/lane-db.sh · FIX-129. ONE DATABASE SERVER A LANE, AND NO SUITE ON THE WRONG ONE.
#
# Two suites at once on one Postgres could turn each other red: Steward decides whether a stored answer is current with
# pg_snapshot_xmin, and that number counts the open writes in EVERY database on the server. So CI gives each lane a
# Postgres of its own (SHARD_LANE_PGPORTS, one port a lane). A suite that quietly talked to the other lane's server
# would be worse than what this cured, so a shard refuses to start when its server and its suites don't agree.
#
#   lane_port <lane>                       the port that lane's Postgres is on (the one shared port when none are named)
#   lane_db_agrees <server url> <suites url>   0 when both name one database and the server's schema is really in it

lane_port() {
  local ports=(${SHARD_LANE_PGPORTS:-})
  [ "${#ports[@]}" -eq 0 ] && { echo "${SHARD_PGPORT:-5544}"; return 0; }
  [ -n "${ports[$(($1 - 1))]:-}" ] || { echo "lane $1 has no port in SHARD_LANE_PGPORTS (${ports[*]})" >&2; return 1; }
  echo "${ports[$(($1 - 1))]}"
}

lane_db_agrees() {
  local where='const u=new URL(process.argv[1]);process.stdout.write(`${u.hostname}:${u.port||5432}${u.pathname}`)' a b
  a=$(node -e "$where" "$1") && b=$(node -e "$where" "$2") || return 1
  [ "$a" = "$b" ] || { echo "the server is on $a and the suites would use $b"; return 1; }
  # The server has just built its schema there; a database that is missing, or has none, is not the one it is using.
  [ "$(psql -At "$2" -c "SELECT to_regclass('public.orgs') IS NOT NULL" 2>/dev/null)" = "t" ] \
    || { echo "the server's tables are not in the database the suites would use ($b)"; return 1; }
}
