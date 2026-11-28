// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {EbbSettlement} from "../src/EbbSettlement.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";
import {Mldsa} from "../test/utils/Mldsa.sol";
import {Fixtures} from "../test/utils/Fixtures.sol";

/// @notice Regenerates `test/fixtures/mldsa87.json` (TEST-ONLY ML-DSA-87 keys from fixed public seeds, and real
///         signatures over messages built by the Solidity views in the fixed fixture world) and
///         `test/fixtures/sdk-vectors.example.json` (the cross-language vector format, filled from the views).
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
            Fixtures.maker(), Fixtures.qUsd(), Fixtures.WITHDRAW_AMOUNT, Fixtures.maker(), 0, Fixtures.WITHDRAW_DEADLINE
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

        _writeExampleVectors();
    }

    // ---------------------------------------------------------------------------------------------
    // sdk-vectors.example.json
    // ---------------------------------------------------------------------------------------------

    string internal constant EXAMPLE_PATH = "test/fixtures/sdk-vectors.example.json";

    function _writeExampleVectors() internal {
        IEbbSettlement.Order memory edge;
        edge.maker = address(0xAa);
        edge.sellToken = address(0xBb);
        edge.buyToken = address(0xCc);
        edge.recipient = address(0xDd);
        edge.sellAmount = type(uint128).max;
        edge.startBuyAmount = type(uint128).max;
        edge.endBuyAmount = 1;
        edge.startTime = 0;
        edge.endTime = type(uint40).max;
        edge.deadline = type(uint40).max;
        edge.exclusiveFiller = address(0xEe);
        edge.exclusivityEnd = 1_800_000_030;
        edge.epoch = type(uint32).max;
        edge.partiallyFillable = false;
        edge.salt = type(uint256).max;

        string memory v0 = _vector("fixture-order", Fixtures.CHAIN_ID, Fixtures.settlement(), Fixtures.order());
        string memory v1 = _vector("edge-values-testnet", 9800, address(0xEbb), edge);
        vm.writeFile(EXAMPLE_PATH, string.concat('{"vectors":[', v0, ",", v1, "]}\n"));
        console2.log("wrote", EXAMPLE_PATH);
    }

    function _vector(string memory name, uint256 chainId, address at, IEbbSettlement.Order memory o)
        internal
        returns (string memory)
    {
        vm.chainId(chainId);
        vm.etch(at, address(new EbbSettlement(Fixtures.COSMOS_CHAIN_ID)).code);
        EbbSettlement s = EbbSettlement(at);
        string memory head = string.concat(
            '{"name":"',
            name,
            '","chainId":',
            vm.toString(chainId),
            ',"cosmosChainId":"',
            Fixtures.COSMOS_CHAIN_ID,
            '","settlement":"',
            _addr(at),
            '","order":',
            _orderJson(o),
            ',"orderHash":"',
            vm.toString(s.hashOrder(o)),
            '","orderMessage":"',
            vm.toString(s.orderMessage(o)),
            '"'
        );
        return string.concat(head, _decayJson(s, o), _actionsJson(s, o));
    }

    function _decayJson(EbbSettlement s, IEbbSettlement.Order memory o) internal pure returns (string memory) {
        uint256 t0 = o.startTime;
        return string.concat(
            ',"decay":[{"t":',
            vm.toString(t0),
            ',"buyAmount":"',
            vm.toString(s.decayedBuyAmount(o, t0)),
            '"},{"t":',
            vm.toString(t0 + 1),
            ',"buyAmount":"',
            vm.toString(s.decayedBuyAmount(o, t0 + 1)),
            '"},{"t":',
            vm.toString(uint256(o.endTime)),
            ',"buyAmount":"',
            vm.toString(s.decayedBuyAmount(o, o.endTime)),
            '"}]'
        );
    }

    function _actionsJson(EbbSettlement s, IEbbSettlement.Order memory o) internal view returns (string memory) {
        bytes32[] memory hs = new bytes32[](2);
        hs[0] = s.hashOrder(o);
        hs[1] = keccak256("another order");
        string memory cancel = string.concat(
            ',"cancel":{"maker":"',
            _addr(o.maker),
            '","orderHashes":["',
            vm.toString(hs[0]),
            '","',
            vm.toString(hs[1]),
            '"],"message":"',
            vm.toString(s.cancelMessage(o.maker, hs)),
            '"}'
        );
        string memory epoch = string.concat(
            ',"epoch":{"maker":"', _addr(o.maker), '","epoch":7,"message":"', vm.toString(s.epochMessage(o.maker, 7)), '"}'
        );
        string memory withdraw = string.concat(
            ',"withdraw":{"maker":"',
            _addr(o.maker),
            '","token":"',
            _addr(o.buyToken),
            '","amount":"1000000","to":"',
            _addr(o.maker),
            '","nonce":"3","deadline":"1800000000","message":"',
            vm.toString(s.withdrawMessage(o.maker, o.buyToken, 1_000_000, o.maker, 3, 1_800_000_000)),
            '"}}'
        );
        return string.concat(cancel, epoch, withdraw);
    }

    function _orderJson(IEbbSettlement.Order memory o) internal pure returns (string memory) {
        string memory a = string.concat(
            '{"maker":"',
            _addr(o.maker),
            '","sellToken":"',
            _addr(o.sellToken),
            '","buyToken":"',
            _addr(o.buyToken),
            '","recipient":"',
            _addr(o.recipient),
            '","sellAmount":"',
            vm.toString(uint256(o.sellAmount)),
            '","startBuyAmount":"',
            vm.toString(uint256(o.startBuyAmount)),
            '","endBuyAmount":"',
            vm.toString(uint256(o.endBuyAmount)),
            '",'
        );
        string memory b = string.concat(
            '"startTime":',
            vm.toString(uint256(o.startTime)),
            ',"endTime":',
            vm.toString(uint256(o.endTime)),
            ',"deadline":',
            vm.toString(uint256(o.deadline)),
            ',"exclusiveFiller":"',
            _addr(o.exclusiveFiller),
            '","exclusivityEnd":',
            vm.toString(uint256(o.exclusivityEnd)),
            ',"epoch":',
            vm.toString(uint256(o.epoch)),
            ',"partiallyFillable":',
            o.partiallyFillable ? "true" : "false",
            ',"salt":"',
            vm.toString(o.salt),
            '"}'
        );
        return string.concat(a, b);
    }

    function _addr(address a) internal pure returns (string memory) {
        return vm.toLowercase(vm.toString(a));
    }
}
