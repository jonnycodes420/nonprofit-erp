// server/onboard/routes.js · ONBOARD-1. Paper and data in: the start link
// (startRoutes.js) and the verified import (verifyRoutes.js). Mounted from
// routes/billing.js, which hands over its ctx.
"use strict";
const express = require("express");

const routers = { r1: express.Router() };
routers.r1.use(require("./startRoutes").routers.r1);
routers.r1.use(require("./orderRoutes").routers.r1);   // ORDER-1: the order on the close link
routers.r1.use(require("./orderSignin").routers.r1);   // ORDER-4: signing an order for a new org gives her an account
routers.r1.use(require("./firstPassword").routers.r1);   // ORDER-5 item 1: she chooses a password on the first screen
routers.r1.use(require("./verifyRoutes").routers.r1);
routers.r1.use(require("./walkOrder").routers.r1);   // ORDER-3 item 6: the staging walk's order leg (404 off staging)

function mount(ctx) {
  require("./startComplete").configure(ctx);
  require("./startRoutes").mount(ctx);
  require("./orderRoutes").mount(ctx);
  require("./orderSignin").mount(ctx);
  require("./firstPassword").mount(ctx);
  require("./verifyRoutes").mount(ctx);
  require("./walkOrder").mount(ctx);
}

module.exports = { routers, mount };
