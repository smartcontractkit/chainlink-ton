// SPDX-License-Identifier: BUSL-1.1

/// Kept on the balance to pay for storage fees.
import "../../../lib/deployable/types"
const DepositAccount_MIN_GRAM_TO_RESERVE: int = DEPLOYABLE_INIT_VALUE;
/// Init compute, the Initialized reply and its handling by the Router, 3x the measured cost.
const DepositAccount_MIN_GRAM_TO_INIT: int = grams("0.005")
/// Attached to the TEP-89 wallet query; the token's response returns the unspent part.
const DepositAccount_WALLET_QUERY_VALUE: int = grams("0.005")
/// Forwarded with released/minted jettons so the account can notify the receive executor.
const DepositAccount_DELIVERY_FORWARD_VALUE: int = grams("0.01")

/// A deposit account escrows a single jetton (`token`) for a single `user`. A fixed set of
/// `beneficiaries` may withdraw it. Transfer notifications from the account's own jetton wallet are
/// forwarded to `user`, or to the `DepositAccount_Notify` target carried in the transfer; jettons
/// arriving at any other wallet are returned.
///
/// @dev Deployed through Deployables: the deployer must install the `owner`, `user` and `token` it
///      derived the address from.
struct DepositAccount_Data {
    /// Deployer of the account. Only the owner may init.
    owner: address;
    user: address;
    /// Jetton master of the escrowed jetton.
    token: address;
    /// Addresses allowed to withdraw from the account's jetton wallet.
    beneficiaries: map<address, ()>;
    /// Jetton wallet of the account, learned from `token` on the first init.
    wallet: Cell<address>? = null;
    /// Init waiting for the wallet query.
    pendingInit: Cell<DepositAccount_PendingInit>? = null;
}

struct DepositAccount_PendingInit {
    queryId: uint64;
    context: cell?;
}

/// Facility ID used for error code derivation; (crc32(<facility>) % 640) + 10
const DepositAccount_FACILITY_NAME = "link.chain.ton.ccip.account.DepositAccount";
const DepositAccount_FACILITY_ID = DepositAccount_FACILITY_NAME.crc32() % 640 + 10;

enum DepositAccount_Error {
    /// Thrown when a non-owner sends `DepositAccount_Init`.
    OnlyOwner = DepositAccount_FACILITY_ID * 100
    /// Thrown when a non-beneficiary sends `DepositAccount_Withdraw`.
    OnlyBeneficiary
    /// Unused. Kept so the codes after it don't change. A bounced withdraw is reported to the
    /// requester whatever its `sendExcessesTo`.
    OnlySendExcessesToSender
    /// Thrown when an init asks to learn the wallet while another init is already waiting for it.
    InitPending
    /// Thrown when a `ResponseWalletAddress` does not come from the account's token.
    OnlyToken
    /// Thrown when a `ResponseWalletAddress` arrives with no init waiting for it.
    NoPendingInit
    /// Thrown when the init value or the account balance can't cover the init cost and rent reserve.
    NotEnoughValue
    /// Thrown when a withdraw arrives before the account learned its jetton wallet.
    WalletUnknown
    /// Thrown when the forward payload in a transfer notification is invalid.
    InvalidForwardPayload
}
