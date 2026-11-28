// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {EbbSettlement} from "../src/EbbSettlement.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";
import {MockPqcKeyStatus, FfiPqcVerify, FixturePqcVerify} from "./mocks/PqcMocks.sol";
import {Mldsa} from "./utils/Mldsa.sol";

/// @notice Cross-language vectors: `test/fixtures/sdk-vectors.json` is written by the TypeScript SDK
///         (the SDK gen-vectors script, SPEC §7). Every hash, message, decay point and rounding result it
///         contains must equal what the Solidity views produce, byte for byte, and its real ML-DSA-87 signatures
///         (PUBLIC test key) must authorise the matching on-chain actions.
/// @dev Format: top-level `cosmosChainId`, `chainId`, `settlement`, `orderTypehash`, `pqc.{publicKey,keyHash}`, and
///      `orders[] {name, order (OrderJSON), orderEncoded, orderHash, orderMessage, signature, decay[], buyOwed[]}`,
///      `cancels[] {maker, orderHashes, ordersDigest, message, signature}`, `epochs[] {maker, newEpoch, message,
///      signature}`, `withdraws[] {maker, token, amount, to, nonce, deadline, message, signature}`.
///      Skips when the file has no orders. The file is ~0.5 MB, and every JSON cheatcode call ABI-encodes it
///      into fresh memory, so the helpers below restore the free-memory pointer after each call (otherwise
///      memory, and so gas, grows quadratically).
contract CrossLangTest is Test {
    string internal constant PATH = "test/fixtures/sdk-vectors.json";
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    EbbSettlement internal s;
    bytes internal pk;
    bool internal ffiMode;
    bool internal hasVectors;

    function setUp() public {
        string memory j = vm.readFile(PATH);
        hasVectors = vm.keyExistsJson(j, ".orders[0]");
        if (!hasVectors) return;
        ffiMode = vm.envOr("EBB_FFI", false);

        vm.chainId(_uint(j, ".chainId"));
        // The Cosmos chain id is an immutable inside the runtime code, so etching preserves it.
        vm.etch(
            _addr(j, ".settlement"), address(new EbbSettlement(vm.parseJsonString(j, ".cosmosChainId"))).code
        );
        s = EbbSettlement(_addr(j, ".settlement"));
        pk = _bytes(j, ".pqc.publicKey");
        assertEq(pk.length, Mldsa.PUBKEY_LENGTH);
        assertEq(keccak256(pk), _b32(j, ".pqc.keyHash"));

        vm.etch(PQC_KEY_STATUS, address(new MockPqcKeyStatus()).code);
        vm.etch(
            PQC_VERIFY, address(ffiMode ? address(new FfiPqcVerify()) : address(new FixturePqcVerify())).code
        );
    }

    modifier withVectors() {
        if (!hasVectors) vm.skip(true, "sdk-vectors.json has no vectors yet");
        _;
    }

    // ---------------------------------------------------------------------------------------------

    function test_typehash() public withVectors {
        string memory j = vm.readFile(PATH);
        assertEq(s.ORDER_TYPEHASH(), _b32(j, ".orderTypehash"));
    }

    function test_orders_hashMessageDecayRounding() public withVectors {
        string memory j = vm.readFile(PATH);
        uint256 n = _count(j, ".orders");
        assertGt(n, 0);
        for (uint256 i; i < n; ++i) {
            string memory name = vm.parseJsonString(j, _k(".orders", i, ".name"));
            IEbbSettlement.Order memory o = _parseOrder(j, _k(".orders", i, ".order"));
            IEbbSettlement.Order memory decoded =
                abi.decode(_bytes(j, _k(".orders", i, ".orderEncoded")), (IEbbSettlement.Order));
            assertEq(
                keccak256(abi.encode(decoded)),
                keccak256(abi.encode(o)),
                string.concat(name, ": orderEncoded")
            );
            assertEq(s.hashOrder(o), _b32(j, _k(".orders", i, ".orderHash")), name);
            assertEq(s.orderMessage(o), _bytes(j, _k(".orders", i, ".orderMessage")), name);
            _checkDecay(j, o, i, name);
            _checkBuyOwed(j, o, i, name);
        }
    }

    function test_orders_signaturesAreRealAndBound() public withVectors {
        string memory j = vm.readFile(PATH);
        uint256 n = _count(j, ".orders");
        for (uint256 i; i < n; ++i) {
            bytes memory sig = _bytes(j, _k(".orders", i, ".signature"));
            assertEq(sig.length, Mldsa.SIGNATURE_LENGTH);
            if (!ffiMode) continue;
            assertTrue(
                Mldsa.verify(pk, _bytes(j, _k(".orders", i, ".orderMessage")), sig), "SDK order sig verifies"
            );
            if (n > 1) {
                bytes memory other = _bytes(j, _k(".orders", (i + 1) % n, ".orderMessage"));
                assertFalse(Mldsa.verify(pk, other, sig), "and only for its own order");
            }
        }
    }

    function test_cancels_messageAndOnChain() public withVectors {
        string memory j = vm.readFile(PATH);
        uint256 n = _count(j, ".cancels");
        for (uint256 i; i < n; ++i) {
            address maker = _addr(j, _k(".cancels", i, ".maker"));
            bytes32[] memory hashes = _b32Array(j, _k(".cancels", i, ".orderHashes"));
            bytes memory message = _bytes(j, _k(".cancels", i, ".message"));
            assertEq(keccak256(abi.encodePacked(hashes)), _b32(j, _k(".cancels", i, ".ordersDigest")));
            assertEq(s.cancelMessage(maker, hashes), message);

            bytes memory sig = _bytes(j, _k(".cancels", i, ".signature"));
            MockPqcKeyStatus(PQC_KEY_STATUS).setKey(maker, pk);
            _trust(message, sig);
            if (hashes.length == 0) {
                // A validly signed empty cancel is still refused on chain (SPEC §4).
                vm.expectRevert(IEbbSettlement.ZeroAmount.selector);
                s.cancel(maker, hashes, sig);
                continue;
            }
            s.cancel(maker, hashes, sig);
            for (uint256 h; h < hashes.length; ++h) {
                (, bool cancelled,) = s.orderState(hashes[h]);
                assertTrue(cancelled);
            }
        }
    }

    function test_epochs_messageAndOnChain() public withVectors {
        string memory j = vm.readFile(PATH);
        uint256 n = _count(j, ".epochs");
        for (uint256 i; i < n; ++i) {
            address maker = _addr(j, _k(".epochs", i, ".maker"));
            uint32 epoch = uint32(_uint(j, _k(".epochs", i, ".newEpoch")));
            bytes memory message = _bytes(j, _k(".epochs", i, ".message"));
            assertEq(s.epochMessage(maker, epoch), message);

            uint256 snap = vm.snapshotState();
            bytes memory sig = _bytes(j, _k(".epochs", i, ".signature"));
            MockPqcKeyStatus(PQC_KEY_STATUS).setKey(maker, pk);
            _trust(message, sig);
            s.bumpEpoch(maker, epoch, sig);
            assertEq(s.makerEpoch(maker), epoch);
            vm.revertToState(snap);
        }
    }

    function test_withdraws_message() public withVectors {
        string memory j = vm.readFile(PATH);
        uint256 n = _count(j, ".withdraws");
        for (uint256 i; i < n; ++i) {
            bytes memory got = s.withdrawMessage(
                _addr(j, _k(".withdraws", i, ".maker")),
                _addr(j, _k(".withdraws", i, ".token")),
                _uint(j, _k(".withdraws", i, ".amount")),
                _addr(j, _k(".withdraws", i, ".to")),
                _uint(j, _k(".withdraws", i, ".nonce")),
                _uint(j, _k(".withdraws", i, ".deadline"))
            );
            bytes memory message = _bytes(j, _k(".withdraws", i, ".message"));
            assertEq(got, message);
            if (ffiMode) assertTrue(Mldsa.verify(pk, message, _bytes(j, _k(".withdraws", i, ".signature"))));
        }
    }

    // ---------------------------------------------------------------------------------------------

    /// @dev Fixture mode: register the SDK's (pk, message, sig) triple, so only these exact bytes verify.
    function _trust(bytes memory message, bytes memory sig) internal {
        if (!ffiMode) FixturePqcVerify(PQC_VERIFY).accept(pk, message, sig);
    }

    function _checkDecay(string memory j, IEbbSettlement.Order memory o, uint256 i, string memory name)
        internal
        view
    {
        string memory base = _k(".orders", i, ".decay");
        uint256 n = _count(j, base);
        for (uint256 x; x < n; ++x) {
            uint256 t = _uint(j, _k(base, x, ".t"));
            assertEq(s.decayedBuyAmount(o, t), _uint(j, _k(base, x, ".buyAmount")), name);
        }
    }

    function _checkBuyOwed(string memory j, IEbbSettlement.Order memory o, uint256 i, string memory name)
        internal
        view
    {
        string memory base = _k(".orders", i, ".buyOwed");
        uint256 n = _count(j, base);
        for (uint256 x; x < n; ++x) {
            uint256 t = _uint(j, _k(base, x, ".t"));
            uint128 sellFill = uint128(_bounded(j, _k(base, x, ".sellFill"), type(uint128).max));
            assertEq(s.quoteFill(o, sellFill, t), _uint(j, _k(base, x, ".buyOwed")), name);
        }
    }

    function _parseOrder(string memory j, string memory k)
        internal
        pure
        returns (IEbbSettlement.Order memory o)
    {
        o.maker = _addr(j, string.concat(k, ".maker"));
        o.sellToken = _addr(j, string.concat(k, ".sellToken"));
        o.buyToken = _addr(j, string.concat(k, ".buyToken"));
        o.recipient = _addr(j, string.concat(k, ".recipient"));
        o.sellAmount = uint128(_bounded(j, string.concat(k, ".sellAmount"), type(uint128).max));
        o.startBuyAmount = uint128(_bounded(j, string.concat(k, ".startBuyAmount"), type(uint128).max));
        o.endBuyAmount = uint128(_bounded(j, string.concat(k, ".endBuyAmount"), type(uint128).max));
        o.startTime = uint40(_bounded(j, string.concat(k, ".startTime"), type(uint40).max));
        o.endTime = uint40(_bounded(j, string.concat(k, ".endTime"), type(uint40).max));
        o.deadline = uint40(_bounded(j, string.concat(k, ".deadline"), type(uint40).max));
        o.exclusiveFiller = _addr(j, string.concat(k, ".exclusiveFiller"));
        o.exclusivityEnd = uint40(_bounded(j, string.concat(k, ".exclusivityEnd"), type(uint40).max));
        o.epoch = uint32(_bounded(j, string.concat(k, ".epoch"), type(uint32).max));
        o.partiallyFillable = _bool(j, string.concat(k, ".partiallyFillable"));
        o.salt = _uint(j, string.concat(k, ".salt"));
    }

    // ---------------------------------------------------------------------------------------------
    // Memory-reusing JSON accessors
    // ---------------------------------------------------------------------------------------------

    function _k(string memory arrayKey, uint256 i, string memory field)
        internal
        pure
        returns (string memory)
    {
        return string.concat(arrayKey, "[", vm.toString(i), "]", field);
    }

    function _count(string memory j, string memory arrayKey) internal view returns (uint256 n) {
        while (_exists(j, _k(arrayKey, n, ""))) ++n;
    }

    function _fmp() private pure returns (uint256 p) {
        assembly ("memory-safe") {
            p := mload(0x40)
        }
    }

    function _resetFmp(uint256 p) private pure {
        assembly ("memory-safe") {
            mstore(0x40, p)
        }
    }

    /// @dev Moves a freshly returned dynamic value down to `p` (memmove-safe) and frees everything above it.
    function _keep(uint256 p, bytes memory v, uint256 size) private pure returns (bytes memory out) {
        assembly ("memory-safe") {
            mcopy(p, v, size)
            out := p
            mstore(0x40, add(p, and(add(size, 31), not(31))))
        }
    }

    function _exists(string memory j, string memory key) internal view returns (bool r) {
        uint256 p = _fmp();
        r = vm.keyExistsJson(j, key);
        _resetFmp(p);
    }

    function _uint(string memory j, string memory key) internal pure returns (uint256 r) {
        uint256 p = _fmp();
        r = vm.parseJsonUint(j, key);
        _resetFmp(p);
    }

    function _bounded(string memory j, string memory key, uint256 max) internal pure returns (uint256 r) {
        r = _uint(j, key);
        assertLe(r, max, string.concat("out of range: ", key));
    }

    function _addr(string memory j, string memory key) internal pure returns (address r) {
        uint256 p = _fmp();
        r = vm.parseJsonAddress(j, key);
        _resetFmp(p);
    }

    function _b32(string memory j, string memory key) internal pure returns (bytes32 r) {
        uint256 p = _fmp();
        r = vm.parseJsonBytes32(j, key);
        _resetFmp(p);
    }

    function _bool(string memory j, string memory key) internal pure returns (bool r) {
        uint256 p = _fmp();
        r = vm.parseJsonBool(j, key);
        _resetFmp(p);
    }

    function _bytes(string memory j, string memory key) internal pure returns (bytes memory) {
        uint256 p = _fmp();
        bytes memory v = vm.parseJsonBytes(j, key);
        return _keep(p, v, v.length + 32);
    }

    function _b32Array(string memory j, string memory key) internal pure returns (bytes32[] memory out) {
        uint256 p = _fmp();
        bytes32[] memory v = vm.parseJsonBytes32Array(j, key);
        bytes memory raw;
        assembly ("memory-safe") {
            raw := v
        }
        bytes memory kept = _keep(p, raw, v.length * 32 + 32);
        assembly ("memory-safe") {
            out := kept
        }
    }
}
