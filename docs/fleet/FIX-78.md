- **FIX-78-F1** · Open Home (/dashboard) on a cold cache and again on a warm one: from the first frame that shows the greeting, the org's photo is behind it (fading in on a cold load), never the plain grey ground with the greeting on it.
- **FIX-78-F2** · Open Home with the right column slow (devtools: throttle to Slow 4G): the photo shows with the greeting, before the right column's cards.
- **FIX-78-F3** · Open Home with one right-column read held past 4 seconds (block the request for /home/bundle carrying /recurring/health): by 4 to 5 seconds the column shows its cards, the one still waiting says "Still loading", and it fills in when the read lands. It never sits in its grey skeleton.

# FIX-78 · For the fleet

**The rule, said once:** Home's photo is on screen as soon as the greeting is, and the right column can't hold it back.

**Which checks write.** None. Walk Harborlight (a landscape) and org_stagewalk (Steward's picked photo), at 1440 and on a phone.
