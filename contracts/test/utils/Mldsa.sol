// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Vm} from "forge-std/Vm.sol";

/// @notice TEST-ONLY wrappers around the `contracts/ffi` Node scripts (real ML-DSA-87 via @noble/post-quantum).
/// @dev Requires ffi (`FOUNDRY_PROFILE=ffi`) and `npm ci` in `contracts/ffi`.
library Mldsa {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 internal constant PUBKEY_LENGTH = 2592;
    uint256 internal constant SECRET_KEY_LENGTH = 4896;
    uint256 internal constant SIGNATURE_LENGTH = 4627;

    /// @notice The fixed, PUBLIC, test-only seed of fixture key `index`. Never use these keys for anything real.
    function testSeed(uint256 index) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("ebb/test-only/ml-dsa-87/seed/", index));
    }

    function keygen(bytes32 seed) internal returns (bytes memory publicKey, bytes memory secretKey) {
        string[] memory cmd = new string[](3);
        cmd[0] = "node";
        cmd[1] = "ffi/keygen.mjs";
        cmd[2] = VM.toString(seed);
        (publicKey, secretKey) = abi.decode(VM.ffi(cmd), (bytes, bytes));
    }

    function sign(bytes memory secretKey, bytes memory message) internal returns (bytes memory signature) {
        string[] memory cmd = new string[](4);
        cmd[0] = "node";
        cmd[1] = "ffi/sign.mjs";
        cmd[2] = VM.toString(secretKey);
        cmd[3] = VM.toString(message);
        signature = abi.decode(VM.ffi(cmd), (bytes));
    }

    function verify(bytes memory publicKey, bytes memory message, bytes memory signature)
        internal
        returns (bool)
    {
        string[] memory cmd = new string[](5);
        cmd[0] = "node";
        cmd[1] = "ffi/verify.mjs";
        cmd[2] = VM.toString(publicKey);
        cmd[3] = VM.toString(message);
        cmd[4] = VM.toString(signature);
        return abi.decode(VM.ffi(cmd), (bool));
    }
}
