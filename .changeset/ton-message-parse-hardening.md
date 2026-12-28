---
"chainlink-ton": patch
---

TON message/trace parsing hardening: internal message bodies shorter than 32 bits are treated as carrying no event opcode instead of as parse errors, so plain transfers no longer produce log and metric noise. Mapping a transaction without an inbound message (tick-tock, split and merge transactions) now returns an error instead of panicking.
