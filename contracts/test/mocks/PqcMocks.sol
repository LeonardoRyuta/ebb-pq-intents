// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Vm} from "forge-std/Vm.sol";

/// @notice Charges realistic precompile gas so tests prove the PqcLib gas caps are SUFFICIENT, not only bounded.
/// @dev The real costs (R8): pqcVerify = 25,000 + 8 per input byte (91,425 measured); pqcKeyStatus ~10k.
///      Running out of gas here reverts, which the settlement surfaces as PqcUnavailable, like the real thing.
abstract contract GasMeter {
    uint256 internal constant VERIFY_BASE_GAS = 25_000;
    uint256 internal constant VERIFY_GAS_PER_BYTE = 8;
    uint256 internal constant KEY_STATUS_BASE_GAS = 2_500;
    uint256 internal constant KEY_STATUS_GAS_PER_PUBKEY_BYTE = 3;

    function _burn(uint256 amount) internal view {
        uint256 left = gasleft();
        require(left > amount, "mock: out of gas");
        uint256 target = left - amount;
        while (gasleft() > target) {}
    }

    /// @dev Burns the real pqcVerify price for the current calldata.
    function _chargeVerify() internal view {
        _burn(VERIFY_BASE_GAS + VERIFY_GAS_PER_BYTE * msg.data.length);
    }
}

/// @notice Stand-in for the `pqcKeyStatus` precompile, etched at 0x...0a02.
/// @dev `vm.etch` copies runtime code only, so all state is written AFTER etching, through the setters below
///      (calls to the etched address mutate its own storage).
///      The pubkey is kept as the code of a small data contract (written once, read with EXTCODECOPY), so a
///      lookup is cheap; on top it burns ~2,500 + 3 per pubkey byte (~10k, as measured on testnet).
///      A storage-backed 2592-byte key would cost ~170k gas of cold SLOADs per read.
contract MockPqcKeyStatus is GasMeter {
    struct KeyRecord {
        bool registered;
        uint8 algorithmId;
        bool possessionProven;
        address pubkeyData; // code = 0x00 || pubkey (zero means empty pubkey)
    }

    mapping(address account => KeyRecord) internal _keys;

    /// @notice Registers a proven ML-DSA-87 (algorithm 1) key for `account`.
    function setKey(address account, bytes calldata pubkey) external {
        _keys[account] = KeyRecord(true, 1, true, _store(pubkey));
    }

    /// @notice Sets every field independently (for negative tests).
    function setRecord(
        address account,
        bool registered,
        uint8 algorithmId,
        bytes calldata pubkey,
        bool proven
    ) external {
        _keys[account] = KeyRecord(registered, algorithmId, proven, _store(pubkey));
    }

    /// @notice Rotates `account`'s key, as the native PQC module would.
    function rotate(address account, bytes calldata newPubkey) external {
        _keys[account].pubkeyData = _store(newPubkey);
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
        address data = k.pubkeyData;
        if (data != address(0)) {
            uint256 size = data.code.length - 1;
            pubkey = new bytes(size);
            assembly {
                extcodecopy(data, add(pubkey, 0x20), 1, size)
            }
        }
        _burn(KEY_STATUS_BASE_GAS + KEY_STATUS_GAS_PER_PUBKEY_BYTE * pubkey.length);
        return (k.registered, k.algorithmId, pubkey, k.possessionProven);
    }

    /// @dev Deploys a data contract whose runtime code is `0x00 || data` (the leading STOP makes it inert).
    function _store(bytes calldata data) internal returns (address pointer) {
        if (data.length == 0) return address(0);
        // Init code: copy the runtime (appended after this 10-byte header) to memory and return it.
        bytes memory runtime = abi.encodePacked(hex"00", data);
        bytes memory init = abi.encodePacked(hex"61", uint16(runtime.length), hex"80600a3d393df3", runtime);
        assembly {
            pointer := create(0, add(init, 0x20), mload(init))
        }
        require(pointer != address(0), "mock: store failed");
    }
}

/// @notice Stand-in for `pqcVerify` (0x...0a01) that performs REAL ML-DSA-87 verification through `vm.ffi`
///         (`node ffi/verify.mjs`). Cheatcodes are callable from any contract in the test EVM, including an
///         etched one reached by STATICCALL (`RealSignatures.t.sol` proves it). Charges the real precompile gas.
contract FfiPqcVerify is GasMeter {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        returns (bool)
    {
        _chargeVerify();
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
///         were registered with `accept`. Used by fuzz/invariant runs and in CI (no ffi). Charges the real
///         precompile gas (25,000 + 8 per input byte).
contract FixturePqcVerify is GasMeter {
    mapping(bytes32 tripleHash => bool) public accepted;

    function accept(bytes calldata pubkey, bytes calldata message, bytes calldata signature) external {
        accepted[keccak256(abi.encode(pubkey, message, signature))] = true;
    }

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool)
    {
        _chargeVerify();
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
    address public rawData; // code = 0x00 || raw (code-backed, so large returns stay cheap)
    uint256 public rawLength;

    function program(bytes calldata raw_, bool shouldRevert_) external {
        shouldRevert = shouldRevert_;
        rawLength = raw_.length;
        if (raw_.length == 0) {
            rawData = address(0);
            return;
        }
        bytes memory init =
            abi.encodePacked(hex"61", uint16(raw_.length + 1), hex"80600a3d393df3", hex"00", raw_);
        address pointer;
        assembly {
            pointer := create(0, add(init, 0x20), mload(init))
        }
        require(pointer != address(0), "mock: store failed");
        rawData = pointer;
    }

    fallback() external {
        uint256 n = rawLength;
        bytes memory out = new bytes(n);
        address data = rawData;
        if (n != 0) {
            assembly {
                extcodecopy(data, add(out, 0x20), 1, n)
            }
        }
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

/// @notice Burns every unit of gas it is given (models a precompile that reverts on malformed input, which on
///         QoreChain consumes all forwarded gas).
contract GasBurnerPrecompile {
    fallback() external {
        assembly {
            for {} 1 {} {}
        }
    }
}
