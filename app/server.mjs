import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Scenario } from './scenario.mjs';

const port = Number(process.env.PORT ?? 4173);
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/direct', ['direct.html', 'text/html; charset=utf-8']],
  ['/wild', ['wild.html', 'text/html; charset=utf-8']],
  ['/wild.css', ['wild.css', 'text/css; charset=utf-8']],
  ['/wild.mjs', ['wild.mjs', 'text/javascript; charset=utf-8']],
  ['/wild-evidence.json', ['../docs/wild-proof.json', 'application/json; charset=utf-8']],
  ['/dashboard.mjs', ['dashboard.mjs', 'text/javascript; charset=utf-8']],
  ['/dashboard.css', ['dashboard.css', 'text/css; charset=utf-8']],
  ['/evidence.json', ['../docs/fleet-proof.json', 'application/json; charset=utf-8']],
  ['/ui.mjs', ['ui.mjs', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
]);
const runs = { fleet: new Scenario(), direct: new Scenario('direct') };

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
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(host)) {
      json(res, 403, { error: 'Use the local demo address.' });
      return;
    }
    const mode = req.url.startsWith('/direct/api/') ? 'direct' : 'fleet';
    const prefix = mode === 'direct' ? '/direct/api/' : '/api/';
    const scenario = runs[mode];
    if (req.method === 'GET') {
      if (req.url === prefix + 'state') return json(res, 200, scenario.state());
      const file = staticFiles.get(req.url);
      if (file) return send(res, 200, file[1], await readFile(new URL(file[0], import.meta.url)));
    }
    if (req.method === 'POST' && req.url.startsWith(prefix)) {
      if (req.headers.origin !== `http://${host}` || req.headers['x-ledgerhold-demo'] !== '1') {
        return json(res, 403, { error: 'Open the local demo to make changes.' });
      }
      const action = req.url.slice(prefix.length);
      if (action === 'reset') {
        if (scenario.state().busy) return json(res, 409, { error: 'A transaction is in progress.' });
        runs[mode] = new Scenario(mode);
        return json(res, 200, runs[mode].state());
      }
      try {
        return json(res, 200, await scenario.advance(action));
      } catch {
        return json(res, 409, {
          ...scenario.state(),
          error: scenario.state().fault || 'Refresh the page to resume.',
        });
      }
    }
    return json(res, 404, { error: 'Page not found.' });
  } catch {
    return json(res, 500, { error: 'The local demo could not fulfill this request.' });
  }
});

web.listen(port, '127.0.0.1', () => console.log(`LedgerHold · http://127.0.0.1:${port}`));
