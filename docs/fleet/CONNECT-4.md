# CONNECT-4 · A connected Square can be finished from its own Manage panel

## For the fleet

**Surfaces changed**
- Settings → Connections: the **Square** card (point of sale). Its status line and button, and the panel its button opens.
- The Square card's panel now starts with Square's own tile: **Choose which Square locations take donations**, **Gifts go to**, **Check now**, **Disconnect**. Below those are the item mapping and the figures, as before.

**Clicks to try for the next three nights** (all **need a write**: run them in org_stagewalk only, not Harborlight)
1. Connect Square in org_stagewalk (or use the one already connected) and don't choose any location. Settings → Connections. The Square card says "Choose which locations take donations. Until then Steward reads nothing from Square." Its button reads **Choose which locations take donations**.
2. Press that button. The panel opens with **Choose which Square locations take donations** at the top, then **Gifts go to**, then **Check now**. Only Square's tile shows, not the whole "Where giving comes in" grid, and there is no "Upload a statement" group.
3. Press **Choose which Square locations take donations**, tick one location and press **Save locations**. The card's line stops asking for locations and the button goes back to **Manage**.
4. Off the happy path: open the picker again, untick every location and save. The card asks for locations again.
5. Second click: press **Check now** twice quickly. It reads "Checking…" once, and the card shows a single result.
6. As the officer (staff) role: the panel opens and shows the picker, but the picker, Gifts go to and Check now are switched off.

**What could have broken nearby**
- Settings → Connections, the "Where giving comes in" grid on the PayPal/Givebutter/Zeffy (source) cards. It's the same component, but the full grid isn't affected by this change.
- The Square tile inside the full grid keeps its old order (Check now first).
- The connection header counts and Home's connection line both read the card's status. A Square with no locations now counts as "waiting" with a step.
