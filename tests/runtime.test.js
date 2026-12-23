"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const AD = require("../runtime.js");

const network = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "agents.json"), "utf8"));
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "agent-manifest.json"), "utf8"));
const actions = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "actions.json"), "utf8"));
// Monday 2027-01-11 08:00 local — before opening, so today's slots are open.
const NOW = new Date(2027, 0, 11, 8, 0, 0);

test("shipped network validates and matches the manifest", () => {
  const v = AD.validateNetwork(network);
  assert.equal(v.ok, true, v.errors.join("; "));
  assert.equal(network.metadata.front_agent, "front_desk");
  assert.deepEqual(network.tools.map(t => t.name), ["front_desk", "scheduler", "safety_confirmer"]);
  assert.equal(manifest.network, "agents.json");
  assert.equal(manifest.runtime, "runtime.js");
  assert.equal(manifest.entry_agent, "front_desk");
});

test("validation rejects missing fields, dangling refs, duplicates, cycles", () => {
  assert.equal(AD.validateNetwork(null).ok, false);
  assert.equal(AD.validateNetwork({ metadata: { name: "x" }, tools: [] }).ok, false);
  const dangling = JSON.parse(JSON.stringify(network));
  dangling.tools[0].tools.push("ghost_agent");
  assert.match(AD.validateNetwork(dangling).errors.join(" "), /ghost_agent/);
  const dup = JSON.parse(JSON.stringify(network));
  dup.tools.push(dup.tools[1]);
  assert.match(AD.validateNetwork(dup).errors.join(" "), /duplicate/);
  const cyclic = JSON.parse(JSON.stringify(network));
  cyclic.tools[2].tools.push("front_desk");
  assert.match(AD.validateNetwork(cyclic).errors.join(" "), /cycle/);
  const noDesc = JSON.parse(JSON.stringify(network));
  delete noDesc.tools[1].function.description;
  assert.equal(AD.validateNetwork(noDesc).ok, false);
});

test("actions.json catalogue matches runtime handlers", () => {
  assert.deepEqual(actions.actions.map(a => a.name).sort(), [...AD.ACTIONS].sort());
  for (const a of actions.actions) {
    if (a.side_effect) assert.equal(a.requires_confirmation, true, a.name);
  }
});

test("availability is deterministic, skips Sunday, rejects bad input", () => {
  const s1 = AD.createState(), s2 = AD.createState();
  const a = AD.handleAction("check_availability", { service: "dental" }, s1, { now: NOW });
  const b = AD.handleAction("check_availability", { service: "dental" }, s2, { now: NOW });
  assert.equal(a.ok, true);
  assert.deepEqual(a.slots, b.slots);
  assert.ok(a.slots.length > 0);
  assert.ok(a.slots.every(s => new Date(s.date + "T12:00:00").getDay() !== 0));
  assert.equal(AD.handleAction("check_availability", { service: "nope" }, s1, { now: NOW }).ok, false);
  assert.equal(AD.handleAction("check_availability", { service: "dental", date: "tomorrow" }, s1, { now: NOW }).ok, false);
  // Sunday 2027-01-17: closed
  const sun = AD.handleAction("check_availability", { service: "dental", date: "2027-01-17" }, s1, { now: NOW });
  assert.equal(sun.slots.length, 0);
});

test("book is confirm-before-commit; token mismatch commits nothing", () => {
  const state = AD.createState();
  const slot = AD.handleAction("check_availability", { service: "dental" }, state, { now: NOW }).slots[0];
  const payload = { slot_id: slot.slot_id, name: "Alex Chen", contact: "alex@example.com" };
  const prep = AD.handleAction("book", payload, state, { now: NOW });
  assert.equal(prep.status, "needs_confirmation");
  assert.ok(prep.confirmation_token);
  assert.equal(state.bookings.length, 0, "nothing committed before confirmation");
  assert.ok(!prep.summary.includes("alex@example.com"), "contact masked in summary");

  const bad = AD.handleAction("book", { ...payload, confirm: true, confirmation_token: "ct_wrong" }, state, { now: NOW });
  assert.equal(bad.ok, false);
  assert.equal(state.bookings.length, 0);

  const done = AD.handleAction("book", { ...payload, confirm: true, confirmation_token: prep.confirmation_token }, state, { now: NOW });
  assert.equal(done.status, "booked");
  assert.match(done.booking.booking_id, /^bk_/);
  assert.equal(state.bookings.length, 1);
  // slot no longer available; second booking conflicts with alternatives
  const again = AD.handleAction("book", { slot_id: slot.slot_id, name: "Bo", contact: "bo@example.com" }, state, { now: NOW });
  assert.equal(again.status, "conflict");
  assert.ok(again.alternatives.length > 0);
});

test("book validates input and honours idempotency keys", () => {
  const state = AD.createState();
  assert.equal(AD.handleAction("book", { slot_id: "junk", name: "A", contact: "a@b.c" }, state, { now: NOW }).ok, false);
  const slot = AD.handleAction("check_availability", { service: "general" }, state, { now: NOW }).slots[0];
  const payload = { slot_id: slot.slot_id, name: "A", contact: "a@b.c", idempotency_key: "k1" };
  const prep = AD.handleAction("book", payload, state, { now: NOW });
  const first = AD.handleAction("book", { ...payload, confirm: true, confirmation_token: prep.confirmation_token }, state, { now: NOW });
  const replay = AD.handleAction("book", { ...payload, confirm: true, confirmation_token: prep.confirmation_token }, state, { now: NOW });
  assert.equal(replay.booking.booking_id, first.booking.booking_id);
  assert.equal(state.bookings.length, 1);
});

test("cancel is two-step and frees the slot", async () => {
  const state = AD.createState();
  const slot = AD.handleAction("check_availability", { service: "physio" }, state, { now: NOW }).slots[0];
  const payload = { slot_id: slot.slot_id, name: "Sam", contact: "+886 912 345 678" };
  const prep = AD.handleAction("book", payload, state, { now: NOW });
  const booked = AD.handleAction("book", { ...payload, confirm: true, confirmation_token: prep.confirmation_token }, state, { now: NOW });
  const id = booked.booking.booking_id;
  assert.equal(AD.handleAction("cancel", { booking_id: "bk_nope" }, state, { now: NOW }).ok, false);
  const cPrep = AD.handleAction("cancel", { booking_id: id }, state, { now: NOW });
  assert.equal(cPrep.status, "needs_confirmation");
  assert.equal(state.bookings[0].status, "booked", "not cancelled before confirmation");
  const done = AD.handleAction("cancel", { booking_id: id, confirm: true, confirmation_token: cPrep.confirmation_token }, state, { now: NOW });
  assert.equal(done.status, "cancelled");
  const avail = AD.handleAction("check_availability", { service: "physio", date: slot.date }, state, { now: NOW });
  assert.ok(avail.slots.some(s => s.slot_id === slot.slot_id), "slot freed after cancel");
});

test("callback is two-step and masks contact", () => {
  const state = AD.createState();
  const prep = AD.handleAction("request_callback", { name: "Jo", contact: "0912-345-678", reason: "test results" }, state, { now: NOW });
  assert.equal(prep.status, "needs_confirmation");
  assert.equal(state.callbacks.length, 0);
  assert.ok(!prep.summary.includes("0912-345-678"));
  const done = AD.handleAction("request_callback",
    { name: "Jo", contact: "0912-345-678", reason: "test results", confirm: true, confirmation_token: prep.confirmation_token },
    state, { now: NOW });
  assert.equal(done.status, "callback_requested");
  assert.equal(state.callbacks.length, 1);
});

test("runNetwork delegates front_desk -> scheduler -> safety_confirmer, bounded", async () => {
  const state = AD.createState();
  const out = await AD.runNetwork(network,
    { message: "Please book a dental check-up", name: "Alex Chen", contact: "alex@example.com" },
    { state, now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.status, "needs_confirmation", "agent must not commit without human confirmation");
  assert.deepEqual([...new Set(out.trace.map(t => t.agent))], ["front_desk", "scheduler", "safety_confirmer"]);
  assert.ok(out.trace.length <= 12);
  assert.equal(state.bookings.length, 0);

  // human confirms with the token from the prepared action
  const slotId = out.result.summary && AD.handleAction("check_availability", { service: "dental" }, state, { now: NOW }).slots[0].slot_id;
  const confirmed = await AD.runNetwork(network,
    { message: "book dental", slot_id: slotId, name: "Alex Chen", contact: "alex@example.com",
      confirm: true, confirmation_token: out.result.confirmation_token },
    { state, now: NOW });
  assert.equal(confirmed.status, "booked");
  assert.equal(state.bookings.length, 1);
  assert.equal(confirmed.llm_used, false, "works with no API key");
});

test("runNetwork availability + services intents; invalid network rejected", async () => {
  const avail = await AD.runNetwork(network, "What dental slots are available?", { now: NOW });
  assert.equal(avail.status, "ok");
  assert.ok(avail.result.slots.length > 0);
  const svc = await AD.runNetwork(network, "What services and prices do you offer?", { now: NOW });
  assert.equal(svc.result.services.length, 4);
  const bad = await AD.runNetwork({ metadata: {}, tools: [] }, "hi", { now: NOW });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, "invalid_network");
});

test("privacy: deny-by-default context, peer loading needs consent, LLM needs consent", async () => {
  assert.deepEqual(AD.buildContext({ privateContext: { note: "x" } }), {});
  assert.deepEqual(AD.buildContext({ privateContext: { note: "x" }, sharePrivate: true }), { private: { note: "x" } });
  await assert.rejects(() => AD.loadPeerNetwork("https://example.com/agents.json", {}), /consent/);
  const peer = await AD.loadPeerNetwork("https://example.com/agents.json", {
    consent: true,
    fetchFn: async () => ({ ok: true, json: async () => network })
  });
  assert.equal(peer.metadata.name, "AgentDesk");

  let called = false;
  const out = await AD.runNetwork(network, "dental availability", {
    now: NOW,
    llm: { enabled: true, apiKey: "sk-test", consentToSend: false },
    fetchFn: async () => { called = true; throw new Error("should not be called"); }
  });
  assert.equal(called, false, "no LLM call without per-run consent");
  assert.equal(out.llm_used, false);
});

test("optional BYOK LLM summarises only with consent; failure falls back local", async () => {
  const okOut = await AD.runNetwork(network, "dental availability", {
    now: NOW,
    llm: { enabled: true, apiKey: "sk-test", consentToSend: true, endpoint: "https://example.com/v1/chat/completions", model: "m" },
    fetchFn: async (url, init) => {
      assert.equal(init.headers.Authorization, "Bearer sk-test");
      return { json: async () => ({ choices: [{ message: { content: "Slots are open this week." } }] }) };
    }
  });
  assert.equal(okOut.llm_used, true);
  assert.match(okOut.llm_summary, /Slots are open/);

  const failOut = await AD.runNetwork(network, "dental availability", {
    now: NOW,
    llm: { enabled: true, apiKey: "sk-test", consentToSend: true },
    fetchFn: async () => { throw new Error("network down"); }
  });
  assert.equal(failOut.ok, true, "deterministic result stands when LLM fails");
  assert.equal(failOut.llm_used, false);
});

test("unknown action and masking helpers", () => {
  assert.equal(AD.handleAction("teleport", {}, AD.createState(), { now: NOW }).ok, false);
  assert.equal(AD.maskContact("alex@example.com"), "a***@example.com");
  assert.equal(AD.maskContact("+886 912 345 678"), "***5678");
});
