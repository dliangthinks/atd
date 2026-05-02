import { describe, it, expect } from 'vitest';
import { fromJsonlLine, fromStreamJson } from '../server/adapter.js';

const ts = '2026-05-01T22:05:55.000Z';

describe('fromJsonlLine', () => {
  it('returns empty array for blank or whitespace lines', () => {
    expect(fromJsonlLine('', { agent: 'team-lead' })).toEqual([]);
    expect(fromJsonlLine('   \n', { agent: 'team-lead' })).toEqual([]);
  });

  it('returns one unknown event for non-JSON lines', () => {
    const out = fromJsonlLine('not json at all', { agent: 'team-lead' });
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe('unknown');
    expect(out[0].source).toBe('jsonl_invalid_json');
  });

  it('skips queue-operation and attachment lines silently', () => {
    expect(fromJsonlLine(JSON.stringify({ type: 'queue-operation', operation: 'enqueue' }))).toEqual([]);
    expect(fromJsonlLine(JSON.stringify({ type: 'attachment' }))).toEqual([]);
  });

  it('parses initial user prompt as user_prompt event', () => {
    const line = { type: 'user', timestamp: ts, message: { role: 'user', content: 'Build a debate team about tipping.' } };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe('user_prompt');
    expect(out[0].text).toContain('debate team');
    expect(out[0].agent).toBe('team-lead');
  });

  it('parses thinking blocks', () => {
    const line = {
      type: 'assistant',
      timestamp: ts,
      message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'Let me plan this.' }] },
    };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe('thinking');
    expect(out[0].text).toBe('Let me plan this.');
  });

  it('skips empty thinking blocks', () => {
    const line = {
      type: 'assistant',
      timestamp: ts,
      message: { role: 'assistant', content: [{ type: 'thinking', thinking: '   ' }] },
    };
    expect(fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' })).toEqual([]);
  });

  it('parses assistant_text', () => {
    const line = {
      type: 'assistant',
      timestamp: ts,
      message: { role: 'assistant', content: [{ type: 'text', text: 'Spawning agents.' }] },
    };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    expect(out[0].kind).toBe('assistant_text');
    expect(out[0].text).toBe('Spawning agents.');
  });

  it('emits tool_call + team_create for TeamCreate', () => {
    const line = {
      type: 'assistant',
      timestamp: ts,
      message: {
        role: 'assistant',
        content: [{
          type: 'tool_use',
          id: 'tu_1',
          name: 'TeamCreate',
          input: { team_name: 'tipping-debate', description: 'A debate' },
        }],
      },
    };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    const kinds = out.map((e) => e.kind);
    expect(kinds).toContain('tool_call');
    expect(kinds).toContain('team_create');
    const create = out.find((e) => e.kind === 'team_create');
    expect(create.teamName).toBe('tipping-debate');
  });

  it('emits tool_call + agent_spawn ONLY when Agent has team_name (team member)', () => {
    const line = {
      type: 'assistant',
      timestamp: ts,
      message: {
        role: 'assistant',
        content: [{
          type: 'tool_use',
          id: 'tu_2',
          name: 'Agent',
          input: { team_name: 'tipping-debate', name: 'advocate', model: 'haiku', prompt: 'You are advocate.' },
        }],
      },
    };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    expect(out.find((e) => e.kind === 'agent_spawn')).toMatchObject({
      kind: 'agent_spawn',
      name: 'advocate',
      model: 'haiku',
      teamName: 'tipping-debate',
    });
  });

  it('does NOT emit agent_spawn when Agent has no team_name (built-in subagent like Explore)', () => {
    const line = {
      type: 'assistant',
      timestamp: ts,
      message: {
        role: 'assistant',
        content: [{
          type: 'tool_use',
          id: 'tu_2b',
          name: 'Agent',
          input: { subagent_type: 'general-purpose', description: 'Search', prompt: 'Find X' },
        }],
      },
    };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    expect(out.find((e) => e.kind === 'agent_spawn')).toBeUndefined();
    // The raw tool_call event still goes out so the thinking lane shows it
    expect(out.find((e) => e.kind === 'tool_call')).toBeDefined();
  });

  it('emits team_message for SendMessage with a text body', () => {
    const line = {
      type: 'assistant',
      timestamp: ts,
      message: {
        role: 'assistant',
        content: [{
          type: 'tool_use',
          id: 'tu_3',
          name: 'SendMessage',
          input: { to: 'advocate', summary: 'Round 1', message: 'Give your opening.', content: 'Give your opening.' },
        }],
      },
    };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    const msg = out.find((e) => e.kind === 'team_message');
    expect(msg).toBeDefined();
    expect(msg.from).toBe('team-lead');
    expect(msg.to).toBe('advocate');
    expect(msg.body).toBe('Give your opening.');
    expect(msg.summary).toBe('Round 1');
  });

  it('emits shutdown_request for SendMessage with shutdown payload', () => {
    const line = {
      type: 'assistant',
      timestamp: ts,
      message: {
        role: 'assistant',
        content: [{
          type: 'tool_use',
          id: 'tu_4',
          name: 'SendMessage',
          input: { to: 'advocate', summary: 'shutdown', message: { type: 'shutdown_request' }, type: 'shutdown_request' },
        }],
      },
    };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    const kinds = out.map((e) => e.kind);
    expect(kinds).toContain('shutdown_request');
    expect(kinds).not.toContain('team_message');
  });

  it('emits team_delete for TeamDelete', () => {
    const line = {
      type: 'assistant',
      timestamp: ts,
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'tu_5', name: 'TeamDelete', input: {} }],
      },
    };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    expect(out.find((e) => e.kind === 'team_delete')).toBeDefined();
  });

  it('parses <teammate-message> wrappers as team_message', () => {
    const inner = 'Tipping is broken because...';
    const wrapped = `<teammate-message teammate_id="advocate" color="blue">\n${inner}\n</teammate-message>`;
    const line = { type: 'user', timestamp: ts, message: { role: 'user', content: wrapped } };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'team_message', from: 'advocate', to: 'team-lead', color: 'blue' });
    expect(out[0].body).toBe(inner);
  });

  it('extracts idle_notification from teammate-message wrapper', () => {
    const idle = JSON.stringify({ type: 'idle_notification', from: 'advocate', timestamp: ts, idleReason: 'available' });
    const wrapped = `<teammate-message teammate_id="advocate" color="blue">\n${idle}\n</teammate-message>`;
    const line = { type: 'user', timestamp: ts, message: { role: 'user', content: wrapped } };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    expect(out[0].kind).toBe('idle_notification');
    expect(out[0].agent).toBe('advocate');
    expect(out[0].reason).toBe('available');
  });

  it('parses tool_result inside user-role array content', () => {
    const line = {
      type: 'user',
      timestamp: ts,
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: [{ type: 'text', text: 'OK' }] }],
      },
    };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    expect(out[0]).toMatchObject({ kind: 'tool_result', toolUseId: 'tu_1', output: 'OK' });
  });

  it('produces unknown event for unrecognized content types but does not throw', () => {
    const line = {
      type: 'assistant',
      timestamp: ts,
      message: { role: 'assistant', content: [{ type: 'image_generation', data: 'abc' }] },
    };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe('unknown');
  });

  it('treats mcp__teams__send_message as SendMessage alias', () => {
    const line = {
      type: 'assistant',
      timestamp: ts,
      message: {
        role: 'assistant',
        content: [{
          type: 'tool_use',
          id: 'tu_6',
          name: 'mcp__teams__send_message',
          input: { to: 'skeptic', message: 'Hello' },
        }],
      },
    };
    const out = fromJsonlLine(JSON.stringify(line), { agent: 'team-lead' });
    expect(out.find((e) => e.kind === 'team_message')).toMatchObject({ from: 'team-lead', to: 'skeptic', body: 'Hello' });
  });
});

describe('fromStreamJson', () => {
  it('parses system.init as session_start', () => {
    const line = JSON.stringify({
      type: 'system',
      subtype: 'init',
      session_id: 'abc-123',
      cwd: '/Users/x',
      version: '1.2.3',
      model: 'claude-sonnet-4-6',
      tools: ['Bash', 'Read'],
    });
    const out = fromStreamJson(line);
    expect(out[0]).toMatchObject({
      kind: 'session_start',
      sessionId: 'abc-123',
      cwd: '/Users/x',
      claudeVersion: '1.2.3',
    });
  });

  it('parses result event as session_end', () => {
    const line = JSON.stringify({ type: 'result', subtype: 'success', duration_ms: 5000, is_error: false });
    const out = fromStreamJson(line);
    expect(out[0]).toMatchObject({ kind: 'session_end', reason: 'result_event', isError: false });
  });

  it('forwards assistant content into the assistant adapter', () => {
    const line = JSON.stringify({
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
    });
    const out = fromStreamJson(line);
    expect(out[0]).toMatchObject({ kind: 'assistant_text', text: 'hi', agent: 'team-lead' });
  });

  it('returns unknown event for unknown stream types', () => {
    const line = JSON.stringify({ type: 'mystery_event', detail: 'x' });
    const out = fromStreamJson(line);
    expect(out[0].kind).toBe('unknown');
    expect(out[0].source).toBe('stream_unknown_type');
  });
});
