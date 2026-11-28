// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {EbbSettlement} from "../src/EbbSettlement.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";

/// @notice Cross-language vectors: the TypeScript SDK (`packages/ebb-sdk/src/messages.ts`) writes
///         `test/fixtures/sdk-vectors.json`; this suite asserts the Solidity views produce identical bytes.
/// @dev Format (see contracts/README.md "Cross-language vectors"):
///      { "vectors": [ {
///          "name": string, "chainId": number (default 9800), "cosmosChainId": string (default "qorechain-diana"),
///          "settlement": address,
///          "order": OrderJSON (SPEC §5: uint128/uint256 as decimal strings, uint40/uint32 as numbers),
///          "orderHash": hex, "orderMessage": hex,
///          optional "decay": [ { "t": number, "buyAmount": decimal string } ],
///          optional "cancel":   { "maker", "orderHashes": [hex], "message" },
///          optional "epoch":    { "maker", "epoch": number, "message" },
///          optional "withdraw": { "maker", "token", "amount", "to", "nonce", "deadline", "message" }
///      } ] }
///      `sdk-vectors.example.json` is a Solidity-generated example in exactly this format; it keeps the parser
///      honest while the SDK file is still the `{"vectors":[]}` placeholder.
contract CrossLangTest is Test {
    string internal constant SDK_PATH = "test/fixtures/sdk-vectors.json";
    string internal constant EXAMPLE_PATH = "test/fixtures/sdk-vectors.example.json";

    function test_sdkVectors() public {
        uint256 n = _check(SDK_PATH);
        if (n == 0) vm.skip(true, "sdk-vectors.json has no vectors yet");
    }

    function test_exampleVectors() public {
        assertGt(_check(EXAMPLE_PATH), 0);
    }

    /// @return count The number of vectors checked.
    function _check(string memory path) internal returns (uint256 count) {
        string memory json = vm.readFile(path);
        while (vm.keyExistsJson(json, string.concat(".vectors[", vm.toString(count), "]"))) {
            _checkVector(json, string.concat(".vectors[", vm.toString(count), "]"));
            ++count;
        }
    }

    function _checkVector(string memory json, string memory v) internal {
        uint256 chainId = _has(json, v, ".chainId") ? vm.parseJsonUint(json, string.concat(v, ".chainId")) : 9800;
        string memory cosmos = _has(json, v, ".cosmosChainId")
            ? vm.parseJsonString(json, string.concat(v, ".cosmosChainId"))
            : "qorechain-diana";
        address at = vm.parseJsonAddress(json, string.concat(v, ".settlement"));

        vm.chainId(chainId);
        vm.etch(at, address(new EbbSettlement(cosmos)).code);
        EbbSettlement s = EbbSettlement(at);

        IEbbSettlement.Order memory o = _parseOrder(json, string.concat(v, ".order"));
        string memory name = _has(json, v, ".name") ? vm.parseJsonString(json, string.concat(v, ".name")) : v;

        assertEq(s.hashOrder(o), vm.parseJsonBytes32(json, string.concat(v, ".orderHash")), name);
        assertEq(s.orderMessage(o), vm.parseJsonBytes(json, string.concat(v, ".orderMessage")), name);

        if (_has(json, v, ".decay")) _checkDecay(json, string.concat(v, ".decay"), s, o, name);
        if (_has(json, v, ".cancel")) _checkCancel(json, string.concat(v, ".cancel"), s, name);
        if (_has(json, v, ".epoch")) _checkEpoch(json, string.concat(v, ".epoch"), s, name);
        if (_has(json, v, ".withdraw")) _checkWithdraw(json, string.concat(v, ".withdraw"), s, name);
    }

    function _checkDecay(
        string memory json,
        string memory k,
        EbbSettlement s,
        IEbbSettlement.Order memory o,
        string memory name
    ) internal view {
        for (uint256 i; vm.keyExistsJson(json, string.concat(k, "[", vm.toString(i), "]")); ++i) {
            string memory p = string.concat(k, "[", vm.toString(i), "]");
            uint256 t = vm.parseJsonUint(json, string.concat(p, ".t"));
            uint256 expected = vm.parseJsonUint(json, string.concat(p, ".buyAmount"));
            assertEq(s.decayedBuyAmount(o, t), expected, name);
        }
    }

    function _checkCancel(string memory json, string memory k, EbbSettlement s, string memory name) internal view {
        address maker = vm.parseJsonAddress(json, string.concat(k, ".maker"));
        bytes32[] memory hashes = vm.parseJsonBytes32Array(json, string.concat(k, ".orderHashes"));
        assertEq(s.cancelMessage(maker, hashes), vm.parseJsonBytes(json, string.concat(k, ".message")), name);
    }

    function _checkEpoch(string memory json, string memory k, EbbSettlement s, string memory name) internal view {
        address maker = vm.parseJsonAddress(json, string.concat(k, ".maker"));
        uint32 epoch = uint32(vm.parseJsonUint(json, string.concat(k, ".epoch")));
        assertEq(s.epochMessage(maker, epoch), vm.parseJsonBytes(json, string.concat(k, ".message")), name);
    }

    function _checkWithdraw(string memory json, string memory k, EbbSettlement s, string memory name)
        internal
        view
    {
        bytes memory got = s.withdrawMessage(
            vm.parseJsonAddress(json, string.concat(k, ".maker")),
            vm.parseJsonAddress(json, string.concat(k, ".token")),
            vm.parseJsonUint(json, string.concat(k, ".amount")),
            vm.parseJsonAddress(json, string.concat(k, ".to")),
            vm.parseJsonUint(json, string.concat(k, ".nonce")),
            vm.parseJsonUint(json, string.concat(k, ".deadline"))
        );
        assertEq(got, vm.parseJsonBytes(json, string.concat(k, ".message")), name);
    }

    function _parseOrder(string memory json, string memory k) internal pure returns (IEbbSettlement.Order memory o) {
        o.maker = vm.parseJsonAddress(json, string.concat(k, ".maker"));
        o.sellToken = vm.parseJsonAddress(json, string.concat(k, ".sellToken"));
        o.buyToken = vm.parseJsonAddress(json, string.concat(k, ".buyToken"));
        o.recipient = vm.parseJsonAddress(json, string.concat(k, ".recipient"));
        o.sellAmount = uint128(vm.parseJsonUint(json, string.concat(k, ".sellAmount")));
        o.startBuyAmount = uint128(vm.parseJsonUint(json, string.concat(k, ".startBuyAmount")));
        o.endBuyAmount = uint128(vm.parseJsonUint(json, string.concat(k, ".endBuyAmount")));
        o.startTime = uint40(vm.parseJsonUint(json, string.concat(k, ".startTime")));
        o.endTime = uint40(vm.parseJsonUint(json, string.concat(k, ".endTime")));
        o.deadline = uint40(vm.parseJsonUint(json, string.concat(k, ".deadline")));
        o.exclusiveFiller = vm.parseJsonAddress(json, string.concat(k, ".exclusiveFiller"));
        o.exclusivityEnd = uint40(vm.parseJsonUint(json, string.concat(k, ".exclusivityEnd")));
        o.epoch = uint32(vm.parseJsonUint(json, string.concat(k, ".epoch")));
        o.partiallyFillable = vm.parseJsonBool(json, string.concat(k, ".partiallyFillable"));
        o.salt = vm.parseJsonUint(json, string.concat(k, ".salt"));
    }

    function _has(string memory json, string memory v, string memory key) internal view returns (bool) {
        return vm.keyExistsJson(json, string.concat(v, key));
    }
}
