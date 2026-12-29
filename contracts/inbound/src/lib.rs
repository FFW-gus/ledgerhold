#![cfg_attr(target_family = "wasm", no_std)]

use soroban_sdk::{
    address_payload::AddressPayload, contract, contractclient, contracterror, contractimpl,
    contracttype, token::TokenClient, Address, Bytes, BytesN, Env,
};

#[contractclient(name = "CctpClient")]
pub trait Cctp {
    fn receive_message(env: Env, caller: Address, message: Bytes, attestation: Bytes) -> bool;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceConfig {
    pub asset: Address,
    pub transmitter: Address,
    pub minter: Address,
    pub editor: Address,
    pub approver: Address,
    pub operator: Address,
    pub recipient: Address,
    pub payer: BytesN<32>,
    pub burn_token: BytesN<32>,
    pub messenger: BytesN<32>,
    pub source_amount: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Invoice {
    pub recipient: Address,
    pub version: u32,
    pub approved_version: u32,
    pub amount: i128,
    pub funded: bool,
    pub paid: bool,
    pub nonce: Option<BytesN<32>>,
}

#[contracttype]
enum Key {
    Config,
    Invoice,
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    WrongMessage = 1,
    AlreadyFunded = 2,
    NotFunded = 3,
    StaleApproval = 4,
    Paid = 5,
    MintRejected = 6,
    AmountMismatch = 7,
    InvalidInvoice = 8,
}

#[contract]
pub struct InboundVault;

#[contractimpl]
impl InboundVault {
    pub fn __constructor(env: Env, config: InvoiceConfig) -> Result<(), Error> {
        if config.source_amount == 0 || config.recipient == env.current_contract_address() {
            return Err(Error::InvalidInvoice);
        }
        let row = Invoice {
            recipient: config.recipient.clone(),
            version: 1,
            approved_version: 0,
            amount: i128::from(config.source_amount) * 10,
            funded: false,
            paid: false,
            nonce: None,
        };
        env.storage().instance().set(&Key::Config, &config);
        env.storage().instance().set(&Key::Invoice, &row);
        Ok(())
    }

    pub fn invoice(env: Env) -> Invoice {
        env.storage().instance().get(&Key::Invoice).unwrap()
    }

    pub fn config(env: Env) -> InvoiceConfig {
        env.storage().instance().get(&Key::Config).unwrap()
    }

    pub fn approve(env: Env, version: u32, recipient: Address, amount: i128) -> Result<(), Error> {
        Self::config(env.clone()).approver.require_auth();
        let mut row = Self::invoice(env.clone());
        if row.paid {
            return Err(Error::Paid);
        }
        if (row.version, &row.recipient, row.amount) != (version, &recipient, amount) {
            return Err(Error::StaleApproval);
        }
        row.approved_version = version;
        save(&env, &row);
        Ok(())
    }

    pub fn rotate(env: Env, expected_version: u32, recipient: Address) -> Result<(), Error> {
        Self::config(env.clone()).editor.require_auth();
        let mut row = Self::invoice(env.clone());
        if row.paid {
            return Err(Error::Paid);
        }
        if row.version != expected_version {
            return Err(Error::StaleApproval);
        }
        if recipient == row.recipient || recipient == env.current_contract_address() {
            return Err(Error::InvalidInvoice);
        }
        row.version = row.version.checked_add(1).ok_or(Error::InvalidInvoice)?;
        row.recipient = recipient;
        save(&env, &row);
        Ok(())
    }

    // Permissionless relay. The immutable invoice binds the eligible source payer and
    // amount. Circle authenticates the message. Arrival does not authorize payout.
    pub fn receive(env: Env, message: Bytes, attestation: Bytes) -> Result<(), Error> {
        let mut row = Self::invoice(env.clone());
        if row.funded {
            return Err(Error::AlreadyFunded);
        }
        let config = Self::config(env.clone());
        let vault = env.current_contract_address();
        let nonce = validate_message(&message, &config, &vault)?;
        let asset = TokenClient::new(&env, &config.asset);
        let before = asset.balance(&vault);
        if !CctpClient::new(&env, &config.transmitter).receive_message(
            &vault,
            &message,
            &attestation,
        ) {
            return Err(Error::MintRejected);
        }
        if asset.balance(&vault).checked_sub(before) != Some(row.amount) {
            return Err(Error::AmountMismatch);
        }
        row.funded = true;
        row.nonce = Some(nonce);
        save(&env, &row);
        Ok(())
    }

    pub fn settle(env: Env, expected_version: u32) -> Result<(), Error> {
        let config = Self::config(env.clone());
        config.operator.require_auth();
        let mut row = Self::invoice(env.clone());
        if row.paid {
            return Err(Error::Paid);
        }
        if !row.funded {
            return Err(Error::NotFunded);
        }
        if expected_version != row.version || row.approved_version != row.version {
            return Err(Error::StaleApproval);
        }
        let vault = env.current_contract_address();
        let asset = TokenClient::new(&env, &config.asset);
        let vault_before = asset.balance(&vault);
        let recipient_before = asset.balance(&row.recipient);
        row.paid = true;
        save(&env, &row);
        asset.transfer(&vault, &row.recipient, &row.amount);
        if vault_before.checked_sub(asset.balance(&vault)) != Some(row.amount)
            || asset.balance(&row.recipient).checked_sub(recipient_before) != Some(row.amount)
        {
            return Err(Error::AmountMismatch);
        }
        Ok(())
    }
}

fn save(env: &Env, row: &Invoice) {
    env.storage().instance().set(&Key::Invoice, row);
    env.storage().instance().extend_ttl(24_000, 48_000);
}

fn contract_id(address: &Address) -> BytesN<32> {
    match address.to_payload().expect("expected payload") {
        AddressPayload::ContractIdHash(hash) => hash,
        _ => panic!("expected contract"),
    }
}

fn field<const N: usize>(message: &Bytes, offset: u32) -> [u8; N] {
    let mut bytes = [0; N];
    message
        .slice(offset..offset + N as u32)
        .copy_into_slice(&mut bytes);
    bytes
}

// Standard finalized, fee-free CCTP V2 transfer with no hook. These offsets are
// the public Circle MessageV2 (148 bytes) and BurnMessageV2 (228 bytes) layout.
fn validate_message(
    message: &Bytes,
    config: &InvoiceConfig,
    vault: &Address,
) -> Result<BytesN<32>, Error> {
    if message.len() != 376 {
        return Err(Error::WrongMessage);
    }
    let vault = contract_id(vault).to_array();
    if u32::from_be_bytes(field(message, 0)) != 1
        || u32::from_be_bytes(field(message, 4)) != 0
        || u32::from_be_bytes(field(message, 8)) != 27
        || field::<32>(message, 44) != config.messenger.to_array()
        || field::<32>(message, 76) != contract_id(&config.minter).to_array()
        || field::<32>(message, 108) != vault
        || u32::from_be_bytes(field(message, 140)) != 2000
        || u32::from_be_bytes(field(message, 144)) < 2000
        || u32::from_be_bytes(field(message, 148)) != 1
        || field::<32>(message, 152) != config.burn_token.to_array()
        || field::<32>(message, 184) != vault
        || field::<24>(message, 216) != [0; 24]
        || u64::from_be_bytes(field(message, 240)) != config.source_amount
        || field::<32>(message, 248) != config.payer.to_array()
        || field::<64>(message, 280) != [0; 64]
    {
        return Err(Error::WrongMessage);
    }
    Ok(BytesN::from_array(message.env(), &field::<32>(message, 12)))
}

#[cfg(test)]
mod test;
