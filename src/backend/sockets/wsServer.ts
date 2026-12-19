import { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';

let wss: WebSocketServer | null = null;

export function attachWebSocketServer(server: HttpServer) {
  wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (socket: WebSocket) => {
    socket.send(JSON.stringify({ type: 'CONNECTED', timestamp: new Date().toISOString() }));
  });
}

export function broadcastEvent(event: {
  companyId: string;
  type: 'SALE_COMPLETED' | 'LOW_STOCK' | 'PURCHASE_POSTED' | 'TALLY_SYNC';
  payload: Record<string, unknown>;
}) {
  if (!wss) return;
  const msg = JSON.stringify({ ...event, timestamp: new Date().toISOString() });
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  });
}
