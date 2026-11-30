import { useEffect, useState } from 'react';
import { queryClient } from './query';

export type LiveState = 'connecting' | 'live' | 'offline';

/**
 * Keep one WebSocket open to /api/live. The server only says "something
 * changed"; the app then refetches what is on screen. If the socket cannot
 * open (some tunnels do not pass WebSockets), the app still refreshes when the
 * window gets focus, so the worst case is a slower update.
 */
export function useLiveUpdates(enabled: boolean): LiveState {
  const [state, setState] = useState<LiveState>('connecting');

  useEffect(() => {
    if (!enabled) return;
    let socket: WebSocket | null = null;
    let closed = false;
    let delay = 1000;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      setState('connecting');
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live`;
      try {
        socket = new WebSocket(url);
      } catch {
        setState('offline');
        return;
      }
      socket.onopen = () => {
        delay = 1000;
        setState('live');
      };
      socket.onmessage = (event) => {
        if (typeof event.data === 'string' && event.data.includes('changed')) void queryClient.invalidateQueries();
      };
      socket.onclose = () => {
        if (closed) return;
        setState('offline');
        retry = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30_000);
      };
    };

    connect();
    const ping = setInterval(() => {
      if (socket?.readyState === WebSocket.OPEN) socket.send('ping');
    }, 30_000);
    const online = () => {
      if (socket?.readyState !== WebSocket.OPEN) {
        clearTimeout(retry);
        delay = 1000;
        connect();
      }
      void queryClient.invalidateQueries();
    };
    window.addEventListener('online', online);

    return () => {
      closed = true;
      clearTimeout(retry);
      clearInterval(ping);
      window.removeEventListener('online', online);
      socket?.close();
    };
  }, [enabled]);

  return state;
}
