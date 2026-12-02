# AutoPilot Omni

> **Track 2: Set It and Forget It** — Non-custodial, keeperless 50/50 WETH/USDC Automated Portfolio Rebalancer on **real Uniswap V3** (`Base Sepolia ↔ Reactive Lasna`)

[![Live Interactive dApp](https://img.shields.io/badge/Live_dApp-GitHub_Pages-22c55e?style=flat-square)](https://kestrelforge849.github.io/autopilot-omni/)
[![Demo Video](https://img.shields.io/badge/Demo_Video-46s_MP4-a855f7?style=flat-square)](https://raw.githubusercontent.com/kestrelforge849/autopilot-omni/main/demo_video.mp4)
[![License: MIT](https://img.shields.io/badge/License-MIT-slate?style=flat-square)](./LICENSE)

---

## Why Set It and Forget It?

Maintaining a disciplined **50/50 WETH/USDC** target allocation harvests market volatility automatically — trimming WETH on rallies (*Sell High*) and accumulating WETH on dips (*Buy Low*). Doing this manually is tedious, and off-chain rebalancing bots introduce centralized servers, cron drift, and custody risk.

**AutoPilot Omni** runs 100% on-chain:
1. **Set It Once:** Deposit ETH/WETH + USDC into your personal `AutoPilotVault` on Base Sepolia, set `targetWethBps` (`5000` = 50/50), `driftThresholdTicks`, and a `block.timestamp`-based `cooldownSeconds` (200ms Base Sepolia compliant).
2. **Forget It Forever:** `AutoPilotReactive` on Reactive Lasna subscribes directly to Base Sepolia's real **Uniswap V3 WETH/USDC 0.05% Pool** (`0x94bfc0574FF48E92cE43d495376C477B1d0EEeC0`) `Swap` events.
3. **Automatic Volatility Harvesting:** When the pool tick drifts past your threshold and cooldown has elapsed, `AutoPilotReactive` dispatches `SYSTEM.requestCallbackV_1_0` → `AutoPilotVault.rebalance(...)`. The vault computes exact USD weights from live `slot0()` `sqrtPriceX96` (overflow-safe fixed-point math) and executes an atomic **Uniswap V3 `SwapRouter02.exactInputSingle`** swap.

---

## Architecture (3-Hop Reactive Omni Loop)

```mermaid
sequenceDiagram
    participant Pool as Uniswap V3 WETH/USDC 0.05% (Base Sepolia)
    participant RSC as AutoPilotReactive (Reactive Lasna)
    participant Proxy as Callback Proxy (Base Sepolia)
    participant Vault as AutoPilotVault (Base Sepolia)
    participant Router as Uniswap V3 SwapRouter02

    Pool->>RSC: Swap(..., int24 tick)
    Note over RSC: |tick - anchorTick| >= driftThreshold<br/>&& block.timestamp >= lastTriggeredAt + cooldown
    RSC->>Proxy: SYSTEM.requestCallbackV_1_0(rebalance)
    Proxy->>Vault: rebalance(callbackSender, tick, originBlock, originTs)
    Note over Vault: Compute exact WETH/USDC USD weights<br/>from live POOL.slot0() sqrtPriceX96
    Vault->>Router: exactInputSingle(Sell High or Buy Low)
    Router-->>Vault: Balanced 50/50 Portfolio (Non-Custodial)
```

---

## Verified Live Volatility Harvesting Proof (Real Uniswap V3)

- **Starting Portfolio:** `0.000500 WETH` + `10.000000 USDC` (Deposit Tx [`0x186d284c...`](https://sepolia.basescan.org/tx/0x186d284cf901b45ec3af34186996ee78f9872f8e4044f7bbac1d22a40b9613d2))
- **Ending Portfolio (after 1 rally + 1 dip):** **`0.00054788 WETH` (+9.6%)** + **`10.286466 USDC` (+2.9%)** — **both asset balances grew automatically!**

| # | Action | Origin UniV3 Swap | Callback Rebalance Tx | Block Δ | Wall-Clock | Real UniV3 Fill | Vault After |
|---|---|---|---|---:|---:|---|---|
| 1 | **Sell High** (`WETH → USDC`) | [`0x2cc04ae2...`](https://sepolia.basescan.org/tx/0x2cc04ae2211c0ebc23a67505ed33cc806eb8f46b806b2cde6e97e3aea99b6199) | [`0x49752de3...`](https://sepolia.basescan.org/tx/0x49752de35d1265662de055150f401ed1d31fbad95a385f6e13a2b21d45ba6723) | **6** | **1,038 ms** | `0.000098 WETH` → `3.1105 USDC` | `0.000402 WETH` + `13.1105 USDC` |
| 2 | **Buy Low** (`USDC → WETH`) | [`0x3e44196f...`](https://sepolia.basescan.org/tx/0x3e44196fd6bff11e813fd5d4be0ffa0cb421c203c35779b40194fba3b1dde5e2) | [`0xa00996c7...`](https://sepolia.basescan.org/tx/0xa00996c7e18080bcf5b3cbb4002ac71f001d4641e4f5e8ab50ee0f23fcac999d) | **4** | **1,012 ms** | `2.8241 USDC` → `0.000146 WETH` | `0.000548 WETH` + `10.2865 USDC` |

---

## Live Deployed Contracts

| Contract | Network | Address |
|---|---|---|
| **Uniswap V3 WETH/USDC 0.05% Pool** | Base Sepolia (`84532`) | [`0x94bfc0574FF48E92cE43d495376C477B1d0EEeC0`](https://sepolia.basescan.org/address/0x94bfc0574FF48E92cE43d495376C477B1d0EEeC0) |
| **`AutoPilotVault`** (`AbstractCallback`) | Base Sepolia (`84532`) | [`0xb0be9add5168b9044e791e4f0e25d26cc4bef881`](https://sepolia.basescan.org/address/0xb0be9add5168b9044e791e4f0e25d26cc4bef881) |
| **`AutoPilotReactive`** (`AbstractReactive`) | Reactive Lasna (`5318007`) | [`0x6f77e581af8224e614eed01630da3995f4198cb2`](https://lasna.reactscan.net/address/0x6f77e581af8224e614eed01630da3995f4198cb2) |
| Subscribe Tx | Reactive Lasna (`5318007`) | [`0xe6166cf08473068333bcf354744dada7ef71a26fc2a26b93ec3c688dad3cfdcf`](https://lasna.reactscan.net/tx/0xe6166cf08473068333bcf354744dada7ef71a26fc2a26b93ec3c688dad3cfdcf) |

---

## Reproducing Locally & Running Tests

```bash
npm install
npm run compile
npm test
```

## Security & Known Limits
- **Non-Custodial Instant Exit:** Only `OWNER` can call `depositPortfolio`, `updateConfig`, or `withdrawAll`.
- **Two-Layer Callback Auth:** `rebalance()` enforces `onlyServiceProvider` + `onlyCallbackSender` + `nonReentrant` + `block.timestamp` cooldown.
- **Known Limits:** Designed as a single-owner personal vault for a single Uniswap V3 pair (`WETH/USDC 0.05%`). On mainnet, add a TWAP sanity check and slippage guard on `exactInputSingle` against sandwich attacks.
