import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('file:///e:/try/reactive-omni/package.json');
require('dotenv').config({ path: 'e:/try/reactive-omni/.env' });
const viem = require('viem');
const { privateKeyToAccount } = require('viem/accounts');
const { baseSepolia } = require('viem/chains');

const {
  createPublicClient,
  createWalletClient,
  defineChain,
  formatEther,
  formatUnits,
  http,
  parseAbi,
  parseAbiItem,
  parseEther,
} = viem;

const reactiveLasna = defineChain({
  id: 5318007,
  name: 'Reactive Lasna Testnet',
  nativeCurrency: { name: 'lREACT', symbol: 'lREACT', decimals: 18 },
  rpcUrls: { default: { http: [process.env.LASNA_RPC || 'https://lasna-rpc.rnk.dev/'] } },
});

const ROOT = path.resolve('e:/try/autopilot-omni');
const BASE_CALLBACK_PROXY = '0x476F44b11F5C942c58f4c8E3d0300E5710743585';
const BASE_LREACT_FAUCET = '0x2afaFD298b23b62760711756088F75B7409f5967';
const WETH = '0x4200000000000000000000000000000000000006';
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const SWAP_ROUTER02 = '0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4';
const UNIV3_POOL = '0x94bfc0574FF48E92cE43d495376C477B1d0EEeC0';
const POOL_FEE = 500;

const ERC20_ABI = parseAbi([
  'function approve(address spender, uint256 amount) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
]);
const POOL_ABI = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)',
]);
const ROUTER_ABI = parseAbi([
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256 amountOut)',
]);
const REBALANCED_EVENT = parseAbiItem(
  'event Rebalanced(uint256 indexed rebalanceId, bool soldWeth, uint256 amountIn, uint256 amountOut, int24 triggerTick, uint256 wethBalAfter, uint256 usdcBalAfter, uint256 originBlock, uint256 executedBlock, uint256 latencySeconds)'
);

function loadArt(name) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'artifacts', `${name}.json`), 'utf8'));
}

async function getTick(bp) {
  const s0 = await bp.readContract({ address: UNIV3_POOL, abi: POOL_ABI, functionName: 'slot0' });
  return Number(s0[1]);
}

async function waitRebalance(bp, vaultAddr, fromBlock) {
  for (let i = 0; i < 80; i++) {
    const logs = await bp.getLogs({ address: vaultAddr, event: REBALANCED_EVENT, fromBlock });
    if (logs.length > 0) return logs[0];
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('Timed out waiting for Rebalanced callback');
}

async function main() {
  const account = privateKeyToAccount(process.env.PRIVATE_KEY);
  const bp = createPublicClient({ chain: baseSepolia, transport: http(process.env.BASE_SEPOLIA_RPC) });
  const bw = createWalletClient({ account, chain: baseSepolia, transport: http(process.env.BASE_SEPOLIA_RPC) });
  const lp = createPublicClient({ chain: reactiveLasna, transport: http(process.env.LASNA_RPC) });
  const lw = createWalletClient({ account, chain: reactiveLasna, transport: http(process.env.LASNA_RPC) });

  let lasnaBal = await lp.getBalance({ address: account.address });
  if (lasnaBal < parseEther('0.35')) {
    console.log('Topping up Lasna lREACT via Base Sepolia faucet (0.005 ETH -> 0.5 lREACT)...');
    const ftx = await bw.sendTransaction({ to: BASE_LREACT_FAUCET, value: parseEther('0.005') });
    await bp.waitForTransactionReceipt({ hash: ftx });
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      lasnaBal = await lp.getBalance({ address: account.address });
      if (lasnaBal >= parseEther('0.35')) break;
    }
  }
  console.log('Base ETH:', formatEther(await bp.getBalance({ address: account.address })), '| Lasna lREACT:', formatEther(lasnaBal));

  const vaultArt = loadArt('AutoPilotVault');
  const reactiveArt = loadArt('AutoPilotReactive');
  const lasnaGasPrice = await lp.getGasPrice();

  // 1. Deploy AutoPilotReactive on Lasna
  console.log('\n1. Deploying AutoPilotReactive on Reactive Lasna...');
  const rTx = await lw.deployContract({
    abi: reactiveArt.abi,
    bytecode: reactiveArt.bytecode,
    args: [UNIV3_POOL],
    value: parseEther('0.25'),
    type: 'legacy',
    gasPrice: lasnaGasPrice,
  });
  const rRec = await lp.waitForTransactionReceipt({ hash: rTx });
  const reactiveAddr = rRec.contractAddress;
  console.log('AutoPilotReactive:', reactiveAddr, 'tx:', rTx);

  // 2. Deploy AutoPilotVault on Base Sepolia (50% WETH / 50% USDC target, 5-tick drift threshold, 2s cooldown)
  console.log('\n2. Deploying AutoPilotVault on Base Sepolia...');
  const vTx = await bw.deployContract({
    abi: vaultArt.abi,
    bytecode: vaultArt.bytecode,
    args: [BASE_CALLBACK_PROXY, reactiveAddr, WETH, USDC, SWAP_ROUTER02, UNIV3_POOL, POOL_FEE, 5000, 5, 2n],
    value: parseEther('0.004'),
  });
  const vRec = await bp.waitForTransactionReceipt({ hash: vTx });
  const vaultAddr = vRec.contractAddress;
  console.log('AutoPilotVault:', vaultAddr, 'tx:', vTx);

  // 3. Subscribe AutoPilotReactive to Uniswap V3 Pool + Vault
  const initTick = await getTick(bp);
  console.log('\n3. Subscribing AutoPilotReactive (initialTick =', initTick, ')...');
  const subTx = await lw.writeContract({
    address: reactiveAddr,
    abi: reactiveArt.abi,
    functionName: 'configureAndSubscribe',
    args: [vaultAddr, initTick, 5, 2n],
    type: 'legacy',
    gasPrice: lasnaGasPrice,
  });
  await lp.waitForTransactionReceipt({ hash: subTx });
  console.log('Subscribe tx:', subTx);

  // 4. Deposit initial 50/50-ish portfolio (0.0005 ETH -> WETH + 10 USDC)
  console.log('\n4. Funding AutoPilotVault portfolio (0.0005 ETH + 10 USDC)...');
  const appTx = await bw.writeContract({
    address: USDC,
    abi: ERC20_ABI,
    functionName: 'approve',
    args: [vaultAddr, 100_000_000n],
  });
  await bp.waitForTransactionReceipt({ hash: appTx });

  const depTx = await bw.writeContract({
    address: vaultAddr,
    abi: vaultArt.abi,
    functionName: 'depositPortfolio',
    args: [10_000_000n], // 10 USDC
    value: parseEther('0.0005'),
  });
  await bp.waitForTransactionReceipt({ hash: depTx });
  console.log('Portfolio deposited tx:', depTx);
  await new Promise((r) => setTimeout(r, 3000));

  const rebalances = [];

  // 5. Market Move #1: WETH rallies (buy WETH with 20 USDC -> tick drops -> WETH becomes overweight -> AutoPilot sells excess WETH for USDC!)
  console.log('\n5. Market Move #1 (WETH rallies -> Sell High Rebalance)...');
  const t1 = Date.now();
  const swap1Tx = await bw.writeContract({
    address: SWAP_ROUTER02,
    abi: ROUTER_ABI,
    functionName: 'exactInputSingle',
    args: [{ tokenIn: USDC, tokenOut: WETH, fee: POOL_FEE, recipient: account.address, amountIn: 20_000_000n, amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
  });
  const swap1Rec = await bp.waitForTransactionReceipt({ hash: swap1Tx });
  const t1Conf = Date.now();
  const cb1 = await waitRebalance(bp, vaultAddr, swap1Rec.blockNumber);
  const t1Cb = Date.now();
  rebalances.push({
    type: cb1.args.soldWeth ? 'Sell High (WETH -> USDC)' : 'Buy Low (USDC -> WETH)',
    originSwapTx: swap1Tx,
    rebalanceCallbackTx: cb1.transactionHash,
    amountIn: cb1.args.soldWeth ? formatEther(cb1.args.amountIn) + ' WETH' : formatUnits(cb1.args.amountIn, 6) + ' USDC',
    amountOut: cb1.args.soldWeth ? formatUnits(cb1.args.amountOut, 6) + ' USDC' : formatEther(cb1.args.amountOut) + ' WETH',
    wethAfter: formatEther(cb1.args.wethBalAfter) + ' WETH',
    usdcAfter: formatUnits(cb1.args.usdcBalAfter, 6) + ' USDC',
    blockDelta: Number(cb1.args.executedBlock - cb1.args.originBlock),
    wallClockMs: t1Cb - t1Conf,
  });
  console.log('REBALANCE #1 DONE:', rebalances[0]);

  await new Promise((r) => setTimeout(r, 3500));

  // 6. Market Move #2: WETH dips (sell 0.0008 WETH -> tick rises -> WETH becomes underweight -> AutoPilot buys WETH with USDC!)
  console.log('\n6. Market Move #2 (WETH dips -> Buy Low Rebalance)...');
  const swap2Tx = await bw.writeContract({
    address: SWAP_ROUTER02,
    abi: ROUTER_ABI,
    functionName: 'exactInputSingle',
    args: [{ tokenIn: WETH, tokenOut: USDC, fee: POOL_FEE, recipient: account.address, amountIn: parseEther('0.0008'), amountOutMinimum: 0n, sqrtPriceLimitX96: 0n }],
  });
  const swap2Rec = await bp.waitForTransactionReceipt({ hash: swap2Tx });
  const t2Conf = Date.now();
  const cb2 = await waitRebalance(bp, vaultAddr, swap2Rec.blockNumber);
  const t2Cb = Date.now();
  rebalances.push({
    type: cb2.args.soldWeth ? 'Sell High (WETH -> USDC)' : 'Buy Low (USDC -> WETH)',
    originSwapTx: swap2Tx,
    rebalanceCallbackTx: cb2.transactionHash,
    amountIn: cb2.args.soldWeth ? formatEther(cb2.args.amountIn) + ' WETH' : formatUnits(cb2.args.amountIn, 6) + ' USDC',
    amountOut: cb2.args.soldWeth ? formatUnits(cb2.args.amountOut, 6) + ' USDC' : formatEther(cb2.args.amountOut) + ' WETH',
    wethAfter: formatEther(cb2.args.wethBalAfter) + ' WETH',
    usdcAfter: formatUnits(cb2.args.usdcBalAfter, 6) + ' USDC',
    blockDelta: Number(cb2.args.executedBlock - cb2.args.originBlock),
    wallClockMs: t2Cb - t2Conf,
  });
  console.log('REBALANCE #2 DONE:', rebalances[1]);

  const results = {
    project: 'AutoPilot Omni',
    track: 'Set It and Forget It',
    deployer: account.address,
    uniswapV3Pool: UNIV3_POOL,
    reactiveAddress: reactiveAddr,
    reactiveDeployTx: rTx,
    vaultAddress: vaultAddr,
    vaultDeployTx: vTx,
    subscribeTx: subTx,
    depositTx: depTx,
    rebalances,
  };
  fs.writeFileSync(path.join(ROOT, 'autopilot_results.json'), JSON.stringify(results, null, 2));
  console.log('\n=== AUTOPILOT OMNI LIVE DEMO COMPLETE ===');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
