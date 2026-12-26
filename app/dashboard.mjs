const $ = (id) => document.getElementById(id);
function el(tag, text, cls = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}
const explorer = 'https://stellar.expert/explorer/testnet/';
const link = (text, path) => {
  const node = el('a', text);
  node.href = explorer + path;
  node.target = '_blank';
  node.rel = 'noopener';
  return node;
};
const descriptions = [
  [
    'ready',
    'Ready to start',
    'Same address. Different code.',
    'See how one software update can change two payouts. The vault checks the approved code and the amount that actually arrives.',
  ],
  [
    'idle',
    'Funds reserved',
    'Three invoices, one vault.',
    'Each supplier is owed 25 XLM. Northline and Atelier share a payment processor release. Coastline is paid directly.',
  ],
  [
    'ready',
    'Approved',
    'All three orders are valid.',
    'Finance approved each destination and amount. The two routed invoices also bind the processor address, its release number and its active code.',
  ],
  [
    'hold',
    'Review required',
    'Two approvals just went stale.',
    'One upgrade changed the code at both processor addresses after the operator signed. Compare the approved and active code below.',
  ],
  [
    'hold',
    'CodeChanged · 16',
    'Two signed payments blocked.',
    'Both orders failed on Stellar. The processors now run v2. Both approvals still specify v1. All 75 XLM remain in the vault.',
  ],
  [
    'idle',
    'Independent payout',
    'Coastline received 25 XLM.',
    'The direct payment was unaffected by the upgrade. The other 50 XLM remain reserved for Northline and Atelier.',
  ],
  [
    'ready',
    'Fresh approval',
    'Only Northline is cleared for v2.',
    'Finance approved the new code for LH-1042. Its supplier must still receive exactly 25 XLM. Atelier remains on hold.',
  ],
  [
    'hold',
    'Fee enabled',
    'The comparison paid just 24 XLM.',
    'After Northline’s payout was signed, the provider enabled a 1 XLM fee. A separate payment through the same code paid 24 XLM to a test account and 1 XLM to the collector.',
  ],
  [
    'hold',
    'NetMismatch · 17',
    'The entire payout rolled back.',
    'The processor returned successfully, but the supplier would have received only 24 XLM. The vault cancelled both transfers. No extra fee was collected.',
  ],
  [
    'ready',
    'Paid in full',
    'Northline received exactly 25 XLM.',
    'The provider removed the fee. The same approved version now delivers 25 XLM in full. Only Atelier’s 25 XLM remain reserved.',
  ],
  [
    'ready',
    'AlreadyPaid · 13',
    'Paid once. Duplicate rejected.',
    'A second signed transaction for LH-1042 failed on Stellar. Northline kept 25 XLM. The other processor still needs a fresh approval.',
  ],
];
const hints = [
  'Creates ten disposable accounts and reserves 75 test XLM. Setup takes about a minute.',
  'Approve two routed invoices and one direct payment.',
  'Sign two orders, then change their shared code in one transaction.',
  'Send both signed orders before they expire in ten minutes.',
  'Check that an unrelated payment can still settle.',
  'Bind Northline’s approval to the new processor code.',
  'Sign for 25 XLM, then switch on a 1 XLM fee. A separate account funds the comparison.',
  'Send the signed order within ten minutes. Compare the balances before and after.',
  'Set the provider fee to zero and retry the same invoice.',
  'Send a distinct signed order for the paid invoice within ten minutes.',
  'The ledger links below show each decision. Atelier stays on hold.',
];
const names = {
  witnessV1: 'Timestamp both signed v1 orders',
  witnessV2: 'Timestamp signed v2 order',
  fundAccounts: 'Create demo accounts',
  upload: 'Upload four contracts',
  upload_ledgerhold: 'Upload vault',
  upload_fleet: 'Upload fleet manager',
  upload_processor_v1: 'Upload processor v1',
  upload_processor_v2: 'Upload processor v2',
  deployVault: 'Deploy payment vault',
  deployFleet: 'Deploy fleet manager',
  spawn1: 'Create processor A',
  spawn2: 'Create processor B',
  register0: 'Register Northline',
  register1: 'Register Atelier',
  register2: 'Register Coastline',
  fund0: 'Reserve LH-1042',
  fund1: 'Reserve LH-1043',
  fund2: 'Reserve LH-1044',
  approve0: 'Approve processor A · v1',
  approve1: 'Approve processor B · v1',
  approveDirect: 'Approve Coastline',
  wrongAdmin: 'Unauthorized upgrade',
  wrongOperator: 'Unauthorized payment',
  wrongApprover: 'Unauthorized approval',
  wrongFeeAdmin: 'Unauthorized fee change',
  directBypass: 'Direct settlement of routed invoice',
  upgrade: 'Upgrade both processors to v2',
  staleCodeA: 'Northline · CodeChanged',
  staleCodeB: 'Atelier · CodeChanged',
  payIndependent: 'Send Coastline 25 XLM',
  reapprove: 'Approve Northline · v2',
  oldOrder: 'Reuse the original instruction',
  enableFee: 'Enable provider fee',
  sample: 'Comparison · 24 XLM + 1 XLM fee',
  shortfall: 'Northline · NetMismatch',
  removeFee: 'Remove provider fee',
  settlement: 'Send Northline 25 XLM',
  duplicate: 'Northline · AlreadyPaid',
  otherStillHeld: 'Atelier · CodeChanged',
};
const xlm = (x) => (Number(x) / 1e7).toFixed(2);
const short = (value) => value.slice(0, 7) + '…' + value.slice(-5);
let state,
  evidence,
  position = 0,
  pending = false,
  reloadTimer,
  message = '',
  revision = 0;

function render() {
  const preview = Boolean(evidence);
  const n = preview ? position : state.steps.filter((s) => s.done).length;
  const snapshot = state.snapshot;
  const [tone, badge, title, reason] = descriptions[n];
  const waiting = pending || state.busy;
  const credit = (name) => BigInt(snapshot.balances[name]) - BigInt(state.baseline[name]);
  $('decision').dataset.tone = tone;
  $('verdict').textContent = badge;
  $('headline').textContent = title;
  $('reason').textContent = reason;
  $('received').textContent = snapshot ? xlm(credit('supplier')) + ' XLM' : '—';
  $('version').textContent = snapshot
    ? 'v' + snapshot.generations[0] + ' · ' + snapshot.hashes[0].slice(0, 7)
    : 'Awaiting setup';
  $('reserved').textContent = snapshot
    ? xlm(snapshot.balances.vault) + ' XLM reserved'
    : '3 invoices · 25 XLM each';
  $('invoices').replaceChildren(
    ...['Northline', 'Atelier', 'Coastline'].map((name, i) => {
      const inv = snapshot?.invoices[i];
      const row = el('div', '', 'bill');
      const label = el('div', name);
      label.append(el('span', 'LH-' + (1042 + i), 'key'));
      const path = el('div', i === 2 ? 'Direct' : 'Processor ' + (i === 0 ? 'A' : 'B'), 'path');
      if (i < 2 && inv)
        path.append(
          el(
            'span',
            (inv.generation ? 'v' + inv.generation + ' approved' : 'Pending') +
              ' / v' +
              snapshot.generations[i] +
              ' live',
            'key',
          ),
        );
      const paid = inv?.status === 'Paid';
      const stale = inv?.generation && inv.generation !== snapshot.generations[i];
      const blocked = stale || (i === 0 && n === 8);
      const status = paid
        ? 'Paid'
        : blocked
          ? 'On hold'
          : !inv
            ? 'Planned'
            : inv.kind === 'Pending'
              ? 'Funded'
              : 'Approved';
      row.append(
        label,
        path,
        el('b', '25.00 XLM'),
        el('span', status, 'pill ' + (paid ? 'good' : blocked ? 'held' : '')),
      );
      return row;
    }),
  );
  $('programs').hidden = !snapshot;
  if (snapshot) {
    $('hashes').replaceChildren(
      ...state.processors.flatMap((id, i) => [
        link('Processor ' + (i === 0 ? 'A' : 'B') + ' · ' + id + ' ↗', 'contract/' + id),
        el('p', 'Approved · ' + (snapshot.invoices[i].approvedHash ?? 'Pending')),
        el('p', 'Active · ' + snapshot.hashes[i]),
      ]),
      link('Fleet manager · ' + short(state.manager) + ' ↗', 'contract/' + state.manager),
    );
  }
  $('sample').textContent = n >= 7 ? xlm(credit('control')) + ' / ' + xlm(credit('fees')) : '—';
  $('protected').textContent = n >= 8 ? xlm(credit('supplier')) + ' / 0.00' : '—';
  $('sampleTrack').classList.toggle('split', n >= 7);
  $('safeTrack').classList.toggle('paid', n >= 9);
  $('note').textContent =
    n >= 7
      ? 'The 1 XLM provider fee came from a separate comparison account. The vault paid no provider fee.'
      : 'The comparison uses a different account and the same processor. Its funds are outside the invoice queue.';
  $('playback').hidden = !preview;
  $('live').setAttribute('aria-pressed', String(!preview));
  $('replay').setAttribute('aria-pressed', String(preview));
  $('live').disabled = $('replay').disabled = waiting;
  $('runTitle').textContent = preview ? 'Evidence replay' : 'Guided run';
  $('counter').textContent = n + ' / ' + state.steps.length;
  $('meter').value = n;
  $('steps').replaceChildren(
    ...state.steps.map(({ label }, i) => {
      const row = el('li', '', 'step ' + (i < n ? 'done' : i === n ? 'current' : ''));
      row.append(el('span', i < n ? '✓' : i + 1), document.createTextNode(label));
      if (i === n) row.setAttribute('aria-current', 'step');
      return row;
    }),
  );
  $('advance').disabled = waiting;
  $('advance').hidden = Boolean(state.fault) || n === state.steps.length;
  $('advance').textContent = waiting
    ? (names[state.progress] || 'Waiting for Stellar') + '…'
    : (preview ? 'Next · ' : '') + (state.steps[n]?.label || 'Complete') + ' →';
  $('hint').textContent =
    message ||
    state.fault ||
    (preview ? 'Recorded results from a completed Testnet run. No new orders are signed.' : hints[n]);
  $('previous').hidden = !preview || n === 0;
  $('reset').hidden = waiting || (!state.fault && n < state.steps.length);
  $('reset').textContent = preview ? 'Replay again' : 'Start a new run';
  $('contract').hidden = !state.contract;
  if (state.contract) $('contract').href = explorer + 'contract/' + state.contract;
  const history = state.receipts.slice().reverse();
  const last = history.find((r) => r.hash);
  $('tx').hidden = !last;
  if (last) {
    $('tx').href = explorer + 'tx/' + last.hash;
    $('tx').textContent = 'Ledger ' + last.ledger + ' ↗';
  }
  $('count').textContent = history.length || '';
  $('empty').hidden = history.length > 0;
  $('receipts').replaceChildren(
    ...history.map((r) => {
      const row = el('li');
      row.append(
        el('span', names[r.name] ?? r.name),
        el(
          'span',
          (r.status === 'SUCCESS' ? 'Success' : 'Rejected') + (r.code ? ' · ' + r.code : ''),
          r.status === 'SUCCESS' ? 'good' : 'held',
        ),
        r.hash ? link('Ledger ' + r.ledger + ' ↗', 'tx/' + r.hash) : el('span', 'RPC simulation', 'mono'),
      );
      return row;
    }),
  );
}

function playback(index) {
  position = index;
  const action = evidence.steps[index - 1]?.id;
  state = {
    ...evidence,
    snapshot: evidence.observations[action],
    contract: index ? evidence.contract : null,
    receipts: evidence.receipts.slice(0, evidence.checkpoints[action] ?? 0),
  };
  render();
}
async function refresh() {
  const started = revision;
  const live = await fetch('/api/state').then((r) => r.json());
  if (evidence || revision !== started) return;
  state = live;
  render();
  clearTimeout(reloadTimer);
  if (live.busy || pending) reloadTimer = setTimeout(() => refresh().catch(interrupted), 2000);
}
function interrupted() {
  message = 'Connection interrupted. Reload to see the last recorded step.';
  $('hint').textContent = message;
}
async function post(action) {
  if (pending || state.busy || evidence) return;
  pending = true;
  message = '';
  render();
  reloadTimer = setTimeout(() => refresh().catch(interrupted), 1800);
  try {
    const response = await fetch('/api/' + action, { method: 'POST', headers: { 'X-LedgerHold-Demo': '1' } });
    const result = await response.json();
    if (result.steps) state = result;
    if (!response.ok) message = result.error;
  } catch {
    interrupted();
  } finally {
    revision++;
    clearTimeout(reloadTimer);
    pending = false;
    render();
  }
}
$('advance').onclick = () => (evidence ? playback(position + 1) : post(state.next));
$('reset').onclick = () => (evidence ? playback(0) : post('reset'));
$('previous').onclick = () => playback(position - 1);
$('live').onclick = () => {
  evidence = null;
  message = '';
  refresh().catch(interrupted);
};
$('replay').onclick = async () => {
  try {
    const reply = await fetch('/evidence.json');
    if (!reply.ok) throw new Error();
    evidence = await reply.json();
    message = '';
    playback(1);
  } catch {
    evidence = null;
    $('hint').textContent = 'The bundled evidence could not be loaded.';
  }
};
refresh().catch(interrupted);
