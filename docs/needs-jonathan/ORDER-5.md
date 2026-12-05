# ORDER-5 · for Jonathan

- Set your staging password, once: `railway run --environment staging --service web -- node scripts/ops/staging-seed.js --staging --founder-only --founder-link`, then open the link it prints (one use, 24 hours) and choose the password. The account is a super-admin in `org_steward_internal`, made with no password; the seed never prints the link in CI or to a pipe.
