// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IEbbSettlement} from "../interfaces/IEbbSettlement.sol";

/// @title OrderLib
/// @notice Order hashing, validity rules and Dutch-auction pricing (SPEC §1).
library OrderLib {
    /// @notice keccak256 of the canonical order type string.
    bytes32 internal constant ORDER_TYPEHASH = keccak256(
        "EbbOrder(address maker,address sellToken,address buyToken,address recipient,uint128 sellAmount,"
        "uint128 startBuyAmount,uint128 endBuyAmount,uint40 startTime,uint40 endTime,uint40 deadline,"
        "address exclusiveFiller,uint40 exclusivityEnd,uint32 epoch,bool partiallyFillable,uint256 salt)"
    );

    /// @notice `keccak256(abi.encode(ORDER_TYPEHASH, maker, sellToken, ..., salt))`.
    /// @dev `Order` has only static members, so `abi.encode(ORDER_TYPEHASH, order)` is byte-identical to encoding
    ///      the fields one by one (every member padded to 32 bytes, no offsets). A test pins this equivalence.
    function hash(IEbbSettlement.Order calldata order) internal pure returns (bytes32) {
        return keccak256(abi.encode(ORDER_TYPEHASH, order));
    }

    /// @notice SPEC §1 validity: `maker != 0`, `sellToken != buyToken`, `sellAmount > 0`,
    ///         `0 < endBuyAmount <= startBuyAmount`, `startTime <= endTime <= deadline`.
    function isValid(IEbbSettlement.Order calldata order) internal pure returns (bool) {
        return order.maker != address(0) && order.sellToken != order.buyToken && order.sellAmount != 0
            && order.endBuyAmount != 0 && order.endBuyAmount <= order.startBuyAmount
            && order.startTime <= order.endTime && order.endTime <= order.deadline;
    }

    /// @notice Buy amount owed for the full `sellAmount` at time `t`.
    function decayed(IEbbSettlement.Order calldata order, uint256 t) internal pure returns (uint256) {
        return decay(order.startBuyAmount, order.endBuyAmount, order.startTime, order.endTime, t);
    }

    /// @notice Buy amount owed for `sellFill` at time `t`: `ceil(sellFill * decayed(t) / sellAmount)`.
    function buyOwed(IEbbSettlement.Order calldata order, uint256 sellFill, uint256 t)
        internal
        pure
        returns (uint256)
    {
        return mulDivUp(sellFill, decayed(order, t), order.sellAmount);
    }

    /// @notice Linear decay from `startBuy` to `endBuy`, rounded up (only the subtracted part is floored).
    /// @dev `t >= endTime` is checked first, so `startTime == endTime` never divides by zero. Requires
    ///      `endBuy <= startBuy` and `startTime <= endTime` (guaranteed for valid orders; checked arithmetic
    ///      reverts otherwise). With 128-bit amounts and 40-bit times the product cannot overflow.
    function decay(uint256 startBuy, uint256 endBuy, uint256 startTime, uint256 endTime, uint256 t)
        internal
        pure
        returns (uint256)
    {
        if (t >= endTime) return endBuy;
        if (t <= startTime) return startBuy;
        return startBuy - ((startBuy - endBuy) * (t - startTime)) / (endTime - startTime);
    }

    /// @notice `ceil(a * b / d)`. Requires `d > 0` and `a * b` to fit in 256 bits (true for 128-bit inputs).
    function mulDivUp(uint256 a, uint256 b, uint256 d) internal pure returns (uint256) {
        uint256 p = a * b;
        unchecked {
            // d > 0 is a precondition; p / d and p % d cannot overflow.
            return p / d + (p % d == 0 ? 0 : 1);
        }
    }
}
