// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {SafeTransfer} from "../lib/SafeTransfer.sol";
import {TransientReentrancyGuard} from "../lib/TransientReentrancyGuard.sol";

/// @title MiniAMM
/// @notice DEMO / TESTNET ONLY. A two-token constant-product pool (x * y = k) with a 0.3% input fee.
///         It is the solver's reference price and the demo's "market"; EbbSettlement never calls it.
/// @dev Liquidity is a permanent donation (no LP shares, no removal): this is a price oracle for a demo, not
///      a venue for real funds. Inputs are measured by balance delta, so fee-on-transfer tokens are priced
///      on what actually arrived.
contract MiniAMM is TransientReentrancyGuard {
    /// @notice Liquidity was added.
    event LiquidityAdded(address indexed provider, uint256 amount0, uint256 amount1);
    /// @notice A swap executed.
    event Swap(
        address indexed sender,
        address indexed tokenIn,
        uint256 amountIn,
        uint256 amountOut,
        address indexed to
    );

    /// @notice A guarded function was re-entered.
    error Reentrancy();
    /// @notice The token is neither token0 nor token1.
    error UnknownToken();
    /// @notice Zero input, zero output, or an empty pool.
    error ZeroAmount();
    /// @notice The output is below the caller's minimum.
    error SlippageExceeded(uint256 amountOut, uint256 minOut);
    /// @notice The two tokens are identical or zero.
    error InvalidPair();
    /// @notice `to` is zero or the pool.
    error InvalidReceiver();

    /// @notice First token of the pair.
    address public immutable token0;
    /// @notice Second token of the pair.
    address public immutable token1;
    /// @notice Tracked reserve of token0.
    uint256 public reserve0;
    /// @notice Tracked reserve of token1.
    uint256 public reserve1;

    /// @dev Fee numerator/denominator: amountIn * 997 / 1000 counts towards the price.
    uint256 private constant FEE_NUM = 997;
    uint256 private constant FEE_DEN = 1000;

    /// @param tokenA One token of the pair.
    /// @param tokenB The other token.
    constructor(address tokenA, address tokenB) {
        if (tokenA == tokenB || tokenA == address(0) || tokenB == address(0)) revert InvalidPair();
        token0 = tokenA;
        token1 = tokenB;
    }

    /// @notice Pulls `amount0` of token0 and `amount1` of token1 from the caller into the pool.
    /// @dev There is no proportionality check: the first deposit sets the price, later ones may move it.
    function addLiquidity(uint256 amount0, uint256 amount1) external nonReentrant {
        if (amount0 == 0 && amount1 == 0) revert ZeroAmount();
        uint256 in0 = amount0 == 0 ? 0 : _pull(token0, amount0);
        uint256 in1 = amount1 == 0 ? 0 : _pull(token1, amount1);
        reserve0 += in0;
        reserve1 += in1;
        // Amounts are only known after the measured pulls; the function holds the reentrancy lock.
        // forge-lint: disable-next-line(reentrancy-events)
        emit LiquidityAdded(msg.sender, in0, in1);
    }

    /// @notice Both tracked reserves, `(reserve0, reserve1)`, ordered as `(token0, token1)`.
    function reserves() external view returns (uint256, uint256) {
        return (reserve0, reserve1);
    }

    /// @notice Output for swapping `amountIn` of `tokenIn` at the current reserves (0.3% fee on input).
    function getAmountOut(address tokenIn, uint256 amountIn) public view returns (uint256) {
        (uint256 reserveIn, uint256 reserveOut) = _reserves(tokenIn);
        return _amountOut(amountIn, reserveIn, reserveOut);
    }

    /// @notice Swaps `amountIn` of `tokenIn` for the other token, sending at least `minOut` to `to`.
    /// @return amountOut The output sent to `to`.
    function swap(address tokenIn, uint256 amountIn, uint256 minOut, address to)
        external
        nonReentrant
        returns (uint256 amountOut)
    {
        if (to == address(0) || to == address(this)) revert InvalidReceiver();
        if (amountIn == 0) revert ZeroAmount();
        bool zeroForOne = tokenIn == token0;
        if (!zeroForOne && tokenIn != token1) revert UnknownToken();
        (uint256 reserveIn, uint256 reserveOut) = zeroForOne ? (reserve0, reserve1) : (reserve1, reserve0);

        uint256 received = _pull(tokenIn, amountIn);
        amountOut = _amountOut(received, reserveIn, reserveOut);
        if (amountOut < minOut) revert SlippageExceeded(amountOut, minOut);

        if (zeroForOne) {
            reserve0 = reserveIn + received;
            reserve1 = reserveOut - amountOut;
        } else {
            reserve1 = reserveIn + received;
            reserve0 = reserveOut - amountOut;
        }
        // `received` is only known after the measured pull; the function holds the reentrancy lock.
        // forge-lint: disable-next-line(reentrancy-events)
        emit Swap(msg.sender, tokenIn, received, amountOut, to);
        SafeTransfer.safeTransfer(zeroForOne ? token1 : token0, to, amountOut);
    }

    function _reserves(address tokenIn) private view returns (uint256 reserveIn, uint256 reserveOut) {
        if (tokenIn == token0) return (reserve0, reserve1);
        if (tokenIn == token1) return (reserve1, reserve0);
        revert UnknownToken();
    }

    /// @dev out = in*997*rOut / (rIn*1000 + in*997), rounded down (pool-favourable). Reverts on a zero result.
    function _amountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut)
        private
        pure
        returns (uint256 out)
    {
        if (amountIn == 0 || reserveIn == 0 || reserveOut == 0) revert ZeroAmount();
        uint256 inWithFee = amountIn * FEE_NUM;
        out = (inWithFee * reserveOut) / (reserveIn * FEE_DEN + inWithFee);
        if (out == 0) revert ZeroAmount();
    }

    function _pull(address token, uint256 amount) private returns (uint256 received) {
        uint256 before = SafeTransfer.balanceOf(token, address(this));
        SafeTransfer.safeTransferFrom(token, msg.sender, address(this), amount);
        received = SafeTransfer.balanceOf(token, address(this)) - before;
    }
}
