export enum TVMError {
  Success = 0, // Compute and action phases	Standard successful execution exit code.
  SuccessAlternative = 1, // Compute phase	Alternative successful execution exit code. Reserved, but does not occur.
  ComputePhaseStackUnderflow = 2, // Compute phase	Stack underflow.
  ComputePhaseStackOverflow = 3, // Compute phase	Stack overflow.
  ComputePhaseIntegerOverflow = 4, // Compute phase	Integer overflow.
  ComputePhaseRangeCheck = 5, // Compute phase	Range check error — an integer is out of its expected range.
  ComputePhaseInvalidTvmOpcode = 6, // Compute phase	Invalid TVM opcode.
  ComputePhaseTypeCheckError = 7, // Compute phase	Type check error.
  ComputePhaseCellOverflow = 8, // Compute phase	Cell overflow.
  ComputePhaseCellUnderflow = 9, // Compute phase	Cell underflow.
  ComputePhaseDictionaryError = 10, // Compute phase	Dictionary error.
  ComputePhaseUnknownError = 11, // Compute phase	Described in TVM docs as "Unknown error, may be thrown by user programs."
  ComputePhaseFatalError = 12, // Compute phase	Fatal error. Thrown by TVM in situations deemed impossible.
  ComputePhaseOutOfGasAlternative = 13, // Compute phase	Out of gas error.
  ComputePhaseOutOfGas = -14, // Compute phase	Same as 13. Negative, so that it cannot be faked.
  ComputePhaseVmVirtualization = 14, // Compute phase	VM virtualization error. Reserved, but never thrown.

  ActionPhaseActionListIsInvalid = 32, // Action phase	Action list is invalid.
  ActionPhaseActionListIsTooLong = 33, // Action phase	Action list is too long.
  ActionPhaseActionIsInvalidOrNotSupported = 34, // Action phase	Action is invalid or not supported.
  ActionPhaseInvalidSourceAddressInOutboundMessage = 35, // Action phase	Invalid source address in outbound message.
  ActionPhaseInvalidDestinationAddressInOutboundMessage = 36, // Action phase	Invalid destination address in outbound message.
  ActionPhaseNotEnoughGRAMs = 37, // Action phase	Not enough GRAMs.
  ActionPhaseNotEnoughExtraCurrencies = 38, // Action phase	Not enough extra currencies.
  ActionPhaseOutboundMessageDoesNotFitIntoACellAfterRewriting = 39, // Action phase	Outbound message does not fit into a cell after rewriting.
  ActionPhaseCannotProcessMessage = 40, // Action phase	Cannot process a message — not enough funds, the message is too large, or its Merkle depth is too big.
  ActionPhaseLibraryReferenceIsNullDuringLibrraryChangeAction = 41, // Action phase	Library reference is null during library change action.
  ActionPhaseLibraryChangeActionError = 42, // Action phase	Library change action error.
  ActionPhaseExceededTheMaxiumumNumberOfCells = 43, // Action phase	Exceeded the maximum number of cells in the library or the maximum depth of the Merkle tree.
  ActionPhaseLibraryChangeActionIsProhibited = 46, // Action phase	Library change action is prohibited.
  ActionPhaseAccountStateSizeExceededLimits = 50, // Action phase	Account state size exceeded limits.
}

/** Exit codes thrown by code the Tolk compiler generates (not TVM errors). Mirrors `TolkError` (contracts/lib/tvm/errors.tolk). */
export enum TolkError {
  /** Default `throwIfOpcodeDoesNotMatch` of `fromSlice` / `fromCell` / `lazy`. */
  OpcodeMismatch = 63,
}
