import { writeFile } from 'node:fs/promises';
import { Scenario } from '../app/scenario.mjs';

const scenario = new Scenario();
const evidence = process.argv[2];
const observations = {};
let state = scenario.state();
try {
  while (state.next) {
    const action = state.next;
    console.log(`Running ${action} on Stellar Testnet`);
    state = await scenario.advance(action);
    observations[action] = state.snapshot;
    console.log(state.receipts.at(-1));
  }
  const result = { ...state, network: 'testnet', observations };
  console.log(JSON.stringify(result, null, 2));
  if (evidence) await writeFile(evidence, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
} catch (error) {
  console.error(error);
  console.error(JSON.stringify(scenario.state(), null, 2));
  process.exitCode = 1;
}
