// APPEAR-1 item 1: Text size. A staff screen's type is written in pixels (13, "13px", font-size:13px), and a
// pixel ignores the root size, so "Larger" could only have been a browser zoom. This build step reads those as
// rem (13px = 0.8125rem): at the standard size nothing moves, and theme/sheet.js scales every one by one number.
//
// Only type: a style object's fontSize, font and pixel lineHeight, and the same in a stylesheet string. Boxes keep
// their pixels, so text grows inside a layout that stays put. Donor pages, the public site, sign-in, /ops and
// /admin are not in STAFF: their type is what it was.
const STAFF = /\/client\/src\/(App\.jsx|components\/(?!PortalWidgets|email-builder\/frameDnD).*\.jsx?|pages\/(ImportVerify|MigrationSheet|TotalsCheck|PortalEditor|PortalEditorBlockOptions|ReviewPage|SetupPage|WelcomePage)\.jsx|pages\/(setup|volunteerEditor)\/.*\.jsx?)$/;
const rem = n => +(Number(n) / 16).toFixed(5) + "rem";
const inText = s => s.replace(/(\d*\.?\d+)px/, (_, n) => rem(n));   // the first length: "600 14px/20px X" is size first
const inCss = s => s.replace(/(font-size:\s*)(\d*\.?\d+)px/g, (_, a, n) => a + rem(n))
  .replace(/(\bfont:\s*[^;{}$]*?)(\d*\.?\d+)px/g, (_, a, n) => a + rem(n));

export const staffFile = id => STAFF.test(id);

export default function remText({ types: t }) {
  // The branches of `small ? 10 : 11` are read too; a size worked out from a variable is wrapped, so it scales as well.
  const size = n => {
    if (t.isNumericLiteral(n)) return t.stringLiteral(rem(n.value));
    if (t.isStringLiteral(n)) return /^\d*\.?\d+px$/.test(n.value) ? t.stringLiteral(inText(n.value)) : n;
    if (t.isIdentifier(n, { name: "undefined" }) || t.isNullLiteral(n)) return n;
    if (t.isConditionalExpression(n)) return t.conditionalExpression(n.test, size(n.consequent), size(n.alternate));
    if (t.isLogicalExpression(n)) return t.logicalExpression(n.operator, n.left, size(n.right));
    if (t.isTemplateLiteral(n)) return n;   // a stylesheet's own text: TemplateElement below
    const v = t.identifier("v");
    return t.callExpression(t.arrowFunctionExpression([v], t.conditionalExpression(
      t.binaryExpression("===", t.unaryExpression("typeof", v), t.stringLiteral("number")),
      t.binaryExpression("+", t.binaryExpression("/", v, t.numericLiteral(16)), t.stringLiteral("rem")), v)), [n]);
  };
  return {
    visitor: {
      ObjectProperty(path) {
        const k = path.node.key, name = k.name || k.value, v = path.node.value;
        if (path.node.computed || !t.isExpression(v)) return;
        if (name === "fontSize") path.node.value = size(v);
        else if (name === "font" && t.isStringLiteral(v)) path.node.value = t.stringLiteral(inText(v.value));
        else if (name === "lineHeight" && t.isStringLiteral(v) && /^\d*\.?\d+px$/.test(v.value)) path.node.value = t.stringLiteral(inText(v.value));
      },
      TemplateElement(path) {
        const raw = path.node.value.raw;
        if (/font(-size)?:/.test(raw)) path.node.value = { raw: inCss(raw), cooked: inCss(path.node.value.cooked || raw) };
      },
    },
  };
}
