import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../utils/api.js';
import { projectEvents } from '../utils/projectEvents.js';

/**
 * Subscribe to a session by ID. If `live` is true, hydrates from the events
 * endpoint and then appends incoming WS events for this session. If `live`
 * is false, fetches once and stops.
 *
 * @param {object} args
 * @param {string|null} args.sessionId
 * @param {boolean} args.live
 * @param {(cb: (msg: any) => void) => () => void} [args.subscribe]  WS subscribe fn
 */
export function useSession({ sessionId, live, subscribe }) {
  const [events, setEvents] = useState([]);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  // Hydrate from REST
  useEffect(() => {
    if (!sessionId) {
      setEvents([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        const res = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/events`);
        if (!res.ok) {
          if (!cancelled) {
            setError(`Failed to load session: ${res.status}`);
            setEvents([]);
          }
          return;
        }
        const data = await res.json();
        if (!cancelled) setEvents(Array.isArray(data.events) ? data.events : []);
      } catch (err) {
        if (!cancelled) setError(err.message || 'Failed to load session');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [sessionId]);

  // Subscribe to live updates
  useEffect(() => {
    if (!sessionId || !live || !subscribe) return undefined;
    const unsub = subscribe((message) => {
      if (message?.type === 'session_event' && message.sessionId === sessionId && message.event) {
        setEvents((prev) => [...prev, message.event]);
      }
    });
    return unsub;
  }, [sessionId, live, subscribe]);

  const projection = useMemo(() => projectEvents(events), [events]);

  return { events, projection, loading, error };
}
