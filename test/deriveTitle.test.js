import { describe, it, expect } from 'vitest';
import { deriveTitleFromPrompt, stripWrapper } from '../src/utils/projectEvents.js';

describe('deriveTitleFromPrompt', () => {
  it('extracts quoted names', () => {
    expect(deriveTitleFromPrompt('Create a 3-agent team to pitch a startup idea called "Cardinal Bowl"'))
      .toBe('cardinal-bowl');
  });

  it('extracts single-word topics from "about whether"', () => {
    expect(deriveTitleFromPrompt('Create a 2-person debate team about whether tipping should be abolished in restaurants'))
      .toBe('tipping');
  });

  it('extracts topics from "whether X"', () => {
    expect(deriveTitleFromPrompt('Run a debate on whether AI replaces workers within 5 years'))
      .toMatch(/^(replaces|workers|ai)/);
  });

  it('extracts named topics from "called X"', () => {
    expect(deriveTitleFromPrompt('Build a small team to design a product called Helix Notebook'))
      .toBe('helix-notebook');
  });

  it('falls back to distinctive content words', () => {
    const out = deriveTitleFromPrompt('Help me write an email to my landlord about a broken radiator');
    expect(out).toBeTruthy();
    expect(out.length).toBeGreaterThan(2);
    expect(out).toMatch(/^[a-z0-9-]+$/);
  });

  it('strips wrapper preamble', () => {
    const wrapped = 'Create an agent team for the following task and run it to completion. After each teammate reply you receive, continue the workflow.\n\nDesign a roadmap for "Project Aurora"';
    expect(deriveTitleFromPrompt(wrapped)).toBe('project-aurora');
  });

  it('returns null for empty input', () => {
    expect(deriveTitleFromPrompt('')).toBeNull();
    expect(deriveTitleFromPrompt(null)).toBeNull();
  });

  it('does not pick "stanford" from a location modifier "on Stanford campus"', () => {
    const wrapped = 'Create an agent team for the following task and run it to completion.\n\nCreate a business pitch review team. Spawn `founder` (pitching a new restaurant on Stanford campus) and two reviewers — `optimist-VC` and `skeptic-VC`.';
    const title = deriveTitleFromPrompt(wrapped);
    expect(title).not.toBe('stanford');
    expect(title).not.toMatch(/stanford|campus/);
    // Should land on something topical from the actual content
    expect(title).toMatch(/^(business|pitch|review|founder|restaurant)/);
  });

  it('does not pick "following" or "completion" from the wrapper preamble', () => {
    const wrapped = 'Create an agent team for the following task and run it to completion. After each teammate reply you receive, continue the workflow — send the next round, relay messages, etc. — until the task is fully complete, then send shutdown_request to all members and tear down the team.\n\nPitch a campus restaurant idea called "Cardinal Bowl". Spawn a founder, an optimist VC, and a skeptic VC.\n\nWhen spawning sub-agents via the Agent tool, set model="haiku" by default.';
    const title = deriveTitleFromPrompt(wrapped);
    expect(title).toBe('cardinal-bowl');
    expect(title).not.toMatch(/following|completion|haiku|model/);
  });

  it('strips trailing model directives from the displayed prompt', () => {
    const wrapped = 'Create an agent team for the following task and run it to completion.\n\nDebate tipping.\n\nWhen spawning sub-agents via the Agent tool, set model="haiku" by default.\n\nPer-agent model overrides (apply when spawning these specific names):\n- founder: model="opus"';
    const stripped = stripWrapper(wrapped);
    expect(stripped).toBe('Debate tipping.');
  });

  it('caps slug length to 32 chars', () => {
    const result = deriveTitleFromPrompt('Build a team called "this is an extremely long topic name that goes on and on"');
    expect(result).toBeTruthy();
    expect(result.length).toBeLessThanOrEqual(32);
  });
});
