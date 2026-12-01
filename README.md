# AutoPilot Omni

**Set-It-and-Forget-It Automated 50/50 WETH/USDC Portfolio Rebalancer on Base Sepolia (Real Uniswap V3 ↔ Reactive Omni)**

> Built for **Reactive Omni Buildathon — Track 2: Set It and Forget It**

---

## Overview

Everyone knows the classic portfolio discipline: **maintain a target allocation (e.g., 50% WETH / 50% USDC) — trim when ETH rallies ("Sell High"), accumulate when ETH dips ("Buy Low")**. In practice, manual rebalancing is tedious and off-chain bots require servers, cron jobs, and trust.

**AutoPilot Omni** makes portfolio rebalancing 100% autonomous, non-custodial, and keeperless on **Base Sepolia** using **Reactive Network (Lasna Testnet)**:
1. **Set It Once:** Deposit ETH/WETH + USDC into your personal `AutoPilotVault`, set `targetWethBps` (`5000` = 50/50), `driftThresholdTicks`, and a `block.timestamp`-based `cooldownSeconds` (compliant with Base Sepolia's 200ms blocks).
2. **Forget It Forever:** `AutoPilotReactive` on Reactive Lasna subscribes directly to the live **Uniswap V3 WETH/USDC 0.05% Pool** (`0x94bfc0574FF48E92cE43d495376C477B1d0EEeC0`) `Swap` events.
3. **Automatic Volatility Harvesting:** Whenever the pool tick drifts past your threshold and cooldown has elapsed, `AutoPilotReactive` dispatches `SYSTEM.requestCallbackV_1_0(...)` to `AutoPilotVault.rebalance(...)`. The vault computes exact USD portfolio weights from live `slot0()` `sqrtPriceX96` and executes an atomic **Uniswap V3 `SwapRouter02.exactInputSingle`** swap to restore 50/50 balance.

---

## Verified Live Volatility Harvesting Proof (Real Uniswap V3)

In our live Base Sepolia ↔ Reactive Lasna demonstration:
- **Starting Portfolio:** `0.000500 WETH` + `10.000000 USDC`
- **Ending Portfolio (after 1 rally + 1 dip):** **`0.00054788 WETH` (+9.6%)** + **`10.286466 USDC` (+2.9%)** — **both asset balances grew automatically!**

| Step | Action | Origin Uniswap V3 Swap Tx | Callback Rebalance Tx | Block Δ | Wall-Clock | Real Fill | Portfolio After |
|---|---|---|---|---:|---:|---|---|
| 1 | **Sell High** (WETH → USDC) | [`0x2cc04ae2...`](https://sepolia.basescan.org/tx/0x2cc04ae2211c0ebc23a67505ed33cc806eb8f46b806b2cde6e97e3aea99b6199) | [`0x49752de3...`](https://sepolia.basescan.org/tx/0x49752de35d1265662de055150f401ed1d31fbad95a385f6e13a2b21d45ba6723) | **6** | **1,038 ms** | `0.000098 WETH` → `3.1105 USDC` | `0.000402 WETH` + `13.1105 USDC` |
| 2 | **Buy Low** (USDC → WETH) | [`0x3e44196f...`](https://sepolia.basescan.org/tx/0x3e44196fd6bff11e813fd5d4be0ffa0cb421c203c35779b40194fba3b1dde5e2) | [`0xa00996c7...`](https://sepolia.basescan.org/tx/0xa00996c7e18080bcf5b3cbb4002ac71f001d4641e4f5e8ab50ee0f23fcac999d) | **4** | **1,012 ms** | `2.8241 USDC` → `0.000146 WETH` | `0.000548 WETH` + `10.2865 USDC` |

---

## Deployed Contracts (Verified Live)

| Component | Network | Address / Tx |
|---|---|---|
| Uniswap V3 WETH/USDC 0.05% Pool | Base Sepolia (`84532`) | [`0x94bfc0574FF48E92cE43d495376C477B1d0EEeC0`](https://sepolia.basescan.org/address/0x94bfc0574FF48E92cE43d495376C477B1d0EEeC0) |
| **`AutoPilotVault`** (`AbstractCallback`) | Base Sepolia (`84532`) | [`0xb0be9add5168b9044e791e4f0e25d26cc4bef881`](https://sepolia.basescan.org/address/0xb0be9add5168b9044e791e4f0e25d26cc4bef881) |
| **`AutoPilotReactive`** (`AbstractReactive`) | Reactive Lasna (`5318007`) | [`0x6f77e581af8224e614eed01630da3995f4198cb2`](https://lasna.reactscan.net/address/0x6f77e581af8224e614eed01630da3995f4198cb2) |
| Subscribe Tx | Reactive Lasna (`5318007`) | [`0xe6166cf08473068333bcf354744dada7ef71a26fc2a26b93ec3c688dad3cfdcf`](https://lasna.reactscan.net/tx/0xe6166cf08473068333bcf354744dada7ef71a26fc2a26b93ec3c688dad3cfdcf) |
| Initial Portfolio Deposit Tx | Base Sepolia (`84532`) | [`0x186d284cf901b45ec3af34186996ee78f9872f8e4044f7bbac1d22a40b9613d2`](https://sepolia.basescan.org/tx/0x186d284cf901b45ec3af34186996ee78f9872f8e4044f7bbac1d22a40b9613d2) |

---

## Contact & Payout
- **Email:** `kestrelforge84@proton.me`
- **Payout Wallet (EVM / REACT):** `0xa8FaD977Ec836d866150D37bFdc9eaE1a58Dd3C4`
