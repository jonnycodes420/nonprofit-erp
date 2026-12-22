// lib/photoStep.js · THREAD-4 item 4. "Pick a photo for your Home and morning email", asked from the setup list.
// The setup list may sit on another screen than Home, so the ask is kept until Home's Change photo takes it.
let pending = false;
export function askPhotoStep() { pending = true; window.dispatchEvent(new Event("steward:photo-step")); }
export function takePhotoStep() { const was = pending; pending = false; return was; }
