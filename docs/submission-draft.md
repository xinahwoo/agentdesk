# AgentDesk — Devpost submission draft (Open Agentic Web / Cognizant)

> Status: **draft only — not registered, not submitted, not deployed.**
> Deadline (verified): 2027-01-11 16:00 UTC = Taipei 2027-01-12 00:00.
> Prizes: $10k total ($5k / $3k / $2k + Otari credit).
> Judging: technology, design, impact, and idea — equally weighted.
> Video rule: < 2 min, public YouTube, entrant explaining in their **own
> human voice — AI-generated narration is prohibited**
> (script: `docs/human-narration-script.md`).

## Project name

AgentDesk — a clinic website built for AI agents

## Tagline

Stop making agents scrape. Publish actions: check availability, book,
cancel, request a callback — with confirm-before-commit safety.

## Text description (paste-ready)

When an AI agent needs to book an appointment today, it scrapes a website,
guesses which button to press, and hopes the form worked. That is fragile,
and sometimes it books the wrong thing.

AgentDesk is a small-business / clinic website built for AI agents as well
as humans. Instead of forcing agents to scrape, it publishes structured
actions — `check_availability`, `book`, `cancel`, `request_callback`, plus
`list_services` — through semantic HTML with `data-agent-action` forms,
JSON-LD structured data with `potentialAction`, an `llms.txt` guide for
visiting agents, and a machine-readable action catalogue (`actions.json`)
with input schemas. The same schemas map 1:1 onto HTTP endpoints for a
server deployment; in this static build they are executed by deterministic
handlers in `runtime.js`, so the whole site deploys to GitHub Pages with no
server and no API key.

The site's own agent network is published as `agent-manifest.json` (index)
and `agents.json` (resolved network in the Neuro SAN data model: metadata
plus tools with name, function description, instructions, and downstream
tools). A `front_desk` agent delegates to a `scheduler`, which checks real
deterministic availability and prepares the action, and every commitment
passes through a `safety_confirmer`: confirm-before-commit. A booking,
cancellation, or callback first returns a plain-language summary with a
confirmation token; nothing is committed until the human explicitly
confirms. Availability is deterministic for a given date and service, so
every visitor and agent sees the same slots; conflicts return honest
alternatives instead of silent failures.

Humans see a normal clinic site (services, booking, my bookings, callback
form). Agents — including the built-in demo agent, whose delegation trace is
shown live — complete the same tasks through the published actions without
scraping. Privacy is deny-by-default: contact details are masked in every
output, private context is shared only on per-run opt-in, peer agent
networks load as JSON only behind explicit consent and are never executed,
and execution is bounded (max 12 steps). An LLM is optional and
bring-your-own-key (OpenAI-compatible, key in browser localStorage only,
sent only to the user's endpoint and only with per-run consent); every
action works deterministically without one.

The pattern generalises beyond clinics: salons, repair shops, restaurants —
anywhere a customer books, cancels, or asks for a callback, the business
can publish actions instead of hoping agents guess right.

Note: the demo clinic is fictional; bookings are stored only in the
visitor's browser and no real appointment is made.

## How it maps to judging

- **Technology:** spec-conformant manifest + Neuro SAN network, in-browser
  runtime with validation and bounded delegation, deterministic action
  handlers with two-step confirmation tokens, idempotency, conflict
  alternatives, JSON-LD / llms.txt / actions.json discovery, optional BYOK
  LLM with consent gates, `node --test` suite.
- **Design:** normal, friendly clinic site for humans; live agent demo with
  visible delegation trace and an unmissable confirmation step; network
  graph and machine-readable file viewer built in.
- **Impact:** any small business can publish actions instead of being
  scraped; agents become reliable and auditable; humans keep final say over
  every commitment.
- **Idea:** websites as action publishers for the agentic web —
  confirm-before-commit as the safety primitive.

## Links (fill in at submission time — none created yet)

- Live site (public URL, GitHub Pages or similar): _TODO after deploy_
- Public repo: _TODO after push_
- Video (public YouTube, < 2 min, entrant's own voice): _TODO after recording_
- Agent manifest: `<live-site>/agent-manifest.json`
- Agent network: `<live-site>/agents.json`
- Actions: `<live-site>/actions.json` · llms.txt: `<live-site>/llms.txt`

## Screenshots to capture (from the deployed/local site)

1. Homepage hero + services (human view).
2. Availability slots + chosen slot in the booking section.
3. Confirm-before-commit box ("nothing is committed yet") before confirming.
4. Agent demo mid-run: delegation trace front_desk → scheduler →
   safety_confirmer with the confirmation pause.
5. Booked result with booking ID + "Your bookings" list.
6. Agent network graph + agent cards.
7. Machine-readable file viewer showing `actions.json` (or `llms.txt`).

## Pre-submission checklist

- [ ] Deploy static site publicly; verify `agent-manifest.json`,
      `agents.json`, `actions.json`, `llms.txt`, `runtime.js`, `index.html`
      all load over HTTPS with no login.
- [ ] Push public repo (MIT license included); README links work.
- [ ] Record video in entrant's own human voice (< 2 min, script in
      `docs/human-narration-script.md`); **no AI narration**.
- [ ] Upload video as **Public** on YouTube; verify in incognito.
- [ ] Capture the 7 screenshots above from the live site.
- [ ] Run `node --test` once more; rehearse the agent demo end-to-end on
      the live URL (check slots → book → confirmation pause → confirm →
      booking ID; cancel; callback).
- [ ] Fill Devpost fields from this draft; confirm before final submit.
- [ ] Submit before 2027-01-11 16:00 UTC (Taipei 2027-01-12 00:00).
