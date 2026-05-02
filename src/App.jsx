import React, { useState, useEffect } from 'react';
import { useWebSocket } from './hooks/useWebSocket';
import { useSession } from './hooks/useSession';
import { apiFetch } from './utils/api.js';
import { SessionView } from './components/SessionView';
import { ArchivePicker } from './components/ArchivePicker';
import { legacyToProjection, projectEvents, deriveTitleFromPrompt } from './utils/projectEvents.js';

function App() {
  const [authStatus, setAuthStatus] = useState(null);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [selectedReplay, setSelectedReplay] = useState(null); // { format: 'v1' | 'legacy', id, ... }
  // Tracks whether we've already attempted the on-mount auto-pick of a running
  // session. After Back is clicked, we DON'T want to immediately re-pick it.
  const autoPickedRef = React.useRef(false);

  useEffect(() => {
    fetch('/api/auth/required')
      .then(r => r.json())
      .then(d => setAuthStatus({ required: d.required, setup: d.setup }))
      .catch(() => setAuthStatus({ required: false, setup: false }));
  }, []);

  const wsUrl = `ws://${window.location.hostname}:3001`;
  const { isConnected, subscribe, lastMessage } = useWebSocket(wsUrl);

  // Auto-pick a running session ONCE on initial mount, so reloading the page
  // while a session is running drops you straight into it. After the user
  // clicks Back, we don't re-pick — they explicitly chose to navigate away.
  useEffect(() => {
    if (autoPickedRef.current) return;
    autoPickedRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/api/sessions');
        if (!res.ok) return;
        const data = await res.json();
        const running = (data.sessions || []).find((s) => s.status === 'running');
        if (running && !cancelled) setActiveSessionId(running.id);
      } catch {}
    })();
    return () => { cancelled = true; };
  }, []);

  // No auto-navigation on session_end. The user reads the final state and
  // clicks Back when ready. SessionView flips to ended state via projection.status.

  const live = useSession({ sessionId: activeSessionId, live: true, subscribe });
  const replay = useSession({
    sessionId: selectedReplay?.format === 'v1' ? selectedReplay.id : null,
    live: false,
    subscribe,
  });

  const handleStopLaunch = async () => {
    if (!activeSessionId) return;
    try {
      await apiFetch(`/api/stop-session/${encodeURIComponent(activeSessionId)}`, { method: 'POST' });
    } catch {}
  };

  const handleLaunched = (sessionId) => {
    if (sessionId) setActiveSessionId(sessionId);
  };

  if (authStatus === null) {
    return (
      <div style={{
        height: '100vh', background: '#0f172a',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: '#4b5563', fontFamily: 'ui-monospace, monospace', fontSize: 13,
      }}>
        loading…
      </div>
    );
  }

  if (activeSessionId) {
    const teamCreate = live.events.find((e) => e.kind === 'team_create');
    const derived = deriveTitleFromPrompt(live.projection?.prompt);
    const displayName = teamCreate?.teamName
      || derived
      || activeSessionId.slice(0, 8);
    // "Running" follows the events: we got session_start but no session_end yet.
    // session_start → 'running'; session_end → 'ended'. Anything else (e.g. a
    // session_end fired then more events arrived) we still treat as ended.
    const isRunning = live.projection?.status === 'running';
    return (
      <SessionView
        name={displayName}
        projection={live.projection}
        isLive={isRunning}
        isConnected={isConnected}
        onStop={isRunning ? handleStopLaunch : undefined}
        onBack={() => setActiveSessionId(null)}
      />
    );
  }

  if (selectedReplay?.format === 'v1') {
    const teamCreate = replay.events.find((e) => e.kind === 'team_create');
    const derived = deriveTitleFromPrompt(replay.projection?.prompt);
    const displayName = teamCreate?.teamName
      || derived
      || selectedReplay.teamName
      || selectedReplay.id.slice(0, 8);
    return (
      <SessionView
        name={displayName}
        projection={replay.projection}
        isLive={false}
        onBack={() => setSelectedReplay(null)}
      />
    );
  }

  if (selectedReplay?.format === 'reconstructed') {
    const projection = projectEvents(selectedReplay.events || []);
    const teamCreate = (selectedReplay.events || []).find((e) => e.kind === 'team_create');
    const derived = deriveTitleFromPrompt(projection.prompt);
    const name = teamCreate?.teamName || derived || selectedReplay.teamName || 'reconstructed session';
    return (
      <SessionView
        name={name}
        projection={projection}
        isLive={false}
        onBack={() => setSelectedReplay(null)}
        sourceLabel={{
          text: 'jsonl',
          tone: 'good',
          tooltip: 'Reconstructed losslessly from the on-disk JSONL transcripts via the new adapter pipeline.',
        }}
      />
    );
  }

  if (selectedReplay?.format === 'legacy') {
    const projection = legacyToProjection(selectedReplay.payload);
    return (
      <SessionView
        name={selectedReplay.payload?.teamName || 'archived session'}
        projection={projection}
        isLive={false}
        onBack={() => setSelectedReplay(null)}
        sourceLabel={{
          text: 'legacy',
          tone: 'neutral',
          tooltip: 'Loaded from a legacy polled archive. The original JSONL is unavailable so reconstruction is not possible — content may be incomplete.',
        }}
      />
    );
  }

  return (
    <ArchivePicker
      onSelect={setSelectedReplay}
      onLaunch={handleLaunched}
    />
  );
}

export default App;
