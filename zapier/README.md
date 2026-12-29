# Steward app for Zapier

Built with the Zapier Platform CLI (`zapier-platform` 19.1.0, `zapier-platform-core` 19.1.0, exact pin required by the CLI). Nothing here touches the Steward server: every call goes through the public API at `/api/v1`, authenticated with a scoped API key in the `x-api-key` header.

## What it does

Triggers:

- **New Gift** (`triggers/newGift.js`) - instant. Turning a Zap on adds its address (POST `/api/v1/webhooks`), turning it off takes it away. Steward posts each new gift, whichever way it came in; gifts from an imported file are not sent. The samples come from GET `/api/v1/gifts?imported=false`, in the same shape. Needs `read:gifts`; the donor's name and email come only if the key also has `read:people`.
- **New Person** (`triggers/newPerson.js`) - polls GET `/api/v1/people?imported=false`, newest first, reading on until people it has seen, up to 500. Needs `read:people`.
- **Stage Changed** (`triggers/stageChanged.js`) - polls GET `/api/v1/stage-changes`. Each change has its own id, so it fires once. Stages set for many people at once, on the edit form or by an import are not on the list. Needs `read:people`.
- **Person List** (`triggers/personList.js`) - hidden: the dropdown behind the Person fields. Needs `read:people`; a 403 is answered with the two ways out.
- **Fund List** (`triggers/fundList.js`) - hidden: the dropdown behind the Fund field. GET `/api/v1/funds`. Needs `read:funds`; same two ways out.

Actions (all through `send` in `lib/api.js`, which shows the server's own sentence and leaves 401 and 429 to Zapier):

- **Add or Update Person** (`creates/createPerson.js`) - POST `/api/v1/people`. Somebody already on file has blanks filled and nothing replaced; `kept` says what was left alone. Needs `write:people`.
- **Record Gift** (`creates/recordGift.js`) - POST `/api/v1/gifts`. Writes down a gift that already happened; it takes no payment. The reference is required, so a step that runs twice records one gift. If the gift looks like one Steward already has, the run halts and a person answers in Steward. Needs `write:gifts`.
- **Add Note** (`creates/addNote.js`) - POST `/api/v1/notes`. Needs `write:notes`.

The API host is fixed (`lib/api.js`, `API_BASE_URL` = `https://www.stewardapp.dev`). Nobody self-hosts Steward, so there is no host field for anybody to type into. `assertSafeHost` still guards it: https only, a real dotted hostname, never a loopback, private, link-local or cloud-metadata address.

Auth (`authentication.js`): paste a Steward API key (made in Steward under Settings, API keys, with exactly the permissions the Zap needs). The connection check calls GET `/api/v1/me`, which needs no scope.

A legacy `read` key expands to every read scope and no write scope, so the three triggers work with old keys and no old key gains write power.

## Scopes needed per piece

| Piece          | Scope needed   |
| -------------- | -------------- |
| New Gift       | `read:gifts` (`read:people` for the donor's name and email) |
| New Person     | `read:people`  |
| Stage Changed  | `read:people`  |
| Add or Update Person | `write:people` |
| Record Gift    | `write:gifts` (`read:funds` for the Fund dropdown, `read:people` for the Person dropdown) |
| Add Note       | `write:notes`  |
| Connection test| none           |

## Not built, and why

- **Task Due trigger.** BUILD-98 scoped it, but the public API has no tasks endpoint and no task scopes (`/api/v1` is people, gifts, notes, and `/me`). It needs a server-side addition: a tasks route under `/api/v1` plus `read:tasks` scope.

## Develop

```bash
cd zapier
npm install
node node_modules/zapier-platform-cli/src/bin/run validate
npm test
```

One test file (`test/auth-and-triggers.js`, all HTTP mocked with nock). CI does not run it, so run it by hand after a change here. `tests/fix109-zapier.test.js`, which CI does run, drives these same files against a real server. No real key, no production data.

## Pushing

App `247112`, registered 2026-10-01, public audience, CRM category. 1.0.1 is pushed; **1.1.0 waits until FIX-122 and FIX-109 are live in production** (`docs/needs-jonathan/FIX-109.md`), because the app talks to production only. `.zapierapprc` is committed: it holds the integration id, not a credential. The deploy key lives in `~/.zapierrc` and is never in the repo.

```bash
cd zapier
npm install
npx zapier-platform-cli validate
npm test
npx zapier-platform-cli push
```

What the App Directory still needs is not code: `docs/needs-jonathan/ZAPIER.md`.
