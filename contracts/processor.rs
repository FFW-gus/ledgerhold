use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short, token, Address, Env, Symbol,
};

// Two builds expose identical interfaces. Only v2 enables the fee setting.
#[contracttype]
#[derive(Clone)]
struct Config {
    admin: Address,
    vault: Address,
    asset: Address,
    collector: Address,
    fee: i128,
}

const CONFIG: Symbol = symbol_short!("config");

fn config(env: &Env) -> Config {
    env.storage().instance().get(&CONFIG).unwrap()
}

fn distribute(env: &Env, config: &Config, to: &Address, amount: i128) {
    let source = env.current_contract_address();
    assert!(amount > config.fee && *to != source && *to != config.collector);
    let token = token::TokenClient::new(env, &config.asset);
    token.transfer(&source, to, &(amount - config.fee));
    // Include the collector even at zero so both fee settings have the same footprint.
    if FEES_ENABLED {
        token.transfer(&source, &config.collector, &config.fee);
    }
}

#[contract]
pub struct Processor;

#[contractimpl]
impl Processor {
    pub fn __constructor(
        env: Env,
        admin: Address,
        vault: Address,
        asset: Address,
        collector: Address,
    ) {
        env.storage().instance().set(
            &CONFIG,
            &Config {
                admin,
                vault,
                asset,
                collector,
                fee: 0,
            },
        );
    }
    pub fn set_fee(env: Env, fee: i128) {
        let mut c = config(&env);
        c.admin.require_auth();
        assert!(FEES_ENABLED && fee >= 0);
        c.fee = fee;
        env.storage().instance().set(&CONFIG, &c);
    }
    pub fn pay(env: Env, to: Address, amount: i128) {
        let c = config(&env);
        c.vault.require_auth();
        distribute(&env, &c, &to, amount);
    }
    // Independent comparison. A caller funds this payment from its own balance.
    pub fn sample(env: Env, payer: Address, recipient: Address, amount: i128) {
        let c = config(&env);
        assert!(payer != c.vault && payer != env.current_contract_address());
        payer.require_auth();
        token::TokenClient::new(&env, &c.asset).transfer(
            &payer,
            &env.current_contract_address(),
            &amount,
        );
        distribute(&env, &c, &recipient, amount);
    }
}
