'use strict';

const ADAPTER_VERSION = 1;

const TEAM_CREATE_TOOLS = new Set([
  'TeamCreate',
  'mcp__teams__create',
]);
const TEAM_DELETE_TOOLS = new Set([
  'TeamDelete',
  'mcp__teams__delete',
]);
const SEND_MESSAGE_TOOLS = new Set([
  'SendMessage',
  'mcp__teams__send_message',
]);
const AGENT_SPAWN_TOOLS = new Set([
  'Agent',
  'mcp__teams__spawn',
]);

const TEAMMATE_MESSAGE_RE = /<teammate-message\s+teammate_id="([^"]+)"(?:\s+color="([^"]+)")?(?:\s+summary="([^"]*)")?[^>]*>([\s\S]*?)<\/teammate-message>/g;
const SHUTDOWN_KEYWORDS = ['shutdown_request', 'shutdown_approved'];

function safeParseJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function eventBase(ts, agent) {
  return {
    v: 1,
    ts: ts || new Date().toISOString(),
    agent: agent || 'unknown',
  };
}

function unknownEvent(source, raw, agent, ts) {
  return {
    ...eventBase(ts, agent),
    kind: 'unknown',
    source,
    raw,
  };
}

function isShutdownPayload(input) {
  if (!input) return false;
  const message = input.message;
  if (typeof message === 'object' && message !== null) {
    return message.type === 'shutdown_request' || message.type === 'shutdown_approved';
  }
  if (input.type && SHUTDOWN_KEYWORDS.includes(input.type)) return true;
  return false;
}

function extractText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text)
      .join('\n');
  }
  return '';
}

function parseTeammateMessages(text, recipientAgent, ts) {
  const events = [];
  if (typeof text !== 'string') return events;
  TEAMMATE_MESSAGE_RE.lastIndex = 0;
  let match;
  while ((match = TEAMMATE_MESSAGE_RE.exec(text)) !== null) {
    const [, fromAgent, color, summary, body] = match;
    const trimmed = (body || '').trim();
    const innerJson = safeParseJson(trimmed);
    if (innerJson && innerJson.type === 'idle_notification') {
      events.push({
        ...eventBase(innerJson.timestamp || ts, fromAgent),
        kind: 'idle_notification',
        reason: innerJson.idleReason || 'available',
      });
      continue;
    }
    if (innerJson && (innerJson.type === 'shutdown_request'
        || innerJson.type === 'shutdown_approved'
        || innerJson.type === 'shutdown_response')) {
      events.push({
        ...eventBase(innerJson.timestamp || ts, fromAgent),
        kind: innerJson.type,
        to: recipientAgent,
        from: fromAgent,
      });
      continue;
    }
    events.push({
      ...eventBase(ts, fromAgent),
      kind: 'team_message',
      from: fromAgent,
      to: recipientAgent,
      body: trimmed,
      summary: summary || null,
      color: color || null,
    });
  }
  return events;
}

function eventsFromUserContent(line, ctx) {
  const events = [];
  const ts = line.timestamp;
  const content = line.message && line.message.content;

  if (typeof content === 'string') {
    if (content.includes('<teammate-message')) {
      events.push(...parseTeammateMessages(content, ctx.agent, ts));
      return events;
    }
    events.push({
      ...eventBase(ts, ctx.agent),
      kind: 'user_prompt',
      text: content,
    });
    return events;
  }

  if (Array.isArray(content)) {
    for (const block of content) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'tool_result') {
        const output = Array.isArray(block.content)
          ? block.content
              .filter((c) => c && c.type === 'text')
              .map((c) => c.text)
              .join('\n')
          : block.content;
        events.push({
          ...eventBase(ts, ctx.agent),
          kind: 'tool_result',
          toolUseId: block.tool_use_id,
          output,
          isError: block.is_error || false,
        });
      } else if (block.type === 'text' && typeof block.text === 'string') {
        if (block.text.includes('<teammate-message')) {
          events.push(...parseTeammateMessages(block.text, ctx.agent, ts));
        } else {
          events.push({
            ...eventBase(ts, ctx.agent),
            kind: 'user_prompt',
            text: block.text,
          });
        }
      } else {
        events.push(unknownEvent('jsonl_user_content', block, ctx.agent, ts));
      }
    }
    return events;
  }

  return events;
}

function eventsFromAssistantContent(line, ctx) {
  const events = [];
  const ts = line.timestamp;
  const content = line.message && line.message.content;
  if (!Array.isArray(content)) return events;

  for (const block of content) {
    if (!block || typeof block !== 'object') continue;

    if (block.type === 'thinking') {
      const text = block.thinking || block.text || '';
      if (text.trim()) {
        events.push({
          ...eventBase(ts, ctx.agent),
          kind: 'thinking',
          text,
        });
      }
      continue;
    }

    if (block.type === 'text') {
      if (typeof block.text === 'string' && block.text.trim()) {
        events.push({
          ...eventBase(ts, ctx.agent),
          kind: 'assistant_text',
          text: block.text,
        });
      }
      continue;
    }

    if (block.type === 'tool_use') {
      events.push({
        ...eventBase(ts, ctx.agent),
        kind: 'tool_call',
        tool: block.name,
        input: block.input,
        id: block.id,
      });
      const name = block.name;
      const input = block.input || {};
      if (TEAM_CREATE_TOOLS.has(name)) {
        events.push({
          ...eventBase(ts, ctx.agent),
          kind: 'team_create',
          teamName: input.team_name || input.teamName || null,
          description: input.description || null,
        });
      } else if (TEAM_DELETE_TOOLS.has(name)) {
        events.push({
          ...eventBase(ts, ctx.agent),
          kind: 'team_delete',
          teamName: input.team_name || input.teamName || null,
        });
      } else if (AGENT_SPAWN_TOOLS.has(name)) {
        // Distinguish team-member spawns (have a custom name) from generic
        // built-in subagent calls (Explore, Plan, plain general-purpose),
        // which use the same Agent tool but only set subagent_type.
        // Modern Claude Code spawns named subagents like
        //   Agent({subagent_type: "general-purpose", name: "founder", ...})
        // — the presence of a custom `name` is the signal it's a team member.
        const memberName = input.name || input.agentName || null;
        if (memberName) {
          events.push({
            ...eventBase(ts, ctx.agent),
            kind: 'agent_spawn',
            name: memberName,
            teamName: input.team_name || input.teamName || null,
            subagentType: input.subagent_type || null,
            model: input.model || null,
            prompt: input.prompt || null,
            description: input.description || null,
          });
        }
      } else if (SEND_MESSAGE_TOOLS.has(name)) {
        if (isShutdownPayload(input)) {
          events.push({
            ...eventBase(ts, ctx.agent),
            kind: 'shutdown_request',
            from: ctx.agent,
            to: input.to || input.recipient || null,
          });
        } else {
          events.push({
            ...eventBase(ts, ctx.agent),
            kind: 'team_message',
            from: ctx.agent,
            to: input.to || input.recipient || null,
            body: typeof input.message === 'string'
              ? input.message
              : (typeof input.content === 'string' ? input.content : JSON.stringify(input.message ?? input.content ?? '')),
            summary: input.summary || null,
          });
        }
      }
      continue;
    }

    events.push(unknownEvent('jsonl_assistant_content', block, ctx.agent, ts));
  }

  return events;
}

/**
 * Translate a single line from a Claude Code JSONL transcript into 0+ canonical events.
 * @param {string} rawLine
 * @param {{agent: string}} ctx
 * @returns {object[]}
 */
function fromJsonlLine(rawLine, ctx = { agent: 'unknown' }) {
  const trimmed = (rawLine || '').trim();
  if (!trimmed) return [];
  const line = safeParseJson(trimmed);
  if (!line || typeof line !== 'object') {
    return [unknownEvent('jsonl_invalid_json', trimmed.slice(0, 200), ctx.agent, null)];
  }

  // Non-content metadata Claude Code writes into JSONLs but that don't represent
  // session events: queue ops, attachments, conversation-list metadata.
  if (line.type === 'queue-operation' || line.type === 'attachment'
      || line.type === 'ai-title' || line.type === 'last-prompt'
      || line.type === 'summary' || line.type === 'compact-summary') {
    return [];
  }

  if (line.type === 'user') {
    return eventsFromUserContent(line, ctx);
  }

  if (line.type === 'assistant') {
    return eventsFromAssistantContent(line, ctx);
  }

  if (line.type === 'system') {
    return [{
      ...eventBase(line.timestamp, ctx.agent),
      kind: 'system_note',
      raw: line,
    }];
  }

  return [unknownEvent('jsonl_unknown_type', { type: line.type }, ctx.agent, line.timestamp)];
}

/**
 * Translate a single stream-json line (from `claude -p --output-format stream-json --verbose` stdout).
 * @param {string} rawLine
 * @param {{agent?: string}} ctx
 * @returns {object[]}
 */
function fromStreamJson(rawLine, ctx = {}) {
  const trimmed = (rawLine || '').trim();
  if (!trimmed) return [];
  const line = safeParseJson(trimmed);
  if (!line || typeof line !== 'object') {
    return [unknownEvent('stream_invalid_json', trimmed.slice(0, 200), ctx.agent || 'team-lead', null)];
  }

  const ts = line.timestamp || new Date().toISOString();
  const agent = ctx.agent || 'team-lead';

  // Silently skip operational stream-json events that aren't session content.
  // The `init` system event is the spawn handshake we DO care about (handled
  // below); every other system subtype is internal task/queue metadata that
  // shouldn't show as drift.
  if (line.type === 'rate_limit_event'
      || (line.type === 'system' && line.subtype !== 'init')) {
    return [];
  }

  if (line.type === 'system' && line.subtype === 'init') {
    return [{
      ...eventBase(ts, agent),
      kind: 'session_start',
      sessionId: line.session_id,
      cwd: line.cwd,
      claudeVersion: line.version || null,
      adapterVersion: ADAPTER_VERSION,
      model: line.model,
      tools: Array.isArray(line.tools) ? line.tools.length : null,
    }];
  }

  if (line.type === 'assistant' && line.message) {
    return eventsFromAssistantContent({ timestamp: ts, message: line.message }, { agent });
  }

  if (line.type === 'user' && line.message) {
    return eventsFromUserContent({ timestamp: ts, message: line.message }, { agent });
  }

  if (line.type === 'result') {
    return [{
      ...eventBase(ts, agent),
      kind: 'session_end',
      reason: 'result_event',
      subtype: line.subtype || null,
      durationMs: line.duration_ms || null,
      isError: !!line.is_error,
    }];
  }

  return [unknownEvent('stream_unknown_type', { type: line.type, subtype: line.subtype }, agent, ts)];
}

module.exports = {
  ADAPTER_VERSION,
  fromJsonlLine,
  fromStreamJson,
  // Exported for tests:
  TEAM_CREATE_TOOLS,
  TEAM_DELETE_TOOLS,
  SEND_MESSAGE_TOOLS,
  AGENT_SPAWN_TOOLS,
};
