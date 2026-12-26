const byId = id => document.getElementById(id);
const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
};

const hints = {
  setup: 'Creates six demo accounts and uses only test XLM. First setup can take a minute.',
  approve: 'Approver signs for version 1, the exact address and 25 XLM.',
  rotate: 'Beneficiary editor changes the address after the payout has been signed and prepared.',
  submitStale: 'Payout operator submits the already signed transaction directly to Soroban.',
  reapprove: 'Approver reviews version 2 and signs for its exact address and 25 XLM.',
  settle: 'Payout operator sends 25 XLM to the replacement destination.',
  checkReplay: 'Simulate another settlement against the paid invoice.',
};

const receipts = {
  upload: 'Upload contract WASM', deployment: 'Deploy vault', register: 'Register original recipient',
  fund: 'Fund invoice', approveV1: 'Approve destination v1', wrongRole: 'Reject rotation by approver',
  rotation: 'Rotate recipient to v2', staleSettlement: 'Reject stale payout · StaleApproval (12)',
  approveV2: 'Approve destination v2', oldVersionAfterReapproval: 'Reject reuse of v1 · StaleApproval (12)',
  settlement: 'Settle 25 XLM', duplicateSettlement: 'Reject duplicate · AlreadyPaid (13)',
};

const explorer = 'https://stellar.expert/explorer/testnet';
let state;
let pending = false;
let message = '';

function renderAddress(id, value) {
  const section = byId(id);
  section.replaceChildren();
  if (!value) return section.append(element('p', id === 'approved' ? 'No approval recorded' : 'No destination set', 'empty-destination'));
  const alias = value.recipient === state.accounts.original ? 'Original account' : 'Replacement account';
  const link = element('a', `${value.recipient.slice(0, 9)}…${value.recipient.slice(-7)}`, 'address');
  link.title = value.recipient;
  link.href = `${explorer}/account/${value.recipient}`;
  link.target = '_blank';
  link.rel = 'noopener';
  section.append(element('span', `v${value.version}`, 'version'), element('p', alias), link);
}

function xlm(stroops) {
  const value = BigInt(stroops);
  const whole = value / 10_000_000n;
  const fraction = String(value % 10_000_000n).padStart(7, '0').replace(/0+$/, '').padEnd(2, '0');
  return `${whole}.${fraction} XLM`;
}

function decision(snapshot) {
  if (!snapshot) return ['Awaiting setup', 'Deploy the vault and escrow 25 test XLM to start.', 'idle', '·'];
  if (snapshot.invoice.status === 'Paid') return ['Paid once', 'Soroban released 25 XLM to the destination approved at v2.', 'paid', '✓'];
  if (!snapshot.invoice.approval) return ['Funds held', 'The invoice is funded. The approver must sign for a destination.', 'idle', '·'];
  if (snapshot.invoice.approval.version !== snapshot.vendor.version) {
    const rejected = state.receipts.some(item => item.name === 'staleSettlement' && item.code === 12);
    return [rejected ? 'Payout rejected by Soroban' : 'Approval is stale',
      'v1 approves the original address. The current record is v2. The vault keeps the funds until v2 is approved.', 'held', '×'];
  }
  return [`Approved at v${snapshot.vendor.version}`, 'The destination version and amount match the signed approval.', 'ready', '✓'];
}

function render() {
  const snapshot = state.snapshot;
  const [title, detail, tone, icon] = decision(snapshot);
  byId('status').textContent = title;
  byId('explanation').textContent = detail;
  byId('decision').dataset.tone = tone;
  byId('decision-icon').textContent = icon;
  renderAddress('approved', snapshot?.invoice.approval);
  renderAddress('current', snapshot?.vendor);
  const startingBalances = state.baseline;
  byId('vault').textContent = snapshot ? xlm(snapshot.balances.vault) : '—';
  for (const role of ['original', 'replacement']) {
    byId(role).textContent = snapshot && startingBalances
      ? xlm(BigInt(snapshot.balances[role]) - BigInt(startingBalances[role])) : '—';
  }
  byId('steps').replaceChildren(...state.steps.map((step, index) => {
    const current = step.id === state.next;
    const row = element('li', '', step.done ? 'done' : current ? 'current' : '');
    if (current) row.setAttribute('aria-current', 'step');
    row.append(element('span', step.done ? '✓' : String(index + 1), 'step-index'), element('span', step.label));
    return row;
  }));
  const next = state.steps.find(step => step.id === state.next);
  byId('advance').disabled = pending || state.busy || !next;
  byId('advance').textContent = pending || state.busy ? 'Waiting for Stellar…' : next?.label ?? (state.fault ? 'Run stopped' : 'Scenario complete');
  byId('action-context').textContent = message || state.fault || (next ? hints[next.id] : 'The duplicate settlement was rejected in simulation.');
  byId('reset').hidden = pending || state.busy || Boolean(next);
  byId('contract').hidden = !state.contract;
  if (state.contract) byId('contract').href = `${explorer}/contract/${state.contract}`;
  byId('empty').hidden = Boolean(state.receipts.length);
  byId('receipts').replaceChildren(...state.receipts.map(item => {
    const row = element('li');
    row.append(element('span', receipts[item.name]));
    if (item.hash) {
      const link = element('a', `Ledger ${item.ledger} ↗`);
      link.href = `${explorer}/tx/${item.hash}`;
      link.target = '_blank';
      link.rel = 'noopener';
      row.append(link);
    } else {
      row.append(element('span', `Simulation · ${item.ledger}`, 'sim'));
    }
    return row;
  }));
}

async function action(name) {
  if (pending) return;
  pending = true;
  message = '';
  render();
  try {
    const reply = await fetch(`/direct/api/${name}`, { method: 'POST', headers: { 'X-LedgerHold-Demo': '1' } });
    const body = await reply.json();
    if (body.steps) state = body;
    if (!reply.ok) message = body.error;
  } catch {
    message = 'Connection interrupted. Reload to see the last recorded step.';
  } finally {
    pending = false;
    render();
  }
}

byId('advance').addEventListener('click', () => action(state.next));
byId('reset').addEventListener('click', () => action('reset'));
try {
  state = await fetch('/direct/api/state').then(reply => reply.json());
  render();
} catch {
  byId('action-context').textContent = 'Could not load the demo. Check that the local server is running.';
}
