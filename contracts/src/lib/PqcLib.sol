// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IEbbSettlement} from "../interfaces/IEbbSettlement.sol";

/// @title PqcLib
/// @notice Strict wrappers for QoreChain's PQC precompiles (SPEC §3). Every failure mode fails closed with a
///         named error, including the empty `0x` an inactive precompile returns on mainnet today.
/// @dev Calls are raw `staticcall`s so that we control length checks and error names instead of relying on
///      the ABI decoder's anonymous revert.
library PqcLib {
    /// @notice `pqcVerify(bytes pubkey, bytes signature, bytes message) returns (bool)`.
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    /// @notice `pqcKeyStatus(address) returns (bool registered, uint8 algorithmId, bytes pubkey, bool proven)`.
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    /// @dev bytes4(keccak256("pqcVerify(bytes,bytes,bytes)")).
    bytes4 internal constant VERIFY_SELECTOR = 0xf52bde0a;
    /// @dev bytes4(keccak256("pqcKeyStatus(address)")).
    bytes4 internal constant KEY_STATUS_SELECTOR = 0x850dfe51;

    /// @notice The chain's algorithm id for ML-DSA-87.
    uint8 internal constant ALG_ML_DSA_87 = 1;
    /// @notice ML-DSA-87 public key size (FIPS 204).
    uint256 internal constant PUBKEY_LENGTH = 2592;
    /// @notice ML-DSA-87 signature size (FIPS 204).
    uint256 internal constant SIGNATURE_LENGTH = 4627;

    /// @notice Gas forwarded to `pqcKeyStatus`. Measured on testnet at roughly 10k for a registered account; the
    ///         cap bounds the damage if the call ever misbehaves (a precompile revert burns all forwarded gas).
    uint256 internal constant KEY_STATUS_GAS = 100_000;
    /// @notice Base of the gas forwarded to `pqcVerify`: `VERIFY_GAS_BASE + 8 * calldata.length`. The precompile
    ///         charges 25,000 + 8 per input byte (91,425 measured for a real 2592/4627/183-byte call), so this
    ///         leaves a 50k margin while capping a malformed call (which would burn ALL forwarded gas, ~4.9M
    ///         observed) to ~135k.
    uint256 internal constant VERIFY_GAS_BASE = 75_000;
    uint256 internal constant VERIFY_GAS_PER_BYTE = 8;

    /// @dev Four head words (registered, algorithmId, pubkey offset, possessionProven) plus the pubkey length word.
    uint256 private constant MIN_KEY_STATUS_RETURN = 160;
    /// @dev Size of the static head of the 4-output return; the pubkey tail must start at or after it.
    uint256 private constant KEY_STATUS_HEAD = 128;

    /// @notice Returns `account`'s registered, possession-proven ML-DSA-87 public key.
    /// @dev Reverts `PqcUnavailable` if the call fails or the returndata is short or malformed (non-canonical
    ///      bools, an out-of-range uint8, or an out-of-bounds pubkey). Reverts `PqcKeyNotProven(account)` unless
    ///      `registered && algorithmId == 1 && possessionProven && pubkey.length == 2592`.
    ///      The returned `bytes` aliases the returndata buffer in memory (no copy).
    function provenKey(address account) internal view returns (bytes memory pubkey) {
        // The callee is the chain's fixed precompile, not user-supplied code, so its returndata is trusted.
        // forge-lint: disable-start(return-bomb)
        (bool ok, bytes memory ret) = PQC_KEY_STATUS.staticcall{gas: KEY_STATUS_GAS}(
            abi.encodeWithSelector(KEY_STATUS_SELECTOR, account)
        );
        // forge-lint: disable-end(return-bomb)
        if (!ok || ret.length < MIN_KEY_STATUS_RETURN) revert IEbbSettlement.PqcUnavailable();

        uint256 registered;
        uint256 algorithmId;
        uint256 offset;
        uint256 proven;
        assembly ("memory-safe") {
            registered := mload(add(ret, 0x20))
            algorithmId := mload(add(ret, 0x40))
            offset := mload(add(ret, 0x60))
            proven := mload(add(ret, 0x80))
        }
        if (registered > 1 || proven > 1 || algorithmId > type(uint8).max) {
            revert IEbbSettlement.PqcUnavailable();
        }
        // The length word must lie inside the returndata, after the head. ret.length >= 160 so no underflow.
        if (offset < KEY_STATUS_HEAD || offset > ret.length - 32) revert IEbbSettlement.PqcUnavailable();

        uint256 len;
        assembly ("memory-safe") {
            pubkey := add(add(ret, 0x20), offset)
            len := mload(pubkey)
        }
        if (len > ret.length - 32 - offset) revert IEbbSettlement.PqcUnavailable();

        if (registered == 0 || algorithmId != ALG_ML_DSA_87 || proven == 0 || len != PUBKEY_LENGTH) {
            revert IEbbSettlement.PqcKeyNotProven(account);
        }
    }

    /// @notice Reverts unless `sig` is a valid ML-DSA-87 signature by `pubkey` over `message`.
    /// @dev `BadSignatureLength` before any call; `PqcUnavailable` if the call fails or does not return exactly
    ///      one canonical bool word; `BadPqcSignature` on `false`. Gas-capped, see `VERIFY_GAS_BASE`.
    function verify(bytes memory pubkey, bytes calldata sig, bytes memory message) internal view {
        if (sig.length != SIGNATURE_LENGTH) revert IEbbSettlement.BadSignatureLength();
        bytes memory input = abi.encodeWithSelector(VERIFY_SELECTOR, pubkey, sig, message);
        // If less gas than the cap is left, the EVM forwards 63/64 of it; an out-of-gas inside the precompile then
        // surfaces as `PqcUnavailable` and the whole transaction reverts (never a silent "false").
        // forge-lint: disable-start(return-bomb)
        (bool ok, bytes memory ret) =
            PQC_VERIFY.staticcall{gas: VERIFY_GAS_BASE + VERIFY_GAS_PER_BYTE * input.length}(input);
        // forge-lint: disable-end(return-bomb)
        if (!ok || ret.length != 32) revert IEbbSettlement.PqcUnavailable();
        uint256 result;
        assembly ("memory-safe") {
            result := mload(add(ret, 0x20))
        }
        if (result == 1) return;
        if (result == 0) revert IEbbSettlement.BadPqcSignature();
        revert IEbbSettlement.PqcUnavailable();
    }

    /// @notice Verifies `sig` by `account`'s current proven key over `message`.
    /// @return keyHash `keccak256(pubkey)` of the key that signed.
    function authorize(address account, bytes calldata sig, bytes memory message)
        internal
        view
        returns (bytes32 keyHash)
    {
        bytes memory pubkey = provenKey(account);
        verify(pubkey, sig, message);
        keyHash = keccak256(pubkey);
    }
}
