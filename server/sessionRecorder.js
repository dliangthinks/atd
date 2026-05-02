'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const readline = require('readline');
const crypto = require('crypto');

const adapter = require('./adapter');
const sessionStore = require('./sessionStore');

const HOME = os.homedir();
const PROJECTS_ROOT = path.join(HOME, '.claude', 'projects');

// Map cwd → Claude Code's project-dir encoding (replace / with -, leading dash)
function encodeProjectDir(cwd) {
  if (!cwd) return null;
  return cwd.replace(/\//g, '-');
}

function eventKey(ev) {
  // Stable key for cross-source dedup. Ignores ts so the same logical event
  // emitted by stream-json and JSONL collapses to one stored line.
  if (ev.kind === 'team_message') {
    return `tm|${ev.from}|${ev.to}|${(ev.body || '').slice(0, 200)}`;
  }
  if (ev.kind === 'tool_call' && ev.id) {
    return `tc|${ev.id}`;
  }
  if (ev.kind === 'tool_result' && ev.toolUseId) {
    return `tr|${ev.toolUseId}`;
  }
  if (ev.kind === 'thinking') {
    return `th|${ev.agent}|${(ev.text || '').slice(0, 120)}`;
  }
  if (ev.kind === 'assistant_text') {
    return `at|${ev.agent}|${(ev.text || '').slice(0, 120)}`;
  }
  if (ev.kind === 'session_start') return 'ss';
  if (ev.kind === 'session_end') return 'se';
  return null; // null → never deduped
}

class SessionRecorder {
  constructor({ child, broadcast, onSessionId, debug = false }) {
    this.child = child;
    this.broadcast = broadcast || (() => {});
    this.onSessionId = onSessionId || (() => {});
    this.debug = debug;
    this.sessionId = null;
    this.cwd = null;
    this.subagentsDir = null;
    this.leadJsonlPath = null;
    this.dedup = new Set();
    this.ended = false;
    this.subagentTails = new Map(); // agentId -> {path, position, agentName}
    this.subagentPollTimer = null;
    this.leadPollTimer = null;
    this.leadPosition = 0;
    this.endReason = null;

    this._wireProcess();
  }

  _wireProcess() {
    if (!this.child) return;
    if (this.child.stdout) {
      const rl = readline.createInterface({ input: this.child.stdout, crlfDelay: Infinity });
      rl.on('line', (line) => this._handleStreamJson(line));
      rl.on('close', () => {
        // stdout closed; process likely exited
      });
    }
    if (this.child.stderr) {
      // We don't parse stderr but we keep it from blocking
      this.child.stderr.on('data', () => {});
    }
    this.child.on('exit', (code, signal) => {
      this._emit({
        v: 1,
        ts: new Date().toISOString(),
        agent: 'team-lead',
        kind: 'session_end',
        reason: this.endReason || 'process_exit',
        code,
        signal,
      });
      this._cleanup();
    });
    this.child.on('error', (err) => {
      this._emit({
        v: 1,
        ts: new Date().toISOString(),
        agent: 'team-lead',
        kind: 'unknown',
        source: 'spawn_error',
        raw: { message: err.message },
      });
    });
  }

  _handleStreamJson(line) {
    if (!line || !line.trim()) return;
    let events;
    try {
      events = adapter.fromStreamJson(line, { agent: 'team-lead' });
    } catch (err) {
      events = [{
        v: 1,
        ts: new Date().toISOString(),
        agent: 'team-lead',
        kind: 'unknown',
        source: 'adapter_threw',
        raw: { message: err.message, line: line.slice(0, 200) },
      }];
    }
    for (const ev of events) {
      if (ev.kind === 'session_start' && !this.sessionId) {
        this.sessionId = ev.sessionId;
        this.cwd = ev.cwd;
        this._beginTailingJsonl();
        this.onSessionId(this.sessionId);
      }
      this._emit(ev);
      if (ev.kind === 'session_end') {
        this.endReason = ev.reason || 'result_event';
      }
    }
  }

  async _beginTailingJsonl() {
    if (!this.sessionId || !this.cwd) return;
    const projectDir = encodeProjectDir(this.cwd);
    const sessionDir = path.join(PROJECTS_ROOT, projectDir);
    this.leadJsonlPath = path.join(sessionDir, `${this.sessionId}.jsonl`);
    this.subagentsDir = path.join(sessionDir, this.sessionId, 'subagents');

    // Tail the lead JSONL: poll on a short interval, read new bytes from
    // last position. We don't use fs.watch because it's flaky on macOS for
    // append patterns and chokidar adds a heavy dep for what's already simple.
    this.leadPollTimer = setInterval(() => this._tailFile('lead', 'team-lead'), 500);

    // Poll the subagents directory for new files; tail each as it appears.
    this.subagentPollTimer = setInterval(() => this._scanSubagents(), 1000);
  }

  async _tailFile(which, agentName) {
    const filePath = which === 'lead' ? this.leadJsonlPath : null;
    const target = which === 'lead'
      ? { path: this.leadJsonlPath, getPos: () => this.leadPosition, setPos: (n) => { this.leadPosition = n; } }
      : null;
    if (!target) return;
    try {
      const stat = await fsp.stat(target.path);
      if (stat.size <= target.getPos()) return;
      const stream = fs.createReadStream(target.path, {
        start: target.getPos(),
        end: stat.size - 1,
        encoding: 'utf8',
      });
      let buffer = '';
      for await (const chunk of stream) buffer += chunk;
      target.setPos(stat.size);
      const lines = buffer.split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        const events = adapter.fromJsonlLine(line, { agent: agentName });
        for (const ev of events) {
          this._emit(ev);
          if (ev.kind === 'team_delete' && !this.endReason) {
            this.endReason = 'team_delete';
          }
        }
      }
    } catch (err) {
      if (err.code !== 'ENOENT' && this.debug) {
        console.warn('[recorder] tail error:', err.message);
      }
    }
  }

  async _scanSubagents() {
    try {
      const entries = await fsp.readdir(this.subagentsDir);
      for (const file of entries) {
        if (!file.endsWith('.jsonl')) continue;
        const agentId = file.replace(/\.jsonl$/, '');
        if (this.subagentTails.has(agentId)) continue;
        const fullPath = path.join(this.subagentsDir, file);
        const metaPath = path.join(this.subagentsDir, `${agentId}.meta.json`);
        let agentName = agentId;
        try {
          const meta = JSON.parse(await fsp.readFile(metaPath, 'utf8'));
          // Prefer the human-friendly name (e.g. "founder", "advocate") over
          // the generic agentType (e.g. "general-purpose"). Modern Claude Code
          // spawns named subagents under the general-purpose type — without
          // this, all subagents collapse into one tab.
          agentName = meta.name || meta.agentType || agentId;
        } catch {}
        this.subagentTails.set(agentId, { path: fullPath, position: 0, agentName });
      }
      // Tail each known subagent file
      for (const [, tail] of this.subagentTails) {
        await this._tailSubagent(tail);
      }
    } catch (err) {
      if (err.code !== 'ENOENT' && this.debug) {
        console.warn('[recorder] subagent scan error:', err.message);
      }
    }
  }

  async _tailSubagent(tail) {
    try {
      const stat = await fsp.stat(tail.path);
      if (stat.size <= tail.position) return;
      const stream = fs.createReadStream(tail.path, {
        start: tail.position,
        end: stat.size - 1,
        encoding: 'utf8',
      });
      let buffer = '';
      for await (const chunk of stream) buffer += chunk;
      tail.position = stat.size;
      const lines = buffer.split('\n');
      for (const line of lines) {
        if (!line.trim()) continue;
        const events = adapter.fromJsonlLine(line, { agent: tail.agentName });
        for (const ev of events) this._emit(ev);
      }
    } catch (err) {
      if (err.code !== 'ENOENT' && this.debug) {
        console.warn('[recorder] subagent tail error:', err.message);
      }
    }
  }

  _emit(ev) {
    if (!ev || typeof ev !== 'object') return;
    const key = eventKey(ev);
    if (key) {
      if (this.dedup.has(key)) return;
      this.dedup.add(key);
    }
    const id = this.sessionId || 'pending';
    if (this.sessionId) {
      sessionStore.appendEvent(this.sessionId, ev).catch((err) => {
        if (this.debug) console.warn('[recorder] append error:', err.message);
      });
    }
    try {
      this.broadcast({ type: 'session_event', sessionId: id, event: ev });
    } catch {}
    if (ev.kind === 'session_end' && !this.ended) {
      this.ended = true;
    }
  }

  stop(reason = 'user_stop') {
    if (this.ended) return;
    this.endReason = reason;
    this.ended = true;
    // Stop tailing immediately so the UI doesn't see a stream of events
    // arriving after the user clicked Stop.
    if (this.leadPollTimer) clearInterval(this.leadPollTimer);
    if (this.subagentPollTimer) clearInterval(this.subagentPollTimer);
    this.leadPollTimer = null;
    this.subagentPollTimer = null;
    // Emit session_end now (before signalling the child), so the UI flips
    // out of "running" immediately. The child's own exit later is harmless.
    this._emit({
      v: 1,
      ts: new Date().toISOString(),
      agent: 'team-lead',
      kind: 'session_end',
      reason,
    });
    if (this.child && !this.child.killed) {
      try { this.child.kill('SIGTERM'); } catch {}
    }
  }

  _cleanup() {
    if (this.leadPollTimer) clearInterval(this.leadPollTimer);
    if (this.subagentPollTimer) clearInterval(this.subagentPollTimer);
    this.leadPollTimer = null;
    this.subagentPollTimer = null;
    // Final pass to drain anything that arrived between last poll and exit
    setTimeout(() => {
      this._tailFile('lead', 'team-lead').catch(() => {});
      this._scanSubagents().catch(() => {});
    }, 500);
  }
}

module.exports = { SessionRecorder, encodeProjectDir };
