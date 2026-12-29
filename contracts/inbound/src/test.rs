use super::*;
use soroban_sdk::{contract, contractimpl, testutils::Address as _, token, Bytes, BytesN, Env};

const STROOPS: i128 = 25_000_000;

#[contract]
struct TestTransmitter;

#[contractimpl]
impl TestTransmitter {
    pub fn __constructor(env: Env, asset: Address) {
        env.storage().instance().set(&0u32, &asset);
    }

    pub fn receive_message(env: Env, caller: Address, _message: Bytes, attestation: Bytes) -> bool {
        if attestation != Bytes::from_slice(&env, &[42]) {
            return false;
        }
        let asset: Address = env.storage().instance().get(&0u32).unwrap();
        token::StellarAssetClient::new(&env, &asset).mint(&caller, &STROOPS);
        true
    }
}

struct Demo {
    env: Env,
    vault: Address,
    config: InvoiceConfig,
    old: Address,
    new: Address,
}

impl Demo {
    fn setup() -> Self {
        let env = Env::default();
        env.mock_all_auths_allowing_non_root_auth();
        let admin = Address::generate(&env);
        let asset = env.register_stellar_asset_contract_v2(admin).address();
        let transmitter = env.register(TestTransmitter, (asset.clone(),));
        let old = Address::generate(&env);
        let new = Address::generate(&env);
        let config = InvoiceConfig {
            asset,
            minter: transmitter.clone(),
            transmitter,
            editor: Address::generate(&env),
            approver: Address::generate(&env),
            operator: Address::generate(&env),
            recipient: old.clone(),
            payer: BytesN::from_array(&env, &[7; 32]),
            burn_token: BytesN::from_array(&env, &[8; 32]),
            messenger: BytesN::from_array(&env, &[9; 32]),
            source_amount: 2_500_000,
        };
        let vault = env.register(InboundVault, (config.clone(),));
        Self {
            env,
            vault,
            config,
            old,
            new,
        }
    }

    fn client(&self) -> InboundVaultClient<'_> {
        InboundVaultClient::new(&self.env, &self.vault)
    }

    fn message(&self) -> [u8; 376] {
        let mut m = [0u8; 376];
        m[3] = 1;
        m[11] = 27;
        m[43] = 1;
        m[44..76].copy_from_slice(&[9; 32]);
        m[76..108].copy_from_slice(&contract_id(&self.config.minter).to_array());
        let payload = contract_id(&self.vault).to_array();
        m[108..140].copy_from_slice(&payload);
        m[140..144].copy_from_slice(&2000u32.to_be_bytes());
        m[144..148].copy_from_slice(&2000u32.to_be_bytes());
        m[151] = 1;
        m[152..184].copy_from_slice(&[8; 32]);
        m[184..216].copy_from_slice(&payload);
        m[240..248].copy_from_slice(&2_500_000u64.to_be_bytes());
        m[248..280].copy_from_slice(&[7; 32]);
        m
    }

    fn attestation(&self) -> Bytes {
        Bytes::from_slice(&self.env, &[42])
    }
}

#[test]
fn arrival_funds_invoice_without_reviving_stale_approval() {
    let d = Demo::setup();
    let c = d.client();
    let token = token::TokenClient::new(&d.env, &d.config.asset);
    c.approve(&1, &d.old, &STROOPS);
    assert_eq!(c.try_settle(&1), Err(Ok(Error::NotFunded)));
    c.rotate(&1, &d.new);
    let message = Bytes::from_slice(&d.env, &d.message());
    c.receive(&message, &d.attestation());
    assert_eq!(c.try_settle(&1), Err(Ok(Error::StaleApproval)));
    assert_eq!(token.balance(&d.old), 0);
    assert_eq!(token.balance(&d.vault), STROOPS);
    assert_eq!(
        c.try_receive(&message, &d.attestation()),
        Err(Ok(Error::AlreadyFunded))
    );
    c.approve(&2, &d.new, &STROOPS);
    assert_eq!(c.try_settle(&1), Err(Ok(Error::StaleApproval)));
    c.settle(&2);
    assert_eq!(token.balance(&d.old), 0);
    assert_eq!(token.balance(&d.new), STROOPS);
    assert_eq!(token.balance(&d.vault), 0);
    assert_eq!(c.try_settle(&2), Err(Ok(Error::Paid)));
}

#[test]
fn rejects_mismatched_message_and_checks_actual_mint() {
    let d = Demo::setup();
    let c = d.client();
    for offset in [7, 11, 44, 108, 143, 152, 184, 247, 248, 311, 343] {
        let mut corrupt = d.message();
        corrupt[offset] ^= 1;
        assert_eq!(
            c.try_receive(&Bytes::from_slice(&d.env, &corrupt), &d.attestation()),
            Err(Ok(Error::WrongMessage))
        );
    }
    let msg = Bytes::from_slice(&d.env, &d.message());
    assert_eq!(
        c.try_receive(&msg, &Bytes::from_slice(&d.env, &[0])),
        Err(Ok(Error::MintRejected))
    );
    assert!(!c.invoice().funded);
}

#[test]
fn approval_binds_amount_address_and_version_and_checks_authority() {
    let d = Demo::setup();
    let c = d.client();
    assert_eq!(
        c.try_approve(&1, &d.old, &(STROOPS - 1)),
        Err(Ok(Error::StaleApproval))
    );
    assert_eq!(
        c.try_approve(&2, &d.old, &STROOPS),
        Err(Ok(Error::StaleApproval))
    );
    assert_eq!(
        c.try_approve(&1, &d.new, &STROOPS),
        Err(Ok(Error::StaleApproval))
    );
    let _ = c
        .mock_auths(&[])
        .try_approve(&1, &d.old, &STROOPS)
        .unwrap_err();
    let _ = c.mock_auths(&[]).try_rotate(&1, &d.new).unwrap_err();
    let _ = c.mock_auths(&[]).try_settle(&1).unwrap_err();
}
