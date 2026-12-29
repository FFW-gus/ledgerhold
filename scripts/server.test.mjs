import test, { before, after } from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
const port = '19473';
const base = 'http://127.0.0.1:' + port;
let child;
before(async () => {
  child = spawn(process.execPath, ['app/server.mjs'], {
    env: { ...process.env, PORT: port },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw new Error('test server unavailable');
    }),
  ]);
});
after(() => child.kill());
test('two separate guided runs start with no account material', async () => {
  for (const [prefix, mode] of [
    ['', 'fleet'],
    ['/direct', 'direct'],
  ]) {
    const response = await fetch(base + prefix + '/api/state');
    assert.equal(response.status, 200);
    const state = await response.json();
    assert.equal(state.mode, mode);
    assert.ok(!state.accounts);
    assert.equal(state.next, 'setup');
    const page = await fetch(base + (prefix || '/'));
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  }
});
test('foreign POST, out-of-order settlement and private files are refused', async () => {
  for (const prefix of ['', '/direct']) {
    const endpoint = base + prefix + '/api/settle';
    assert.equal(
      (
        await fetch(endpoint, {
          method: 'POST',
          headers: { Origin: 'https://example.org', 'X-LedgerHold-Demo': '1' },
        })
      ).status,
      403,
    );
    assert.equal(
      (await fetch(endpoint, { method: 'POST', headers: { Origin: base, 'X-LedgerHold-Demo': '1' } })).status,
      409,
    );
  }
  for (const path of ['/app/scenario.mjs', '/.env', '/server.mjs', '/api/keys']) {
    assert.equal((await fetch(base + path)).status, 404);
  }
});

test('the cross-chain replay is read only and the signing journal is private', async () => {
  const page = await fetch(base + '/wild');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /One invoice, two networks/);
  assert.equal((await fetch(base + '/wild.mjs')).status, 200);
  assert.equal((await fetch(base + '/wild', { method: 'POST' })).status, 404);
  assert.equal((await fetch(base + '/.ledgerhold-wild/session.json')).status, 404);
});
