'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { stripWrapper } = require('./promptUtils');

const SESSIONS_DIR = path.join(os.homedir(), '.claude', 'atd', 'sessions');

function sanitizeId(id) {
  if (!id || typeof id !== 'string') return null;
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) return null;
  return id;
}

function sessionFile(id) {
  const safe = sanitizeId(id);
  if (!safe) throw new Error('invalid session id');
  return path.join(SESSIONS_DIR, `${safe}.ndjson`);
}

async function ensureDir() {
  await fsp.mkdir(SESSIONS_DIR, { recursive: true });
}

async function appendEvent(id, event) {
  await ensureDir();
  const line = JSON.stringify(event) + '\n';
  await fsp.appendFile(sessionFile(id), line, 'utf8');
}

async function readEvents(id) {
  try {
    const raw = await fsp.readFile(sessionFile(id), 'utf8');
    const out = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line));
      } catch {
        // Skip corrupt lines but don't fail the whole read
      }
    }
    return out;
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

async function listSessions() {
  await ensureDir();
  const files = await fsp.readdir(SESSIONS_DIR);
  const out = [];
  for (const file of files) {
    if (!file.endsWith('.ndjson')) continue;
    const id = file.replace(/\.ndjson$/, '');
    try {
      const stat = await fsp.stat(path.join(SESSIONS_DIR, file));
      const events = await readEvents(id);
      const start = events?.find((e) => e.kind === 'session_start');
      const end = events?.find((e) => e.kind === 'session_end');
      const userPrompt = events?.find((e) => e.kind === 'user_prompt');
      const teamCreate = events?.find((e) => e.kind === 'team_create');
      const memberSet = new Set();
      for (const e of events || []) {
        // A team member is any agent the lead spawned with a custom name.
        if (e.kind === 'agent_spawn' && e.name) memberSet.add(e.name);
      }
      memberSet.add('team-lead');
      const cleanPrompt = stripWrapper(userPrompt?.text || '');
      out.push({
        id,
        format: 'v1',
        startedAt: start?.ts || stat.mtime.toISOString(),
        endedAt: end?.ts || null,
        teamName: teamCreate?.teamName || null,
        members: [...memberSet],
        prompt: cleanPrompt ? cleanPrompt.slice(0, 200) : null,
        eventCount: events?.length || 0,
        size: stat.size,
        status: end ? 'ended' : (start ? 'running' : 'unknown'),
      });
    } catch {
      // Skip files we can't read
    }
  }
  out.sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));
  return out;
}

async function sessionExists(id) {
  try {
    await fsp.access(sessionFile(id));
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  SESSIONS_DIR,
  appendEvent,
  readEvents,
  listSessions,
  sessionExists,
  sessionFile,
};
