# FIX-118, item 6 alone · For the fleet

**The rule, said once:** the "Secure your account" link opens the Sign-in settings.

- **FIX-118-LINK-F1** · Signed in, open `/settings?section=preferences&subtab=signin`. Sign-in settings open, not a missing page. Then open `/settings?section=imports`. The Imports settings open.
- **FIX-118-LINK-F2** · Signed out, open `/settings?section=preferences&subtab=signin`. Steward asks for a sign-in, then opens the Sign-in settings.
