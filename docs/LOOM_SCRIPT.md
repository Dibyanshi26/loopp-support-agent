# Loom Script — Nimbus Cloud Support Agent

Target length: 6-7 minutes. Screen + webcam. Read this as talking points, not word-for-word —
sound natural. Exact test data (emails/PINs) is in `backend/data/seed/customers.json` (also in
the README's "Mock data" table).

**Record against the live deployment**, not localhost — it's what the reviewer actually gets:
- Frontend: https://frontend-mu-sooty-70vyl753dc.vercel.app
- Backend: https://loopp-support-agent-production.up.railway.app

---

## 0:00–0:30 — Intro (on camera)

- "Hi, I'm Dibyanshi. This is my submission for Loopp's AI Engineer assessment — a fullstack
  customer support agent for a fictional company I made up, Nimbus Cloud, so I'm not pretending
  to be Loopp or any real business."
- "It does streaming chat and live voice, both backed by the same LangGraph agent, RAG over a
  policy knowledge base, tool use with an enforced identity gate, and graceful failure handling."

## 0:30–1:15 — Architecture, quickly (screen: maybe the README diagram, or just talk over the repo)

- "Chat and voice are just two transports into one brain — same agent, same tools, same memory.
  Chat streams over SSE, voice runs over a WebSocket with Deepgram for speech in and out."
- "Everything's in Postgres with pgvector — one database for policy chunks, sessions, and traces."
- "I'll show you the repo structure for 5 seconds — `backend/app/` has `rag/`, `agent/`, `tools/`,
  `voice/`, `observability/`; `frontend/` is Next.js." (pan through the file tree briefly)

## 1:15–3:00 — Chat: the refund scenario, live steps + observability

- Open the chat UI. Type (as Alice Chen, a Pro customer):
  *"Hi, I'm Alice Chen, alice.chen@example.com, PIN 4821. I'd like a refund for the charge on
  2026-11-25."*
- While it streams, narrate: "Watch the step list appear live in the conversation — verifying
  identity, checking subscription, searching policies, then executing the refund. Each of those
  is a real tool call, not a canned response."
- Point at the citations under the answer: "These link back to the actual policy chunks it
  retrieved — Refund Policy, Eligibility by Tier."
- Click **Activity** in the header to open the drawer, switch to the **Trace** tab: "This is the
  real cost and latency for that turn — every LLM call, every tool call, token counts, and
  dollar cost, computed from live pricing, not estimated." Switch to **Steps** to show the same
  turn's tool sequence again, now in the dedicated view.

## 3:00–4:00 — RAG guardrails: an out-of-scope question

- Ask: *"Do you support on-premise or self-hosted deployment?"*
- "Nothing in the knowledge base covers this — on purpose, to test the guardrail. Watch: instead
  of guessing, it escalates to a human rather than making something up."
- Briefly: "There's a second layer too — even when something *is* retrieved, a separate
  groundedness check verifies the drafted answer is actually supported by the cited text before
  it ever reaches the customer."

## 4:00–5:30 — Voice: shared memory + live interruption

- Click the **Voice** tab in the header segmented control, then tap the microphone to start the
  session. "This is the same session — I already verified as Alice in chat, so watch, I don't
  need to verify again. Chat and voice turns show up in the same conversation thread."
- Ask (spoken): *"What's my refund window again?"*
- Let it start answering, then **talk over it mid-sentence**: "...and interrupting it now —"
- "It stops immediately and listens to the new thing I'm saying, instead of finishing the old
  answer."
- Mention briefly: "Speech-to-text here is Deepgram's Flux model — it judges whether a sentence
  is actually finished rather than just waiting for silence, which matters a lot for things like
  spelling out an email address with natural pauses."

## 5:30–6:30 — Resilience: the chaos panel

- Open **Activity** again, scroll down and expand **Demo controls**. "These simulate real
  failure modes on demand."
- Click **"Simulate LLM timeout"**, ask another question: "Watch — it transparently retries, and
  if needed falls back to a smaller, faster model rather than failing the whole turn."
- Click **"Simulate tool failure"**, trigger an action: "Same idea for tools — retries once
  automatically before giving up and escalating."

## 6:30–7:00 — Wrap-up (on camera)

- "A few honest trade-offs, documented in `docs/DECISIONS.md` and the README: I'm running one
  LLM vendor (OpenAI) rather than two, since that's what I had working credits for — fallback
  there is a same-vendor model downgrade, not a cross-vendor failover. I didn't get to build a
  formal evaluation harness given the deadline — the chaos panel and live voice testing were
  the priority instead. And session memory is in-memory rather than Postgres-backed, so it
  resets on a server restart — fine for a demo, not for production."
- "Everything I built today, including real bugs I hit and fixed along the way — an audio
  feedback loop, a reasoning-token budget issue, a threading bug in my tracer — is logged
  honestly in `docs/DEBUG.md` and `docs/DECISIONS.md`, not hidden."
- "Thanks for reviewing — repo link and live demo link are in the submission email."

---

### Before recording, sanity-check:
- [ ] **The frontend was just redesigned (new shell, merged chat/voice conversation, new Activity
      drawer) — do one full live dry run first.** This has not been tested in a real browser yet.
      Specifically confirm: switching Chat↔Voice keeps history, voice transcript appears in the
      same thread as chat, Mute actually stops the mic, interruption still works, and the
      Activity drawer's Steps/Trace tabs and Demo controls accordion all work.
- [ ] Both servers (or the deployed URL) are up and you've done one full dry run of each scenario
- [ ] Mic/speaker setup tested — headphones recommended to avoid the agent hearing itself
- [ ] `customers.json` test data (Alice Chen's email/PIN) is handy to reference
