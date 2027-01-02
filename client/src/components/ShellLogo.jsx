// client/src/components/ShellLogo.jsx · LOGO-1. The logo in the app's own frame: the top bar, the phone header and the
// screen while a workspace loads. Everywhere else is StewardLogo.jsx. Apart, because only App.jsx and TopBar.jsx load
// this, so it stays inside the app's file: a file shared with the public pages is one more request on Home (1.9 KB).
export function ShellLogo({ height = 22, dark = document.documentElement.dataset.theme === "dark" }) {
  return <img src={`/brand/steward-logo${dark ? "-on-dark" : ""}.svg?v=52f`} alt="Steward" height={height} width={Math.round(height * 5.276)}
    style={{ display: "inline-block", verticalAlign: "middle", flexShrink: 0 }} />;
}
