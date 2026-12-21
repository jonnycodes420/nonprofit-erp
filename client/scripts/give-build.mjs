// FIX-74 item 4 · moves the giving page's own build (vite.give.config.js, in dist-give) into dist: give.html
// and its assets. Its files have their own hashed names, so nothing of the app's is overwritten.
import { cpSync, existsSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const FROM = fileURLToPath(new URL("../dist-give/", import.meta.url));
const TO = fileURLToPath(new URL("../dist/", import.meta.url));
if (!existsSync(FROM + "give.html")) { console.error("give-build: dist-give/give.html is missing (vite build -c vite.give.config.js)"); process.exit(1); }
cpSync(FROM + "give.html", TO + "give.html");
let n = 0;
for (const f of readdirSync(FROM + "assets")) {
  if (f.endsWith(".map")) continue;   // maps go to Sentry from the build, never to a browser
  if (existsSync(TO + "assets/" + f)) continue;   // the same name is the same bytes
  cpSync(FROM + "assets/" + f, TO + "assets/" + f); n++;
}
rmSync(FROM, { recursive: true, force: true });
console.log(`give-build: give.html and ${n} files of its own moved into dist`);
