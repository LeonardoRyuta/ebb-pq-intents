// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {EbbSettlement} from "../src/EbbSettlement.sol";
import {Mldsa} from "../test/utils/Mldsa.sol";
import {Fixtures} from "../test/utils/Fixtures.sol";

/// @notice Regenerates `test/fixtures/mldsa87.json`: TEST-ONLY ML-DSA-87 keys from fixed public seeds,
///         and real signatures over messages built by the Solidity views in the fixed fixture world.
/// @dev    cd contracts && FOUNDRY_PROFILE=ffi forge script script/GenFixtures.s.sol
///         (simulation only, never broadcast). Needs `npm ci` in contracts/ffi.
contract GenFixtures is Script {
    function run() external {
        vm.chainId(Fixtures.CHAIN_ID);
        EbbSettlement impl = new EbbSettlement(Fixtures.COSMOS_CHAIN_ID);
        vm.etch(Fixtures.settlement(), address(impl).code);
        EbbSettlement s = EbbSettlement(Fixtures.settlement());

        string memory root = "mldsa87";
        vm.serializeString(
            root,
            "_note",
            "TEST-ONLY ML-DSA-87 keys derived from fixed PUBLIC seeds (Mldsa.testSeed). Never use for real funds."
        );
        vm.serializeUint(root, "chainId", Fixtures.CHAIN_ID);
        vm.serializeString(root, "cosmosChainId", Fixtures.COSMOS_CHAIN_ID);
        vm.serializeAddress(root, "settlement", Fixtures.settlement());

        bytes[] memory sks = new bytes[](Fixtures.KEY_COUNT);
        for (uint256 i; i < Fixtures.KEY_COUNT; ++i) {
            bytes32 seed = Mldsa.testSeed(i);
            (bytes memory pk, bytes memory sk) = Mldsa.keygen(seed);
            sks[i] = sk;
            vm.serializeBytes32(root, string.concat("seed", vm.toString(i)), seed);
            vm.serializeBytes(root, string.concat("publicKey", vm.toString(i)), pk);
            vm.serializeBytes(root, string.concat("secretKey", vm.toString(i)), sk);
        }

        bytes32 orderHash = s.hashOrder(Fixtures.order());
        bytes32[] memory hashes = new bytes32[](1);
        hashes[0] = orderHash;

        bytes memory orderMsg = s.orderMessage(Fixtures.order());
        bytes memory cancelMsg = s.cancelMessage(Fixtures.maker(), hashes);
        bytes memory epochMsg = s.epochMessage(Fixtures.maker(), Fixtures.NEW_EPOCH);
        bytes memory withdrawMsg = s.withdrawMessage(
            Fixtures.maker(),
            Fixtures.qUsd(),
            Fixtures.WITHDRAW_AMOUNT,
            Fixtures.maker(),
            0,
            Fixtures.WITHDRAW_DEADLINE
        );

        vm.serializeBytes32(root, "orderHash", orderHash);
        vm.serializeBytes(root, "orderMessage", orderMsg);
        vm.serializeBytes(root, "orderSignature0", Mldsa.sign(sks[0], orderMsg));
        vm.serializeBytes(root, "orderSignature2", Mldsa.sign(sks[2], orderMsg));
        vm.serializeBytes(root, "cancelMessage", cancelMsg);
        vm.serializeBytes(root, "cancelSignature0", Mldsa.sign(sks[0], cancelMsg));
        vm.serializeBytes(root, "epochMessage", epochMsg);
        vm.serializeBytes(root, "epochSignature0", Mldsa.sign(sks[0], epochMsg));
        vm.serializeBytes(root, "withdrawMessage", withdrawMsg);
        string memory json = vm.serializeBytes(root, "withdrawSignature0", Mldsa.sign(sks[0], withdrawMsg));

        vm.writeJson(json, Fixtures.PATH);
        console2.log("wrote", Fixtures.PATH);
    }
}
