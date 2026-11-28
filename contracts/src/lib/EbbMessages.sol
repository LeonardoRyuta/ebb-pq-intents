// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title EbbMessages
/// @notice Builds the exact bytes a maker's ML-DSA-87 key signs (SPEC §2), byte for byte:
///         `SIGNED = "qorechain-msg-v1|" || COSMOS_CHAIN_ID || "|" || DATA`.
/// @dev This is the ONLY on-chain place the message format lives; its TypeScript twin is
///      `packages/ebb-sdk/src/messages.ts`, and `test/CrossLang.t.sol` pins the two together.
///      DATA lines are joined with "\n" with no trailing newline; addresses and hashes are `0x` + lowercase
///      hex; integers are base-10 without leading zeros.
/// @dev Why `abi.encodePacked` is safe here although it packs several dynamic values: the output is never hashed
///      or split by the contract; it is the exact text the maker signs. Every variable field is fixed-width hex or
///      a decimal string, each is introduced by a distinct literal label ("chain:", "maker:", ...) on its own
///      line, and no field can contain a newline or a colon, so the line structure is unambiguous and two
///      different inputs never produce the same bytes (fuzzed in test/EbbMessages.t.sol).
library EbbMessages {
    bytes16 private constant HEX_DIGITS = "0123456789abcdef";

    /// @notice `"qorechain-msg-v1|" || cosmosChainId || "|"`.
    function prefix(bytes memory cosmosChainId) internal pure returns (bytes memory) {
        return abi.encodePacked("qorechain-msg-v1|", cosmosChainId, "|");
    }

    /// @notice ORDER: `Ebb order v1\nchain:<CHAIN>\nsettlement:<SETTLEMENT>\norder:<orderHash>`.
    function orderMessage(bytes memory pre, uint256 chainId, address settlement, bytes32 orderHash)
        internal
        pure
        returns (bytes memory)
    {
        return abi.encodePacked(
            pre, "Ebb order v1", _header(chainId, settlement), "\norder:", toHexString(orderHash)
        );
    }

    /// @notice CANCEL: `Ebb cancel v1\nchain:..\nsettlement:..\nmaker:<maker>\norders:<ordersDigest>`.
    /// @param digest `keccak256(abi.encodePacked(orderHashes))`, see `ordersDigest`.
    function cancelMessage(
        bytes memory pre,
        uint256 chainId,
        address settlement,
        address maker,
        bytes32 digest
    ) internal pure returns (bytes memory) {
        return abi.encodePacked(
            pre,
            "Ebb cancel v1",
            _header(chainId, settlement),
            "\nmaker:",
            toHexString(maker),
            "\norders:",
            toHexString(digest)
        );
    }

    /// @notice EPOCH: `Ebb epoch v1\nchain:..\nsettlement:..\nmaker:<maker>\nepoch:<newEpoch>`.
    function epochMessage(
        bytes memory pre,
        uint256 chainId,
        address settlement,
        address maker,
        uint32 newEpoch
    ) internal pure returns (bytes memory) {
        return abi.encodePacked(
            pre,
            "Ebb epoch v1",
            _header(chainId, settlement),
            "\nmaker:",
            toHexString(maker),
            "\nepoch:",
            toDecimalString(newEpoch)
        );
    }

    /// @notice The variable part of a WITHDRAW message, so that the builder stays within the stack limit.
    struct Withdrawal {
        address maker;
        address token;
        uint256 amount;
        address to;
        uint256 nonce;
        uint256 deadline;
    }

    /// @notice WITHDRAW: `Ebb withdraw v1\nchain:..\nsettlement:..\nmaker:..\ntoken:..\namount:..\nto:..\nnonce:..\ndeadline:..`.
    function withdrawMessage(bytes memory pre, uint256 chainId, address settlement, Withdrawal memory w)
        internal
        pure
        returns (bytes memory)
    {
        bytes memory head = abi.encodePacked(
            pre,
            "Ebb withdraw v1",
            _header(chainId, settlement),
            "\nmaker:",
            toHexString(w.maker),
            "\ntoken:",
            toHexString(w.token)
        );
        return abi.encodePacked(
            head,
            "\namount:",
            toDecimalString(w.amount),
            "\nto:",
            toHexString(w.to),
            "\nnonce:",
            toDecimalString(w.nonce),
            "\ndeadline:",
            toDecimalString(w.deadline)
        );
    }

    /// @notice `keccak256(abi.encodePacked(bytes32[] orderHashes))`, i.e. the hash of the concatenated hashes.
    function ordersDigest(bytes32[] memory orderHashes) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(orderHashes));
    }

    /// @dev `\nchain:<CHAIN>\nsettlement:<SETTLEMENT>`, the lines shared by every message after its title.
    function _header(uint256 chainId, address settlement) private pure returns (bytes memory) {
        return
            abi.encodePacked("\nchain:", toDecimalString(chainId), "\nsettlement:", toHexString(settlement));
    }

    // ---------------------------------------------------------------------------------------------
    // Encoders
    // ---------------------------------------------------------------------------------------------

    /// @notice `0x` followed by 40 lowercase hex digits.
    function toHexString(address account) internal pure returns (bytes memory) {
        return _toHex(uint256(uint160(account)), 20);
    }

    /// @notice `0x` followed by 64 lowercase hex digits.
    function toHexString(bytes32 value) internal pure returns (bytes memory) {
        return _toHex(uint256(value), 32);
    }

    /// @notice Base-10 digits without leading zeros (`"0"` for zero).
    function toDecimalString(uint256 value) internal pure returns (bytes memory out) {
        if (value == 0) return "0";
        uint256 digits = 0;
        for (uint256 v = value; v != 0; v /= 10) {
            ++digits;
        }
        out = new bytes(digits);
        // Write digits right to left with MSTORE8 (no per-byte bounds checks). `digits` is exactly the number
        // of decimal digits of `value`, so every write lands inside `out`.
        assembly ("memory-safe") {
            let p := add(add(out, 0x20), digits)
            for {} value {} {
                p := sub(p, 1)
                mstore8(p, add(48, mod(value, 10)))
                value := div(value, 10)
            }
        }
    }

    /// @dev Writes the low `byteCount` bytes of `value` as `0x` + 2*byteCount lowercase hex digits.
    function _toHex(uint256 value, uint256 byteCount) private pure returns (bytes memory out) {
        uint256 len = 2 + 2 * byteCount;
        out = new bytes(len);
        bytes16 digits = HEX_DIGITS;
        // Right to left with MSTORE8; `len` bytes were allocated, and the loop writes positions [2, len).
        assembly ("memory-safe") {
            let start := add(out, 0x20)
            mstore8(start, 0x30) // "0"
            mstore8(add(start, 1), 0x78) // "x"
            for { let p := add(start, len) } gt(p, add(start, 2)) {} {
                p := sub(p, 1)
                mstore8(p, byte(and(value, 0xf), digits))
                value := shr(4, value)
            }
        }
    }
}
