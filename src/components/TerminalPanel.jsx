import React, { useEffect, useRef } from 'react';
import { Terminal } from 'xterm';
import { FitAddon } from '@xterm/addon-fit';
import 'xterm/css/xterm.css';

export function TerminalPanel({ sessionId }) {
  const containerRef = useRef(null);

  useEffect(() => {
    if (!containerRef.current || !sessionId) return;

    const term = new Terminal({
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      fontSize: 12,
      lineHeight: 1.2,
      cursorBlink: true,
      convertEol: true,
      theme: {
        background: '#0b1020',
        foreground: '#e5e7eb',
        cursor: '#fb923c',
        selectionBackground: 'rgba(251,146,60,0.3)',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(containerRef.current);
    requestAnimationFrame(() => {
      try { fit.fit(); } catch {}
    });

    const wsUrl = `ws://${window.location.hostname}:3001/pty?id=${encodeURIComponent(sessionId)}`;
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      try { fit.fit(); } catch {}
      ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
    };

    ws.onmessage = (e) => {
      term.write(typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data));
    };

    ws.onclose = () => {
      term.write('\r\n\x1b[90m[session ended]\x1b[0m\r\n');
    };

    const dataDispose = term.onData((d) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data: d }));
      }
    });

    const resizeDispose = term.onResize(({ cols, rows }) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'resize', cols, rows }));
      }
    });

    const onWindowResize = () => {
      try { fit.fit(); } catch {}
    };
    window.addEventListener('resize', onWindowResize);

    // Re-fit periodically in case parent size changes (e.g. drawer toggle)
    const fitInterval = setInterval(() => {
      try { fit.fit(); } catch {}
    }, 1000);

    return () => {
      clearInterval(fitInterval);
      window.removeEventListener('resize', onWindowResize);
      dataDispose.dispose();
      resizeDispose.dispose();
      try { ws.close(); } catch {}
      term.dispose();
    };
  }, [sessionId]);

  return (
    <div
      ref={containerRef}
      style={{
        height: '100%',
        width: '100%',
        padding: '6px 8px',
        background: '#0b1020',
        boxSizing: 'border-box',
      }}
    />
  );
}
