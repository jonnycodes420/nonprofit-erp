// tests/lib/portalAsk.js · FIX-252. The donor page's sign-in form itself (RequestLink in client/src/pages/Portal.jsx), typed into and
// pressed with no browser; `give` is the giving page's own form for the same link (DonorSignIn in Donate.jsx). `answer(url, opts)` is what the page's fetch gets; the result is what the page then shows.
"use strict";
const fs = require("fs"), path = require("path"), Module = require("module");
const ROOT = path.join(__dirname, "..", "..", "client");

const PORTAL = { file: "Portal.jsx", name: "RequestLink", props: { slug: "x", theme: { displayName: "Willow Creek" } }, send: els => els.find(e => e.type === "form").props.onSubmit };
const GIVE = { file: "Donate.jsx", name: "DonorSignIn", props: { orgSlug: "x", enabled: true, th: {} }, open: els => els.find(e => e.type === "button").props.onClick(), send: els => els.find(e => e.type === "button").props.onClick };

function form(base, { file, name, props, open, send } = PORTAL) {
  const esbuild = require(require.resolve("esbuild", { paths: [ROOT] }));
  const page = path.join(ROOT, "src", "pages", file);
  const { outputFiles } = esbuild.buildSync({ stdin: { contents: fs.readFileSync(page, "utf8") + `\nexport { ${name} };`, resolveDir: path.dirname(page), sourcefile: page, loader: "jsx" },
    bundle: true, write: false, platform: "node", format: "cjs", jsx: "automatic", external: ["react", "react-dom", "react/jsx-runtime"], logLevel: "error", nodePaths: [path.join(ROOT, "node_modules")],
    loader: { ".css": "empty", ".png": "empty", ".svg": "empty" }, define: { "import.meta.env": JSON.stringify({ VITE_PORTAL_API: base + "/portal" }) } });
  const real = Module.createRequire(path.join(ROOT, "package.json"));
  let state = [], at = 0;
  const useState = first => { const i = at++; if (!(i in state)) state[i] = first; return [state[i], v => { state[i] = typeof v === "function" ? v(state[i]) : v; }]; };
  // The page's other hooks (FIX-298, lib/formFault.js): the cursor has nowhere to go here, so an effect does nothing.
  const hooks = { useState, useRef: v => useState({ current: v })[0], useId: () => "id", useCallback: f => f, useEffect() {} };
  const m = { exports: {} };
  new Function("module", "exports", "require", outputFiles[0].text)(m, m.exports, id => (id === "react" ? { ...real("react"), ...hooks } : real(id)));

  const all = el => (Array.isArray(el) ? el.flatMap(all) : el && el.props ? [el, ...all(el.props.children)] : []);
  const text = el => (Array.isArray(el) ? el.map(text).join("") : el && el.props ? text(el.props.children) : typeof el === "string" || typeof el === "number" ? String(el) : "");
  const draw = () => { at = 0; return all(m.exports[name](props)); };
  return async (email, answer) => {
    state = [];
    if (open) open(draw());
    draw().find(e => e.type === "input").props.onChange({ target: { value: email } });
    const was = global.fetch, doc = global.document;
    global.fetch = answer;
    global.document = { createElement: () => ({ validity: { typeMismatch: false } }) };   // the browser's own email box, which these addresses pass
    try { await send(draw())({ preventDefault() {} }); } catch { /* what the page shows is the answer */ } finally { global.fetch = was; if (doc === undefined) delete global.document; else global.document = doc; }
    const els = draw(), input = els.find(e => e.type === "input"), button = els.find(e => e.type === "button"), alert = els.find(e => e.props.role === "alert");
    return { says: alert ? text(alert) : input ? "" : text(els.find(e => e.type === "p")), form: !!input, email: input && input.props.value, button: button && text(button), off: !!(button && button.props.disabled) };
  };
}
module.exports = { form, GIVE };
