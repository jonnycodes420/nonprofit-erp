// Several free ports at once, never the same one twice. Picked one after another, each closed before the next is asked for,
// two came out equal about once in 2,000 tries, and one server then answered for another (fix157-giving-rush, PR 1150).
"use strict";
const net = require("net");
module.exports = async function freePorts(n) {
  const held = [];
  for (let i = 0; i < n; i++) held.push(await new Promise((res, rej) => { const s = net.createServer(); s.on("error", rej); s.listen(0, () => res(s)); }));
  const ports = held.map(s => s.address().port);
  await Promise.all(held.map(s => new Promise(r => s.close(r))));
  return ports;
};
