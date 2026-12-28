---
id: plugin-relayer-node-operators
title: Node Operator Requirements
sidebar_label: Node Operators
sidebar_position: 3
---

# Node Operator Requirements

## Exactly one TON key

The node's Keystore must hold **exactly one** TON key. The relayer signs every transaction with it, and its wallet
must be the transmitter registered for the node.

The node creates a TON key on startup when it has none, so no action is needed on a new node. Don't create or import
a second key next to it.

With any other number of keys, the TON relayer fails to start:

```text
keystore must hold exactly one TON key, found 2: [<public key> <public key>]
```

If a key is added while the relayer is running, its transactions and signer wallet queries fail with the same error
until only one key is left.

To fix it, list the keys and find the one whose address is the registered transmitter:

```bash
chainlink keys ton list
```

Export a backup of every other key, then delete it and restart the node:

```bash
chainlink keys ton export --new-password <password file> --output <key file> <key ID>
chainlink keys ton delete <key ID>
```
