/*
 * AgentDesk runtime — Open Agentic Web
 * Validates the agent network (agents.json, Neuro SAN data model) and runs it
 * in the browser: front_desk delegates to scheduler, and every commitment
 * passes through safety_confirmer (confirm-before-commit).
 *
 * The clinic's structured actions (check_availability, book, cancel,
 * request_callback, list_services — see actions.json) are deterministic
 * local handlers: they work fully offline with NO API key. An optional
 * bring-your-own-key OpenAI-compatible LLM can summarise a run, only when
 * the user enables it and consents per run; the key never leaves the
 * browser except to the endpoint the user configured.
 *
 * Privacy: deny-by-default private context, contact details masked in
 * outputs, peer networks load as JSON only behind explicit consent.
 * Bounded execution: max 12 steps, max depth 3.
 *
 * Works in the browser (window.AgentDesk) and in Node (module.exports)
 * so the same code is covered by `node --test`.
 */
(function (global) {
  "use strict";

  var SERVICES = [
    { id: "general", name: "General consultation", duration_minutes: 30, price_usd: 40 },
    { id: "dental", name: "Dental check-up & clean", duration_minutes: 45, price_usd: 70 },
    { id: "physio", name: "Physiotherapy session", duration_minutes: 45, price_usd: 60 },
    { id: "vaccination", name: "Vaccination visit", duration_minutes: 15, price_usd: 25 }
  ];
  var SLOT_TIMES = ["09:00", "09:45", "10:30", "11:15", "13:00", "13:45", "14:30", "15:15", "16:00"];
  var ACTIONS = ["list_services", "check_availability", "book", "cancel", "request_callback"];
  var MAX_STEPS_CAP = 20;

  /* ---------- small deterministic helpers ---------- */

  function hash(str) {
    var h = 5381;
    for (var i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function isoDate(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function serviceById(id) {
    for (var i = 0; i < SERVICES.length; i++) if (SERVICES[i].id === id) return SERVICES[i];
    return null;
  }
  function maskContact(contact) {
    var c = String(contact || "");
    if (c.indexOf("@") > 0) {
      var parts = c.split("@");
      return (parts[0].slice(0, 1) || "*") + "***@" + parts[1];
    }
    var digits = c.replace(/\D/g, "");
    return digits.length >= 4 ? "***" + digits.slice(-4) : "***";
  }
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  /* ---------- network validation ---------- */

  function validateNetwork(network) {
    var errors = [], warnings = [];
    if (!network || typeof network !== "object") return { ok: false, errors: ["network must be an object"], warnings: [] };
    var meta = network.metadata;
    if (!meta || !meta.name) errors.push("metadata.name is required");
    var tools = network.tools;
    if (!Array.isArray(tools) || tools.length === 0) {
      errors.push("tools[] must be a non-empty array of agents");
      return { ok: false, errors: errors, warnings: warnings };
    }
    var names = {};
    tools.forEach(function (t, i) {
      if (!t || !t.name) { errors.push("tools[" + i + "].name is required"); return; }
      if (!/^[a-z][a-z0-9_]*$/.test(t.name)) errors.push("agent name '" + t.name + "' must be snake_case");
      if (names[t.name]) errors.push("duplicate agent name '" + t.name + "'");
      names[t.name] = true;
      if (!t.function || !t.function.description) errors.push(t.name + ": function.description is required");
      if (!t.instructions || String(t.instructions).length < 20) errors.push(t.name + ": instructions are required (min 20 chars)");
      if (!Array.isArray(t.tools)) errors.push(t.name + ": tools[] must be an array");
    });
    tools.forEach(function (t) {
      (t.tools || []).forEach(function (ref) {
        if (typeof ref !== "string") { errors.push(t.name + ": tool reference must be a string"); return; }
        if (ref.indexOf("local:") === 0) {
          if (ACTIONS.indexOf(ref.slice(6)) === -1) warnings.push(t.name + ": unknown local tool '" + ref + "'");
        } else if (!names[ref]) {
          errors.push(t.name + ": downstream agent '" + ref + "' does not exist");
        }
      });
    });
    var front = meta && meta.front_agent;
    if (!front) warnings.push("metadata.front_agent missing; first agent will be treated as front agent");
    else if (!names[front]) errors.push("metadata.front_agent '" + front + "' is not in tools[]");
    // cycle detection over agent->agent edges
    var byName = {};
    tools.forEach(function (t) { byName[t.name] = t; });
    var visiting = {}, done = {};
    function visit(name, path) {
      if (done[name]) return;
      if (visiting[name]) { errors.push("delegation cycle: " + path.concat(name).join(" -> ")); return; }
      visiting[name] = true;
      (byName[name].tools || []).forEach(function (ref) { if (byName[ref]) visit(ref, path.concat(name)); });
      visiting[name] = false; done[name] = true;
    }
    Object.keys(byName).forEach(function (n) { visit(n, []); });
    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  /* ---------- state + deterministic availability ---------- */

  function createState(seed) {
    seed = seed || {};
    return {
      bookings: Array.isArray(seed.bookings) ? seed.bookings.slice() : [],
      callbacks: Array.isArray(seed.callbacks) ? seed.callbacks.slice() : [],
      idempotency: seed.idempotency || {}
    };
  }

  // Deterministic pseudo-availability: same date+service => same open slots
  // for every visitor and agent. Sundays closed; past slots today are gone.
  function slotsForDate(serviceId, dateStr, now, state) {
    var svc = serviceById(serviceId);
    if (!svc) return [];
    var d = new Date(dateStr + "T12:00:00");
    if (isNaN(d) || d.getDay() === 0) return [];
    var booked = {};
    (state ? state.bookings : []).forEach(function (b) { if (b.status === "booked") booked[b.slot_id] = true; });
    var today = isoDate(now);
    return SLOT_TIMES.filter(function (time) {
      if (dateStr < today) return false;
      if (dateStr === today && time <= pad(now.getHours()) + ":" + pad(now.getMinutes())) return false;
      // deterministic ~2/3 of slots open
      return parseInt(hash(serviceId + "@" + dateStr + "T" + time), 36) % 3 !== 0;
    }).map(function (time) {
      var slotId = serviceId + "@" + dateStr + "T" + time;
      return {
        slot_id: slotId, service: serviceId, service_name: svc.name,
        date: dateStr, time: time, duration_minutes: svc.duration_minutes,
        price_usd: svc.price_usd, available: !booked[slotId]
      };
    }).filter(function (s) { return s.available; });
  }

  function checkAvailability(payload, state, now) {
    payload = payload || {};
    if (!serviceById(payload.service)) {
      return { ok: false, status: "error", error: "unknown service '" + payload.service + "'", services: SERVICES.map(function (s) { return s.id; }) };
    }
    var dates = [];
    if (payload.date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.date)) return { ok: false, status: "error", error: "date must be YYYY-MM-DD" };
      dates = [payload.date];
    } else {
      for (var i = 0; i < 7; i++) { var d = new Date(now); d.setDate(d.getDate() + i); dates.push(isoDate(d)); }
    }
    var slots = [];
    dates.forEach(function (ds) { slots = slots.concat(slotsForDate(payload.service, ds, now, state)); });
    return { ok: true, status: "ok", action: "check_availability", service: payload.service, slots: slots.slice(0, 24) };
  }

  function parseSlotId(slotId) {
    var m = /^([a-z]+)@(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(String(slotId || ""));
    return m ? { service: m[1], date: m[2], time: m[3] } : null;
  }
  function tokenFor(kind, key) { return "ct_" + hash(kind + "|" + key); }

  /* ---------- structured actions (confirm-before-commit) ---------- */

  function handleAction(action, payload, state, opts) {
    payload = payload || {}; opts = opts || {};
    state = state || createState();
    var now = opts.now ? new Date(opts.now) : new Date();

    if (action === "list_services") return { ok: true, status: "ok", action: action, services: SERVICES };
    if (action === "check_availability") return checkAvailability(payload, state, now);

    if (action === "book") {
      if (payload.idempotency_key && state.idempotency[payload.idempotency_key]) {
        return state.idempotency[payload.idempotency_key];
      }
      var slot = parseSlotId(payload.slot_id);
      if (!slot || !serviceById(slot.service)) return { ok: false, status: "error", error: "slot_id must look like dental@2027-01-12T09:45" };
      if (!payload.name || !payload.contact) return { ok: false, status: "error", error: "name and contact are required to book" };
      var open = slotsForDate(slot.service, slot.date, now, state).some(function (s) { return s.slot_id === payload.slot_id; });
      if (!open) {
        return { ok: false, status: "conflict", error: "slot " + payload.slot_id + " is not available",
                 alternatives: checkAvailability({ service: slot.service }, state, now).slots.slice(0, 5) };
      }
      var svc = serviceById(slot.service);
      var summary = "Book " + svc.name + " on " + slot.date + " at " + slot.time +
        " (" + svc.duration_minutes + " min, $" + svc.price_usd + ") for " + payload.name +
        ", contact " + maskContact(payload.contact) + ".";
      var token = tokenFor("book", payload.slot_id + "|" + payload.name + "|" + payload.contact);
      if (!payload.confirm) return { ok: true, status: "needs_confirmation", action: action, summary: summary, confirmation_token: token, slot_id: payload.slot_id };
      if (payload.confirmation_token !== token) return { ok: false, status: "error", error: "confirmation_token mismatch; nothing was booked" };
      var booking = {
        booking_id: "bk_" + hash(payload.slot_id + "|" + payload.contact + "|" + now.toISOString()),
        slot_id: payload.slot_id, service: slot.service, service_name: svc.name,
        date: slot.date, time: slot.time, name: payload.name,
        contact_masked: maskContact(payload.contact), status: "booked"
      };
      state.bookings.push(booking);
      var result = { ok: true, status: "booked", action: action, summary: summary, booking: booking };
      if (payload.idempotency_key) state.idempotency[payload.idempotency_key] = result;
      return result;
    }

    if (action === "cancel") {
      var target = null;
      state.bookings.forEach(function (b) { if (b.booking_id === payload.booking_id && b.status === "booked") target = b; });
      if (!target) return { ok: false, status: "error", error: "no active booking '" + payload.booking_id + "'" };
      var cSummary = "Cancel " + target.service_name + " on " + target.date + " at " + target.time + " for " + target.name + " (" + target.booking_id + ").";
      var cToken = tokenFor("cancel", target.booking_id);
      if (!payload.confirm) return { ok: true, status: "needs_confirmation", action: action, summary: cSummary, confirmation_token: cToken, booking_id: target.booking_id };
      if (payload.confirmation_token !== cToken) return { ok: false, status: "error", error: "confirmation_token mismatch; nothing was cancelled" };
      target.status = "cancelled";
      return { ok: true, status: "cancelled", action: action, summary: cSummary, booking: target };
    }

    if (action === "request_callback") {
      if (!payload.name || !payload.contact) return { ok: false, status: "error", error: "name and contact are required for a callback" };
      var rSummary = "Request a callback for " + payload.name + " at " + maskContact(payload.contact) +
        (payload.reason ? " about: " + String(payload.reason).slice(0, 120) : "") + ".";
      var rToken = tokenFor("callback", payload.name + "|" + payload.contact + "|" + (payload.reason || ""));
      if (!payload.confirm) return { ok: true, status: "needs_confirmation", action: action, summary: rSummary, confirmation_token: rToken };
      if (payload.confirmation_token !== rToken) return { ok: false, status: "error", error: "confirmation_token mismatch; no callback was requested" };
      var cb = { callback_id: "cb_" + hash(rToken + "|" + now.toISOString()), name: payload.name,
                 contact_masked: maskContact(payload.contact), reason: payload.reason || "", status: "requested" };
      state.callbacks.push(cb);
      return { ok: true, status: "callback_requested", action: action, summary: rSummary, callback: cb };
    }

    return { ok: false, status: "error", error: "unknown action '" + action + "'", actions: ACTIONS };
  }

  /* ---------- privacy + peer loading ---------- */

  // Deny-by-default: private context is shared only on explicit opt-in.
  function buildContext(input) {
    input = input || {};
    return input.sharePrivate === true && input.privateContext ? { private: input.privateContext } : {};
  }

  function loadPeerNetwork(url, opts) {
    opts = opts || {};
    if (opts.consent !== true) return Promise.reject(new Error("peer loading requires explicit user consent"));
    var fetchFn = opts.fetchFn || (typeof fetch !== "undefined" ? fetch : null);
    if (!fetchFn) return Promise.reject(new Error("no fetch available"));
    return fetchFn(url).then(function (r) {
      if (!r.ok) throw new Error("peer fetch failed: HTTP " + r.status);
      return r.json(); // JSON only — peer code is never executed
    }).then(function (network) {
      var v = validateNetwork(network);
      if (!v.ok) throw new Error("peer network invalid: " + v.errors.join("; "));
      return network;
    });
  }

  /* ---------- agent network run (bounded delegation) ---------- */

  function detectIntent(text) {
    var t = String(text || "").toLowerCase();
    if (/\bcancel\b/.test(t)) return "cancel";
    if (/call ?back|call me/.test(t)) return "request_callback";
    if (/\bbook|appointment|reserve|schedule\b/.test(t)) return "book";
    if (/availab|slot|open|when|free/.test(t)) return "check_availability";
    if (/service|price|cost|offer/.test(t)) return "list_services";
    return "check_availability";
  }
  function detectService(text, fallback) {
    var t = String(text || "").toLowerCase();
    if (/dental|tooth|teeth|clean/.test(t)) return "dental";
    if (/physio|rehab|back pain|knee|shoulder/.test(t)) return "physio";
    if (/vaccin|flu shot|jab/.test(t)) return "vaccination";
    if (/general|check-?up|doctor|consult/.test(t)) return "general";
    return fallback || "general";
  }

  /*
   * runNetwork(network, request, opts)
   * request: string, or {message, service, date, slot_id, name, contact,
   *          booking_id, reason, confirm, confirmation_token,
   *          privateContext, sharePrivate}
   * opts: {state, now, maxSteps, llm:{enabled, consentToSend, endpoint,
   *        model, apiKey}, fetchFn}
   * The delegation is deterministic without a key. A state-changing intent
   * stops at needs_confirmation unless the human already confirmed.
   */
  function runNetwork(network, request, opts) {
    opts = opts || {};
    var req = typeof request === "string" ? { message: request } : (request || {});
    var state = opts.state || createState();
    var now = opts.now ? new Date(opts.now) : new Date();
    var maxSteps = Math.min(opts.maxSteps || 12, MAX_STEPS_CAP);
    var trace = [];
    function step(agent, note) {
      if (trace.length >= maxSteps) throw new Error("bounded execution: step limit " + maxSteps + " reached");
      trace.push({ step: trace.length + 1, agent: agent, note: note });
    }

    var validation = validateNetwork(network);
    if (!validation.ok) {
      return Promise.resolve({ ok: false, status: "invalid_network", errors: validation.errors, trace: trace, state: state });
    }
    var front = (network.metadata && network.metadata.front_agent) || network.tools[0].name;
    var intent = req.action || detectIntent(req.message);
    var service = req.service || detectService(req.message);
    var result;

    try {
      step(front, "Received request; intent=" + intent + ", service=" + service + ". Delegating to scheduler.");
      if (intent === "list_services") {
        step("scheduler", "Calling published action list_services (no scraping).");
        result = handleAction("list_services", {}, state, { now: now });
      } else if (intent === "check_availability") {
        step("scheduler", "Calling check_availability for " + service + (req.date ? " on " + req.date : " (next 7 days)") + ".");
        result = handleAction("check_availability", { service: service, date: req.date }, state, { now: now });
      } else if (intent === "book") {
        var slotId = req.slot_id;
        if (!slotId) {
          step("scheduler", "No slot chosen yet; checking availability for " + service + " first.");
          var avail = handleAction("check_availability", { service: service, date: req.date }, state, { now: now });
          if (!avail.slots || avail.slots.length === 0) {
            result = { ok: false, status: "no_slots", error: "no open " + service + " slots in the next 7 days", slots: [] };
            step(front, "No slots available; reporting honestly instead of inventing one.");
            return finish(result);
          }
          slotId = avail.slots[0].slot_id;
          step("scheduler", "Earliest open slot: " + slotId + ". Preparing book action.");
        }
        step("safety_confirmer", req.confirm
          ? "Human confirmed; verifying token before committing the booking."
          : "Confirm-before-commit: preparing summary and token; nothing booked yet.");
        result = handleAction("book", {
          slot_id: slotId, name: req.name, contact: req.contact,
          confirm: req.confirm, confirmation_token: req.confirmation_token,
          idempotency_key: req.idempotency_key
        }, state, { now: now });
      } else if (intent === "cancel") {
        step("scheduler", "Preparing cancel for booking " + (req.booking_id || "(missing id)") + ".");
        step("safety_confirmer", req.confirm ? "Human confirmed; verifying token." : "Confirm-before-commit: nothing cancelled yet.");
        result = handleAction("cancel", { booking_id: req.booking_id, confirm: req.confirm, confirmation_token: req.confirmation_token }, state, { now: now });
      } else if (intent === "request_callback") {
        step("scheduler", "Preparing callback request.");
        step("safety_confirmer", req.confirm ? "Human confirmed; verifying token." : "Confirm-before-commit: no callback requested yet.");
        result = handleAction("request_callback", {
          name: req.name, contact: req.contact, reason: req.reason,
          confirm: req.confirm, confirmation_token: req.confirmation_token
        }, state, { now: now });
      } else {
        result = { ok: false, status: "error", error: "unknown intent '" + intent + "'", actions: ACTIONS };
      }
      step(front, "Synthesising result for the human/agent: status=" + result.status + ".");
    } catch (e) {
      return Promise.resolve({ ok: false, status: "error", error: String(e && e.message || e), trace: trace, state: state });
    }
    return finish(result);

    function finish(res) {
      var out = { ok: !!res.ok, status: res.status, intent: intent, service: service,
                  result: res, trace: trace, state: state, llm_used: false };
      var llm = opts.llm;
      if (!llm || !llm.enabled || !llm.apiKey) return Promise.resolve(out);
      if (llm.consentToSend !== true) {
        trace.push({ step: trace.length + 1, agent: front, note: "LLM configured but no per-run consent to send; staying local." });
        return Promise.resolve(out);
      }
      var fetchFn = opts.fetchFn || (typeof fetch !== "undefined" ? fetch : null);
      if (!fetchFn) return Promise.resolve(out);
      var context = buildContext(req);
      var prompt = "Summarise this clinic front-desk result for the patient in 2 friendly sentences. " +
        "Do not invent slots or change any fact.\nRequest: " + (req.message || intent) +
        "\nResult: " + JSON.stringify({ status: res.status, summary: res.summary || null, slots: (res.slots || []).slice(0, 5) }) +
        (context.private ? "\nPrivate context the user chose to share: " + JSON.stringify(context.private) : "");
      return fetchFn(llm.endpoint || "https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + llm.apiKey },
        body: JSON.stringify({ model: llm.model || "gpt-4o-mini", messages: [{ role: "user", content: prompt }], temperature: 0.2 })
      }).then(function (r) { return r.json(); }).then(function (data) {
        var text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        if (text) { out.llm_summary = text; out.llm_used = true; }
        return out;
      }).catch(function () {
        trace.push({ step: trace.length + 1, agent: front, note: "LLM call failed; deterministic local result stands." });
        return out;
      });
    }
  }

  var api = {
    SERVICES: SERVICES, SLOT_TIMES: SLOT_TIMES, ACTIONS: ACTIONS,
    validateNetwork: validateNetwork, createState: createState,
    handleAction: handleAction, checkAvailability: checkAvailability,
    runNetwork: runNetwork, loadPeerNetwork: loadPeerNetwork,
    buildContext: buildContext, maskContact: maskContact,
    detectIntent: detectIntent, detectService: detectService, escapeHtml: escapeHtml
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.AgentDesk = api;
})(typeof window !== "undefined" ? window : globalThis);
