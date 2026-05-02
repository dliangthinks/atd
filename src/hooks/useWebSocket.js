import { useEffect, useState, useRef, useCallback } from 'react';

/**
 * Generic WebSocket hook. Returns connection state plus the most recent
 * message and a subscribe(callback) for streaming consumers.
 * Higher-level state derivation lives in domain hooks (e.g. useSession).
 */
export function useWebSocket(url) {
  const [isConnected, setIsConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('connecting');
  const [error, setError] = useState(null);
  const [lastMessage, setLastMessage] = useState(null);

  const wsRef = useRef(null);
  const reconnectTimeoutRef = useRef(null);
  const reconnectAttempts = useRef(0);
  const isPausedRef = useRef(false);
  const subscribersRef = useRef(new Set());
  const urlRef = useRef(url);
  urlRef.current = url;

  const subscribe = useCallback((cb) => {
    subscribersRef.current.add(cb);
    return () => subscribersRef.current.delete(cb);
  }, []);

  const connect = useCallback(() => {
    if (isPausedRef.current) return;
    try {
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }
      setConnectionStatus(reconnectAttempts.current > 0 ? 'reconnecting' : 'connecting');
      const ws = new WebSocket(urlRef.current);
      wsRef.current = ws;

      ws.onopen = () => {
        setIsConnected(true);
        setConnectionStatus('connected');
        setError(null);
        reconnectAttempts.current = 0;
      };

      ws.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          setLastMessage(message);
          for (const cb of subscribersRef.current) {
            try { cb(message); } catch (err) { console.error('[WS] subscriber error:', err); }
          }
        } catch (err) {
          console.error('[WS] parse error:', err);
        }
      };

      ws.onerror = () => {
        setError('Connection error');
        setConnectionStatus('error');
      };

      ws.onclose = () => {
        setIsConnected(false);
        wsRef.current = null;
        if (!navigator.onLine) {
          setConnectionStatus('offline');
          isPausedRef.current = true;
          return;
        }
        setConnectionStatus('reconnecting');
        const delay = Math.min(1000 * Math.pow(2, reconnectAttempts.current), 30000);
        reconnectAttempts.current++;
        reconnectTimeoutRef.current = setTimeout(connect, delay);
      };
    } catch (err) {
      setError('Failed to connect');
      setConnectionStatus('error');
    }
  }, []);

  useEffect(() => {
    connect();
    const handleOnline = () => {
      isPausedRef.current = false;
      reconnectAttempts.current = 0;
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      connect();
    };
    const handleOffline = () => {
      isPausedRef.current = true;
      setConnectionStatus('offline');
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [connect]);

  return { isConnected, connectionStatus, error, lastMessage, subscribe };
}
