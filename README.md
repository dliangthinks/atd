# Claude Agent Dashboard

Local UI for launching, watching, and replaying Claude Code multi-agent sessions.

The current app is centered on three workflows:

- Launch a new headless Claude team session from the UI.
- Watch a running session live with full conversation and per-agent thinking lanes.
- Replay any past session, including ones predating this dashboard.

The frontend is React + Vite. The backend is Express + WebSocket. The pipeline ingests Claude's append-only JSONL transcripts and the spawned process's stream-json stdout into a canonical event log.

## How It Works

The dashboard does not poll inbox files or watch mutable team state. That approach raced session teardown — anything not captured before Claude cleaned up was lost. This rewrite uses **append-only sources only**:

1. The spawned `claude -p --output-format stream-json --verbose` process's stdout — a complete event stream of the lead's actions, including the spawn handshake (`system.init`).
2. The lead's transcript at `~/.claude/projects/<projectDir>/<sessionId>.jsonl` — every `<teammate-message>` reply, every tool call, every thinking block, with millisecond timestamps.
3. Each subagent's transcript in `<sessionId>/subagents/agent-<id>.jsonl` plus its sibling `.meta.json` mapping `agent-<id>` to the human-friendly name (`founder`, `optimist-VC`, etc.).

A small adapter translates each source into a single canonical event shape (`SessionEvent`). Events are appended to `~/.claude/atd/sessions/<sessionId>.ndjson` as they arrive and broadcast over WebSocket. The same canonical events power both the live view and historical replay — there is one render path, not two.

### Canonical Event Schema

```ts
type SessionEvent = {
  v: 1
  ts: string
  agent: string
  kind:
    | "session_start" | "session_end" | "user_prompt"
    | "thinking" | "assistant_text"
    | "tool_call" | "tool_result"
    | "team_message" | "team_create" | "team_delete"
    | "agent_spawn" | "shutdown_request" | "shutdown_approved" | "shutdown_response"
    | "idle_notification" | "subagent_message" | "system_note"
    | "unknown"
  // … kind-specific fields (from, to, body, tool, input, output, etc.)
}
```

Anything the adapter doesn't recognize becomes `kind: "unknown"` with the raw payload preserved — it never throws or silently drops data. The UI shows a small drift indicator when unknown events appear so format changes are visible instead of silent.

## Resilience

These principles shape every part of the pipeline:

- **Single intake point, canonical internal model.** One adapter at the read boundary; everything downstream reads only canonical events.
- **Snapshot to our own format on arrival.** Once translated, events are appended to our NDJSON. Past sessions replay even if Claude Code's format changes.
- **Layered fallbacks.** Stream-json + lead JSONL + subagent JSONLs are independent sources; at least one survives most format changes.
- **Render the unknown, never drop it.** Unrecognized events render as a generic chip with the raw data, keeping sessions readable through drift.
- **Discover, don't hardcode.** The session ID comes from the spawn's `system.init` event, not from watching `~/.claude/teams`.
- **Observed, not expected, end-of-session.** Process exit, `TeamDelete`, stream-json `result`, or user clicking Stop — any of those flips the session to ended.
- **Fresh reconstruction wins.** When the JSONL files are still on disk, `/api/sessions/:id/events` re-runs the latest adapter on them rather than serving the cached NDJSON. Adapter improvements automatically apply to past sessions.

## Quick Start

### Prerequisites

- Node.js 18+
- A local `claude` CLI installation if you want to launch sessions from the UI

### Install and Run

```bash
npm install
npm run build
npm start
```

Open [http://localhost:3001](http://localhost:3001).

### Development

Backend only:

```bash
npm run server
```

Frontend dev server:

```bash
npm run dev
```

The Vite dev server runs on `http://localhost:5173` and talks to the backend on `http://localhost:3001`.

## Session Launching

The launcher posts to `POST /api/start-session` and spawns a headless `claude` process. The prompt is wrapped to instruct the lead to use the **persistent-team pattern** — `TeamCreate` followed by `Agent({team_name, name, ...})` for each member — so spawned subagents inherit the team MCP toolset and can reply via `SendMessage`. Without that explicit instruction, the lead sometimes drops into the isolated-subagent pattern, where members are spawned without `team_name` and have no `SendMessage` tool to reply with.

You can set:

- one lead model (`opus`, `sonnet`, `haiku`)
- one default sub-agent model
- optional per-agent overrides by exact agent name

The endpoint waits for the `system.init` stream-json event before responding, so the response carries the real session ID — no polling required to discover it.

## Live vs Replay Behavior

Both modes use the exact same `SessionView` component fed by the same canonical event projection. The only difference is whether it's `follow: true` (subscribed to WS for new events) or `follow: false` (read once from `/api/sessions/:id/events`).

UX details:

- The conversation lane shows team messages with a `SPAWN` chip on the lead's initial spawn prompts so the causal chain is visible.
- A `PROMPT` banner pinned at the top of the conversation lane shows the user's actual task (with the launch wrapper preamble and trailing model directives stripped).
- Per-agent scroll positions are preserved across tab switches.
- Auto-scroll only follows the tail when the user is already near the bottom — scrolling up to read pauses the follow.

## Session Titles

Sessions are titled in priority order:

1. `team_create.teamName` if the lead called `TeamCreate` with a name.
2. A quoted phrase in the prompt (`"Cardinal Bowl"` → `cardinal-bowl`).
3. A "called X" / "named X" pattern.
4. A topic preposition (`about whether tipping…` → `tipping`).
5. The first 1–2 distinctive content words from the prompt, after stopword filtering.
6. The first 8 characters of the session ID as last resort.

## API Surface

Canonical session pipeline:

- `POST /api/start-session` — spawn a session, returns the real session ID after `system.init`
- `POST /api/stop-session/:id` — stop a running session (id can be either launch handle or canonical session ID)
- `GET /api/sessions` — list canonical sessions (live + ended)
- `GET /api/sessions/:id/events` — full event array; prefers fresh JSONL reconstruction when available
- `GET /api/reconstruct/:sessionId` — explicit reconstruction from on-disk JSONL files

Legacy archive support (read-only):

- `GET /api/archive` — list legacy archive JSON files in `~/.claude/archive`
- `GET /api/archive/:filename` — fetch a legacy archive

WebSocket on port `3001` broadcasts:

- `session_event` — `{ type, sessionId, event }` for every canonical event
- `session_list_update` — fired on session start/end so the picker can refresh

## Storage Layout

- `~/.claude/atd/sessions/<sessionId>.ndjson` — canonical event log per session, append-only
- `~/.claude/projects/<projectDir>/<sessionId>.jsonl` — Claude's lead transcript (read-only consumer)
- `~/.claude/projects/<projectDir>/<sessionId>/subagents/agent-*.jsonl` — Claude's per-subagent transcripts and `.meta.json` sidecars
- `~/.claude/archive/*.json` — legacy archive files (read-only; new sessions don't write here)

## Authentication

The current build is effectively local-only:

- `GET /api/auth/required` returns `required: false`
- API auth middleware is bypassed for local use

## Tests

```bash
npm test            # all unit + projection tests
npm run test:coverage
npm run test:e2e    # Playwright dashboard tests
```

Notable suites:

- `test/adapter.test.js` — every event-translation rule for the JSONL and stream-json sources.
- `test/reconstruct-tipping-debate.test.js` — end-to-end parity test that reconstructs an entire archived session from raw JSONL fixtures and asserts both opening statements and rebuttals appear verbatim with the right attribution.
- `test/deriveTitle.test.js` — title slug heuristics, including regression coverage for past failure modes (`following-completion`, `stanford` from "on Stanford campus", trailing model-directive leaks).

## Scripts

```bash
npm start            # serve built frontend + backend
npm run server       # backend only
npm run dev          # frontend Vite dev server
npm run build        # production frontend build
npm test
```
