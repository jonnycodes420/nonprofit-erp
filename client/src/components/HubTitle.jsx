// components/HubTitle.jsx · HUB-1. HOW A HUB OPENS: its serif title and its one line, on cream, then its tabs. No photo and
// no band: only Home has a photo (its wallpaper, in home/), and no other screen gets a photo header
// unless Jonathan approved a mockup of that exact screen (docs/decisions/design-system.md).
// `actions` sit at the right of the title (Communications' New); `phoneLine` is a shorter line for a phone.
import { T } from "./shared";

const HUB_TITLE_CSS=`.hub-title{display:flex;align-items:flex-end;gap:20px;margin:4px 0 20px;}
.hub-title h1{font-family:'DM Serif Display',Georgia,serif;font-weight:400;font-size:40px;line-height:1.1;letter-spacing:-0.01em;margin:0;color:${T.ink};overflow-wrap:anywhere;text-wrap:balance;}
.hub-title-line{font-size:15.5px;line-height:1.45;margin-top:8px;color:${T.ink3};max-width:680px;min-height:1.45em;}
.hub-title-phone{display:none;}
@media (max-width:768px){.hub-title{margin:0 0 14px;flex-wrap:wrap;gap:8px 16px;}.hub-title h1{font-size:30px;}.hub-title-line{font-size:14px;margin-top:5px;}.hub-title-desk{display:none;}.hub-title-phone{display:inline;}}`;
export default function HubTitle({title,line="",phoneLine=null,actions=null,testid="hub-title"}){
  return (
    <header className="hub-title" data-testid={testid}>
      <style>{HUB_TITLE_CSS}</style>
      <div style={{flex:"1 1 auto",minWidth:0}}>
        <h1>{title}</h1>
        <div className="hub-title-line">{phoneLine?<><span className="hub-title-desk">{line}</span><span className="hub-title-phone">{phoneLine}</span></>:line}</div>
      </div>
      {actions&&<div style={{flexShrink:0,display:"flex",alignItems:"center",gap:16}}>{actions}</div>}
    </header>
  );
}
