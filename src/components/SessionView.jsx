import React, { useEffect, useMemo, useRef, useState } from 'react';

const TEAM_LEAD_COLOR = '#8c1515';

function Avatar({ name, color, size = 18 }) {
  const initial = (name || '?').charAt(0).toUpperCase();
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      width: size, height: size, borderRadius: '50%',
      background: color, color: '#fff',
      fontSize: Math.round(size * 0.55), fontWeight: 700,
      lineHeight: 1, flexShrink: 0, letterSpacing: 0,
    }}>
      {initial}
    </span>
  );
}

function formatTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function PromptBanner({ prompt }) {
  if (!prompt) return null;
  return (
    <div style={{
      padding: '10px 14px',
      borderBottom: '1px solid rgba(255,255,255,0.08)',
      background: 'rgba(140,21,21,0.05)',
      flexShrink: 0,
      maxHeight: '40vh',
      overflowY: 'auto',
    }}>
      <div style={{
        fontSize: 10, fontWeight: 700,
        color: '#9ca3af',
        letterSpacing: '0.05em', textTransform: 'uppercase',
        marginBottom: 4,
        position: 'sticky', top: 0,
        background: '#0f172a',
        paddingBottom: 4,
      }}>
        prompt
      </div>
      <p style={{
        margin: 0, fontSize: 12, color: '#d1d5db',
        lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
      }}>
        {prompt}
      </p>
    </div>
  );
}

function ConversationLane({ messages, memberColors, prompt }) {
  const containerRef = useRef(null);
  const bottomRef = useRef(null);
  const prevCountRef = useRef(messages.length);

  useEffect(() => {
    const prev = prevCountRef.current;
    prevCountRef.current = messages.length;
    // No scroll on initial mount or when count didn't grow.
    if (messages.length <= prev) return;
    const c = containerRef.current;
    if (!c) return;
    // Only follow the tail if the user is already near the bottom.
    const distanceFromBottom = c.scrollHeight - c.scrollTop - c.clientHeight;
    if (distanceFromBottom < 100) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length]);

  return (
    <div style={{
      flex: 7, display: 'flex', flexDirection: 'column',
      minWidth: 0, height: '100%',
    }}>
      <PromptBanner prompt={prompt} />
      <div style={{
        padding: '10px 14px',
        borderBottom: '1px solid rgba(255,255,255,0.08)',
        fontSize: 12, fontWeight: 600, color: '#e5e7eb',
        letterSpacing: '0.05em', textTransform: 'uppercase',
        flexShrink: 0,
        display: 'flex', alignItems: 'center', gap: 8,
      }}>
        <span style={{ color: '#9ca3af' }}>conversation</span>
        <span style={{ color: '#4b5563', fontWeight: 400 }}>{messages.length}</span>
      </div>

      <div ref={containerRef} style={{ flex: 1, overflowY: 'auto', padding: '12px 14px' }}>
        {messages.length === 0 ? (
          <p style={{ fontSize: 12, color: '#4b5563', textAlign: 'center', marginTop: 32 }}>
            no messages
          </p>
        ) : messages.map((msg, i) => {
          const senderColor = memberColors[msg.from] || '#9ca3af';
          const recipientColor = memberColors[msg.to] || '#9ca3af';
          return (
            <div key={i} style={{
              borderRadius: 8,
              overflow: 'hidden',
              background: 'rgba(255,255,255,0.04)',
              border: '1px solid rgba(255,255,255,0.07)',
              marginBottom: 8,
            }}>
              <div style={{ height: 3, background: senderColor }} />
              <div style={{ padding: '8px 12px 10px' }}>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  marginBottom: 6, fontSize: 12,
                }}>
                  <Avatar name={msg.from} color={senderColor} size={18} />
                  <span style={{ fontWeight: 600, color: senderColor }}>{msg.from}</span>
                  <span style={{ color: '#4b5563' }}>→</span>
                  <Avatar name={msg.to} color={recipientColor} size={18} />
                  <span style={{ fontWeight: 600, color: recipientColor }}>{msg.to}</span>
                  {msg.isSpawn && (
                    <span style={{
                      fontSize: 9, fontWeight: 700, letterSpacing: '0.05em',
                      padding: '1px 5px', borderRadius: 3,
                      background: 'rgba(250,204,21,0.12)',
                      color: '#facc15',
                      border: '1px solid rgba(250,204,21,0.3)',
                      textTransform: 'uppercase',
                    }}>spawn</span>
                  )}
                  <span style={{ marginLeft: 'auto', color: '#6b7280', fontSize: 11 }}>
                    {formatTime(msg.ts)}
                  </span>
                </div>
                <p style={{
                  margin: 0, fontSize: 13, color: '#d1d5db',
                  lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                }}>
                  {msg.body || ''}
                </p>
                {msg.summary && msg.summary !== msg.body && (
                  <p style={{ margin: '6px 0 0', fontSize: 12, color: '#9ca3af', fontStyle: 'italic' }}>
                    {msg.summary}
                  </p>
                )}
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}

const KIND_STYLE = {
  assistant_text: { label: 'output',   color: '#d1d5db', bg: 'rgba(255,255,255,0.04)' },
  thinking:       { label: 'thinking', color: '#c084fc', bg: 'rgba(192,132,252,0.07)' },
  tool_call:      { label: 'tool',     color: '#fb923c', bg: 'rgba(251,146,60,0.07)' },
  tool_result:    { label: 'result',   color: '#4ade80', bg: 'rgba(74,222,128,0.05)' },
  team_message:   { label: 'message',  color: '#60a5fa', bg: 'rgba(96,165,250,0.05)' },
  subagent_message:{ label: 'subagent', color: '#94a3b8', bg: 'rgba(148,163,184,0.05)' },
  team_create:    { label: 'team',     color: '#22d3ee', bg: 'rgba(34,211,238,0.05)' },
  team_delete:    { label: 'team',     color: '#22d3ee', bg: 'rgba(34,211,238,0.05)' },
  agent_spawn:    { label: 'spawn',    color: '#facc15', bg: 'rgba(250,204,21,0.05)' },
  shutdown_request: { label: 'shutdown', color: '#f87171', bg: 'rgba(248,113,113,0.05)' },
  idle_notification:{ label: 'idle',   color: '#6b7280', bg: 'rgba(107,114,128,0.05)' },
  user_prompt:    { label: 'prompt',   color: '#a78bfa', bg: 'rgba(167,139,250,0.05)' },
  unknown:        { label: 'unknown',  color: '#fb7185', bg: 'rgba(251,113,133,0.05)' },
};

function summarize(ev) {
  if (ev.kind === 'tool_call') {
    const i = ev.input || {};
    if (i.to) return `→ ${i.to}${i.summary ? '  ' + i.summary : ''}`;
    if (i.query) return String(i.query).slice(0, 90);
    if (i.command) return String(i.command).slice(0, 90);
    if (i.file_path) return String(i.file_path);
    if (i.path) return String(i.path);
    return '';
  }
  if (ev.kind === 'tool_result') {
    const t = typeof ev.output === 'string' ? ev.output : JSON.stringify(ev.output || {});
    return t.replace(/\s+/g, ' ').trim().slice(0, 90);
  }
  if (ev.kind === 'team_message') return `${ev.from} → ${ev.to}${ev.summary ? ': ' + ev.summary : ''}`;
  if (ev.kind === 'team_create') return ev.teamName || '';
  if (ev.kind === 'team_delete') return ev.teamName || '';
  if (ev.kind === 'agent_spawn') return `${ev.name}${ev.model ? ' (' + ev.model + ')' : ''}`;
  if (ev.kind === 'shutdown_request') return `→ ${ev.to}`;
  if (ev.kind === 'idle_notification') return ev.reason || 'available';
  return '';
}

function TranscriptEvent({ event }) {
  const style = KIND_STYLE[event.kind] || KIND_STYLE.unknown;
  const defaultOpen = event.kind === 'assistant_text' || event.kind === 'thinking' || event.kind === 'user_prompt';
  const [open, setOpen] = useState(defaultOpen);

  const summary = summarize(event);
  const collapsible = !defaultOpen;

  let expanded = null;
  if (open) {
    if (event.kind === 'tool_call') {
      const inputStr = JSON.stringify(event.input, null, 2);
      expanded = (
        <pre style={{
          margin: '6px 0 0', fontSize: 11, color: '#9ca3af',
          whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          maxHeight: 200, overflowY: 'auto',
        }}>{inputStr}</pre>
      );
    } else if (event.kind === 'tool_result') {
      const t = typeof event.output === 'string' ? event.output : JSON.stringify(event.output, null, 2);
      expanded = (
        <pre style={{
          margin: '6px 0 0', fontSize: 11, color: '#9ca3af',
          whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          maxHeight: 200, overflowY: 'auto',
        }}>{t}</pre>
      );
    } else if (event.kind === 'unknown') {
      expanded = (
        <pre style={{
          margin: '6px 0 0', fontSize: 11, color: '#fb7185',
          whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          maxHeight: 200, overflowY: 'auto',
        }}>{JSON.stringify(event.raw, null, 2)}</pre>
      );
    } else {
      expanded = (
        <p style={{
          margin: defaultOpen ? 0 : '6px 0 0',
          fontSize: 12, color: '#d1d5db',
          whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.5,
        }}>
          {event.text || event.body || ''}
        </p>
      );
    }
  }

  return (
    <div
      onClick={collapsible ? () => setOpen(o => !o) : undefined}
      style={{
        padding: '6px 10px',
        marginBottom: 6,
        borderRadius: 6,
        background: style.bg,
        borderLeft: `2px solid ${style.color}`,
        cursor: collapsible ? 'pointer' : 'default',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 16 }}>
        <span style={{
          fontSize: 10, fontWeight: 700, color: style.color,
          letterSpacing: '0.05em', textTransform: 'uppercase', flexShrink: 0,
        }}>{style.label}</span>

        {event.kind === 'tool_call' && (
          <span style={{ fontSize: 11, color: style.color, fontWeight: 600, flexShrink: 0 }}>
            {event.tool}
          </span>
        )}

        {summary && (
          <span style={{
            fontSize: 11, color: '#9ca3af',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            flex: 1, minWidth: 0,
          }}>{summary}</span>
        )}

        <span style={{ fontSize: 10, color: '#4b5563', flexShrink: 0 }}>
          {formatTime(event.ts)}
        </span>

        {collapsible && (
          <span style={{
            fontSize: 10, color: '#4b5563', flexShrink: 0,
            width: 10, textAlign: 'center',
          }}>
            {open ? '▾' : '▸'}
          </span>
        )}
      </div>
      {expanded}
    </div>
  );
}

function ThinkingLane({ transcripts, memberNames }) {
  const agentNames = memberNames.filter(n => transcripts[n]);
  const [activeTab, setActiveTab] = useState(agentNames[0] || null);

  useEffect(() => {
    if (!activeTab && agentNames.length > 0) setActiveTab(agentNames[0]);
    if (activeTab && !agentNames.includes(activeTab) && agentNames.length > 0) {
      setActiveTab(agentNames[0]);
    }
  }, [agentNames.join(','), activeTab]);

  const events = activeTab ? transcripts[activeTab] || [] : [];
  const containerRef = useRef(null);
  const bottomRef = useRef(null);
  const prevCountRef = useRef(events.length);
  const prevTabRef = useRef(activeTab);
  // Per-tab scroll positions, keyed by tab name. Preserved across switches
  // so returning to a tab keeps you where you were reading.
  const scrollPositionsRef = useRef({});

  // Save the current scroll position before switching to a new tab. Called
  // by the tab click handler (must run before React commits the new tab).
  const handleTabSwitch = (newTab) => {
    if (containerRef.current && activeTab && activeTab !== newTab) {
      scrollPositionsRef.current[activeTab] = containerRef.current.scrollTop;
    }
    setActiveTab(newTab);
  };

  useEffect(() => {
    // Tab change: restore the saved scroll position for this tab (or 0 if first visit).
    if (prevTabRef.current !== activeTab) {
      prevTabRef.current = activeTab;
      prevCountRef.current = events.length;
      if (containerRef.current) {
        const saved = scrollPositionsRef.current[activeTab];
        containerRef.current.scrollTop = saved ?? 0;
      }
      return;
    }
    const prev = prevCountRef.current;
    prevCountRef.current = events.length;
    if (events.length <= prev) return;
    const c = containerRef.current;
    if (!c) return;
    const distanceFromBottom = c.scrollHeight - c.scrollTop - c.clientHeight;
    if (distanceFromBottom < 100) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [events.length, activeTab]);

  return (
    <div style={{
      flex: 4, display: 'flex', flexDirection: 'column',
      minWidth: 0, height: '100%',
      borderLeft: '1px solid rgba(255,255,255,0.08)',
      background: 'rgba(255,255,255,0.015)',
    }}>
      <div style={{ borderBottom: '1px solid rgba(255,255,255,0.08)', flexShrink: 0 }}>
        <div style={{
          padding: '10px 14px 0',
          fontSize: 12, fontWeight: 600,
          letterSpacing: '0.05em', textTransform: 'uppercase',
          color: '#9ca3af',
        }}>
          thinking
        </div>
        <div style={{ display: 'flex', gap: 0, padding: '6px 8px 0', overflowX: 'auto' }}>
          {agentNames.length === 0 ? (
            <span style={{ padding: '4px 6px', fontSize: 11, color: '#4b5563' }}>no agents</span>
          ) : agentNames.map(name => (
            <button
              key={name}
              onClick={() => handleTabSwitch(name)}
              style={{
                background: 'none', border: 'none', cursor: 'pointer',
                padding: '6px 10px', fontSize: 11,
                color: activeTab === name ? '#e5e7eb' : '#6b7280',
                fontFamily: 'inherit', borderBottom: activeTab === name ? '2px solid #60a5fa' : '2px solid transparent',
              }}
            >
              {name} <span style={{ color: '#4b5563' }}>{(transcripts[name] || []).length}</span>
            </button>
          ))}
        </div>
      </div>
      <div ref={containerRef} style={{ flex: 1, overflowY: 'auto', padding: '10px 14px' }}>
        {events.length === 0 ? (
          <p style={{ fontSize: 12, color: '#4b5563', textAlign: 'center', marginTop: 24 }}>
            no events
          </p>
        ) : events.map((e, i) => <TranscriptEvent key={i} event={e} />)}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}

export function SessionView({ name, projection, isLive, isConnected, onBack, onStop, sourceLabel }) {
  const members = projection?.members || [];

  const memberColors = useMemo(() => {
    const m = {};
    members.forEach(member => {
      m[member.name] = member.name === 'team-lead' ? TEAM_LEAD_COLOR : member.color;
    });
    return m;
  }, [members]);

  const memberNames = members.map(m => m.name);
  const conversation = projection?.conversation || [];
  const transcripts = projection?.transcripts || {};
  const status = isLive
    ? (isConnected ? '● live' : '○ connecting…')
    : (projection?.status === 'ended' ? 'ended' : 'archived');

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', height: '100vh',
      background: '#0f172a', color: '#e5e7eb',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 12,
        padding: '10px 16px',
        borderBottom: '1px solid rgba(255,255,255,0.08)',
        flexShrink: 0,
        background: 'rgba(255,255,255,0.02)',
      }}>
        {onBack && (
          <button
            onClick={onBack}
            style={{
              background: 'none', border: '1px solid rgba(255,255,255,0.15)',
              color: '#9ca3af', cursor: 'pointer', borderRadius: 6,
              padding: '4px 10px', fontSize: 12, fontFamily: 'inherit',
            }}
          >
            ← back
          </button>
        )}
        <span style={{ fontWeight: 700, fontSize: 14, color: '#f1f5f9' }}>{name}</span>
        <span style={{
          fontSize: 11,
          color: isLive && isConnected ? '#4ade80' : '#6b7280',
          marginLeft: 4,
        }}>
          {status}
        </span>
        {sourceLabel && (
          <span
            title={sourceLabel.tooltip}
            style={{
              fontSize: 10, fontWeight: 600,
              padding: '2px 6px', borderRadius: 4,
              background: sourceLabel.tone === 'good' ? 'rgba(74,222,128,0.12)' : 'rgba(107,114,128,0.15)',
              color: sourceLabel.tone === 'good' ? '#4ade80' : '#9ca3af',
              border: `1px solid ${sourceLabel.tone === 'good' ? 'rgba(74,222,128,0.3)' : 'rgba(107,114,128,0.3)'}`,
            }}
          >
            {sourceLabel.text}
          </span>
        )}
        {projection?.unknownCount > 0 && (
          <span
            title={`${projection.unknownCount} event(s) the adapter didn't recognize. Claude Code may have updated its format.`}
            style={{
              fontSize: 10, fontWeight: 700,
              padding: '2px 6px', borderRadius: 4,
              background: 'rgba(251,113,133,0.15)',
              color: '#fb7185',
              border: '1px solid rgba(251,113,133,0.4)',
            }}
          >
            ⚠ {projection.unknownCount} unknown
          </span>
        )}
        {isLive && onStop && (
          <button
            onClick={onStop}
            style={{
              background: 'rgba(140,21,21,0.25)',
              border: '1px solid rgba(140,21,21,0.4)',
              color: '#f87171', cursor: 'pointer', borderRadius: 6,
              padding: '4px 10px', fontSize: 11, fontFamily: 'inherit',
            }}
            title="Stop the launched claude session"
          >
            ■ stop
          </button>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 12 }}>
          {members.map(m => (
            <span key={m.name} style={{
              display: 'flex', alignItems: 'center', gap: 6,
              fontSize: 11, color: '#9ca3af',
            }}>
              <Avatar name={m.name} color={memberColors[m.name]} size={16} />
              {m.name}
              {m.name === 'team-lead' && <span style={{ color: '#4b5563' }}>lead</span>}
            </span>
          ))}
        </div>
      </div>

      <div style={{ display: 'flex', flex: 1, overflow: 'hidden', minHeight: 0 }}>
        <ConversationLane messages={conversation} memberColors={memberColors} prompt={projection?.prompt} />
        <ThinkingLane transcripts={transcripts} memberNames={memberNames} />
      </div>
    </div>
  );
}
