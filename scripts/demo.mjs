import { Scenario } from '../app/scenario.mjs';

const direct = process.argv.length === 3 && process.argv[2] === '--direct';
if (process.argv.length !== 2 && !direct) {
  console.error('Usage: node scripts/demo.mjs [--direct] > new-proof.json');
  process.exitCode = 1;
} else {
  const scenario = new Scenario(direct ? 'direct' : 'fleet');
  const observations = {};
  const checkpoints = {};
  let state = scenario.state();
  try {
    while (state.next) {
      const action = state.next;
      console.error(`Running ${action} on Stellar Testnet`);
      state = await scenario.advance(action);
      observations[action] = state.snapshot;
      checkpoints[action] = state.receipts.length;
    }
    const result = { ...state, network: 'testnet', observations, checkpoints };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch {
    console.error(
      'The Testnet run stopped before it could produce a complete proof. Check the WASM build and Testnet connectivity.',
    );
    process.exitCode = 1;
  }
}
