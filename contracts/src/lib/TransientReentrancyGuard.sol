// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title TransientReentrancyGuard
/// @notice A single-slot reentrancy lock in EIP-1153 transient storage (TSTORE/TLOAD, live on QoreChain).
/// @dev The lock clears itself at the end of the transaction even if a guarded call reverts mid-way, and costs
///      ~200 gas instead of the ~5k+ of a storage lock. Reverts with the selector of `Reentrancy()`, which the
///      inheriting contract declares (so that it appears in its ABI exactly once).
abstract contract TransientReentrancyGuard {
    /// @dev keccak256("ebb.settlement.reentrancy"). A fixed, collision-free slot in the transient space.
    uint256 private constant _LOCK_SLOT = 0xb2680fabd76f9367cda9b1c72b1f003abbea8d0f5ddf82020672e7aab286a2d9;
    /// @dev bytes4(keccak256("Reentrancy()")).
    uint256 private constant _REENTRANCY_SELECTOR = 0xab143c06;

    modifier nonReentrant() {
        assembly ("memory-safe") {
            if tload(_LOCK_SLOT) {
                mstore(0, shl(224, _REENTRANCY_SELECTOR))
                revert(0, 4)
            }
            tstore(_LOCK_SLOT, 1)
        }
        _;
        assembly ("memory-safe") {
            tstore(_LOCK_SLOT, 0)
        }
    }
}
