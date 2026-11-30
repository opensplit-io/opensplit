import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env';

export interface LiveMessage {
  type: 'changed';
}

/**
 * One room per user ("user:<id>"). Each signed-in client keeps one WebSocket
 * open to its own room; every write pings the rooms of the people it touched,
 * and the clients then pull /api/sync. The room never carries data, only
 * "something changed", so nothing leaks through it.
 *
 * Uses the WebSocket Hibernation API: an idle room costs nothing.
 */
export class LiveRoom extends DurableObject<Env> {
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('expected a websocket', { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async notify(message: LiveMessage): Promise<number> {
    const text = JSON.stringify(message);
    let sent = 0;
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(text);
        sent++;
      } catch {
        // A closed socket: hibernation cleans it up.
      }
    }
    return sent;
  }

  override async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === 'ping') socket.send('pong');
  }

  override async webSocketClose(socket: WebSocket, code: number, reason: string): Promise<void> {
    try {
      socket.close(code, reason);
    } catch {
      // Already closed.
    }
  }
}
