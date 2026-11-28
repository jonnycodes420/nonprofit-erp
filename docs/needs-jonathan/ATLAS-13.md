## ATLAS-13 · Staging's own Anthropic key (2026-11-28)

- **Railway → staging → web (and worker) → Variables:** set `ANTHROPIC_API_KEY` to a new staging-only key with a spend cap, so the fleet can test Atlas with AI on. Until then staging's Atlas header says "AI is off on staging, so these answers are the template ones".
