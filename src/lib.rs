#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token,
    Address, BytesN, Env, Executable,
};

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    RoleCollision = 1,
    InvalidRecipient = 2,
    AlreadyExists = 3,
    MissingVendor = 4,
    MissingInvoice = 5,
    InvalidAmount = 6,
    VersionChanged = 7,
    NoDestinationChange = 8,
    VersionOverflow = 9,
    IntentMismatch = 10,
    NoApproval = 11,
    StaleApproval = 12,
    AlreadyPaid = 13,
    Cancelled = 14,
    AlreadyApproved = 15,
    CodeChanged = 16,
    NetMismatch = 17,
    WrongRoute = 18,
}

#[contractclient(name = "FleetClient")]
pub trait Fleet {
    fn generation(env: Env, processor: Address) -> u32;
}

#[contractclient(name = "ProcessorClient")]
pub trait Processor {
    fn pay(env: Env, to: Address, amount: i128);
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Route {
    pub manager: Address,
    pub processor: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PaymentPath {
    Direct,
    Via(Route),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RoutedApproval {
    pub intent: Approval,
    pub route: Route,
    pub hash: BytesN<32>,
    pub generation: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Roles {
    pub treasury: Address,
    pub editor: Address,
    pub approver: Address,
    pub operator: Address,
    pub asset: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Vendor {
    pub recipient: Address,
    pub version: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Approval {
    pub amount: i128,
    pub recipient: Address,
    pub version: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ApprovalState {
    Pending,
    Approved(Approval),
    Routed(RoutedApproval),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Status {
    Open,
    Paid,
    Cancelled,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Invoice {
    pub vendor_id: u32,
    pub route: PaymentPath,
    pub amount: i128,
    pub approval: ApprovalState,
    pub status: Status,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Roles,
    Vendor(u32),
    Invoice(u32),
}

#[contractevent]
pub struct DestinationSet {
    #[topic]
    pub vendor_id: u32,
    pub previous: Option<Address>,
    pub recipient: Address,
    pub version: u32,
}

#[contractevent]
pub struct InvoiceFunded {
    #[topic]
    pub invoice_id: u32,
    pub vendor_id: u32,
    pub amount: i128,
}

#[contractevent]
pub struct InvoiceApproved {
    #[topic]
    pub invoice_id: u32,
    pub approval: Approval,
}

#[contractevent]
pub struct RouteApproved {
    #[topic]
    pub invoice_id: u32,
    pub approval: RoutedApproval,
}

#[contractevent]
pub struct RoutePaid {
    #[topic]
    pub invoice_id: u32,
    pub approval: RoutedApproval,
}

#[contractevent]
pub struct InvoicePaid {
    #[topic]
    pub invoice_id: u32,
    pub approval: Approval,
}

#[contractevent]
pub struct InvoiceCancelled {
    #[topic]
    pub invoice_id: u32,
    pub amount: i128,
}

#[contract]
pub struct LedgerHold;

#[contractimpl]
impl LedgerHold {
    pub fn __constructor(env: Env, roles: Roles) -> Result<(), Error> {
        if roles.treasury == roles.editor
            || roles.treasury == roles.approver
            || roles.treasury == roles.operator
            || roles.editor == roles.approver
            || roles.editor == roles.operator
            || roles.approver == roles.operator
        {
            return Err(Error::RoleCollision);
        }
        env.storage().instance().set(&Key::Roles, &roles);
        Ok(())
    }

    pub fn roles(env: Env) -> Roles {
        read_roles(&env)
    }

    pub fn vendor(env: Env, vendor_id: u32) -> Result<Vendor, Error> {
        read_vendor(&env, vendor_id)
    }

    pub fn invoice(env: Env, invoice_id: u32) -> Result<Invoice, Error> {
        read_invoice(&env, invoice_id)
    }

    pub fn register_vendor(env: Env, vendor_id: u32, recipient: Address) -> Result<(), Error> {
        read_roles(&env).editor.require_auth();
        validate_recipient(&env, &recipient)?;
        let key = Key::Vendor(vendor_id);
        let store = env.storage().persistent();
        if store.has(&key) {
            return Err(Error::AlreadyExists);
        }
        store.set(
            &key,
            &Vendor {
                recipient: recipient.clone(),
                version: 1,
            },
        );
        DestinationSet {
            vendor_id,
            previous: None,
            recipient,
            version: 1,
        }
        .publish(&env);
        Ok(())
    }

    pub fn rotate_vendor(
        env: Env,
        vendor_id: u32,
        expected_version: u32,
        recipient: Address,
    ) -> Result<u32, Error> {
        read_roles(&env).editor.require_auth();
        validate_recipient(&env, &recipient)?;
        let old = read_vendor(&env, vendor_id)?;
        if old.version != expected_version {
            return Err(Error::VersionChanged);
        }
        if old.recipient == recipient {
            return Err(Error::NoDestinationChange);
        }
        let version = old.version.checked_add(1).ok_or(Error::VersionOverflow)?;
        env.storage().persistent().set(
            &Key::Vendor(vendor_id),
            &Vendor {
                recipient: recipient.clone(),
                version,
            },
        );
        DestinationSet {
            vendor_id,
            previous: Some(old.recipient),
            recipient,
            version,
        }
        .publish(&env);
        Ok(version)
    }

    pub fn fund_invoice(
        env: Env,
        invoice_id: u32,
        vendor_id: u32,
        amount: i128,
    ) -> Result<(), Error> {
        Self::reserve(env, invoice_id, vendor_id, amount, PaymentPath::Direct)
    }

    pub fn fund_routed(
        env: Env,
        invoice_id: u32,
        vendor_id: u32,
        amount: i128,
        manager: Address,
        processor: Address,
    ) -> Result<(), Error> {
        if manager == processor
            || processor == env.current_contract_address()
            || manager == env.current_contract_address()
        {
            return Err(Error::WrongRoute);
        }
        Self::reserve(
            env,
            invoice_id,
            vendor_id,
            amount,
            PaymentPath::Via(Route { manager, processor }),
        )
    }

    fn reserve(
        env: Env,
        invoice_id: u32,
        vendor_id: u32,
        amount: i128,
        route: PaymentPath,
    ) -> Result<(), Error> {
        let roles = read_roles(&env);
        roles.treasury.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        read_vendor(&env, vendor_id)?;
        let key = Key::Invoice(invoice_id);
        let store = env.storage().persistent();
        if store.has(&key) {
            return Err(Error::AlreadyExists);
        }
        let vault = env.current_contract_address();
        store.set(
            &key,
            &Invoice {
                vendor_id,
                route,
                amount,
                approval: ApprovalState::Pending,
                status: Status::Open,
            },
        );
        token::TokenClient::new(&env, &roles.asset).transfer(&roles.treasury, &vault, &amount);
        InvoiceFunded {
            invoice_id,
            vendor_id,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    pub fn approve(
        env: Env,
        invoice_id: u32,
        version: u32,
        recipient: Address,
        amount: i128,
    ) -> Result<(), Error> {
        read_roles(&env).approver.require_auth();
        let mut invoice = read_invoice(&env, invoice_id)?;
        ensure_open(&invoice)?;
        if invoice.route != PaymentPath::Direct {
            return Err(Error::WrongRoute);
        }
        let vendor = read_vendor(&env, invoice.vendor_id)?;
        if version != vendor.version || recipient != vendor.recipient || amount != invoice.amount {
            return Err(Error::IntentMismatch);
        }
        let approval = Approval {
            amount,
            recipient,
            version,
        };
        let next_approval = ApprovalState::Approved(approval.clone());
        if invoice.approval == next_approval {
            return Err(Error::AlreadyApproved);
        }
        invoice.approval = next_approval;
        env.storage()
            .persistent()
            .set(&Key::Invoice(invoice_id), &invoice);
        InvoiceApproved {
            invoice_id,
            approval,
        }
        .publish(&env);
        Ok(())
    }

    pub fn settle(env: Env, invoice_id: u32, expected_version: u32) -> Result<(), Error> {
        let roles = read_roles(&env);
        roles.operator.require_auth();
        let mut invoice = read_invoice(&env, invoice_id)?;
        ensure_open(&invoice)?;
        if invoice.route != PaymentPath::Direct {
            return Err(Error::WrongRoute);
        }
        let ApprovalState::Approved(approval) = invoice.approval.clone() else {
            return Err(Error::NoApproval);
        };
        let vendor = read_vendor(&env, invoice.vendor_id)?;
        if approval.version != vendor.version
            || approval.version != expected_version
            || approval.recipient != vendor.recipient
            || approval.amount != invoice.amount
        {
            return Err(Error::StaleApproval);
        }
        invoice.status = Status::Paid;
        env.storage()
            .persistent()
            .set(&Key::Invoice(invoice_id), &invoice);
        token::TokenClient::new(&env, &roles.asset).transfer(
            &env.current_contract_address(),
            &approval.recipient,
            &approval.amount,
        );
        InvoicePaid {
            invoice_id,
            approval,
        }
        .publish(&env);
        Ok(())
    }

    // The host resolves a shared executable reference to the actual live WASM hash.
    pub fn route_code(_env: Env, processor: Address) -> Result<BytesN<32>, Error> {
        match processor.executable() {
            Some(Executable::Wasm(hash)) => Ok(hash),
            _ => Err(Error::CodeChanged),
        }
    }

    pub fn approve_routed(
        env: Env,
        invoice_id: u32,
        version: u32,
        recipient: Address,
        amount: i128,
        manager: Address,
        processor: Address,
        generation: u32,
        hash: BytesN<32>,
    ) -> Result<(), Error> {
        read_roles(&env).approver.require_auth();
        let mut invoice = read_invoice(&env, invoice_id)?;
        ensure_open(&invoice)?;
        let route = Route { manager, processor };
        if invoice.route != PaymentPath::Via(route.clone())
            || recipient == route.processor
            || recipient == route.manager
        {
            return Err(Error::WrongRoute);
        }
        let vendor = read_vendor(&env, invoice.vendor_id)?;
        if version != vendor.version || recipient != vendor.recipient || amount != invoice.amount {
            return Err(Error::IntentMismatch);
        }
        let approval = RoutedApproval {
            intent: Approval {
                amount,
                recipient,
                version,
            },
            route,
            hash,
            generation,
        };
        check_release(&env, &approval)?;
        let next = ApprovalState::Routed(approval.clone());
        if invoice.approval == next {
            return Err(Error::AlreadyApproved);
        }
        invoice.approval = next;
        env.storage()
            .persistent()
            .set(&Key::Invoice(invoice_id), &invoice);
        RouteApproved {
            invoice_id,
            approval,
        }
        .publish(&env);
        Ok(())
    }

    pub fn settle_routed(
        env: Env,
        invoice_id: u32,
        expected_version: u32,
        expected_generation: u32,
    ) -> Result<(), Error> {
        let roles = read_roles(&env);
        roles.operator.require_auth();
        let mut invoice = read_invoice(&env, invoice_id)?;
        ensure_open(&invoice)?;
        let ApprovalState::Routed(approval) = invoice.approval.clone() else {
            return Err(Error::NoApproval);
        };
        let vendor = read_vendor(&env, invoice.vendor_id)?;
        let a = &approval.intent;
        if invoice.route != PaymentPath::Via(approval.route.clone())
            || a.version != expected_version
            || a.version != vendor.version
            || a.recipient != vendor.recipient
            || a.amount != invoice.amount
            || expected_generation != approval.generation
        {
            return Err(Error::StaleApproval);
        }
        let token = token::TokenClient::new(&env, &roles.asset);
        let vault = env.current_contract_address();
        let before = token.balance(&vault);
        let received = token.balance(&a.recipient);
        check_release(&env, &approval)?;
        // Push only this invoice. The processor never gets an allowance over other deposits.
        let processor = &approval.route.processor;
        token.transfer(&vault, processor, &a.amount);
        ProcessorClient::new(&env, processor).pay(&a.recipient, &a.amount);
        // Returning an error rolls back both nested calls, including any fee transfer.
        if before.checked_sub(token.balance(&vault)) != Some(a.amount)
            || token.balance(&a.recipient).checked_sub(received) != Some(a.amount)
        {
            return Err(Error::NetMismatch);
        }
        invoice.status = Status::Paid;
        env.storage()
            .persistent()
            .set(&Key::Invoice(invoice_id), &invoice);
        RoutePaid {
            invoice_id,
            approval,
        }
        .publish(&env);
        Ok(())
    }

    pub fn cancel(env: Env, invoice_id: u32) -> Result<(), Error> {
        let roles = read_roles(&env);
        roles.treasury.require_auth();
        let mut invoice = read_invoice(&env, invoice_id)?;
        ensure_open(&invoice)?;
        invoice.status = Status::Cancelled;
        env.storage()
            .persistent()
            .set(&Key::Invoice(invoice_id), &invoice);
        token::TokenClient::new(&env, &roles.asset).transfer(
            &env.current_contract_address(),
            &roles.treasury,
            &invoice.amount,
        );
        InvoiceCancelled {
            invoice_id,
            amount: invoice.amount,
        }
        .publish(&env);
        Ok(())
    }
}

fn check_release(env: &Env, approval: &RoutedApproval) -> Result<(), Error> {
    let route = &approval.route;
    let generation = FleetClient::new(env, &route.manager).generation(&route.processor);
    let hash = LedgerHold::route_code(env.clone(), route.processor.clone())?;
    if generation != approval.generation || hash != approval.hash {
        return Err(Error::CodeChanged);
    }
    Ok(())
}

fn validate_recipient(env: &Env, recipient: &Address) -> Result<(), Error> {
    if *recipient == env.current_contract_address() {
        return Err(Error::InvalidRecipient);
    }
    Ok(())
}

fn read_roles(env: &Env) -> Roles {
    env.storage().instance().get(&Key::Roles).unwrap()
}

fn read_vendor(env: &Env, vendor_id: u32) -> Result<Vendor, Error> {
    env.storage()
        .persistent()
        .get(&Key::Vendor(vendor_id))
        .ok_or(Error::MissingVendor)
}

fn read_invoice(env: &Env, invoice_id: u32) -> Result<Invoice, Error> {
    env.storage()
        .persistent()
        .get(&Key::Invoice(invoice_id))
        .ok_or(Error::MissingInvoice)
}

fn ensure_open(invoice: &Invoice) -> Result<(), Error> {
    match invoice.status {
        Status::Open => Ok(()),
        Status::Paid => Err(Error::AlreadyPaid),
        Status::Cancelled => Err(Error::Cancelled),
    }
}

#[cfg(test)]
mod test;
