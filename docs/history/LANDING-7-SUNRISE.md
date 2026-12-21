# LANDING-7 (sunrise) · The front door opens like a sunrise (2026-12-21)

The brief reused the name LANDING-7. The first LANDING-7 (15 Dec, three offerings) keeps
`LANDING-7.md`, so this build's story is in this file instead.

**Invariant:** Home's hero is one still photo from the hero set, picked once per page load before
the first render, and only that photo is requested. The words on the page are main's, word for word.

**Why.** Jonathan approved the mockup `_briefs/LANDING-7-mockups/hero.html`: a still photo that
opens like a sunrise, in place of the circle of photos that grew as you scrolled. He also chose
Besley and Jost for the public site.

**What changed:**
- Home (`front/Home.jsx`): the circle, its cycling, scroll-to-grow, the pin and "Scroll to open"
  are gone. The prerender draws no photo, because main.jsx renders over the prerendered HTML
  (createRoot, not hydrate). A photo in the prerender would be fetched and then swapped. The
  prerendered ink is the sunrise's first frame anyway.
- The sunrise is CSS only (`front.css`, `.hero.rising`). It plays on the first Home of a page
  load: about 4.5 s, black to amber to gold, then the photo. The headline lifts in at 1.6 s, the
  subline at 2.2 s, the buttons at 2.8 s and the nav at 3.2 s
  (`.fd-root:has(.hero.rising) .fd.nav`). The photo is not scaled up, unlike the mockup's
  `scale(1.08)`, because the 15 Dec rule keeps photos sharp: they settle by light only. Reduced
  motion shows the finished screen.
- The turning word uses the mockup's code: a hidden measure span, the box eases its width
  (0.9 s), and the word fades and blurs out and in. It is gold now. It used to drift
  white/gold/green with the wordmark. The headline never wraps: it is min(6.6vw, 104px), and
  7vw on a phone (the full line is 12.97 em wide in Besley).
- Contrast: measured against the brightest pixel behind each element, on all six photos, after the
  sunrise. At 1440 the subline is at least 5.90:1 and the outline button at least 10.1:1. On a
  phone the copy stands taller, so the fade to ink starts higher (at 52% the ink is 0.8), and
  everything is above 11:1.
- Type: Besley 400–500 (with its italic, for the gold emphasis) and Jost 300–700. They are
  variable files with the weight axis cut to what the site draws (fonttools instancer) and latin
  only, about 87 KB for the three. They live in `client/src/marketing/fonts/`, so Vite hashes them
  under `/assets/`, and their faces sit in the marketing CSS (`siteBundle-*.css`), never in the
  main chunk. `site.css` changes only `--serif`. The older .mk pages keep DM Sans for body. The
  fallback faces are Georgia and Arial, sized from Home's own sentences. Nav links and buttons
  are 400/500, labels 400, body 300.

**Lane:** marketing only. No test was added: the brief says screens are covered by the walks.
