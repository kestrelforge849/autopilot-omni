import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, defineChain, http } from 'viem';
import { baseSepolia } from 'viem/chains';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const res = JSON.parse(fs.readFileSync(path.join(ROOT, 'autopilot_results.json'), 'utf8'));
const vaultArt = JSON.parse(fs.readFileSync(path.join(ROOT, 'artifacts', 'AutoPilotVault.json'), 'utf8'));
const reactiveArt = JSON.parse(fs.readFileSync(path.join(ROOT, 'artifacts', 'AutoPilotReactive.json'), 'utf8'));

const reactiveLasna = defineChain({
  id: 5318007,
  name: 'Reactive Lasna Testnet',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: [process.env.LASNA_RPC || 'https://lasna-rpc.rnk.dev/'] } },
});

const bp = createPublicClient({ chain: baseSepolia, transport: http(process.env.BASE_SEPOLIA_RPC || 'https://sepolia.base.org') });
const lp = createPublicClient({ chain: reactiveLasna, transport: http(process.env.LASNA_RPC || 'https://lasna-rpc.rnk.dev/') });
const ATTACKER = '0x000000000000000000000000000000000000dEaD';

test('AutoPilotVault live state confirms 2 completed rebalances and positive balances', async () => {
  const [rebalCount, targetBps, portfolio] = await Promise.all([
    bp.readContract({ address: res.vaultAddress, abi: vaultArt.abi, functionName: 'rebalanceCount' }),
    bp.readContract({ address: res.vaultAddress, abi: vaultArt.abi, functionName: 'targetWethBps' }),
    bp.readContract({ address: res.vaultAddress, abi: vaultArt.abi, functionName: 'currentPortfolioUsdcValue' }),
  ]);
  assert.ok(rebalCount >= 2n, `Expected >= 2 rebalances, got ${rebalCount}`);
  assert.equal(targetBps, 5000);
  assert.ok(portfolio[0] > 0n && portfolio[1] > 0n, 'Vault should hold both WETH and USDC');
});

test('AutoPilotVault rejects unauthorized rebalance and unauthorized withdrawAll', async () => {
  await assert.rejects(
    bp.simulateContract({ address: res.vaultAddress, abi: vaultArt.abi, functionName: 'rebalance', args: [res.reactiveAddress, 170000, 66154000n, 1796150000n], account: ATTACKER }),
    /NotAuthorized/
  );
  await assert.rejects(
    bp.simulateContract({ address: res.vaultAddress, abi: vaultArt.abi, functionName: 'withdrawAll', account: ATTACKER }),
    /OnlyOwner/
  );
});

test('AutoPilotReactive on Lasna is subscribed and dispatched >= 2 rebalances', async () => {
  const [subscribed, dispatched, swaps] = await Promise.all([
    lp.readContract({ address: res.reactiveAddress, abi: reactiveArt.abi, functionName: 'subscribed' }),
    lp.readContract({ address: res.reactiveAddress, abi: reactiveArt.abi, functionName: 'rebalancesDispatched' }),
    lp.readContract({ address: res.reactiveAddress, abi: reactiveArt.abi, functionName: 'swapsObserved' }),
  ]);
  assert.equal(subscribed, true);
  assert.ok(dispatched >= 2n);
  assert.ok(swaps >= 2n);
});

test('AutoPilotReactive rejects non-SYSTEM react() call', async () => {
  await assert.rejects(
    lp.simulateContract({
      address: res.reactiveAddress, abi: reactiveArt.abi, functionName: 'react',
      args: [{ chainId: 84532n, contractAddress: res.uniswapV3Pool, topic0: 0n, topic1: 0n, topic2: 0n, topic3: 0n, data: '0x', blockNumber: 1n, opCode: 0n, blockHash: 0n, txHash: 0n, logIndex: 0n }],
      account: ATTACKER,
    }),
    /NotAuthorized/
  );
});
