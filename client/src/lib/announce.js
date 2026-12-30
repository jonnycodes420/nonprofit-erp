// announce.js · FIX-298. WORDS FOR SOMEBODY WHO CAN'T SEE THEM ARRIVE.
//
// "Note saved" is drawn and gone, and a screen reader says nothing: it reads a live part only when the part was on the
// page before its words were. So one empty part is there from the start, and announce(words) puts them in it for a
// moment. It is out of sight and never takes a press or the cursor.
const HIDE = "position:fixed;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
let box = null, timer = 0;

export function readyToAnnounce() {
  if (typeof document === "undefined" || (box && box.isConnected)) return;
  box = document.createElement("div");
  box.setAttribute("role", "status");
  box.setAttribute("data-announce", "");
  box.style.cssText = HIDE;
  document.body.appendChild(box);
}

export function announce(words) {
  if (typeof document === "undefined" || !words) return;
  readyToAnnounce();
  clearTimeout(timer);
  box.textContent = "";   // the same words twice are two changes
  timer = setTimeout(() => { box.textContent = words; timer = setTimeout(() => { box.textContent = ""; }, 1500); }, 60);
}
