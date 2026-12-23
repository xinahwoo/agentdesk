# AgentDesk — human narration script (< 2 minutes)

> **The entrant must record this in their own human voice.**
> AI-generated narration is prohibited by the rules — do not use TTS, voice
> cloning, or an AI voice for any part of the video. The video must be
> public on YouTube, under 2 minutes, with the entrant explaining the
> project. Target runtime below: ~1:45 at a natural speaking pace
> (~230 words).

## Script (read verbatim or close to it; replace [your name])

**[0:00–0:12 · on camera or over the homepage]**
"Hi, I'm [your name], and this is AgentDesk — a clinic website built for AI
agents, not just humans."

**[0:12–0:35 · show a normal booking page / the problem]**
"Today, when an AI agent needs to book an appointment, it usually scrapes a
website, guesses which button to press, and hopes the form worked. That is
fragile — and sometimes it books the wrong thing entirely. Every small
business website becomes a puzzle the agent has to solve again, and the
business has no say in what the agent does."

**[0:35–0:58 · scroll the site, then open llms.txt / actions.json]**
"AgentDesk flips that. This clinic publishes structured actions: check
availability, book, cancel, and request a callback — described in
actions.json, llms.txt, and JSON-LD. Humans still see a normal site. Agents
use the published actions. No scraping, no guessing."

**[0:58–1:32 · agent demo: type the dental booking task, run it, pause on the confirmation box, then confirm]**
"Watch. I ask the agent to book a dental check-up. The front desk delegates
to the scheduler, which checks real, deterministic availability and picks
the earliest open slot. Then the safety confirmer stops — nothing is booked
yet. It shows me exactly what will happen, and only when I confirm does it
commit and return a booking ID."

**[1:32–1:50 · show the trace / network graph, end on homepage]**
"That confirm-before-commit step is the safety core, and everything works
deterministically with no API key; an LLM is optional, bring your own.
Small businesses shouldn't have to rebuild for agents — they should publish
actions. The same pattern works for salons, repair shops, and restaurants
— anywhere a customer books, cancels, or asks for a callback. That's
AgentDesk. Thank you."

## Recording steps (your own voice)

1. Serve the site locally (`python3 -m http.server 8000`) or open the
   deployed page; clear any old demo bookings first (browser localStorage)
   so the earliest dental slot is free, and rehearse the demo once:
   Agent demo → "Book dental" preset → Run agent → wait on the confirmation
   box → Confirm & commit → booking ID appears.
2. Record screen + microphone together (OBS, QuickTime, or Windows Game
   Bar). Speak the script yourself, naturally — small stumbles are fine and
   prove it's human. Keep total length under 2:00; aim for ~1:50.
3. Follow the bracketed screen directions so the visuals match the words:
   homepage → problem → llms.txt/actions.json → live agent booking with the
   confirmation pause → trace/graph → homepage.
4. Do **not** add AI narration, TTS, or voice cloning anywhere. Background
   music is unnecessary; if used, keep your voice clearly audible.
5. Export, upload to YouTube as **Public** (not Unlisted/Private), title
   e.g. "AgentDesk — a clinic website built for AI agents (Open Agentic
   Web)". Check the public link in a private/incognito window, confirm
   duration < 2:00 and your own voice throughout, then paste the link into
   the Devpost submission.
