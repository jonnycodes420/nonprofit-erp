# FIX-63

- After Ship, if you want every organization's old thank-you drafts cleared at once: `node scripts/ops/fix63-old-thank-yous.js` on prod (counts only), then the same with `--apply --i-know-this-is-prod`. Nothing is sent, and each draft can be restored. Optional: the lists already keep them apart, and each organization has its own Clear.
