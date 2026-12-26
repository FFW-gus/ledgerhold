use super::*;
use soroban_sdk::testutils::{Address as _, MockAuth, MockAuthInvoke};
use soroban_sdk::IntoVal;
use soroban_sdk::{BytesN, Symbol};
extern crate std;

// Test-only clients for the actual compiled manager and processor WASMs.
#[allow(dead_code)]
#[soroban_sdk::contractclient(name = "TestFleetClient")]
pub trait TestFleet {
    fn spawn(env: Env, salt: BytesN<32>) -> Address;
    fn upgrade(env: Env, expected: u32, next: BytesN<32>) -> u32;
    fn generation(env: Env, processor: Address) -> u32;
}

#[allow(dead_code)]
#[soroban_sdk::contractclient(name = "TestProcessorClient")]
pub trait TestProcessor {
    fn set_fee(env: Env, fee: i128);
    fn sample(env: Env, payer: Address, recipient: Address, amount: i128);
}

fn compiled(name: &str) -> std::vec::Vec<u8> {
    std::fs::read(std::format!("target/wasm32v1-none/release/{name}.wasm"))
        .expect("Build the fleet and both processor contracts before running tests")
}

#[test]
fn shared_upgrade_and_fee_change_require_independent_checks() {
    let s = Setup::new();
    let e = &s.env;
    e.mock_all_auths();
    let old = e
        .deployer()
        .upload_contract_wasm(compiled("processor_v1").as_slice());
    let new = e
        .deployer()
        .upload_contract_wasm(compiled("processor_v2").as_slice());
    let fees = Address::generate(e);
    let manager = e.register(
        compiled("fleet").as_slice(),
        (&s.roles.editor, &s.vault, &s.roles.asset, &fees, &old),
    );
    let fleet = TestFleetClient::new(e, &manager);
    let p = fleet.spawn(&BytesN::from_array(e, &[1; 32]));
    let other = fleet.spawn(&BytesN::from_array(e, &[2; 32]));
    let processor = TestProcessorClient::new(e, &p);
    let c = s.client();
    c.register_vendor(&VENDOR, &s.first);
    e.invoke_contract::<()>(
        &s.vault,
        &Symbol::new(e, "fund_routed"),
        (INVOICE, VENDOR, AMOUNT, &manager, &p).into_val(e),
    );
    let approve = |generation: u32, hash: &BytesN<32>, route: &Address| {
        e.try_invoke_contract::<(), soroban_sdk::Error>(
            &s.vault,
            &Symbol::new(e, "approve_routed"),
            (
                INVOICE, 1u32, &s.first, AMOUNT, &manager, route, generation, hash,
            )
                .into_val(e),
        )
    };
    let settle = |generation: u32| {
        e.try_invoke_contract::<(), soroban_sdk::Error>(
            &s.vault,
            &Symbol::new(e, "settle_routed"),
            (INVOICE, 1u32, generation).into_val(e),
        )
    };
    let denied = |code| Err(Ok(soroban_sdk::Error::from_contract_error(code)));
    assert!(approve(1, &old, &other).is_err());
    assert_eq!(approve(1, &new, &p), denied(16));
    assert_eq!(approve(1, &old, &p), Ok(Ok(())));
    assert!(c.try_settle(&INVOICE, &1).is_err());
    assert!(fleet.try_upgrade(&0, &new).is_err());
    assert_eq!(fleet.upgrade(&1, &new), 2);
    assert_eq!(fleet.generation(&other), 2);
    assert_eq!(settle(1), denied(16));
    assert_eq!(approve(2, &new, &p), Ok(Ok(())));
    assert_eq!(settle(1), denied(12));
    processor.set_fee(&10);
    assert_eq!(settle(2), denied(17));
    assert_eq!(s.balance(&s.vault), 250);
    assert_eq!(s.balance(&s.first), 0);
    assert_eq!(s.balance(&p), 0);
    assert_eq!(s.balance(&fees), 0);
    assert_eq!(c.invoice(&INVOICE).status, Status::Open);
    token::StellarAssetClient::new(e, &s.roles.asset).mint(&s.roles.treasury, &250);
    processor.sample(&s.roles.treasury, &s.second, &250);
    assert_eq!(s.balance(&s.second), 240);
    assert_eq!(s.balance(&fees), 10);
    processor.set_fee(&0);
    assert_eq!(settle(2), Ok(Ok(())));
    assert_eq!(s.balance(&s.first), 250);
    assert_eq!(s.balance(&s.vault), 0);
    assert_eq!(settle(2), denied(13));
    assert_eq!(c.invoice(&INVOICE).status, Status::Paid);
}

#[test]
fn the_same_code_returning_cannot_revive_a_stale_route() {
    let s = Setup::new();
    let e = &s.env;
    e.mock_all_auths();
    let old = e
        .deployer()
        .upload_contract_wasm(compiled("processor_v1").as_slice());
    let new = e
        .deployer()
        .upload_contract_wasm(compiled("processor_v2").as_slice());
    let manager = e.register(
        compiled("fleet").as_slice(),
        (&s.roles.editor, &s.vault, &s.roles.asset, &s.second, &old),
    );
    let fleet = TestFleetClient::new(e, &manager);
    let p = fleet.spawn(&BytesN::from_array(e, &[3; 32]));
    s.client().register_vendor(&VENDOR, &s.first);
    e.invoke_contract::<()>(
        &s.vault,
        &Symbol::new(e, "fund_routed"),
        (INVOICE, VENDOR, AMOUNT, &manager, &p).into_val(e),
    );
    e.invoke_contract::<()>(
        &s.vault,
        &Symbol::new(e, "approve_routed"),
        (INVOICE, 1u32, &s.first, AMOUNT, &manager, &p, 1u32, &old).into_val(e),
    );
    fleet.upgrade(&1, &new);
    fleet.upgrade(&2, &old);
    let result = e.try_invoke_contract::<(), soroban_sdk::Error>(
        &s.vault,
        &Symbol::new(e, "settle_routed"),
        (INVOICE, 1u32, 1u32).into_val(e),
    );
    assert_eq!(result, Err(Ok(soroban_sdk::Error::from_contract_error(16))));
    assert_eq!(s.balance(&s.vault), AMOUNT);
}

const VENDOR: u32 = 1;
const INVOICE: u32 = 42;
const AMOUNT: i128 = 250;

#[test]
fn a_routed_invoice_cannot_take_the_direct_payment_path() {
    let s = Setup::new();
    s.env.mock_all_auths();
    s.client().register_vendor(&VENDOR, &s.first);
    let manager = Address::generate(&s.env);
    let processor = Address::generate(&s.env);
    let funded = s.env.try_invoke_contract::<(), soroban_sdk::Error>(
        &s.vault,
        &soroban_sdk::Symbol::new(&s.env, "fund_routed"),
        (INVOICE, VENDOR, AMOUNT, manager, processor).into_val(&s.env),
    );
    assert_eq!(
        funded,
        Ok(Ok(())),
        "Treasury must be able to reserve a routed invoice"
    );
    let client = s.client();
    assert!(client.try_approve(&INVOICE, &1, &s.first, &AMOUNT).is_err());
    assert!(client.try_settle(&INVOICE, &1).is_err());
    assert_eq!(s.balance(&s.vault), AMOUNT);
    client.cancel(&INVOICE);
    assert_eq!(s.balance(&s.roles.treasury), AMOUNT);
}

#[test]
fn vendor_rotation_invalidates_a_routed_release_even_when_code_is_unchanged() {
    let s = Setup::new();
    let e = &s.env;
    e.mock_all_auths();
    let hash = e
        .deployer()
        .upload_contract_wasm(compiled("processor_v1").as_slice());
    let fees = Address::generate(e);
    let manager = e.register(
        compiled("fleet").as_slice(),
        (&s.roles.editor, &s.vault, &s.roles.asset, &fees, &hash),
    );
    let fleet = TestFleetClient::new(e, &manager);
    let route = fleet.spawn(&BytesN::from_array(e, &[7; 32]));
    let c = s.client();
    c.register_vendor(&VENDOR, &s.first);
    c.fund_routed(&INVOICE, &VENDOR, &AMOUNT, &manager, &route);
    c.approve_routed(&INVOICE, &1, &s.first, &AMOUNT, &manager, &route, &1, &hash);
    c.rotate_vendor(&VENDOR, &1, &s.second);
    assert_eq!(
        c.try_settle_routed(&INVOICE, &1, &1),
        Err(Ok(Error::StaleApproval))
    );
    assert_eq!(
        c.try_approve_routed(&INVOICE, &2, &s.first, &AMOUNT, &manager, &route, &1, &hash),
        Err(Ok(Error::IntentMismatch))
    );
    assert_eq!(
        c.try_approve_routed(&INVOICE, &2, &s.second, &249, &manager, &route, &1, &hash),
        Err(Ok(Error::IntentMismatch))
    );
    c.approve_routed(
        &INVOICE, &2, &s.second, &AMOUNT, &manager, &route, &1, &hash,
    );
    assert_eq!(
        c.try_settle_routed(&INVOICE, &1, &1),
        Err(Ok(Error::StaleApproval))
    );
    c.settle_routed(&INVOICE, &2, &1);
    assert_eq!(s.balance(&s.second), 250);
    assert_eq!(s.balance(&s.first), 0);
    assert_eq!(s.balance(&fees), 0);
    assert_eq!(s.balance(&s.vault), 0);
}

struct Setup {
    env: Env,
    vault: Address,
    roles: Roles,
    first: Address,
    second: Address,
}

impl Setup {
    fn new() -> Self {
        let env = Env::default();
        let treasury = Address::generate(&env);
        let asset = env
            .register_stellar_asset_contract_v2(treasury.clone())
            .address();
        let roles = Roles {
            asset,
            treasury,
            editor: Address::generate(&env),
            approver: Address::generate(&env),
            operator: Address::generate(&env),
        };
        let vault = env.register(LedgerHold, (roles.clone(),));
        let setup = Self {
            first: Address::generate(&env),
            second: Address::generate(&env),
            env,
            vault,
            roles,
        };
        token::StellarAssetClient::new(&setup.env, &setup.roles.asset)
            .mock_all_auths()
            .mint(&setup.roles.treasury, &AMOUNT);
        setup
    }

    fn client(&self) -> LedgerHoldClient<'_> {
        LedgerHoldClient::new(&self.env, &self.vault)
    }

    fn balance(&self, address: &Address) -> i128 {
        token::TokenClient::new(&self.env, &self.roles.asset).balance(address)
    }

    fn fund(&self) {
        let client = self.client();
        client
            .mock_all_auths()
            .register_vendor(&VENDOR, &self.first);
        client
            .mock_all_auths()
            .fund_invoice(&INVOICE, &VENDOR, &AMOUNT);
        assert_eq!(self.env.auths()[0].0, self.roles.treasury);
        assert_eq!(self.balance(&self.vault), AMOUNT);
    }
}

#[test]
fn direct_settlement_blocks_stale_intent_then_pays_exactly_once() {
    let setup = Setup::new();
    let client = setup.client();
    setup.fund();
    assert_eq!(
        client.mock_all_auths().try_settle(&INVOICE, &1),
        Err(Ok(Error::NoApproval))
    );

    client
        .mock_all_auths()
        .approve(&INVOICE, &1, &setup.first, &AMOUNT);
    assert_eq!(setup.env.auths()[0].0, setup.roles.approver);
    assert_eq!(
        client
            .mock_all_auths()
            .rotate_vendor(&VENDOR, &1, &setup.second),
        2
    );
    assert_eq!(setup.env.auths()[0].0, setup.roles.editor);

    assert_eq!(
        client.mock_all_auths().try_settle(&INVOICE, &1),
        Err(Ok(Error::StaleApproval))
    );
    assert_eq!(
        client.mock_all_auths().try_settle(&INVOICE, &2),
        Err(Ok(Error::StaleApproval))
    );
    assert_eq!(client.invoice(&INVOICE).status, Status::Open);
    assert_eq!(setup.balance(&setup.vault), AMOUNT);
    assert_eq!(setup.balance(&setup.first), 0);
    assert_eq!(setup.balance(&setup.second), 0);

    assert_eq!(
        client
            .mock_all_auths()
            .try_approve(&INVOICE, &1, &setup.first, &AMOUNT),
        Err(Ok(Error::IntentMismatch))
    );
    assert_eq!(
        client
            .mock_all_auths()
            .try_approve(&INVOICE, &2, &setup.second, &(AMOUNT + 1)),
        Err(Ok(Error::IntentMismatch))
    );
    client
        .mock_all_auths()
        .approve(&INVOICE, &2, &setup.second, &AMOUNT);
    assert_eq!(
        client.mock_all_auths().try_settle(&INVOICE, &1),
        Err(Ok(Error::StaleApproval))
    );
    client.mock_all_auths().settle(&INVOICE, &2);
    assert_eq!(setup.env.auths()[0].0, setup.roles.operator);
    assert_eq!(client.invoice(&INVOICE).status, Status::Paid);
    assert_eq!(setup.balance(&setup.vault), 0);
    assert_eq!(setup.balance(&setup.first), 0);
    assert_eq!(setup.balance(&setup.second), AMOUNT);
    assert_eq!(
        client.mock_all_auths().try_settle(&INVOICE, &2),
        Err(Ok(Error::AlreadyPaid))
    );
    assert_eq!(
        client
            .mock_all_auths()
            .try_fund_invoice(&INVOICE, &VENDOR, &AMOUNT),
        Err(Ok(Error::AlreadyExists))
    );
}

#[test]
fn returning_to_the_previous_address_does_not_restore_approval() {
    let setup = Setup::new();
    let client = setup.client();
    setup.fund();
    client
        .mock_all_auths()
        .approve(&INVOICE, &1, &setup.first, &AMOUNT);
    client
        .mock_all_auths()
        .rotate_vendor(&VENDOR, &1, &setup.second);
    assert_eq!(
        client
            .mock_all_auths()
            .try_rotate_vendor(&VENDOR, &1, &setup.first),
        Err(Ok(Error::VersionChanged))
    );
    assert_eq!(
        client
            .mock_all_auths()
            .rotate_vendor(&VENDOR, &2, &setup.first),
        3
    );
    assert_eq!(
        client.mock_all_auths().try_settle(&INVOICE, &3),
        Err(Ok(Error::StaleApproval))
    );
    assert_eq!(setup.balance(&setup.vault), AMOUNT);
}

#[test]
fn a_different_role_cannot_use_another_roles_authorization() {
    let setup = Setup::new();
    let client = setup.client();
    setup.fund();
    let cases = [
        (
            "rotate_vendor",
            (VENDOR, 1_u32, &setup.second).into_val(&setup.env),
            &setup.roles.approver,
        ),
        (
            "approve",
            (INVOICE, 1_u32, &setup.first, AMOUNT).into_val(&setup.env),
            &setup.roles.editor,
        ),
        (
            "settle",
            (INVOICE, 1_u32).into_val(&setup.env),
            &setup.roles.approver,
        ),
        (
            "cancel",
            (INVOICE,).into_val(&setup.env),
            &setup.roles.operator,
        ),
    ];
    for (fn_name, args, wrong_role) in cases {
        let invocation = MockAuthInvoke {
            contract: &setup.vault,
            fn_name,
            args,
            sub_invokes: &[],
        };
        setup.env.mock_auths(&[MockAuth {
            address: wrong_role,
            invoke: &invocation,
        }]);
        assert!(setup
            .env
            .try_invoke_contract::<(), soroban_sdk::Error>(
                &setup.vault,
                &soroban_sdk::Symbol::new(&setup.env, fn_name),
                invocation.args.clone(),
            )
            .is_err());
    }
    assert_eq!(client.vendor(&VENDOR).version, 1);
    assert_eq!(client.invoice(&INVOICE).approval, ApprovalState::Pending);
    assert_eq!(setup.balance(&setup.vault), AMOUNT);
}

#[test]
fn an_unchanged_approved_destination_can_be_paid() {
    let setup = Setup::new();
    let client = setup.client();
    setup.fund();
    client
        .mock_all_auths()
        .approve(&INVOICE, &1, &setup.first, &AMOUNT);
    client.mock_all_auths().settle(&INVOICE, &1);
    assert_eq!(setup.balance(&setup.first), AMOUNT);
    assert_eq!(setup.balance(&setup.second), 0);
}

#[test]
fn final_states_and_failed_funding_preserve_invoice_accounting() {
    let setup = Setup::new();
    let client = setup.client();
    setup.fund();
    assert!(client
        .mock_all_auths()
        .try_fund_invoice(&43, &VENDOR, &AMOUNT)
        .is_err());
    assert_eq!(client.try_invoice(&43), Err(Ok(Error::MissingInvoice)));
    client.mock_all_auths().cancel(&INVOICE);
    assert_eq!(setup.balance(&setup.vault), 0);
    assert_eq!(setup.balance(&setup.roles.treasury), AMOUNT);
    assert_eq!(
        client
            .mock_all_auths()
            .try_approve(&INVOICE, &1, &setup.first, &AMOUNT),
        Err(Ok(Error::Cancelled))
    );
    assert_eq!(
        client.mock_all_auths().try_settle(&INVOICE, &1),
        Err(Ok(Error::Cancelled))
    );
    assert_eq!(
        client.mock_all_auths().try_cancel(&INVOICE),
        Err(Ok(Error::Cancelled))
    );
    assert_eq!(
        client
            .mock_all_auths()
            .try_fund_invoice(&INVOICE, &VENDOR, &AMOUNT),
        Err(Ok(Error::AlreadyExists))
    );
}
