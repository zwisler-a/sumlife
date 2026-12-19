// A tiny stand-in for the owner's Pushy server (https://github.com/zwisler-a/pushy) in e2e runs.
// POST /api/admin/notify records the JSON notification (validated like Pushy does) and answers
// { success: true }; topics under /e2e-fail/ answer 500 to test failure handling.
// GET /messages?topic=… lists the recorded notifications (all when no topic is given).
import http from 'node:http';

const PRIORITIES = ['min', 'low', 'default', 'high', 'urgent'];

function invalid(n) {
  if (typeof n.topic !== 'string' || !n.topic || n.topic.length > 255) return 'invalid topic';
  if (n.priority !== undefined && !PRIORITIES.includes(n.priority)) return 'invalid priority';
  if (n.symbol !== undefined && !/^[a-z0-9_]{1,32}$/.test(n.symbol)) return 'invalid symbol';
  if (n.color !== undefined && !/^#[0-9a-fA-F]{6}$/.test(n.color)) return 'invalid color';
  if (n.url !== undefined && !/^https:\/\//.test(n.url)) return 'url must start with https://';
  return '';
}

/** Starts the mock on 127.0.0.1:`port`; resolves with { url, close }. */
export async function startMockPushy(port) {
  const messages = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/messages') {
      const topic = url.searchParams.get('topic');
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(topic ? messages.filter((m) => m.topic === topic) : messages));
      return;
    }
    if (req.method !== 'POST' || url.pathname !== '/api/admin/notify') {
      res.statusCode = 404;
      res.end();
      return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: 'invalid json' }));
        return;
      }
      const error = invalid(body);
      res.setHeader('content-type', 'application/json');
      if (error) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error }));
        return;
      }
      messages.push({ ...body, content_type: req.headers['content-type'] ?? '' });
      if (body.topic.startsWith('/e2e-fail/')) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: 'mock failure' }));
        return;
      }
      res.end(JSON.stringify({ success: true, recipients: 1 }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
