import * as c from '@ton/core'
import * as of from './bindings/OffRamp.js'

/** The hash of a cell, as the big-endian integer the OffRamp compares it as. */
function hashOf(cell: c.Cell): bigint {
  let result = 0n
  for (const byte of cell.hash()) {
    result = (result << 8n) | BigInt(byte)
  }
  return result
}

/**
 * The hash that identifies a lane: the source chain, the destination chain and the OnRamp address
 * on the source chain.
 */
export function metadataHash(
  sourceChainSelector: bigint,
  destChainSelector: bigint,
  onRamp: c.Slice,
): bigint {
  return hashOf(
    of.Any2TVMMessageV1Metadata.toCell(
      of.Any2TVMMessageV1Metadata.create({ sourceChainSelector, destChainSelector, onRamp }),
    ),
  )
}

/**
 * The leaf of the commit report's Merkle tree for a message that is received on TON: what the
 * OffRamp recomputes from the execute report.
 *
 * @param metadataHash the lane's hash, from {@link metadataHash}
 */
export function messageId(message: of.Any2TVMRampMessage, metadataHash: bigint): bigint {
  return hashOf(
    of.Any2TVMRampMessageIDData.toCell(
      of.Any2TVMRampMessageIDData.create({
        metadataHash,
        metadata: of.Any2TVMRampMessageIDHeader.create({
          messageId: message.header.messageId,
          receiver: message.receiver,
          sequenceNumber: message.header.sequenceNumber,
          gasLimit: message.gasLimit,
          nonce: message.header.nonce,
        }),
        sender: message.sender,
        data: message.data,
        tokenAmounts: message.tokenAmounts,
      }),
    ),
  )
}
