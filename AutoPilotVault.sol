// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractCallback } from "../reactive-omni/lib/reactive-lib-omni/src/base/AbstractCallback.sol";
import { IPayable } from "../reactive-omni/lib/reactive-lib-omni/src/interfaces/IPayable.sol";

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

interface IWETH9 is IERC20 {
    function deposit() external payable;
}

interface ISwapRouter02 {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata params)
        external
        payable
        returns (uint256 amountOut);
}

interface IUniswapV3Pool {
    function slot0()
        external
        view
        returns (
            uint160 sqrtPriceX96,
            int24 tick,
            uint16 observationIndex,
            uint16 observationCardinality,
            uint16 observationCardinalityNext,
            uint8 feeProtocol,
            bool unlocked
        );
}

/// @title AutoPilotVault
/// @notice Set-It-and-Forget-It Automated Portfolio Rebalancer on Base Sepolia (WETH/USDC on real Uniswap V3).
///         Maintains a user-defined target allocation (e.g. 50% WETH / 50% USDC) automatically via Reactive Omni callbacks.
contract AutoPilotVault is AbstractCallback {
    address public immutable OWNER;
    IWETH9 public immutable WETH;
    IERC20 public immutable USDC;
    ISwapRouter02 public immutable SWAP_ROUTER;
    IUniswapV3Pool public immutable POOL;
    uint24 public immutable POOL_FEE;

    uint16 public targetWethBps;       // e.g. 5000 = 50% WETH / 50% USDC
    int24 public driftThresholdTicks;  // e.g. 50 ticks drift triggers rebalance
    uint256 public cooldownSeconds;    // timestamp-based cooldown (Base Sepolia 200ms block compliant)
    uint256 public lastRebalanceAt;
    uint256 public rebalanceCount;
    uint256 private _locked = 1;

    event ConfigUpdated(
        uint16 targetWethBps,
        int24 driftThresholdTicks,
        uint256 cooldownSeconds,
        int24 anchorTick
    );

    event Rebalanced(
        uint256 indexed rebalanceId,
        bool soldWeth,
        uint256 amountIn,
        uint256 amountOut,
        int24 triggerTick,
        uint256 wethBalAfter,
        uint256 usdcBalAfter,
        uint256 originBlock,
        uint256 executedBlock,
        uint256 latencySeconds
    );

    error OnlyOwner();
    error ReentrantCall();
    error InvalidConfig();
    error CooldownActive();
    error EmptyVault();
    error AlreadyBalanced();

    modifier onlyOwner() {
        if (msg.sender != OWNER) revert OnlyOwner();
        _;
    }

    modifier nonReentrant() {
        if (_locked != 1) revert ReentrantCall();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(
        IPayable callbackProxy_,
        address callbackSender_,
        address weth_,
        address usdc_,
        address swapRouter_,
        address pool_,
        uint24 poolFee_,
        uint16 targetWethBps_,
        int24 driftThresholdTicks_,
        uint256 cooldownSeconds_
    ) payable AbstractCallback(callbackProxy_, callbackSender_) {
        if (targetWethBps_ == 0 || targetWethBps_ >= 10_000 || driftThresholdTicks_ <= 0) {
            revert InvalidConfig();
        }
        OWNER = msg.sender;
        WETH = IWETH9(weth_);
        USDC = IERC20(usdc_);
        SWAP_ROUTER = ISwapRouter02(swapRouter_);
        POOL = IUniswapV3Pool(pool_);
        POOL_FEE = poolFee_;

        targetWethBps = targetWethBps_;
        driftThresholdTicks = driftThresholdTicks_;
        cooldownSeconds = cooldownSeconds_;
    }

    /// @notice Deposit ETH (wrapped to WETH) + USDC into the personal rebalancer vault.
    function depositPortfolio(uint256 usdcAmount) external payable onlyOwner nonReentrant {
        if (msg.value > 0) {
            WETH.deposit{ value: msg.value }();
        }
        if (usdcAmount > 0) {
            require(USDC.transferFrom(msg.sender, address(this), usdcAmount), "USDC transfer failed");
        }
        (, int24 curTick,,,,,) = POOL.slot0();
        emit ConfigUpdated(targetWethBps, driftThresholdTicks, cooldownSeconds, curTick);
    }

    /// @notice Update target ratio, drift threshold, or timestamp cooldown.
    function updateConfig(
        uint16 newTargetWethBps,
        int24 newDriftThresholdTicks,
        uint256 newCooldownSeconds
    ) external onlyOwner {
        if (newTargetWethBps == 0 || newTargetWethBps >= 10_000 || newDriftThresholdTicks <= 0) {
            revert InvalidConfig();
        }
        targetWethBps = newTargetWethBps;
        driftThresholdTicks = newDriftThresholdTicks;
        cooldownSeconds = newCooldownSeconds;
        (, int24 curTick,,,,,) = POOL.slot0();
        emit ConfigUpdated(newTargetWethBps, newDriftThresholdTicks, newCooldownSeconds, curTick);
    }

    /// @notice Compute current WETH value in USDC raw units (6 decimals) from live Uniswap V3 slot0().
    function currentPortfolioUsdcValue()
        public
        view
        returns (uint256 wethBal, uint256 usdcBal, uint256 wethValueInUsdc, uint256 priceX64)
    {
        wethBal = WETH.balanceOf(address(this));
        usdcBal = USDC.balanceOf(address(this));
        (uint160 sqrtPriceX96,,,,,,) = POOL.slot0();
        // pool token0 = USDC (6 dec), token1 = WETH (18 dec) => sqrtPriceX96 = sqrt(weth_wei / usdc_raw) * 2^96
        uint256 sp = uint256(sqrtPriceX96) >> 32;
        priceX64 = (sp * sp) >> 64; // (weth_wei / usdc_raw) * 2^64
        wethValueInUsdc = priceX64 > 0 ? (wethBal << 64) / priceX64 : 0;
    }

    /// @notice Executed automatically via Reactive Network callback when Uniswap V3 tick drifts past threshold.
    function rebalance(
        address callbackSender,
        int24 triggerTick,
        uint256 originBlock,
        uint256 originTimestamp
    ) external nonReentrant onlyServiceProvider onlyCallbackSender(callbackSender) {
        if (block.timestamp < lastRebalanceAt + cooldownSeconds) revert CooldownActive();

        (uint256 wethBal, uint256 usdcBal, uint256 wethValueInUsdc, uint256 priceX64) =
            currentPortfolioUsdcValue();
        uint256 totalUsdc = usdcBal + wethValueInUsdc;
        if (totalUsdc == 0) revert EmptyVault();

        uint256 targetWethUsdc = (totalUsdc * targetWethBps) / 10_000;
        bool soldWeth;
        uint256 amountIn;
        uint256 amountOut;

        if (wethValueInUsdc > targetWethUsdc) {
            // WETH is overweight (rallied) -> Sell excess WETH into USDC ("Sell High")
            uint256 excessUsdc = wethValueInUsdc - targetWethUsdc;
            amountIn = (excessUsdc * priceX64) >> 64;
            if (amountIn > wethBal) amountIn = wethBal;
            if (amountIn == 0) revert AlreadyBalanced();

            soldWeth = true;
            WETH.approve(address(SWAP_ROUTER), amountIn);
            amountOut = SWAP_ROUTER.exactInputSingle(
                ISwapRouter02.ExactInputSingleParams({
                    tokenIn: address(WETH),
                    tokenOut: address(USDC),
                    fee: POOL_FEE,
                    recipient: address(this),
                    amountIn: amountIn,
                    amountOutMinimum: 0,
                    sqrtPriceLimitX96: 0
                })
            );
        } else if (targetWethUsdc > wethValueInUsdc) {
            // WETH is underweight (dipped) -> Buy WETH using excess USDC ("Buy Low")
            amountIn = targetWethUsdc - wethValueInUsdc;
            if (amountIn > usdcBal) amountIn = usdcBal;
            if (amountIn == 0) revert AlreadyBalanced();

            soldWeth = false;
            USDC.approve(address(SWAP_ROUTER), amountIn);
            amountOut = SWAP_ROUTER.exactInputSingle(
                ISwapRouter02.ExactInputSingleParams({
                    tokenIn: address(USDC),
                    tokenOut: address(WETH),
                    fee: POOL_FEE,
                    recipient: address(this),
                    amountIn: amountIn,
                    amountOutMinimum: 0,
                    sqrtPriceLimitX96: 0
                })
            );
        } else {
            revert AlreadyBalanced();
        }

        lastRebalanceAt = block.timestamp;
        rebalanceCount += 1;
        uint256 latency = block.timestamp >= originTimestamp ? block.timestamp - originTimestamp : 0;

        emit Rebalanced(
            rebalanceCount,
            soldWeth,
            amountIn,
            amountOut,
            triggerTick,
            WETH.balanceOf(address(this)),
            USDC.balanceOf(address(this)),
            originBlock,
            block.number,
            latency
        );
    }

    /// @notice Non-custodial instant exit: withdraw all WETH & USDC back to owner.
    function withdrawAll() external onlyOwner nonReentrant {
        uint256 w = WETH.balanceOf(address(this));
        uint256 u = USDC.balanceOf(address(this));
        if (w > 0) require(WETH.transfer(OWNER, w), "WETH withdraw failed");
        if (u > 0) require(USDC.transfer(OWNER, u), "USDC withdraw failed");
    }

    function coverDebt() external {
        _coverDebt();
    }
}
