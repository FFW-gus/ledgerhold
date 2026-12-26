import test from 'node:test';
import assert from 'node:assert/strict';
import { Scenario } from '../app/scenario.mjs';

test('a live fleet run must start from a new deployment, never an old UI decision', async () => {
  const run = new Scenario();
  assert.equal(run.state().mode, 'fleet');
  assert.equal(run.state().next, 'setup');
  assert.equal(run.state().contract, null);
  await assert.rejects(run.advance('settle'));
  assert.equal(run.state().receipts.length, 0);
  assert.equal(run.state().fault, null);
});

test('direct address protection remains separately runnable', () => {
  const run = new Scenario('direct');
  assert.equal(run.state().mode, 'direct');
  assert.ok(run.state().steps.some((s) => s.id === 'rotate'));
  assert.throws(() => new Scenario('mainnet'));
});

test('shared update, independent control transfer, fee rollback and retry are distinct decisions', () => {
  const steps = new Scenario().state().steps.map((s) => s.id);
  for (const id of ['upgrade', 'submitStale', 'control', 'shortfall', 'settle', 'checkReplay']) {
    assert.ok(steps.includes(id), id);
  }
  assert.ok(steps.indexOf('shortfall') < steps.indexOf('settle'));
});
