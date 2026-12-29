# SCROLL-END-1: the scrolling check goes to the page's real end

`smoke-walk` §scroll went red by chance on `/dashboard` at 390 (PRs 1048, 1051 and 1056, 29 December): "at the
bottom, the last element is on screen", 987 against 844.

Home's year-end statements card shows in December and January and loads only when the reader comes near it
(`HomeCards.jsx`, so a phone's first look downloads none of it). The check jumped to the bottom and measured
300 ms later. When the card's answer landed in between, the page had grown by the card's 142 px and the check
was no longer at the bottom. Slowing only `GET /receipts/year-end/ready` by 150 ms gives CI's red every time.

A person just keeps scrolling, so nothing on Home was out of reach and Home is unchanged. The check now does the same:
it scrolls on until it is at the end, ten times at most, then measures as before. With an element planted where
no scrolling reaches, it is red on every page.
