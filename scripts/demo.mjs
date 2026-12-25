import { Scenario } from '../app/scenario.mjs';

if (process.argv.length !== 2) {
  console.error('Usage: node scripts/demo.mjs > new-proof.json');
  process.exitCode = 1;
} else {
  const scenario = new Scenario();
  const observations = {};
  let state = scenario.state();
  try {
    while (state.next) {
      const action = state.next;
      console.error(`Running ${action} on Stellar Testnet`);
      state = await scenario.advance(action);
      observations[action] = state.snapshot;
    }
    const result = { ...state, network: 'testnet', observations };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch {
    console.error('The Testnet run stopped before it could produce a complete proof. Check the WASM build and Testnet connectivity.');
    process.exitCode = 1;
  }
}
