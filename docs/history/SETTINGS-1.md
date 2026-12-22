# SETTINGS-1 · Settings is two rails, and every setting has one place (22 Dec 2026)

The class: the same setting found in two places, or in none. The panels moved; their saves and permissions did not.

- **One list.** `SETTINGS_GROUPS` in `settingsTabs.js` is what the rail, the search and the phone's list read. The guard
  (`tests/settings1-sections.test.js`) reads what Settings.jsx draws against what the list says, both ways, and plants a
  duplicate and an orphan every run. It caught one real duplicate: the verification sheets were on Organization and Imports.
- **The old ids are frozen, not remembered.** `tests/settings1/main-ids.json` was generated from main's own list and flags
  at 093e9aaca. Once this merged, main's list became the new one, so a test that read main live would have compared the new
  list to itself.
- **Security was two things.** A person's own two-factor, browsers and password are under Your preferences, Sign-in; the rules
  for the team stay on Security, which links to Sign-in. The new-browser email now opens Sign-in, where the advice it gives is.
- **A tab's Save sends only its own boxes.** The Brand kit prefills the signer from a profile. With one Save for four tabs, saving
  a color would have made that prefilled name the signer without anybody choosing it.
- **A setting somebody can't open says so.** It used to open Organization instead, silently.
- **The menu's rows for Help, What's new and Switch organization open the top bar's own panels** through one window event
  (`steward:topbar`), so there is no second copy of any of them.
