---
"chainlink-ton": patch
---

Jetton wallet bindings: align `AskToTransfer.CustomPayload` with Tolk `cell?` (`Maybe ^Cell`) and `TransferNotificationForRecipient.ForwardPayload` with `ForwardPayloadRemainder` (`Either Cell ^Cell`). Codec: treat sub-opcode cells as unknown and never dispatch nil values to resolvers.
