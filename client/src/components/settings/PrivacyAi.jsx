// settings/PrivacyAi.jsx · HONEST-13 item 6. Settings > Privacy names Atlas, what it sends to an AI provider, and the
// one switch that stops it. The words are shared/aiDisclosure.js; the switch itself stays in Your Data.
import { T } from "../shared";
import { useAtlasName } from "../../lib/atlas";
import { aiIntro, aiSent, aiStateWords } from "../../../../shared/aiDisclosure";

export function PrivacyAiCard({ status, name = "Atlas", isAdmin, onNavigate }) {
  const st = status && aiStateWords(status, { name, isAdmin });
  return (
    <div data-testid="privacy-ai" style={{ background: T.white, border: "1px solid " + T.bg3, borderRadius: 16, padding: "20px 24px", marginBottom: 14 }}>
      <div style={{ fontSize: 15, fontWeight: 700, color: T.ink }}>{name} and AI</div>
      <div style={{ fontSize: 13, color: T.ink3, lineHeight: 1.55, marginTop: 4 }}>{aiIntro(name)}</div>
      <ul data-testid="privacy-ai-sent" style={{ fontSize: 13, color: T.ink, lineHeight: 1.6, margin: "8px 0 0", paddingLeft: 20 }}>
        {aiSent(name, { looks: !!(status && status.enabled && status.atlasLooksUp) }).map(l => <li key={l}>{l}</li>)}
      </ul>
      {st && <div data-testid="privacy-ai-state" data-state={st.state} style={{ fontSize: 13, color: T.ink, lineHeight: 1.55, marginTop: 10 }}>
        {st.text}{" "}
        {st.link && onNavigate && <button type="button" data-testid="privacy-ai-link" onClick={() => onNavigate("settings", { section: "data" })}
          style={{ background: "none", border: "none", padding: 0, color: T.greenText, fontWeight: 700, cursor: "pointer", fontSize: 13, fontFamily: "inherit" }}>{st.link}</button>}
      </div>}
    </div>
  );
}

// `status` is GET /org/ai-status as Settings already reads it for the switch, so the two tabs say one thing.
export function PrivacyAi({ status, isAdmin, onNavigate }) {
  const name = useAtlasName();
  return <PrivacyAiCard status={status} name={name} isAdmin={isAdmin} onNavigate={onNavigate} />;
}
