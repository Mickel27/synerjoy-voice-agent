import { createServer, Server } from 'node:http';
import Redis from 'ioredis';
import { DialerMetrics } from './metrics';

export function startDialerHealthServer(
  port: number,
  redis: Redis,
  metrics: DialerMetrics,
): Server {
  const server = createServer(async (req, res) => {
    if (req.url === '/health' && req.method === 'GET') {
      try {
        const pong = await redis.ping();
        const ok = pong === 'PONG';
        res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            status: ok ? 'ok' : 'degraded',
            service: 'outbound-dialer',
            redis: ok ? 'up' : 'down',
            timestamp: new Date().toISOString(),
          }),
        );
      } catch (err) {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'degraded',
            service: 'outbound-dialer',
            redis: 'down',
            error: err instanceof Error ? err.message : 'redis ping failed',
          }),
        );
      }
      return;
    }

    if (req.url === '/metrics' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': metrics.registry.contentType });
      res.end(await metrics.registry.metrics());
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(port);
  return server;
}
