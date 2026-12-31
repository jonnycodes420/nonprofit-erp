// client/src/pages/looks/MembershipLook.jsx · DONOR-2. A MEMBERSHIP PAGE IN ONE OF THE FOUR LOOKS.
//
// Props: { look, levels, data, orgSlug, preview, onSelectLayer }
//   look      the public read's `look` (server/org/pageLook.js): tokens, mark,
//             photos, words, truth, layers
//   levels    data.levels from the public read (publicLevelPayload)
//   data      the rest of the read's data: mostChosenId, memberCount, memberSentence
//   preview   true in the editor: Join draws but never leaves the page
//   blocks    the page's block list; the ones this look doesn't draw itself show after Join, by band(blocks, lede) (LookBlocks.jsx, FIX-299)
//
// VolunteerPage.jsx draws this instead of the Classic page only when the page's
// design.look is one of the four. The sections and their order are the page's
// layers (shared/pageLayers.js, `membershipLook`): hero, levels, join, card,
// footer. Join is the very same checkout as the Classic card (joinMembership
// in MembershipsPage.jsx): the server prices the level, Stripe takes the money
// and the webhook writes the membership and its gift through recordGift.
//
// Nothing here is invented. "Most chosen" is the level with the most current
// members (three or more, and strictly the most); otherwise the level she
// marked shows "Recommended", her own word. The sample member card shows the
// chosen level and its term in words, never a date: on a public page there is
// no member, so there is no renewal date to show.
import { useState } from "react";
import { useOrder } from "../../lib/leaveForPayment";   // FIX-322
import { useFault, isEmail } from "../../lib/formFault";   // FIX-298
import { LookShell, LookHero, LookFooter, Photo } from "./lookParts";
import { joinMembership, deductibleSentence, RENEW_WORD, fmtPrice as usd } from "../MembershipsPage";
import { Fragment } from "react";   // FIX-299
import { visibleSectionIds, isHidden, ownBlocks, bandAfter } from "../../../../shared/pageLayers.js";

const TERM_WORDS = {
  "12_months": "Twelve months from the day you join",
  calendar_year: "Runs to the end of the calendar year",
  lifetime: "For life, nothing to renew",
  "1_month": "Month to month",
};
const termWords = l => TERM_WORDS[l.term] || l.termLabel || "";

function LevelCardLook({ l, chosen, onChoose, badge }) {
  return (
    <div className={"lkp-level" + (chosen ? " lkp-on" : "")} data-testid="membership-look-level" data-level={l.id}>
      {badge ? <div className="lk-eyebrow" data-testid="membership-look-badge">{badge}</div> : null}
      <h3>{l.name}</h3>
      <div className="lkp-price">{usd(l.price)}<span>{l.priceSuffix}{l.scope === "household" ? ", for your household" : ""}</span></div>
      {l.description ? <p style={{ fontSize: ".95rem", lineHeight: 1.55 }}>{l.description}</p> : null}
      {l.benefits && l.benefits.length > 0 && (
        <ul className="lkp-ticks">{l.benefits.map((b, i) => <li key={i}><span>{b}</span></li>)}</ul>)}
      <button type="button" className="lkp-choose" aria-pressed={chosen ? "true" : "false"} data-testid="membership-look-choose" aria-label={chosen ? "Chosen, " + l.name : undefined} onClick={() => onChoose(l.id)}>
        {chosen ? "Chosen" : "Choose " + l.name}
      </button>
    </div>
  );
}

function JoinPanel({ level, orgSlug, preview, join }) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [autoRenew, setAutoRenew] = useState(false);
  const [busy, setBusy] = useState(false);
  const fault = useFault();
  const [manual, setManual] = useState("");
  const order = useOrder(level && level.id, autoRenew, firstName, lastName, email), held = order.same ? manual : "";   // FIX-322: never the old level's payment page
  if (!level) return null;
  async function pay(e) {
    e.preventDefault();
    if (preview) { fault.say("This is the preview. On the live page this goes to secure payment."); return; }
    const box = !firstName.trim() ? "first" : !lastName.trim() ? "last" : !isEmail(email) ? "email" : null;
    if (box) {
      fault.say("Your first and last name and your email, for the receipt.", box); return;
    }
    order.press(); setBusy(true); setManual(""); fault.say("");
    try {
      const url = await joinMembership({ orgSlug, level, firstName, lastName, email, autoRenew });
      if (url) { setManual(url); setBusy(false); }
    } catch (e2) { fault.say((e2 && e2.message) || "Something went wrong. Please try again."); setBusy(false); }
  }
  return (
    <form className="lkp-join" onSubmit={pay} noValidate data-testid="membership-look-join" data-layer="join">
      <div>
        <div className="lk-eyebrow">You are joining</div>
        <h3 data-testid="membership-look-joining">{level.name}, {usd(level.price)} {level.priceSuffix}</h3>
        <p className="lk-fine" style={{ textAlign: "left", marginTop: 10 }}>{deductibleSentence(level)}</p>
      </div>
      {join && join.open === false ? (
        <div role="status" data-testid="membership-look-closed" style={{ lineHeight: 1.6, alignSelf: "center" }}>{join.sentence}</div>
      ) : (
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="lkp-fields">
          <label className="lk-field">First name<input {...fault.box("first")} value={firstName} onChange={e => setFirstName(e.target.value)} autoComplete="given-name" /></label>
          <label className="lk-field">Last name<input {...fault.box("last")} value={lastName} onChange={e => setLastName(e.target.value)} autoComplete="family-name" /></label>
        </div>
        <label className="lk-field">Email, for your receipt<input type="email" {...fault.box("email")} value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" /></label>
        {level.autoRenewFrequency && (
          <label className="lk-check"><input type="checkbox" checked={autoRenew} onChange={e => setAutoRenew(e.target.checked)} />
            <span>Renew automatically {RENEW_WORD[level.autoRenewFrequency]} at {usd(level.price)}. You can cancel any time.</span></label>)}
        {fault.words && <div {...fault.alert} style={{ fontSize: ".9rem", color: "var(--lk-text)" }}>{fault.words}</div>}
        {held
          ? <a className="lk-btn lk-block" href={held} target="_top" rel="noopener" data-testid="membership-continue">Continue to secure payment</a>
          : <button type="submit" className="lk-btn lk-block" disabled={busy} data-testid="membership-look-pay">{busy ? "One moment…" : `Join for ${usd(level.price)}`}</button>}
        <div className="lk-fine">Secure payment by card. Your receipt comes by email.</div>
      </div>
      )}
    </form>
  );
}

export default function MembershipLook({ look, levels = [], data = {}, orgSlug, preview = false, onSelectLayer, blocks, band }) {
  const layers = look.layers || null;
  const visible = levels.filter(Boolean);
  const first = visible.find(l => l.id === data.mostChosenId) || visible.find(l => l.highlighted) || visible[0] || null;
  const [chosenId, setChosenId] = useState(first ? first.id : null);
  const chosen = visible.find(l => l.id === chosenId) || first;
  const order = visibleSectionIds("membership", { look: look.key, layers });
  const badgeFor = l => isHidden(layers, "levels.chosen") ? null
    : data.mostChosenId && l.id === data.mostChosenId ? "Most chosen"
    : !data.mostChosenId && l.highlighted ? "Recommended" : null;
  const count = Number(data.memberCount) || 0;
  const photos = Array.isArray(look.photos) ? look.photos : [];

  const sections = {
    hero: () => (
      <section key="hero" data-layer="hero">
        <LookHero look={look} layers={layers} eyebrow="Membership" fallback="Become a member">
          {count > 0 && !isHidden(layers, "hero.count")
            ? <div className="lkp-count" data-testid="membership-look-count" title={data.memberSentence || ""}>{count.toLocaleString("en-US")} {count === 1 ? "member" : "members"} today</div>
            : null}
        </LookHero>
      </section>),
    levels: () => (
      <section key="levels" className="lkp-sec" data-layer="levels">
        <div className="lk-in">
          <h2 className="lkp-h2">Choose your level</h2>
          {visible.length === 0
            ? <p data-testid="membership-look-empty">There are no levels to join yet.</p>
            : <div className="lkp-levels">{visible.map(l => <LevelCardLook key={l.id} l={l} chosen={chosen && chosen.id === l.id} onChoose={setChosenId} badge={badgeFor(l)} />)}</div>}
        </div>
      </section>),
    join: () => chosen ? (
      <section key="join" className="lkp-sec" style={{ paddingTop: 0 }}>
        <div className="lk-in"><JoinPanel level={chosen} orgSlug={orgSlug} preview={preview} join={data.join} /></div>
      </section>) : null,
    card: () => chosen ? (
      <section key="card" className="lkp-cardsec" data-layer="card" data-testid="membership-look-card">
        <div className="lk-in lkp-cardgrid">
          <div>
            <div className="lk-eyebrow" style={{ color: "rgba(21,17,13,.7)" }}>Your member card</div>
            <h2 style={{ marginTop: 12 }}>Yours the day <em>you join</em></h2>
            <p style={{ marginTop: 16, lineHeight: 1.6, maxWidth: "30rem" }}>
              Every member has their own page with their card, their level and when it renews. Open it with just your email: there is no password to remember.
            </p>
            <div className="lkp-member" aria-label="A sample member card">
              <div>
                <div className="lk-eyebrow">{(look.mark && look.mark.name) || "Member"}</div>
                <b>{chosen.name}</b>
                <small data-testid="membership-look-term">{termWords(chosen)}</small>
              </div>
              <div className="lkp-qr" aria-hidden="true">Your code</div>
            </div>
          </div>
          {photos[0] && !isHidden(layers, "card.photo") ? <Photo value={photos[0]} className="lkp-cardphoto" width={1200} /> : <div />}
        </div>
      </section>) : null,
    footer: () => <LookFooter key="footer" look={look} layers={layers} />,
  };

  const onClickCapture = preview && onSelectLayer ? e => {
    const el = e.target && e.target.closest ? e.target.closest("[data-layer]") : null;
    if (el) onSelectLayer(el.getAttribute("data-layer"));
  } : undefined;
  return (
    <LookShell look={look} kind="membership" onClickCapture={onClickCapture}>
      {order.map(id => <Fragment key={id}>{sections[id] ? sections[id]() : null}{band && id === bandAfter("membership", order)
        ? band(ownBlocks("membership", blocks), isHidden(layers, "hero.lede") ? "" : look.lede) : null}</Fragment>)}
    </LookShell>
  );
}
