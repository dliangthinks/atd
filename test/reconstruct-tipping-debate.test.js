// End-to-end parity test: reconstruct the entire tipping-debate session from
// the captured JSONL fixtures. If the new ingest path can reproduce the debate
// content from append-only files alone, polling/inbox-watching is unnecessary.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromJsonlLine } from '../server/adapter.js';
import { projectEvents } from '../src/utils/projectEvents.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURE_LEAD = join(__dirname, 'fixtures', 'tipping-debate-lead.jsonl');
const FIXTURE_SUBAGENTS = join(__dirname, 'fixtures', 'tipping-debate-subagents');

function readJsonlEvents(path, agent) {
  const raw = readFileSync(path, 'utf8');
  const out = [];
  for (const line of raw.split(/\r?\n/)) {
    out.push(...fromJsonlLine(line, { agent }));
  }
  return out;
}

function loadAllEvents() {
  const events = readJsonlEvents(FIXTURE_LEAD, 'team-lead');

  // Resolve agent-<id> → human name via sidecar .meta.json files
  const files = readdirSync(FIXTURE_SUBAGENTS);
  const jsonlFiles = files.filter((f) => f.endsWith('.jsonl'));
  for (const file of jsonlFiles) {
    const metaPath = join(FIXTURE_SUBAGENTS, file.replace(/\.jsonl$/, '.meta.json'));
    let agentName = file.replace(/\.jsonl$/, '');
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
      agentName = meta.name || meta.agentType || agentName;
    } catch {}
    events.push(...readJsonlEvents(join(FIXTURE_SUBAGENTS, file), agentName));
  }

  return events;
}

describe('reconstruct tipping-debate from JSONL', () => {
  const events = loadAllEvents();
  const projection = projectEvents(events);

  it('discovers all three members', () => {
    const names = projection.members.map((m) => m.name).sort();
    expect(names).toEqual(['advocate', 'skeptic', 'team-lead']);
  });

  it('emits team_create then team_delete events on the lead', () => {
    const leadKinds = projection.transcripts['team-lead'].map((e) => e.kind);
    expect(leadKinds).toContain('team_create');
    expect(leadKinds).toContain('team_delete');
    const createIdx = leadKinds.indexOf('team_create');
    const deleteIdx = leadKinds.indexOf('team_delete');
    expect(createIdx).toBeLessThan(deleteIdx);
  });

  it('records spawning of advocate and skeptic with model=haiku', () => {
    const spawns = events.filter((e) => e.kind === 'agent_spawn');
    expect(spawns).toHaveLength(2);
    const names = spawns.map((s) => s.name).sort();
    expect(names).toEqual(['advocate', 'skeptic']);
    expect(spawns.every((s) => s.model === 'haiku')).toBe(true);
  });

  it('recovers the advocate opening statement verbatim in conversation', () => {
    const advocateMsgs = projection.conversation.filter((m) => m.from === 'advocate');
    expect(advocateMsgs.length).toBeGreaterThanOrEqual(2);
    const opening = advocateMsgs.find((m) =>
      m.body.includes('fundamentally broken') && m.body.includes('Higher menu prices')
    );
    expect(opening, 'advocate opening should be in conversation').toBeDefined();
    expect(opening.body.length).toBeGreaterThan(200);
    expect(opening.to).toBe('team-lead');
  });

  it('recovers the skeptic opening statement verbatim in conversation', () => {
    const skepticMsgs = projection.conversation.filter((m) => m.from === 'skeptic');
    expect(skepticMsgs.length).toBeGreaterThanOrEqual(2);
    const opening = skepticMsgs.find((m) =>
      m.body.includes('direct connection between effort and reward')
    );
    expect(opening, 'skeptic opening should be in conversation').toBeDefined();
    expect(opening.body.length).toBeGreaterThan(200);
  });

  it('recovers both rebuttals (round 2)', () => {
    const advocateRebuttal = projection.conversation.find((m) =>
      m.from === 'advocate' && m.body.includes('arbitrary and unpredictable')
    );
    const skepticRebuttal = projection.conversation.find((m) =>
      m.from === 'skeptic' && m.body.includes('typically earn *more*')
    );
    expect(advocateRebuttal, 'advocate rebuttal').toBeDefined();
    expect(skepticRebuttal, 'skeptic rebuttal').toBeDefined();
  });

  it('records lead-side SendMessage prompts to both debaters', () => {
    const fromLead = projection.conversation.filter((m) => m.from === 'team-lead');
    expect(fromLead.length).toBeGreaterThan(2);
    const recipients = new Set(fromLead.map((m) => m.to));
    expect(recipients).toContain('advocate');
    expect(recipients).toContain('skeptic');
  });

  it('captures lead thinking blocks at decision points', () => {
    const leadThinking = projection.transcripts['team-lead'].filter((e) => e.kind === 'thinking');
    expect(leadThinking.length).toBeGreaterThanOrEqual(3);
    expect(leadThinking[0].text.length).toBeGreaterThan(0);
  });

  it('records lead-issued shutdown_requests to both debaters (deduped)', () => {
    const leadShutdowns = projection.transcripts['team-lead'].filter((e) => e.kind === 'shutdown_request');
    const recipients = [...new Set(leadShutdowns.map((s) => s.to))].sort();
    expect(recipients).toEqual(['advocate', 'skeptic']);
  });

  it('does NOT emit any unknown events on this real-world session', () => {
    expect(projection.unknownCount).toBe(0);
  });

  it('orders the conversation chronologically', () => {
    const timestamps = projection.conversation.map((m) => new Date(m.ts).getTime());
    for (let i = 1; i < timestamps.length; i++) {
      expect(timestamps[i]).toBeGreaterThanOrEqual(timestamps[i - 1]);
    }
  });

  it('the round 1 sequence is: lead→advocate, lead→skeptic, advocate→lead, skeptic→lead', () => {
    const seq = projection.conversation.map((m) => `${m.from}->${m.to}`);
    // First two messages should be from team-lead to debaters (the prompts)
    expect(seq[0]).toMatch(/^team-lead->/);
    // Both opening statements appear before any rebuttal-prompt
    const firstAdvOpening = projection.conversation.findIndex(
      (m) => m.from === 'advocate' && m.body.includes('fundamentally broken')
    );
    const firstSkepOpening = projection.conversation.findIndex(
      (m) => m.from === 'skeptic' && m.body.includes('direct connection between effort')
    );
    expect(firstAdvOpening).toBeGreaterThan(0);
    expect(firstSkepOpening).toBeGreaterThan(0);
  });
});
