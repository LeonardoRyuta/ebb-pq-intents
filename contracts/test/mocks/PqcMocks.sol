// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Vm} from "forge-std/Vm.sol";

/// @notice Stand-in for the `pqcKeyStatus` precompile, etched at 0x...0a02.
/// @dev `vm.etch` copies runtime code only, so all state is written AFTER etching, through the setters below
///      (calls to the etched address mutate its own storage).
contract MockPqcKeyStatus {
    struct KeyRecord {
        bool registered;
        uint8 algorithmId;
        bool possessionProven;
        bytes pubkey;
    }

    mapping(address account => KeyRecord) internal _keys;

    /// @notice Registers a proven ML-DSA-87 (algorithm 1) key for `account`.
    function setKey(address account, bytes calldata pubkey) external {
        _keys[account] = KeyRecord(true, 1, true, pubkey);
    }

    /// @notice Sets every field independently (for negative tests).
    function setRecord(
        address account,
        bool registered,
        uint8 algorithmId,
        bytes calldata pubkey,
        bool proven
    ) external {
        _keys[account] = KeyRecord(registered, algorithmId, proven, pubkey);
    }

    /// @notice Rotates `account`'s key, as the native PQC module would.
    function rotate(address account, bytes calldata newPubkey) external {
        _keys[account].pubkey = newPubkey;
    }

    function clear(address account) external {
        delete _keys[account];
    }

    /// @notice The 4-output precompile ABI.
    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven)
    {
        KeyRecord storage k = _keys[account];
        return (k.registered, k.algorithmId, k.pubkey, k.possessionProven);
    }
}

/// @notice Stand-in for `pqcVerify` (0x...0a01) that performs REAL ML-DSA-87 verification through `vm.ffi`
///         (`node ffi/verify.mjs`). Cheatcodes are callable from any contract in the test EVM, including an
///         etched one reached by STATICCALL; `test/FfiPqcVerify.t.sol` proves it.
contract FfiPqcVerify {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        returns (bool)
    {
        string[] memory cmd = new string[](5);
        cmd[0] = "node";
        cmd[1] = "ffi/verify.mjs";
        cmd[2] = VM.toString(pubkey);
        cmd[3] = VM.toString(message);
        cmd[4] = VM.toString(signature);
        return abi.decode(VM.ffi(cmd), (bool));
    }
}

/// @notice Fast stand-in for `pqcVerify` that returns true only for (pubkey, message, signature) triples that
///         were registered with `accept`. Used by fuzz/invariant runs and in CI (no ffi).
contract FixturePqcVerify {
    mapping(bytes32 tripleHash => bool) public accepted;

    function accept(bytes calldata pubkey, bytes calldata message, bytes calldata signature) external {
        accepted[keccak256(abi.encode(pubkey, message, signature))] = true;
    }

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool)
    {
        return accepted[keccak256(abi.encode(pubkey, message, signature))];
    }
}

/// @notice Simulates an inactive precompile (mainnet today): succeeds and returns empty `0x`.
contract EmptyPrecompile {
    fallback() external {}
}

/// @notice Returns arbitrary programmed bytes, or reverts, for malformed-returndata tests.
/// @dev Storage slot 0 holds `shouldRevert`; slot 1 holds the raw return bytes.
contract RawPrecompile {
    bool public shouldRevert;
    bytes public raw;

    function program(bytes calldata raw_, bool shouldRevert_) external {
        raw = raw_;
        shouldRevert = shouldRevert_;
    }

    fallback() external {
        bytes memory out = raw;
        if (shouldRevert) {
            assembly {
                revert(add(out, 0x20), mload(out))
            }
        }
        assembly {
            return(add(out, 0x20), mload(out))
        }
    }
}
