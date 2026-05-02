// Pure projection of canonical SessionEvents into UI-ready shape.

const TITLE_STOPWORDS = new Set([
  'create', 'created', 'creating', 'spawn', 'spawned', 'run', 'runs', 'running',
  'team', 'teams', 'agent', 'agents', 'debate', 'debater', 'debaters',
  'about', 'whether', 'should', 'shall', 'will', 'would', 'could',
  'this', 'that', 'these', 'those', 'their', 'there', 'here', 'each',
  'with', 'from', 'into', 'onto', 'over', 'under', 'about', 'around',
  'every', 'any', 'all', 'some', 'one', 'two', 'three', 'four', 'five',
  'opening', 'closing', 'statement', 'statements', 'rebuttal', 'rebuttals',
  'round', 'rounds', 'shutdown', 'tear', 'down', 'task', 'tasks',
  'complete', 'completed', 'done', 'when', 'then', 'after', 'before',
  'person', 'persons', 'people', 'pro', 'con', 'side', 'sides',
  'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did',
  'short', 'long', 'first', 'second', 'last', 'next', 'final',
]);

function slugify(s) {
  return (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\- ]+/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

/**
 * Strip the dashboard's launch-wrapper preamble and trailing model directives
 * from a stored prompt, leaving just what the user actually typed.
 */
export function stripWrapper(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let p = raw;
  // Leading wrapper: anchored on "Create an agent team for the following task".
  // Prefer the explicit "Task:" marker (new wrapper); fall back to the first
  // blank line for older sessions.
  if (/^Create an agent team for the following task/.test(p)) {
    const taskMarker = p.indexOf('\nTask:\n');
    if (taskMarker >= 0) {
      p = p.slice(taskMarker + '\nTask:\n'.length);
    } else {
      const sep = p.indexOf('\n\n');
      if (sep > 0) p = p.slice(sep + 2);
    }
  }
  // Trailing model directives we appended in /api/start-session
  p = p.replace(/\n+When spawning sub-agents via the Agent tool[\s\S]*$/i, '');
  p = p.replace(/\n+Per-agent model overrides[\s\S]*$/i, '');
  return p.trim();
}

/**
 * Derive a short slug-style title (e.g. "tipping-debate", "cardinal-bowl")
 * from the user's prompt. Returns null if nothing useful can be extracted.
 */
export function deriveTitleFromPrompt(prompt) {
  if (!prompt || typeof prompt !== 'string') return null;
  // Use the same robust wrapper stripper, then drop common opening verbs so
  // we don't pick up "create" or "build" as if they were content words.
  const p = stripWrapper(prompt)
    .replace(/^(?:create|build|make|set\s+up|spawn|run|launch)\s+(?:a\s+|an\s+)?(?:\d+-?\w*\s+)?/i, '');

  // 1. Quoted name like "Cardinal Bowl" or 'Project X'
  const quoted = p.match(/["']([^"']{2,40})["']/);
  if (quoted) {
    const s = slugify(quoted[1]);
    if (s) return s;
  }

  // 2. Topic-naming patterns
  const namedPatterns = [
    /\b(?:called|named|titled)\s+([A-Za-z][\w\s-]{1,30}?)(?:[\.,;:!\?]|$)/i,
  ];
  for (const re of namedPatterns) {
    const m = p.match(re);
    if (m) {
      const s = slugify(m[1]);
      if (s) return s;
    }
  }

  // 3. Single-word topic patterns. Only ones that genuinely introduce a topic;
  // "on X" was too generic (caught "on Stanford campus" etc.), so it's gone.
  const topicPatterns = [
    /\babout\s+(?:whether\s+)?([\w-]{3,30})/i,
    /\bwhether\s+(?:to\s+)?([\w-]{3,30})/i,
    /\bregarding\s+([\w-]{3,30})/i,
    /\bdiscuss(?:ing)?\s+([\w-]{3,30})/i,
    /\bon\s+the\s+topic\s+of\s+([\w-]{3,30})/i,
    /\bon\s+the\s+subject\s+of\s+([\w-]{3,30})/i,
  ];
  for (const re of topicPatterns) {
    const m = p.match(re);
    if (m && !TITLE_STOPWORDS.has(m[1].toLowerCase())) {
      return slugify(m[1]);
    }
  }

  // 4. Top distinctive content words (>=4 chars, not stopwords)
  const words = p
    .toLowerCase()
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !TITLE_STOPWORDS.has(w));
  if (words.length) {
    const pick = words.slice(0, Math.min(2, words.length)).join('-');
    const s = slugify(pick);
    if (s) return s;
  }

  return null;
}

// Used by both the live WS hook and the archive replay viewer.

const DEFAULT_COLORS = ['#60a5fa', '#4ade80', '#fb923c', '#c084fc', '#f87171', '#facc15', '#f472b6', '#22d3ee'];

const COLOR_MAP = {
  blue: '#60a5fa',
  green: '#4ade80',
  orange: '#fb923c',
  purple: '#c084fc',
  red: '#f87171',
  yellow: '#facc15',
  pink: '#f472b6',
  cyan: '#22d3ee',
};

const TRANSCRIPT_KINDS = new Set([
  'thinking',
  'assistant_text',
  'tool_call',
  'tool_result',
  'team_message',
  'idle_notification',
  'shutdown_request',
  'unknown',
]);

function resolveColor(rawColor, fallbackIndex) {
  if (rawColor && COLOR_MAP[rawColor]) return COLOR_MAP[rawColor];
  if (rawColor && /^#[0-9a-fA-F]{3,8}$/.test(rawColor)) return rawColor;
  return DEFAULT_COLORS[fallbackIndex % DEFAULT_COLORS.length];
}

/**
 * @param {object[]} events  canonical SessionEvent[]
 * @returns {{members, conversation, transcripts, status, sessionStart, sessionEnd, unknownCount, claudeVersion}}
 */
export function projectEvents(events) {
  const members = new Map();
  const conversation = [];
  const transcripts = {};
  const seenMessageKeys = new Set();
  const seenShutdowns = new Set();
  let status = 'pending';
  let sessionStart = null;
  let sessionEnd = null;
  let claudeVersion = null;
  let unknownCount = 0;

  // Pre-pass: discover the team-member set. team-lead is implicit. A team
  // member is any agent the lead spawned with a custom `name` — built-in
  // subagents (Explore, Plan, plain general-purpose) have no name, only a
  // subagent_type, so they're filtered out automatically.
  const teamMembers = new Set(['team-lead']);
  for (const ev of events || []) {
    if (ev?.kind === 'agent_spawn' && ev.name) {
      teamMembers.add(ev.name);
    }
  }

  function ensureMember(name, color) {
    if (!name) return;
    if (!members.has(name)) {
      const idx = members.size;
      members.set(name, { name, color: resolveColor(color, idx), agentType: name });
      transcripts[name] = [];
    } else if (color) {
      const existing = members.get(name);
      if (!existing.color || existing.color === DEFAULT_COLORS[0]) {
        existing.color = resolveColor(color, [...members.keys()].indexOf(name));
      }
    }
  }

  ensureMember('team-lead');

  for (const ev of events || []) {
    if (!ev || typeof ev !== 'object') continue;

    if (ev.kind === 'session_start') {
      status = 'running';
      sessionStart = ev.ts;
      claudeVersion = ev.claudeVersion || claudeVersion;
      continue;
    }

    if (ev.kind === 'session_end') {
      status = 'ended';
      sessionEnd = ev.ts;
      continue;
    }

    if (ev.kind === 'agent_spawn') {
      if (ev.name) ensureMember(ev.name, ev.color);
      // Surface the spawn prompt as a team_message so the conversation lane
      // shows what the lead actually said to the new agent at spawn time.
      // Without this, the agent's first response ("I understand…") appears
      // before any visible message and looks out of order.
      if (ev.name && ev.prompt) {
        const synthetic = {
          v: 1,
          ts: ev.ts,
          agent: 'team-lead',
          kind: 'team_message',
          from: 'team-lead',
          to: ev.name,
          body: ev.prompt,
          summary: ev.description || `spawn ${ev.name}`,
          isSpawn: true,
        };
        const key = `${synthetic.from}|${synthetic.to}|${(synthetic.body || '').slice(0, 200)}`;
        if (!seenMessageKeys.has(key)) {
          seenMessageKeys.add(key);
          conversation.push(synthetic);
          if (transcripts[synthetic.to] && transcripts[synthetic.to] !== transcripts[synthetic.from]) {
            transcripts[synthetic.to].push(synthetic);
          }
        }
      }
      continue;
    }

    if (ev.kind === 'team_create' || ev.kind === 'team_delete' || ev.kind === 'system_note') {
      // Surface in lead transcript only
      if (transcripts['team-lead']) transcripts['team-lead'].push(ev);
      continue;
    }

    if (ev.kind === 'unknown') {
      unknownCount += 1;
      const bucket = transcripts[ev.agent] || transcripts['team-lead'];
      if (bucket) bucket.push(ev);
      continue;
    }

    if (ev.kind === 'team_message') {
      // Filter: only count messages whose endpoints are both team members.
      // Subagent invocations (Agent tool with subagent_type=general-purpose
      // etc.) wrap their results in <teammate-message> too — those are tool
      // calls, not conversation, so they belong in the lead's thinking lane.
      const fromIsMember = teamMembers.has(ev.from);
      const toIsMember = teamMembers.has(ev.to);
      if (!fromIsMember || !toIsMember) {
        // Show as a subagent_call/result on the lead's thinking lane only.
        if (transcripts['team-lead']) {
          transcripts['team-lead'].push({
            ...ev,
            kind: 'subagent_message',
          });
        }
        continue;
      }
      ensureMember(ev.from, ev.color);
      ensureMember(ev.to);
      const key = `${ev.from}|${ev.to}|${(ev.body || '').slice(0, 200)}`;
      if (seenMessageKeys.has(key)) continue;
      seenMessageKeys.add(key);
      conversation.push(ev);
      if (transcripts[ev.from]) transcripts[ev.from].push(ev);
      if (ev.to && transcripts[ev.to] && ev.to !== ev.from) transcripts[ev.to].push(ev);
      continue;
    }

    if (ev.kind === 'shutdown_request' || ev.kind === 'shutdown_approved' || ev.kind === 'shutdown_response') {
      const from = ev.from || ev.agent;
      const key = `${ev.kind}|${from}|${ev.to}`;
      if (seenShutdowns.has(key)) continue;
      seenShutdowns.add(key);
      if (transcripts[from]) transcripts[from].push(ev);
      if (ev.to && transcripts[ev.to] && ev.to !== from) transcripts[ev.to].push(ev);
      continue;
    }

    if (TRANSCRIPT_KINDS.has(ev.kind)) {
      ensureMember(ev.agent);
      const bucket = transcripts[ev.agent];
      if (bucket) bucket.push(ev);
      continue;
    }

    if (ev.kind === 'user_prompt') {
      // Initial user prompt — show in lead lane
      if (transcripts['team-lead']) transcripts['team-lead'].push(ev);
      continue;
    }
  }

  // Sort everything by timestamp
  conversation.sort((a, b) => new Date(a.ts || 0) - new Date(b.ts || 0));
  for (const name of Object.keys(transcripts)) {
    transcripts[name].sort((a, b) => new Date(a.ts || 0) - new Date(b.ts || 0));
  }

  // Surface the user's task prompt for the UI header — strip both the
  // leading wrapper ("Create an agent team for the following task...") and
  // any trailing model directives we appended in /api/start-session.
  const promptEvent = (events || []).find((e) => e?.kind === 'user_prompt');
  const prompt = stripWrapper(promptEvent?.text || '');

  return {
    members: [...members.values()],
    conversation,
    transcripts,
    status,
    sessionStart,
    sessionEnd,
    claudeVersion,
    unknownCount,
    prompt,
  };
}

const LEGACY_KIND_MAP = {
  text: 'assistant_text',
  thinking: 'thinking',
  tool_use: 'tool_call',
  tool_result: 'tool_result',
  incoming: 'team_message',
};

/**
 * Convert a legacy archive payload (the JSON shape archived by the pre-streaming
 * code: { teamName, inboxes, transcripts, rawData }) into the same projection
 * shape produced by projectEvents. Lets the same SessionView render both formats.
 */
export function legacyToProjection(archive) {
  if (!archive) return projectEvents([]);
  const members = new Map();
  const conversation = [];
  const transcripts = {};
  const seenMessageKeys = new Set();

  function ensureMember(name, color) {
    if (!name) return;
    if (!members.has(name)) {
      const idx = members.size;
      members.set(name, { name, color: resolveColor(color, idx), agentType: name });
      transcripts[name] = [];
    }
  }

  ensureMember('team-lead');

  // Members from rawData.config
  const cfgMembers = archive.rawData?.config?.members || [];
  for (const m of cfgMembers) ensureMember(m.name || m.agentType, m.color);

  // Conversation from inboxes
  for (const [recipient, inbox] of Object.entries(archive.inboxes || {})) {
    const msgs = (inbox && inbox.messages) || [];
    for (const msg of msgs) {
      const from = msg.from || msg.sender || msg.agentId || 'unknown';
      const body = typeof (msg.content || msg.body || msg.message || msg.text) === 'string'
        ? (msg.content || msg.body || msg.message || msg.text)
        : JSON.stringify(msg.content || msg.body || msg.message || msg.text || '');
      const ts = msg.timestamp || msg.createdAt || msg.sentAt || archive.archivedAt;
      ensureMember(from);
      ensureMember(recipient);
      const key = `${from}|${recipient}|${(body || '').slice(0, 200)}`;
      if (seenMessageKeys.has(key)) continue;
      seenMessageKeys.add(key);
      const ev = {
        v: 1, ts, agent: from,
        kind: 'team_message',
        from, to: recipient, body,
        summary: msg.summary || null,
      };
      conversation.push(ev);
      if (transcripts[from]) transcripts[from].push(ev);
      if (transcripts[recipient] && recipient !== from) transcripts[recipient].push(ev);
    }
  }

  // Transcripts (per-agent thinking lane)
  for (const [agent, events] of Object.entries(archive.transcripts || {})) {
    ensureMember(agent);
    for (const e of events || []) {
      const kind = LEGACY_KIND_MAP[e.kind] || 'unknown';
      const mapped = {
        v: 1,
        ts: e.timestamp || archive.archivedAt,
        agent,
        kind,
        text: e.text,
        tool: e.name,
        input: e.input,
        toolUseId: e.tool_use_id,
        output: e.text,
      };
      // skip duplicating team_messages we already produced from inboxes
      if (kind === 'team_message') continue;
      transcripts[agent].push(mapped);
    }
  }

  conversation.sort((a, b) => new Date(a.ts || 0) - new Date(b.ts || 0));
  for (const name of Object.keys(transcripts)) {
    transcripts[name].sort((a, b) => new Date(a.ts || 0) - new Date(b.ts || 0));
  }

  return {
    members: [...members.values()],
    conversation,
    transcripts,
    status: 'ended',
    sessionStart: archive.rawData?.config?.createdAt || null,
    sessionEnd: archive.archivedAt,
    claudeVersion: null,
    unknownCount: 0,
    prompt: archive.rawData?.config?.description || archive.summary?.userPrompt || '',
  };
}
