import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Scenario } from './scenario.mjs';

const port = Number(process.env.PORT ?? 4173);
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/ui.mjs', ['ui.mjs', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
]);
let scenario = new Scenario();

function send(res, status, type, body) {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  });
  res.end(body);
}

function json(res, status, body) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(body));
}

const web = createServer(async (req, res) => {
  try {
    const host = req.headers.host;
    if (![ `127.0.0.1:${port}`, `localhost:${port}` ].includes(host)) {
      json(res, 403, { error: 'Use the local demo address.' });
      return;
    }
    if (req.method === 'GET') {
      if (req.url === '/api/state') return json(res, 200, scenario.state());
      const file = staticFiles.get(req.url);
      if (file) return send(res, 200, file[1], await readFile(new URL(file[0], import.meta.url)));
    }
    if (req.method === 'POST' && req.url.startsWith('/api/')) {
      if (req.headers.origin !== `http://${host}` || req.headers['x-ledgerhold-demo'] !== '1') {
        return json(res, 403, { error: 'Open the local demo to make changes.' });
      }
      const action = req.url.slice('/api/'.length);
      if (action === 'reset') {
        if (scenario.state().busy) return json(res, 409, { error: 'A transaction is in progress.' });
        scenario = new Scenario();
        return json(res, 200, scenario.state());
      }
      try {
        return json(res, 200, await scenario.advance(action));
      } catch (error) {
        return json(res, 409, { ...scenario.state(), error: error.message });
      }
    }
    return json(res, 404, { error: 'Page not found.' });
  } catch (error) {
    console.error(error);
    return json(res, 500, { error: 'The local demo could not fulfill this request.' });
  }
});

web.listen(port, '127.0.0.1', () => console.log(`LedgerHold · http://127.0.0.1:${port}`));
