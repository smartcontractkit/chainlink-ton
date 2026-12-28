// SPDX-License-Identifier: MIT
// Imported from https://github.com/ton-blockchain/tolk-bench/blob/0f416ca611fbfa25e736973d01e5fb70af485468/contracts_Tolk/03_notcoin/fees-management.tolk

// DISCLAIMER
//
// This code represents an example of using a Chainlink product or service, and is intended for
// demonstration and educational purposes only. It is provided “AS IS” and “AS AVAILABLE” without
// warranties of any kind, has not been audited, and may omit checks or error handling. Each party
// intending to use this example code does so entirely at their own risk and must perform its own
// audits, security and code review, key management, and testing before any production deployment
// and ensure the operation and performance of such code matches expectations. Neither Chainlink
// Labs nor the Chainlink Foundation deploys, operates, monitors, maintains or endorses any
// deployment of this code. Note that this is not a Chainlink product, feature or service, and
// there are no commitments made with respect to the code, including compatibility with future
// Chainlink releases. You should not rely on this code without first conducting your own
// technical, engineering, and security review. This code is also outside the scope of any
// Chainlink bug bounty programs. Neither Chainlink Labs, the Chainlink Foundation, nor Chainlink
// node operators are responsible for outcomes due to errors in this example or how it is deployed
// or operated, or liable for any resulting claims or damages. Use of the Chainlink Network is
// subject to the Chainlink Foundation Terms of Service (https://chain.link/terms), which provides
// important information and disclosures. By using this code, you acknowledge and agree to these
// terms.

import "@stdlib/gas-payments"
import "../lib/jetton/errors"

// we're working in basechain, but theoretically, a jetton might even work in masterchain
const MY_WORKCHAIN = BASECHAIN

fun getPrecompiledGasConsumption(): int?
    asm "GETPRECOMPILEDGAS"

// Storage costs
// these constants are used to estimate storage fee (how much we should pay for storing a wallet contract)

const STORAGE_SIZE_MaxWallet_bits         = 1033
const STORAGE_SIZE_MaxWallet_cells        = 3
const STORAGE_SIZE_InitStateWallet_bits   = 931
const STORAGE_SIZE_InitStateWallet_cells  = 3

const MESSAGE_SIZE_BurnNotification_bits  = 754   // body = 32+64+124+(3+8+256)+(3+8+256)
const MESSAGE_SIZE_BurnNotification_cells = 1     // body always in ref
const MESSAGE_SIZE_ReturnExcesses_bits    = 96    // body = 32+64
const MESSAGE_SIZE_ReturnExcesses_cells   = 1     // body fits in a single cell

// StateInit attached to the mint deploy message: the full wallet code, not a library cell, plus its data.
const MESSAGE_SIZE_MintStateInit_bits     = 7642
const MESSAGE_SIZE_MintStateInit_cells    = 18

const MIN_STORAGE_DURATION = 5 * 365 * 24 * 3600  // 5 years


// Gas costs
// these constants are used to estimate gas fee (how much we should remain on balance for a swap to succeed);
// they must stay exactly equal to the calibrated measured gas values for the covered live paths;
// if those measured values drift, tests fail.
// actual consumed gas is measured by tests/gas-report/token/wgram.spec.ts via yarn gas-report-wgram
// GAS_CONSUMPTION_JettonTransfer is calibrated against the max sender-side path that reuses
// checkAmountIsEnoughToTransfer (wallet transfer sender vs mint sender candidate).
// GAS_CONSUMPTION_JettonReceive is calibrated against the max live receive branch with both
// recipient notification and excess handling enabled.

const GAS_CONSUMPTION_JettonTransfer    = 7530
const GAS_CONSUMPTION_JettonReceive     = 7535
const GAS_CONSUMPTION_BurnRequest       = 5613
const GAS_CONSUMPTION_BurnNotification  = 4558
const GAS_CONSUMPTION_MintNew           = 7530


fun calculateJettonWalletMinStorageFee(): coins {
    return calculateStorageFee(MY_WORKCHAIN, MIN_STORAGE_DURATION, STORAGE_SIZE_MaxWallet_bits, STORAGE_SIZE_MaxWallet_cells);
}

fun forwardInitStateOverhead(): coins {
    return calculateForwardFeeWithoutLumpPrice(MY_WORKCHAIN, STORAGE_SIZE_InitStateWallet_bits, STORAGE_SIZE_InitStateWallet_cells);
}

fun checkAmountIsEnoughToTransfer(msgValue: int, forwardTonAmount: int, fwdFee: int) {
    val fwdCount = forwardTonAmount != 0 ? 2 : 1; // second sending (forward) will be cheaper than first

    val jettonWalletGasConsumption = getPrecompiledGasConsumption();
    val sendTransferGasConsumption = (jettonWalletGasConsumption == null) ? GAS_CONSUMPTION_JettonTransfer : jettonWalletGasConsumption;
    val receiveTransferGasConsumption = (jettonWalletGasConsumption == null) ? GAS_CONSUMPTION_JettonReceive : jettonWalletGasConsumption;

    assert (msgValue >
        forwardTonAmount +
        // 3 messages: wal1->wal2,  wal2->owner, wal2->response
        // but last one is optional (it is ok if it fails)
        fwdCount * fwdFee +
        forwardInitStateOverhead() + // additional fwd fees related to initstate in internal_transfer
        calculateGasFee(MY_WORKCHAIN, sendTransferGasConsumption) +
        calculateGasFee(MY_WORKCHAIN, receiveTransferGasConsumption) +
        calculateJettonWalletMinStorageFee()
    ) throw (Jetton_Error.NotEnoughGas);
}

fun checkAmountIsEnoughToMint(msgValue: int, jettonAmount: int, tonAmount: int, fwdFee: int) {
    // Mint sends InternalTransferStep with PAY_FEES_SEPARATELY, so the caller must fund
    // the hosted TON/backing value, the minter's own outbound auto-deploy fee, and the handler's gas.
    assert (msgValue >
        jettonAmount +
        tonAmount +
        fwdFee +
        calculateForwardFeeWithoutLumpPrice(MY_WORKCHAIN, MESSAGE_SIZE_MintStateInit_bits, MESSAGE_SIZE_MintStateInit_cells) +
        calculateGasFee(MY_WORKCHAIN, GAS_CONSUMPTION_MintNew)
    ) throw (Jetton_Error.NotEnoughGas);
}

fun checkAmountIsEnoughToBurn(msgValue: int) {
    val jettonWalletGasConsumption = getPrecompiledGasConsumption();
    val sendBurnGasConsumption = (jettonWalletGasConsumption == null) ? GAS_CONSUMPTION_BurnRequest : jettonWalletGasConsumption;

    assert (msgValue >
        calculateForwardFee(MY_WORKCHAIN, MESSAGE_SIZE_BurnNotification_bits, MESSAGE_SIZE_BurnNotification_cells) +
        // The burn sender must also budget the minter's final ReturnExcessesBack payout send.
        // Without this extra forward fee, a tiny burn can succeed while sender-side payout costs
        // shave the delivered principal before the payout even reaches the recipient.
        calculateForwardFee(MY_WORKCHAIN, MESSAGE_SIZE_ReturnExcesses_bits, MESSAGE_SIZE_ReturnExcesses_cells) +
        calculateGasFee(MY_WORKCHAIN, sendBurnGasConsumption) +
        calculateGasFee(MY_WORKCHAIN, GAS_CONSUMPTION_BurnNotification)
    ) throw (Jetton_Error.NotEnoughGas);
}
