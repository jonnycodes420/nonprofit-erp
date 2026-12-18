// LayerIcon.jsx · BUILDER-1, moved to Core in DONOR-2. A LAYER'S ICON IN AN EDITOR'S TREE.
//
// Drawn by the email editor's Layers and the page editor's Layers alike, so
// it lives with StewardEditor and both read it from here.
// The icons, drawn (a glyph draws differently on every machine). 14 px, ink.
const PATHS = {
  frame: "M2.5 3.5h11v9h-11z M2.5 6.5h11",
  text: "M3 4h10 M3 7h10 M3 10h7",
  photo: "M2.5 3.5h11v9h-11z M4.5 10.5l3-3 2 2 1.5-1.5 2 2.5",
  button: "M2.5 5.5h11v5h-11z M6 8h4",
  quote: "M4 5h3v3H5l-1 3 M9 5h3v3h-2l-1 3",
  sign: "M2.5 11.5c2-4 3-4 4-1s2 3 3 0 2-3 4-1 M2.5 13.5h11",
  line: "M2.5 8h11",
  number: "M5 3l-1 10 M10 3 9 13 M3 6h10 M3 10h10",
  gift: "M2.5 6.5h11v7h-11z M8 6.5v7 M2.5 9h11 M8 6.5C6 3 4 4.5 5.5 6.5 M8 6.5c2-3.5 4-2 2.5 0",
  calendar: "M2.5 4h11v9.5h-11z M2.5 7h11 M5.5 2.5v3 M10.5 2.5v3",
  heart: "M8 13S2.5 9.5 2.5 6a2.75 2.75 0 0 1 5.5-.5A2.75 2.75 0 0 1 13.5 6C13.5 9.5 8 13 8 13z",
  play: "M2.5 3.5h11v9h-11z M7 6v4l3-2z",
  columns: "M2.5 3.5h11v9h-11z M8 3.5v9",
  link: "M6.5 9.5l3-3 M5 8 3.8 9.2a2 2 0 0 0 3 3L8 11 M11 8l1.2-1.2a2 2 0 0 0-3-3L8 5",
  code: "M5.5 4.5 2.5 8l3 3.5 M10.5 4.5l3 3.5-3 3.5",
  folder: "M2.5 4.5h4l1.5 1.5h5.5v7h-11z",
  lock: "M4.5 7.5h7v6h-7z M6 7.5V5.5a2 2 0 0 1 4 0v2",
  eye: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z M8 6.25a1.75 1.75 0 1 0 0 3.5 1.75 1.75 0 0 0 0-3.5z",
  eyeOff: "M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z M2.5 2.5l11 11",
  caret: "M6 4l4 4-4 4",
  grip: "M6 4h.01 M10 4h.01 M6 8h.01 M10 8h.01 M6 12h.01 M10 12h.01",
};
export function LayerIcon({ name, size = 14, color = "currentColor", stroke = 1.4 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" style={{ flexShrink: 0, display: "block" }}>
      <path d={PATHS[name] || PATHS.frame} fill="none" stroke={color} strokeWidth={name === "grip" ? 2.2 : stroke} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

