// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title SafeTransfer
/// @notice Minimal ERC-20 call helpers that tolerate tokens returning no value and reject everything else
///         that is not an unambiguous success.
/// @dev A call succeeds only if it did not revert AND either
///        - it returned nothing and the token has code (no-return tokens such as USDT), or
///        - it returned at least 32 bytes whose first word is exactly 1 (`true`).
///      A `false` return, a short return, or a codeless "token" all revert `TransferFailed()`.
///      Return data is copied into scratch space only (at most 32 bytes), so a token cannot return-bomb us.
library SafeTransfer {
    /// @notice A token call failed, returned false, or the token has no code.
    error TransferFailed();

    /// @notice `token.transfer(to, amount)` with the checks above.
    function safeTransfer(address token, address to, uint256 amount) internal {
        bool ok;
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            mstore(ptr, shl(224, 0xa9059cbb)) // transfer(address,uint256)
            mstore(add(ptr, 0x04), and(to, 0xffffffffffffffffffffffffffffffffffffffff))
            mstore(add(ptr, 0x24), amount)
            ok := call(gas(), token, 0, ptr, 0x44, 0, 0x20)
            ok := _checkReturn(ok, token)

            function _checkReturn(success, tkn) -> result {
                switch returndatasize()
                case 0 { result := and(success, gt(extcodesize(tkn), 0)) }
                default { result := and(success, and(gt(returndatasize(), 0x1f), eq(mload(0), 1))) }
            }
        }
        if (!ok) revert TransferFailed();
    }

    /// @notice `token.transferFrom(from, to, amount)` with the checks above.
    function safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        bool ok;
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            mstore(ptr, shl(224, 0x23b872dd)) // transferFrom(address,address,uint256)
            mstore(add(ptr, 0x04), and(from, 0xffffffffffffffffffffffffffffffffffffffff))
            mstore(add(ptr, 0x24), and(to, 0xffffffffffffffffffffffffffffffffffffffff))
            mstore(add(ptr, 0x44), amount)
            ok := call(gas(), token, 0, ptr, 0x64, 0, 0x20)
            ok := _checkReturn(ok, token)

            function _checkReturn(success, tkn) -> result {
                switch returndatasize()
                case 0 { result := and(success, gt(extcodesize(tkn), 0)) }
                default { result := and(success, and(gt(returndatasize(), 0x1f), eq(mload(0), 1))) }
            }
        }
        if (!ok) revert TransferFailed();
    }

    /// @notice `token.balanceOf(account)`; reverts `TransferFailed()` if the call fails or returns < 32 bytes.
    function balanceOf(address token, address account) internal view returns (uint256 bal) {
        bool ok;
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            mstore(ptr, shl(224, 0x70a08231)) // balanceOf(address)
            mstore(add(ptr, 0x04), and(account, 0xffffffffffffffffffffffffffffffffffffffff))
            // Two statements on purpose: Yul evaluates arguments right to left, so returndatasize() must be
            // read only after the call has returned.
            ok := staticcall(gas(), token, ptr, 0x24, 0, 0x20)
            ok := and(ok, gt(returndatasize(), 0x1f))
            bal := mload(0)
        }
        if (!ok) revert TransferFailed();
    }
}
