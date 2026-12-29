# MAIN-FIX-RAILWAY-NAME · a rename on Railway can't stop a Ship (28 December 2026)

On 28 Dec 2026, about 5:16 PM ET, production's web service on Railway was renamed from `nonprofit-erp` to `Steward`. It is the
same service (id `799fdd60-1918-499c-84da-fd572d8abdef`) at the same addresses, and it kept running.

**What broke.** The drift check on main went red: "prod has no service named nonprofit-erp". `ship.yml` and the hotfix job in
`ci.yml` ran `railway up --service nonprofit-erp`, so the next Ship would have stopped at "Service not found", and the daily
error digest reads production's logs by the same name.

**Fix.** All four use the service's id. The Railway CLI takes a name or an id for `--service` in `up`, `deployment list`,
`logs`, `run`, `variables` and `ssh` (read in the source of 5.91.2, the version npm serves). That source, built and run with the
workflows' own `up`, `deployment list` and `logs` commands against a made-up Railway: the old name answers "Service not found", and
the id is accepted by all three. The upload itself was stopped at the door, so the real Railway was never reached. The drift check finds
production's web by id and calls it whatever Railway calls it now. The commands still waiting in `docs/needs-jonathan/` and
`MANUAL-STEPS.md` use the id too. Addresses with `nonprofit-erp-production` in them are unchanged and right.

**Left as it was.** The background worker is still named by the repository variable `RAILWAY_WORKER_SERVICE`
(`steward-worker`), and staging's services by theirs. Renaming the worker would still stop a deploy at the worker; the drift
check would say so first. Setting that variable to the worker's id would close that too.

**Guard.** `tests/stage1-staging.test.js` §5 (a workflow that names a Railway service outright names prod's web by its id) and
§11 (drift finds it under any name), and `tests/lib/shipFakes.js`, whose stand-in Railway refuses the old name: 41 of FIX-158's
68 Ship, hotfix and staging cases went red on the old workflows, all 68 pass now.
