// client/src/pages/looks/LookBlocks.jsx · FIX-299. THE BLOCKS SHE ADDED, ON A PAGE IN A LOOK.
//
// One band on the look's cream, drawn by the one PageRenderer, after the ask on a giving page, after the shifts and
// sign-up on a volunteer page, after Join on a membership page (shared/pageLayers.js bandAfter). A block with nothing a
// visitor would see is left out (blockDraws), and with none there is no band. In the editor (`decorate`) every block is
// drawn with its handles, and an unseen one says why. The volunteer and membership looks are other products' modules, so
// they are handed it: band(theirBlocks, theWordsAtTheTop), from VolunteerPage.jsx and the editor's BlockLookCanvas.jsx.
import { PageRenderer, blockDraws } from "../../components/PortalWidgets";
export { PageRenderer };

// The look draws the page's story under its headline, so a text block's paragraph that says the same words is not
// drawn a second time (a campaign plan saves its story in both places). A block left with nothing but headings goes too;
// `storyTwice` lets the editor say why. The stored words are never changed.
const sameWords = s => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
function withoutStoryTwice(blocks, story) {
  const said = new Set(String(story || "").split(/\n\s*\n/).map(sameWords).filter(Boolean));
  if (!said.size) return blocks;
  return blocks.map(w => {
    if (w.type !== "richtext" || !Array.isArray(w.blocks)) return w;
    const left = w.blocks.filter(b => !(b && b.type === "p" && said.has(sameWords(b.text))));
    if (left.length === w.blocks.length) return w;
    return left.some(b => b && b.type !== "h2") ? { ...w, blocks: left } : { ...w, blocks: [], storyTwice: true };
  });
}

// said: the words the look already shows at the top.
export function LookBlocks({ blocks, ctx, said = "", decorate }) {
  const own = withoutStoryTwice(blocks || [], said);
  const drawn = decorate ? own : own.filter(w => blockDraws(w, ctx));
  return drawn.length ? (
    <section className="lk-blocks" data-testid="look-blocks" data-edit="blocks">
      <div className="lk-in"><PageRenderer page={{ widgets: drawn }} ctx={ctx} decorate={decorate} /></div>
    </section>
  ) : null;
}
