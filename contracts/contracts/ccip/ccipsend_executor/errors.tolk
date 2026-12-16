// SPDX-License-Identifier: BUSL-1.1
import "types"

enum CCIPSendExecutor_Error {
    StateNotExpected = CCIPSendExecutor_FACILITY_ID * 100
    Unauthorized
    InsufficientFunds
    InsufficientFee
    FeeQuoterBounce
    OnRampFeeReservationBounce
    TokenNotEnabled
    UnsupportedNumberOfTokens
    InvalidValidatedFee
    TokenRegistryBounce
    MissingDestOverhead
    /// A legacy 256-bit bounce. Every executor send is RichBounce or NoBounce, so none is expected.
    UnhandledLegacyBounce
}
