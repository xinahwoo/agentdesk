# AgentDesk

**A small-business / clinic website built for AI agents — not just humans.**

Today, when an AI agent needs to book an appointment, it scrapes a website,
guesses which button to press, and hopes the form worked. AgentDesk flips
that: the site **publishes structured actions** — `check_availability`,
`book`, `cancel`, `request_callback` — through semantic HTML, JSON-LD,
`llms.txt`, a machine-readable action catalogue (`actions.json`), and
deterministic runtime handlers. Humans see a normal clinic site; agents
complete tasks through the published actions, without scraping.

Built for the **Open Agentic Web** (Devpost / Cognizant). Static and
deployable as-is (e.g. GitHub Pages); no server, no build step, no API key
required.

> Demo notice: "Sunrise Family Clinic" is fictional. Bookings and callbacks
> are stored only in the visitor's browser; no real appointment is made.

## Try it

```sh
cd open-agentic-web
python3 -m http.server 8000
# open http://localhost:8000
```

(Serve over HTTP — the page fetches `agents.json` / `agent-manifest.json`,
which browsers block from `file://`.)

1. **As a human:** pick a service, check availability, choose a slot, review,
   confirm. Cancel from "Your bookings", or request a callback.
2. **As an agent:** use the *Agent demo* panel. The site's own agent network
   (`front_desk → scheduler → safety_confirmer`) runs in your browser via
   `runtime.js`, calls the published actions, shows its delegation trace,
   and stops for your confirmation before committing anything.

## How it conforms to the spec

| Requirement | Where |
|---|---|
| Public `.json` agent network + capabilities | `agent-manifest.json` (index) → `agents.json` (resolved network, Neuro SAN model: `metadata`, `tools[]` with `name` / `function.description` / `instructions` / `tools[]`) |
| Runtime file that runs the network in the browser | `runtime.js` — validates the network, runs the bounded delegation loop |
| Interface users/agents interact with | `index.html` — human clinic site + agent demo panel + network graph + manifest viewer |
| Optional LLM key configuration | BYOK panel in `index.html`; OpenAI-compatible, key in `localStorage` only |
| Machine-readable actions for visiting agents | `actions.json` (schemas), `services.json`, `availability.json`, `llms.txt`, JSON-LD `potentialAction` in `index.html`, `data-agent-action` attributes on forms |

## The agent network

- **`front_desk`** — front agent; understands the request and delegates.
- **`scheduler`** — checks deterministic availability and prepares actions
  using only the published catalogue (no scraping, no guessing).
- **`safety_confirmer`** — enforces **confirm-before-commit**: every booking,
  cancellation, and callback first returns a plain-language summary plus a
  confirmation token; nothing is committed until the human confirms with
  that token.

## Structured actions

Defined in `actions.json`; executed by deterministic handlers in
`runtime.js` (`AgentDesk.handleAction(action, payload, state)`). The same
schemas map 1:1 onto `POST /actions/<name>` for a server deployment.

| Action | Side effect | Confirmation |
|---|---|---|
| `list_services` | no | — |
| `check_availability` `{service, date?}` | no | — |
| `book` `{slot_id, name, contact}` | yes | two-step token |
| `cancel` `{booking_id}` | yes | two-step token |
| `request_callback` `{name, contact, reason?}` | yes | two-step token |

Availability is **deterministic** for a given date + service (seeded from the
slot id), so every visitor and every agent sees the same open slots without
a server. Sundays are closed; past slots disappear; booked slots conflict
honestly and return alternatives. Bookings support idempotency keys.

## Safety & privacy

- **Confirm-before-commit** for every state change; token mismatch commits nothing.
- **Deny-by-default private context** — nothing private is shared unless the
  user opts in per run; contact details are masked in every output.
- **Bounded execution** — max 12 delegation steps, max depth 3.
- **Peer loading** — peer networks load as JSON only, behind explicit user
  consent, are validated, and peer code is never executed.
- **Optional BYOK LLM** — all actions work deterministically with no key. A
  configured key stays in browser `localStorage`, is sent only to the
  endpoint the user chose, and only on runs where the user ticks consent.
  LLM failure falls back to the deterministic result.

## Files

```
index.html            human site + agent demo + graph + manifest viewer + BYOK
runtime.js            network validation, delegation loop, action handlers (browser + Node)
agent-manifest.json   spec index: network, runtime, interface, capabilities
agents.json           resolved agent network (Neuro SAN data model)
actions.json          machine-readable action catalogue with input schemas
services.json         services, durations, prices
availability.json     availability template / deterministic generation rule
llms.txt              guide for visiting agents
tests/runtime.test.js node --test suite
docs/                 submission draft + human narration script
```

## Tests

```sh
node --test        # or: npm test
```

Covers network validation (dangling refs, duplicates, cycles), deterministic
availability, confirm-before-commit for book/cancel/callback, conflicts,
idempotency, delegation trace + bounds, privacy/consent gates, and the
optional BYOK LLM path (mocked).

## Deploy (GitHub Pages)

Push this folder to a public repo and enable Pages on the branch root —
everything is static, relative-pathed, and dependency-free. (Deployment is
intentionally not done as part of this build.)

## Limitations

- Static demo: state lives in each visitor's browser, so two visitors don't
  see each other's bookings. A real deployment would put the same action
  schemas behind a server with shared state and authentication.
- Intent detection for the demo agent is keyword-based and deterministic by
  design; the optional BYOK LLM only summarises, it never decides bookings.

## License

MIT — see `LICENSE`.
