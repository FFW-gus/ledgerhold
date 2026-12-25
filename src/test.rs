use super::*;
use soroban_sdk::testutils::{Address as _, MockAuth, MockAuthInvoke};
use soroban_sdk::IntoVal;

const VENDOR: u32 = 1;
const INVOICE: u32 = 42;
const AMOUNT: i128 = 250;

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
