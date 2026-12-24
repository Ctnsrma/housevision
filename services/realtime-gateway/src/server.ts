import type { FastifyInstance } from 'fastify';
import { WebSocketServer, type WebSocket } from 'ws';
import { createHttpApp, type Logger } from '@housevision/shared';
import { CLOSE, type Hub } from './hub.js';

export const PATH = '/realtime';
const MAX_FRAME = 8 * 1024;
const PING_MS = 25_000;

/**
 * HTTP for /healthz, and the WebSocket at /realtime (ADR-028). The token travels in the first frame, not the URL,
 * so it never lands in proxy logs. Dead TCP connections are found by WebSocket pings.
 */
export function buildServer({ logger, hub, healthChecks, serviceName = 'realtime-gateway' }: {
  logger: Logger; hub: Hub; healthChecks?: Record<string, () => Promise<boolean>>; serviceName?: string;
}): { app: FastifyInstance; wss: WebSocketServer } {
  const app = createHttpApp({ service: serviceName, logger, healthChecks });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME });
  const alive = new WeakMap<WebSocket, boolean>();

  app.server.on('upgrade', (req, socket, head) => {
    if (new URL(req.url ?? '/', 'http://x').pathname !== PATH) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
  });

  wss.on('connection', (ws: WebSocket) => {
    const id = hub.open(ws);
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));
    ws.on('message', (data, isBinary) => {
      if (isBinary) { ws.close(CLOSE.protocol, 'text frames only'); return; }
      void hub.message(id, data.toString());
    });
    ws.on('close', () => { void hub.closed(id); });
    ws.on('error', err => logger.debug({ err }, 'socket error'));
  });

  const pinger = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) { ws.terminate(); continue; }
      alive.set(ws, false);
      ws.ping();
    }
  }, PING_MS);
  app.addHook('onClose', async () => {
    clearInterval(pinger);
    await hub.shutdown();
    wss.close();
  });
  return { app, wss };
}
