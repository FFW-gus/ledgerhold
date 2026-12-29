const byId = (id) => document.getElementById(id);
const stellar = 'https://stellar.expert/explorer/testnet/';
const eth = 'https://eth-sepolia.blockscout.com/tx/';
const zeroBalances = ['0', '0', '0'];
const phases = [
  [
    'approveOld',
    'Invoice approved for the old address',
    'The approver authorizes the original recipient for 2.5 USDC before the burn.',
    'Approved v1',
    'ready',
    'empty',
  ],
  [
    'burn',
    '2.5 USDC sent from Sepolia',
    'The source transaction burns test USDC through Circle CCTP. The mint recipient and relay caller are the Stellar vault.',
    'In transit',
    'ready',
    'empty',
  ],
  [
    'rotated',
    'The supplier changes address',
    'While the transfer is in flight, the editor records the replacement address on Stellar. The old approval is stale.',
    'Recipient v2',
    'hold',
    'empty',
  ],
  [
    'received',
    'USDC arrives in the vault',
    'The vault accepts the finalized Circle message and checks the exact amount received. The supplier has not been paid.',
    'Funds received',
    'ready',
    'held',
  ],
  [
    'stale',
    'The old payment is refused',
    'The transaction reaches Stellar and fails with StaleApproval (4). The full 2.5 USDC stays in the vault.',
    'Payment refused',
    'hold',
    'held',
  ],
  [
    'approveNew',
    'The replacement address is approved',
    'A new approval uses the same invoice and the USDC already in the vault.',
    'Approved v2',
    'ready',
    'held',
  ],
  [
    'paid',
    'The supplier receives exactly 2.5 USDC',
    'The vault releases the exact approved amount to the new address. The original address receives zero.',
    'Paid',
    'ready',
    'paid',
  ],
  [
    'duplicate',
    'A second payout fails',
    'The vault rejects the second settlement with Paid (5). The new address still has exactly 2.5 USDC.',
    'Duplicate refused',
    'hold',
    'paid',
  ],
];

function show(proof) {
  if (!/^C[A-Z2-7]{55}$/.test(proof.contract)) throw new Error('Invalid contract');
  const links = phases.map(([id]) => {
    const hash = id === 'burn' ? proof.source.burn : proof.receipts[id].hash;
    if (id === 'burn' && /^0x[0-9a-f]{64}$/.test(hash)) return eth + hash;
    if (/^[0-9a-f]{64}$/.test(hash)) return stellar + 'tx/' + hash;
    throw new Error('Invalid transaction');
  });
  const buttons = phases.map(([, title], index) => {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.textContent = title;
    button.onclick = () => render(index);
    row.append(button);
    byId('timeline').append(row);
    return button;
  });
  const prettyBalance = (value) => {
    const atoms = BigInt(value);
    const whole = atoms / 10_000_000n;
    const fraction = String(atoms % 10_000_000n)
      .padStart(7, '0')
      .replace(/0+$/, '');
    return `${whole}${fraction ? '.' + fraction : ''} USDC`;
  };
  function render(index) {
    const [, title, description, status, tone, balanceSet] = phases[index];
    const balances = { empty: zeroBalances, held: proof.heldBalances, paid: proof.finalBalances }[balanceSet];
    byId('stage').dataset.tone = tone;
    byId('stage-name').textContent = title;
    byId('stage-status').textContent = status;
    byId('stage-description').textContent = description;
    byId('stage-link').href = links[index];
    byId('step-position').textContent = `${index + 1} / ${phases.length}`;
    ['vault-balance', 'old-balance', 'new-balance'].forEach((id, i) => {
      byId(id).textContent = prettyBalance(balances[i]);
    });
    buttons.forEach((button, i) =>
      i === index ? button.setAttribute('aria-current', 'step') : button.removeAttribute('aria-current'),
    );
    byId('prev').disabled = index === 0;
    byId('next').disabled = index === phases.length - 1;
    byId('prev').onclick = () => render(index - 1);
    byId('next').onclick = () => render(index + 1);
  }
  byId('vault-link').href = stellar + 'contract/' + proof.contract;
  byId('vault-link').textContent = proof.contract;
  render(0);
  byId('replay-status').textContent = 'Recorded Testnet transactions. Balances show the end of each step.';
  byId('replay-view').hidden = false;
}

try {
  const response = await fetch('/wild-evidence.json');
  if (!response.ok) throw new Error('Missing evidence');
  show(await response.json());
} catch {
  byId('replay-status').textContent =
    'Recorded proof is unavailable. See the run instructions in the repository.';
}
