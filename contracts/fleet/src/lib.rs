#![no_std]
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, Address, BytesN, ContractExecutable,
    ContractExecutableRef, Env, String,
};

#[contracttype]
#[derive(Clone)]
struct Settings {
    admin: Address,
    vault: Address,
    asset: Address,
    collector: Address,
    generation: u32,
}

#[contracttype]
enum Key {
    Settings,
    Member(Address),
}

#[contractevent]
pub struct Upgraded {
    pub generation: u32,
    pub hash: BytesN<32>,
}

#[contract]
pub struct Fleet;

fn settings(env: &Env) -> Settings {
    env.storage().instance().get(&Key::Settings).unwrap()
}

fn tag(env: &Env) -> String {
    String::from_str(env, "payouts")
}

#[contractimpl]
impl Fleet {
    pub fn __constructor(
        env: Env,
        admin: Address,
        vault: Address,
        asset: Address,
        collector: Address,
        hash: BytesN<32>,
    ) {
        assert!(vault != collector && admin != vault);
        env.executable_refs().set(&tag(&env), &hash);
        env.storage().instance().set(
            &Key::Settings,
            &Settings {
                admin,
                vault,
                asset,
                collector,
                generation: 1,
            },
        );
    }

    pub fn spawn(env: Env, salt: BytesN<32>) -> Address {
        let s = settings(&env);
        s.admin.require_auth();
        let executable = ContractExecutable::ExternalRef(ContractExecutableRef {
            owner: env.current_contract_address(),
            tag: tag(&env),
        });
        let processor = env
            .deployer()
            .with_current_contract(salt)
            .deploy_contract(executable, (s.admin, s.vault, s.asset, s.collector));
        env.storage()
            .persistent()
            .set(&Key::Member(processor.clone()), &true);
        processor
    }

    pub fn generation(env: Env, processor: Address) -> u32 {
        assert!(env.storage().persistent().has(&Key::Member(processor)));
        settings(&env).generation
    }

    pub fn upgrade(env: Env, expected: u32, next: BytesN<32>) -> u32 {
        let mut s = settings(&env);
        s.admin.require_auth();
        let key = tag(&env);
        assert!(s.generation == expected && env.executable_refs().get(&key).unwrap() != next);
        s.generation = s.generation.checked_add(1).unwrap();
        env.executable_refs().set(&key, &next);
        env.storage().instance().set(&Key::Settings, &s);
        Upgraded {
            generation: s.generation,
            hash: next,
        }
        .publish(&env);
        s.generation
    }
}
