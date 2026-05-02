import React, { useState, useEffect } from 'react';
import { apiFetch } from '../utils/api.js';
import { deriveTitleFromPrompt } from '../utils/projectEvents.js';

const MODEL_OPTIONS = [
  { id: 'opus',   label: 'Opus 4.7',   note: 'most capable' },
  { id: 'sonnet', label: 'Sonnet 4.6', note: 'balanced' },
  { id: 'haiku',  label: 'Haiku 4.5',  note: 'fast/cheap' },
];

function formatDate(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString([], {
    month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

const inputBaseStyle = {
  background: 'rgba(0,0,0,0.3)',
  color: '#e5e7eb',
  border: '1px solid rgba(255,255,255,0.1)',
  borderRadius: 4,
  padding: '4px 8px',
  fontSize: 12,
  fontFamily: 'inherit',
  outline: 'none',
};

function ModelRow({ label, value, onChange }) {
  const opt = MODEL_OPTIONS.find(m => m.id === value);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{ width: 130, color: '#9ca3af', fontSize: 12 }}>{label}</span>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        style={{ ...inputBaseStyle, width: 120 }}
      >
        {MODEL_OPTIONS.map(m => (
          <option key={m.id} value={m.id}>{m.label}</option>
        ))}
      </select>
      {opt?.note && (
        <span style={{ fontSize: 11, color: '#4b5563' }}>{opt.note}</span>
      )}
    </div>
  );
}

export function ArchivePicker({ onSelect, onLaunch }) {
  const [items, setItems] = useState([]); // unified list of v1 sessions + legacy archives
  const [loading, setLoading] = useState(true);
  const [selecting, setSelecting] = useState(null);
  const [error, setError] = useState(null);
  const [composing, setComposing] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [launching, setLaunching] = useState(false);
  const [leadModel, setLeadModel] = useState('opus');
  const [subagentModel, setSubagentModel] = useState('haiku');
  const [overrides, setOverrides] = useState([]);

  const addOverride = () => setOverrides(o => [...o, { name: '', model: 'opus' }]);
  const updateOverride = (i, field, value) => setOverrides(o => o.map((row, idx) => idx === i ? { ...row, [field]: value } : row));
  const removeOverride = (i) => setOverrides(o => o.filter((_, idx) => idx !== i));

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      apiFetch('/api/sessions').then(r => r.ok ? r.json() : { sessions: [] }),
      apiFetch('/api/archive').then(r => r.ok ? r.json() : { archives: [] }),
    ]).then(([v1Result, legacyResult]) => {
      if (cancelled) return;
      const v1 = v1Result.status === 'fulfilled' ? (v1Result.value.sessions || []) : [];
      const legacy = legacyResult.status === 'fulfilled' ? (legacyResult.value.archives || []) : [];
      const merged = [
        ...v1.map(s => ({
          format: 'v1',
          id: s.id,
          name: s.teamName || deriveTitleFromPrompt(s.prompt) || s.id.slice(0, 8),
          startedAt: s.startedAt,
          endedAt: s.endedAt,
          memberCount: (s.members || []).length,
          status: s.status,
          prompt: s.prompt,
        })),
        ...legacy.map(a => ({
          format: 'legacy',
          filename: a.filename,
          name: a.overview?.match(/"([^"]+)"/)?.[1] || a.filename.replace(/_\d{4}-.*$/, ''),
          startedAt: a.archivedAt,
          memberCount: Array.isArray(a.members) ? a.members.length : 0,
          duration: a.duration,
        })),
      ].sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''));
      setItems(merged);
    }).catch(() => setError('Could not load sessions')).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const handleSelect = async (item) => {
    if (item.format === 'v1') {
      setSelecting(item.id);
      onSelect({ format: 'v1', id: item.id, teamName: item.name });
      setSelecting(null);
      return;
    }
    setSelecting(item.filename);
    try {
      const r = await apiFetch(`/api/archive/${encodeURIComponent(item.filename)}`);
      const data = await r.json();
      // If the legacy archive's underlying JSONL is still on disk, prefer the
      // lossless reconstruction over the polled archive snapshot.
      const leadSessionId = data?.rawData?.config?.leadSessionId;
      if (leadSessionId) {
        try {
          const reconRes = await apiFetch(`/api/reconstruct/${encodeURIComponent(leadSessionId)}`);
          if (reconRes.ok) {
            const recon = await reconRes.json();
            onSelect({
              format: 'reconstructed',
              events: recon.events,
              teamName: data.teamName || item.name,
            });
            return;
          }
        } catch {}
      }
      // Fall back to legacy projection
      onSelect({ format: 'legacy', payload: data });
    } catch {
      setError('Failed to load session');
    } finally {
      setSelecting(null);
    }
  };

  const handleLaunch = async () => {
    if (!prompt.trim()) return;
    setLaunching(true);
    setError(null);
    try {
      const cleanOverrides = overrides.filter(o => o.name.trim());
      const r = await apiFetch('/api/start-session', {
        method: 'POST',
        body: JSON.stringify({
          prompt: prompt.trim(),
          leadModel,
          subagentModel,
          overrides: cleanOverrides,
        }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Launch failed');
      if (data.sessionId && onLaunch) onLaunch(data.sessionId);
      setComposing(false);
      setPrompt('');
      setOverrides([]);
    } catch (e) {
      setError(e.message || 'Failed to launch');
    } finally {
      setLaunching(false);
    }
  };

  return (
    <div style={{
      height: '100vh',
      background: '#0f172a',
      color: '#e5e7eb',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: loading || error ? 'center' : 'flex-start',
      padding: '48px 24px',
    }}>
      {loading && (
        <p style={{ color: '#4b5563', fontSize: 14 }}>loading…</p>
      )}

      {error && (
        <p style={{ color: '#f87171', fontSize: 14 }}>{error}</p>
      )}

      {!loading && !error && items.length === 0 && (
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <p style={{ color: '#4b5563', fontSize: 14, marginBottom: 8 }}>no active session</p>
          <p style={{ color: '#374151', fontSize: 12 }}>no past sessions yet either</p>
        </div>
      )}

      {!loading && (
        <div style={{ width: '100%', maxWidth: 640, marginBottom: 16 }}>
          {!composing ? (
            <button
              onClick={() => setComposing(true)}
              style={{
                width: '100%', padding: '12px 16px',
                background: 'rgba(140, 21, 21, 0.15)',
                border: '1px solid rgba(140, 21, 21, 0.4)',
                color: '#f87171', borderRadius: 8,
                cursor: 'pointer', fontSize: 13, fontWeight: 600,
                fontFamily: 'inherit', textAlign: 'left',
              }}
              onMouseEnter={e => { e.currentTarget.style.background = 'rgba(140, 21, 21, 0.25)'; }}
              onMouseLeave={e => { e.currentTarget.style.background = 'rgba(140, 21, 21, 0.15)'; }}
            >
              + start new session
            </button>
          ) : (
            <div style={{
              padding: 14, borderRadius: 8,
              background: 'rgba(255,255,255,0.04)',
              border: '1px solid rgba(140, 21, 21, 0.4)',
            }}>
              <p style={{ fontSize: 12, color: '#9ca3af', margin: '0 0 8px' }}>
                describe the team and the task — claude runs headlessly via stream-json (multi-turn)
              </p>
              <textarea
                autoFocus
                value={prompt}
                onChange={e => setPrompt(e.target.value)}
                placeholder='e.g., "Create a debate team about whether remote work is more productive. Spawn 2 debaters with opposing views, run 3 rounds (opening, rebuttal, closing), then shutdown."'
                rows={6}
                style={{
                  width: '100%', boxSizing: 'border-box',
                  padding: 10, fontSize: 13,
                  fontFamily: 'inherit', lineHeight: 1.5,
                  background: 'rgba(0,0,0,0.3)',
                  color: '#e5e7eb',
                  border: '1px solid rgba(255,255,255,0.1)',
                  borderRadius: 6, resize: 'vertical',
                  outline: 'none',
                }}
                disabled={launching}
              />
              {/* Model controls */}
              <div style={{
                marginTop: 12,
                paddingTop: 12,
                borderTop: '1px solid rgba(255,255,255,0.06)',
                display: 'flex', flexDirection: 'column', gap: 6,
              }}>
                <div style={{
                  fontSize: 10, color: '#6b7280',
                  letterSpacing: '0.05em', textTransform: 'uppercase',
                  marginBottom: 2,
                }}>models</div>

                <ModelRow
                  label="lead"
                  value={leadModel}
                  onChange={setLeadModel}
                />
                <ModelRow
                  label="default subagent"
                  value={subagentModel}
                  onChange={setSubagentModel}
                />

                {overrides.map((o, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      value={o.name}
                      onChange={e => updateOverride(i, 'name', e.target.value)}
                      placeholder="agent name"
                      style={{ ...inputBaseStyle, flex: 1, minWidth: 0 }}
                      disabled={launching}
                    />
                    <select
                      value={o.model}
                      onChange={e => updateOverride(i, 'model', e.target.value)}
                      style={{ ...inputBaseStyle, width: 120 }}
                      disabled={launching}
                    >
                      {MODEL_OPTIONS.map(m => (
                        <option key={m.id} value={m.id}>{m.label}</option>
                      ))}
                    </select>
                    <button
                      onClick={() => removeOverride(i)}
                      disabled={launching}
                      style={{
                        background: 'none', border: 'none',
                        color: '#6b7280', cursor: 'pointer',
                        padding: '0 4px', fontSize: 14,
                      }}
                      aria-label="remove override"
                    >×</button>
                  </div>
                ))}

                <button
                  onClick={addOverride}
                  disabled={launching}
                  style={{
                    background: 'none',
                    border: '1px dashed rgba(255,255,255,0.12)',
                    color: '#6b7280', cursor: 'pointer',
                    borderRadius: 4, padding: '4px 8px',
                    fontSize: 11, fontFamily: 'inherit',
                    alignSelf: 'flex-start',
                  }}
                >
                  + override per agent name
                </button>
              </div>

              <div style={{ marginTop: 10, display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button
                  onClick={() => { setComposing(false); setPrompt(''); }}
                  disabled={launching}
                  style={{
                    background: 'none',
                    border: '1px solid rgba(255,255,255,0.15)',
                    color: '#9ca3af', cursor: launching ? 'wait' : 'pointer',
                    borderRadius: 6, padding: '6px 12px',
                    fontSize: 12, fontFamily: 'inherit',
                  }}
                >
                  cancel
                </button>
                <button
                  onClick={handleLaunch}
                  disabled={launching || !prompt.trim()}
                  style={{
                    background: prompt.trim() ? '#8c1515' : 'rgba(140, 21, 21, 0.3)',
                    border: 'none',
                    color: '#fff',
                    cursor: launching || !prompt.trim() ? 'wait' : 'pointer',
                    borderRadius: 6, padding: '6px 16px',
                    fontSize: 12, fontWeight: 600,
                    fontFamily: 'inherit',
                  }}
                >
                  {launching ? 'launching…' : 'launch'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {!loading && items.length > 0 && (
        <>
          <div style={{ width: '100%', maxWidth: 640, marginBottom: 12 }}>
            <p style={{ fontSize: 12, color: '#4b5563', margin: 0 }}>past sessions</p>
          </div>
          <div style={{ width: '100%', maxWidth: 640, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {items.map((item) => {
              const key = item.format === 'v1' ? item.id : item.filename;
              const isSelecting = selecting === key;
              const isRunning = item.status === 'running';
              return (
                <button
                  key={key}
                  onClick={() => handleSelect(item)}
                  disabled={!!selecting}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 16px',
                    background: isRunning ? 'rgba(74,222,128,0.08)' : 'rgba(255,255,255,0.04)',
                    border: isRunning ? '1px solid rgba(74,222,128,0.3)' : '1px solid rgba(255,255,255,0.08)',
                    borderRadius: 8,
                    cursor: selecting ? 'wait' : 'pointer',
                    color: '#e5e7eb',
                    fontFamily: 'inherit',
                    textAlign: 'left',
                    transition: 'background 0.15s',
                  }}
                  onMouseEnter={e => { if (!selecting) e.currentTarget.style.background = 'rgba(255,255,255,0.08)'; }}
                  onMouseLeave={e => {
                    e.currentTarget.style.background = isRunning ? 'rgba(74,222,128,0.08)' : 'rgba(255,255,255,0.04)';
                  }}
                >
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 3, display: 'flex', alignItems: 'center', gap: 8 }}>
                      {item.name}
                      {isRunning && (
                        <span style={{ fontSize: 10, color: '#4ade80', fontWeight: 700 }}>● live</span>
                      )}
                      {item.format === 'legacy' && (
                        <span style={{ fontSize: 10, color: '#6b7280', fontWeight: 400 }}>legacy</span>
                      )}
                    </div>
                    {item.duration && <div style={{ fontSize: 11, color: '#6b7280' }}>{item.duration}</div>}
                    {item.prompt && <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2 }}>{item.prompt.slice(0, 70)}{item.prompt.length > 70 ? '…' : ''}</div>}
                  </div>
                  <div style={{ textAlign: 'right', flexShrink: 0, marginLeft: 16 }}>
                    <div style={{ fontSize: 12, color: '#6b7280' }}>{formatDate(item.startedAt)}</div>
                    {item.memberCount > 0 && (
                      <div style={{ fontSize: 11, color: '#4b5563', marginTop: 2 }}>
                        {item.memberCount} agent{item.memberCount !== 1 ? 's' : ''}
                      </div>
                    )}
                  </div>
                  {isSelecting && <span style={{ fontSize: 12, color: '#6b7280', marginLeft: 12 }}>…</span>}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
