// fleet: "No goal field exists in New or Edit (all events 'Goal None set', disabled)."
// fixed by: HONEST-11
// inputs: a staff (officer) user who creates an event with a goal (New event's call, POST /events), changes it and clears it (Edit event's call, PUT /events/:id with the dialog's form from client/src/lib/eventEditForm.js); a negative goal; the help article on events
//
// HONEST-11 item 2. The server took a goal on create and on edit, but neither form had the field, so every event's card
// read "Goal None set" on a disabled button and the help said "there is no goal field yet". New event and Edit event
// now carry "Goal ($)", the card draws the goal as a figure (not a dead button), and create refuses a negative goal
// as edit already did. Red on main: the edit form carried no goalAmount, New event had no goal input, a negative goal
// was stored on create, and the help still said there was no goal field.
"use strict";
const fs = require("fs"), path = require("path");
const bcrypt = require("bcryptjs");
const { ok, api, q, BASE, civilPlusDays } = require("../helpers");
const { run, freshOrg, PASSWORD } = require("./lib/org");

const ORG = "org_fleet_w1209ev01";
const ROOT = path.join(__dirname, "..", "..");
run(async () => {
  await freshOrg(ORG, "Fleet Event Goal Org");
  const email = `staff-${ORG}@fleet.test`;
  await q(`INSERT INTO users (id,org_id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'Olu Officer','staff')`, ["u_staff_" + ORG, ORG, email, bcrypt.hashSync(PASSWORD, 4)]);
  const staff = (await (await fetch(BASE + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) })).json()).token;
  const date = civilPlusDays(30);

  const made = await api("POST", "/events", staff, { name: "Lantern Supper", eventType: "gala", date, goalAmount: "12500" });
  ok("New event stores the goal typed in it", made.status < 300 && made.body && Number(made.body.goal_amount) === 12500, made.body);
  const id = made.body && made.body.id;
  const neg = await api("POST", "/events", staff, { name: "Backwards Gala", eventType: "gala", date, goalAmount: "-5" });
  const [stored] = await q(`SELECT id FROM events WHERE org_id=$1 AND name='Backwards Gala'`, [ORG]);
  ok("a negative goal is refused on create, as on edit", neg.status === 400 && neg.body.code === "bad_goal" && !stored, { status: neg.status, body: neg.body });

  // Edit event: the dialog's own form, opened on the event, carries the goal; change it, then clear it.
  const { eventEditForm } = await import(path.join(ROOT, "client/src/lib/eventEditForm.js"));
  const opened = await api("GET", `/events/${id}`, staff);   // what the event page holds when Edit event opens
  const form = eventEditForm(opened.body && (opened.body.event || opened.body));
  ok("the Edit event dialog opens with the goal", Number(form.goalAmount) === 12500, form);
  const changed = await api("PUT", `/events/${id}`, staff, { ...form, goalAmount: "15000" });
  ok("Edit event changes the goal", changed.status === 200 && Number(changed.body.goal_amount) === 15000, changed.body && changed.body.goal_amount);
  const cleared = await api("PUT", `/events/${id}`, staff, { ...eventEditForm(changed.body), goalAmount: "" });
  ok("clearing the field clears the goal", cleared.status === 200 && cleared.body.goal_amount === null, cleared.body && cleared.body.goal_amount);

  // The screens and the help.
  const src = fs.readFileSync(path.join(ROOT, "client/src/components/Events.jsx"), "utf8");
  ok("New event has a Goal field that it sends", /<EventGoalInput value={form.goalAmount}/.test(src) && /goalAmount: form\.goalAmount/.test(src));
  ok("Edit event has a Goal field", /\["goalAmount", "Goal \(\$\)", "number"\]/.test(src));
  ok("the card draws the goal as a figure, not a disabled button", /onOpen={rowsKey && onOpenRows/.test(src) && !/disabled={!rowsKey}/.test(src));
  const help = fs.readFileSync(path.join(ROOT, "shared/help/articles.json"), "utf8");
  ok("the help no longer says there is no goal field, and names the one there is", !/there is no goal field/.test(help) && help.includes('\\"Goal ($)\\"'));
});
