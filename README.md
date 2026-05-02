# ATD — Agent Team Dashboard

A local tool for **observing and understanding** Claude Code agent teams.

## Why this exists

Agent teams move at machine speed. A coordinator spawns three subagents, sends them prompts, reads their replies, routes summaries between them, calls another round — and it's all over in 30 seconds. You can't follow it as it happens. By the time you scroll to the right window, the messages are gone, the team has been deleted, and Claude Code has cleaned up after itself.

This is a problem for anyone who wants to actually understand what their team did. Did the skeptic VC ask the right questions? Did the founder pivot under pressure? Did the lead route the wrong message to the wrong agent? The runtime is too fast to read live, and Claude Code does not preserve a faithful record after the fact — inbox files are mutable and get wiped during teardown, archives are lossy if they exist at all.

Anthropic hasn't built this. So I did.

ATD is **not** a metrics dashboard, a management console, or a way to control agents mid-run. There's exactly one moment of intervention: the prompt that starts the session. After that, you watch. The whole point is to let the team run unimpeded and capture everything they do, so you can read it back at human speed and learn from it.

The design follows from that purpose:

- **Capture, don't sample.** Every event the team produces is appended to disk the moment it appears. Nothing is reconstructed at teardown from polled state — that approach raced the team's own cleanup and lost data.
- **One canonical format.** Claude Code's transcript format will change. The adapter at the read boundary translates everything into our own append-only event log; downstream readers never depend on the upstream format.
- **Render the unknown.** Unrecognized events show as a generic chip with the raw payload. A format change is visible, not silent.
- **Replay is the same thing as observe.** A finished session and a running one are rendered by the same component reading the same events. The only difference is whether the file is still being appended to.

If you want metrics, dashboards, alerts, or workflow automation, this isn't it. If you want to read what your team actually said and did, this is.

## How it works

The pipeline ingests three append-only sources:

1. **Spawned process stdout.** `claude -p --output-format stream-json --verbose` emits a complete event stream, including the `system.init` handshake that gives us the real session ID.
2. **Lead transcript** at `~/.claude/projects/<projectDir>/<sessionId>.jsonl` — every `<teammate-message>` reply, every tool call, every thinking block.
3. **Subagent transcripts** in `<sessionId>/subagents/agent-<id>.jsonl` plus their sibling `.meta.json` files, which map the internal `agent-<id>` to the human-friendly name (`founder`, `cardiologist`, etc.).

A small adapter translates each source line into a canonical `SessionEvent`. Events are appended to `~/.claude/atd/sessions/<sessionId>.ndjson` as they arrive and broadcast over WebSocket. Live view and replay both consume the same canonical events through the same React components.

### Canonical event schema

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

When the adapter sees something it can't classify, it emits `kind: "unknown"` with the raw line preserved. The UI shows a small drift indicator so format changes surface visibly instead of corrupting the record.

## Quick start

Requires Node.js 18+ and a local `claude` CLI installation.

```bash
npm install
npm run build
npm start
```

Open <http://localhost:3001>. There is no login — this is a local-only tool.

For development, run the backend (`npm run server`) and Vite dev server (`npm run dev`) in separate terminals. The dev server runs on <http://localhost:5173> and proxies API/WebSocket calls to port 3001.

## Launching a session

Click `+ start new session`, type your task, pick the lead and default subagent models, optionally override individual agent models, and launch.

The launch wrapper instructs the lead to use the persistent-team pattern explicitly — `TeamCreate` followed by `Agent({team_name, name, ...})` for each member — so spawned subagents inherit the team MCP toolset (including `SendMessage`). Without that, the lead sometimes drops into the isolated-subagent pattern, where members can't reply with structured messages and the conversation degrades to text-only tool results.

The endpoint waits for the spawn's `system.init` event before responding, so you get the real session ID back. No polling to discover what got created.

## Reading a session

The session view has two lanes:

- **Conversation** — every `team_message` between team members in chronological order. Spawn prompts are surfaced here too, with a yellow `SPAWN` chip, so the causal chain is complete (otherwise the agent's first reply looks acausal — it was responding to the spawn, not to the first `SendMessage`).
- **Thinking** — per-agent transcripts (one tab per member): thinking blocks, assistant text, tool calls and results, idle notifications, and any subagent-tool calls the lead made (general-purpose, Explore, etc.). Per-tab scroll positions are preserved across switches.

A `PROMPT` banner pinned at the top shows your original task with the launch wrapper and trailing model directives stripped. Auto-scroll only follows the tail when you're already near the bottom — scrolling up to read pauses the follow.

A finished session looks identical to a running one minus the `● live` badge. Both run through `projectEvents()` over the same canonical event stream.

## Session titles

Sessions are titled in priority order:

1. `team_create.teamName` if the lead called `TeamCreate` with a name.
2. A quoted phrase in the prompt (`"Cardinal Bowl"` → `cardinal-bowl`).
3. A `called X` / `named X` pattern.
4. A topic preposition (`about whether tipping...` → `tipping`).
5. The first 1–2 distinctive content words from the prompt, after stopword filtering.
6. The first 8 characters of the session ID as last resort.

## API

Canonical session pipeline:

- `POST /api/start-session` — spawn a session, returns the real session ID after `system.init`
- `POST /api/stop-session/:id` — stop a running session (id can be either launch handle or canonical session ID)
- `GET  /api/sessions` — list canonical sessions (live + ended)
- `GET  /api/sessions/:id/events` — full event array; prefers fresh JSONL reconstruction when available
- `GET  /api/reconstruct/:sessionId` — explicit reconstruction from on-disk JSONL files

Legacy archive support (read-only — for archives written by older versions or other tools):

- `GET  /api/archive` — list legacy archive JSON files in `~/.claude/archive`
- `GET  /api/archive/:filename` — fetch one

WebSocket on port `3001` broadcasts:

- `session_event` — `{ type, sessionId, event }` for every canonical event
- `session_list_update` — fires on session start/end so the picker refreshes

## Storage layout

- `~/.claude/atd/sessions/<sessionId>.ndjson` — canonical event log per session, append-only
- `~/.claude/projects/<projectDir>/<sessionId>.jsonl` — Claude's lead transcript (read-only consumer)
- `~/.claude/projects/<projectDir>/<sessionId>/subagents/agent-*.jsonl` — Claude's per-subagent transcripts and `.meta.json` sidecars
- `~/.claude/archive/*.json` — legacy archive files (read-only; new sessions don't write here)

## Tests

```bash
npm test
npm run test:coverage
npm run test:e2e    # Playwright
```

Notable suites:

- `test/adapter.test.js` — every event-translation rule, both directions.
- `test/reconstruct-tipping-debate.test.js` — end-to-end parity test that reconstructs the entire `tipping-debate` session from raw JSONL fixtures and asserts both opening statements and rebuttals appear verbatim with the right attribution.
- `test/deriveTitle.test.js` — title slug heuristics, with regression coverage for past failure modes (`following-completion` from the wrapper preamble, `stanford` from "on Stanford campus", trailing model-directive leaks).

## Scripts

```bash
npm start            # serve built frontend + backend on :3001
npm run server       # backend only
npm run dev          # frontend Vite dev server (proxies to :3001)
npm run build        # production frontend build
npm test
```
