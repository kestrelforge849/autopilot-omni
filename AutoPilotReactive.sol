// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractReactive } from "../reactive-omni/lib/reactive-lib-omni/src/base/AbstractReactive.sol";
import { ISystemContract } from "../reactive-omni/lib/reactive-lib-omni/src/interfaces/ISystemContract.sol";

/// @title AutoPilotReactive
/// @notice Reactive contract on Lasna Testnet monitoring real Base Sepolia Uniswap V3 Swap events
///         and automatically triggering portfolio rebalances whenever price drifts past the user's threshold.
contract AutoPilotReactive is AbstractReactive {
    uint256 public constant BASE_SEPOLIA_CHAIN_ID = 84532;
    uint64 public constant CALLBACK_GAS_LIMIT = 800_000;

    uint256 private constant UNISWAP_V3_SWAP_TOPIC0 =
        uint256(keccak256("Swap(address,address,int256,int256,uint160,uint128,int24)"));
    uint256 private constant CONFIG_UPDATED_TOPIC0 =
        uint256(keccak256("ConfigUpdated(uint16,int24,uint256,int24)"));

    address public immutable OWNER;
    address public immutable UNISWAP_V3_POOL;
    address public vault;
    bool public subscribed;

    int24 public anchorTick;
    int24 public driftThresholdTicks;
    uint256 public cooldownSeconds;
    uint256 public lastTriggeredAt;
    bool public initialized;

    uint256 public swapsObserved;
    uint256 public rebalancesDispatched;

    event VaultSubscribed(address indexed vault, address indexed pool);
    event RebalanceDispatched(int24 oldAnchorTick, int24 newTick, uint256 originBlock, uint256 reactiveTimestamp);

    error OnlyOwner();
    error AlreadyConfigured();
    error InvalidVault();

    constructor(address uniswapV3Pool_) payable {
        OWNER = msg.sender;
        UNISWAP_V3_POOL = uniswapV3Pool_;
    }

    function configureAndSubscribe(address vault_, int24 initialTick_, int24 driftThreshold_, uint256 cooldownSec_)
        external
    {
        if (msg.sender != OWNER) revert OnlyOwner();
        if (subscribed) revert AlreadyConfigured();
        if (vault_ == address(0)) revert InvalidVault();

        vault = vault_;
        anchorTick = initialTick_;
        driftThresholdTicks = driftThreshold_;
        cooldownSeconds = cooldownSec_;
        initialized = true;
        subscribed = true;

        emit VaultSubscribed(vault_, UNISWAP_V3_POOL);

        SYSTEM.subscribe(
            BASE_SEPOLIA_CHAIN_ID,
            UNISWAP_V3_POOL,
            UNISWAP_V3_SWAP_TOPIC0,
            REACTIVE_IGNORE,
            REACTIVE_IGNORE,
            REACTIVE_IGNORE
        );
        SYSTEM.subscribe(
            BASE_SEPOLIA_CHAIN_ID,
            vault_,
            CONFIG_UPDATED_TOPIC0,
            REACTIVE_IGNORE,
            REACTIVE_IGNORE,
            REACTIVE_IGNORE
        );
    }

    function react(LogRecord calldata log_) external override onlySystem {
        if (log_.contractAddress == vault && log_.topic0 == CONFIG_UPDATED_TOPIC0) {
            (, int24 newDrift, uint256 newCooldown, int24 newAnchor) =
                abi.decode(log_.data, (uint16, int24, uint256, int24));
            driftThresholdTicks = newDrift;
            cooldownSeconds = newCooldown;
            anchorTick = newAnchor;
            initialized = true;
            return;
        }

        if (log_.contractAddress == UNISWAP_V3_POOL && log_.topic0 == UNISWAP_V3_SWAP_TOPIC0) {
            if (!initialized) return;
            (, , , , int24 tick) = abi.decode(log_.data, (int256, int256, uint160, uint128, int24));
            swapsObserved += 1;

            int256 diff = int256(tick) - int256(anchorTick);
            uint256 absDiff = diff >= 0 ? uint256(diff) : uint256(-diff);

            if (absDiff >= uint256(int256(driftThresholdTicks)) && block.timestamp >= lastTriggeredAt + cooldownSeconds) {
                int24 prev = anchorTick;
                anchorTick = tick;
                lastTriggeredAt = block.timestamp;
                rebalancesDispatched += 1;

                bytes memory payload = abi.encodeWithSignature(
                    "rebalance(address,int24,uint256,uint256)",
                    address(0),
                    tick,
                    log_.blockNumber,
                    block.timestamp
                );

                SYSTEM.requestCallbackV_1_0(
                    ISystemContract.CallbackConfiguration_V_1_0({
                        chainId: BASE_SEPOLIA_CHAIN_ID,
                        recipient: vault,
                        gasLimit: CALLBACK_GAS_LIMIT,
                        payload: payload
                    })
                );

                emit RebalanceDispatched(prev, tick, log_.blockNumber, block.timestamp);
            }
        }
    }

    function coverDebt() external {
        _coverDebt();
    }
}
