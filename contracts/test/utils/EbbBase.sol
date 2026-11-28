// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {EbbSettlement} from "../../src/EbbSettlement.sol";
import {IEbbSettlement} from "../../src/interfaces/IEbbSettlement.sol";
import {EbbTestToken} from "../../src/demo/EbbTestToken.sol";
import {MockPqcKeyStatus, FfiPqcVerify, FixturePqcVerify} from "../mocks/PqcMocks.sol";
import {Mldsa} from "./Mldsa.sol";
import {Fixtures} from "./Fixtures.sol";

/// @notice Shared world for the settlement tests.
/// @dev Two signing modes, chosen once per test contract in `setUp`:
///      - fixture mode (default, CI): `FixturePqcVerify` at 0x0a01 accepts exactly the (pk, msg, sig) triples the
///        test signed through `_sign`. Keys are the REAL 2592-byte ML-DSA-87 public keys from mldsa87.json, and
///        signatures are 4627 bytes, so calldata and memory sizes match production.
///      - ffi mode (`EBB_FFI=true FOUNDRY_PROFILE=ffi`): `FfiPqcVerify` at 0x0a01 verifies for real through
///        `node ffi/verify.mjs`, and `_sign` produces real ML-DSA-87 signatures with `node ffi/sign.mjs`.
///      Either way a signature only verifies for the exact key and message it was made for.
abstract contract EbbBase is Test {
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;
    string internal constant COSMOS_CHAIN_ID = "qorechain-diana";
    uint40 internal constant T0 = 1_800_000_000;

    EbbSettlement internal settlement;
    EbbTestToken internal qEth; // 18 decimals, the default sell token
    EbbTestToken internal qUsd; // 6 decimals, the default buy token
    MockPqcKeyStatus internal keyStatus;
    FixturePqcVerify internal fixtureVerifier; // zero in ffi mode
    bool internal ffiMode;

    bytes[] internal publicKeys;
    bytes[] internal secretKeys;

    address internal alice = makeAddr("alice"); // maker, key 0
    address internal bob = makeAddr("bob"); // maker, key 1
    address internal solver = makeAddr("solver");
    address internal solver2 = makeAddr("solver2");
    address internal carol = makeAddr("carol"); // a recipient

    uint256 internal constant ALICE_KEY = 0;
    uint256 internal constant BOB_KEY = 1;
    uint256 internal constant ROTATED_KEY = 2;

    uint256 internal saltCounter;

    function setUp() public virtual {
        ffiMode = vm.envOr("EBB_FFI", false) && _allowFfi();
        _loadKeys();
        _installPrecompiles();

        settlement = new EbbSettlement(COSMOS_CHAIN_ID);
        qEth = new EbbTestToken("Test Ether", "qETH", 18, 1e40);
        qUsd = new EbbTestToken("Test USD", "qUSD", 6, 1e40);
        vm.label(address(settlement), "settlement");
        vm.label(address(qEth), "qETH");
        vm.label(address(qUsd), "qUSD");

        keyStatus.setKey(alice, publicKeys[ALICE_KEY]);
        keyStatus.setKey(bob, publicKeys[BOB_KEY]);
        // carol only ever RECEIVES credits; she still needs a proven key (IR1 M-1). She never signs.
        keyStatus.setKey(carol, _syntheticKey("carol"));

        vm.warp(T0);
        _deposit(alice, qEth, 100e18);
        _deposit(bob, qEth, 100e18);
        _fundSolver(solver, 10_000_000e6);
        _fundSolver(solver2, 10_000_000e6);
    }

    /// @dev Override to force fixture mode (fuzz/invariant suites, where ffi would be far too slow).
    function _allowFfi() internal pure virtual returns (bool) {
        return true;
    }

    // ---------------------------------------------------------------------------------------------
    // World setup
    // ---------------------------------------------------------------------------------------------

    function _loadKeys() internal {
        string memory json = vm.readFile(Fixtures.PATH);
        for (uint256 i; i < Fixtures.KEY_COUNT; ++i) {
            publicKeys.push(vm.parseJsonBytes(json, string.concat(".publicKey", vm.toString(i))));
            secretKeys.push(
                ffiMode ? vm.parseJsonBytes(json, string.concat(".secretKey", vm.toString(i))) : bytes("")
            );
        }
    }

    function _installPrecompiles() internal {
        vm.etch(PQC_KEY_STATUS, address(new MockPqcKeyStatus()).code);
        keyStatus = MockPqcKeyStatus(PQC_KEY_STATUS);
        if (ffiMode) {
            vm.etch(PQC_VERIFY, address(new FfiPqcVerify()).code);
            fixtureVerifier = FixturePqcVerify(address(0));
        } else {
            vm.etch(PQC_VERIFY, address(new FixturePqcVerify()).code);
            fixtureVerifier = FixturePqcVerify(PQC_VERIFY);
        }
        vm.label(PQC_VERIFY, "pqcVerify");
        vm.label(PQC_KEY_STATUS, "pqcKeyStatus");
    }

    function _deposit(address who, EbbTestToken token, uint256 amount) internal {
        token.mint(who, amount);
        vm.startPrank(who);
        token.approve(address(settlement), amount);
        settlement.deposit(address(token), amount, who);
        vm.stopPrank();
    }

    function _fundSolver(address who, uint256 usdAmount) internal {
        qUsd.mint(who, usdAmount);
        vm.prank(who);
        qUsd.approve(address(settlement), type(uint256).max);
    }

    // ---------------------------------------------------------------------------------------------
    // Signing
    // ---------------------------------------------------------------------------------------------

    /// @notice Signs `message` with fixture key `keyIndex` (real ML-DSA in ffi mode).
    function _sign(uint256 keyIndex, bytes memory message) internal returns (bytes memory sig) {
        if (ffiMode) return Mldsa.sign(secretKeys[keyIndex], message);
        sig = _fakeSignature(keyIndex, message);
        fixtureVerifier.accept(publicKeys[keyIndex], message, sig);
    }

    /// @dev A 2592-byte stand-in public key for accounts that never sign (only receive credits).
    function _syntheticKey(string memory label) internal pure returns (bytes memory pk) {
        pk = new bytes(2592);
        bytes32 seed = keccak256(bytes(label));
        for (uint256 i; i < 81; ++i) {
            bytes32 w = keccak256(abi.encode(seed, i));
            assembly {
                mstore(add(add(pk, 0x20), mul(i, 0x20)), w)
            }
        }
    }

    /// @dev A deterministic 4627-byte stand-in signature, unique per (key, message).
    function _fakeSignature(uint256 keyIndex, bytes memory message) internal pure returns (bytes memory) {
        return bytes.concat(keccak256(abi.encode(keyIndex, message)), new bytes(Mldsa.SIGNATURE_LENGTH - 32));
    }

    function _signOrder(uint256 keyIndex, IEbbSettlement.Order memory o) internal returns (bytes memory) {
        return _sign(keyIndex, settlement.orderMessage(o));
    }

    function _signCancel(uint256 keyIndex, address maker, bytes32[] memory hashes)
        internal
        returns (bytes memory)
    {
        return _sign(keyIndex, settlement.cancelMessage(maker, hashes));
    }

    function _signEpoch(uint256 keyIndex, address maker, uint32 epoch) internal returns (bytes memory) {
        return _sign(keyIndex, settlement.epochMessage(maker, epoch));
    }

    function _signWithdraw(
        uint256 keyIndex,
        address maker,
        address token,
        uint256 amount,
        address to,
        uint256 nonce,
        uint256 deadline
    ) internal returns (bytes memory) {
        return _sign(keyIndex, settlement.withdrawMessage(maker, token, amount, to, nonce, deadline));
    }

    // ---------------------------------------------------------------------------------------------
    // Orders
    // ---------------------------------------------------------------------------------------------

    /// @notice Alice sells 10 qETH for 31,000 -> 29,000 qUSD, decaying over [now, now + 600], deadline now + 1200.
    function _order() internal returns (IEbbSettlement.Order memory o) {
        o = _orderFor(alice);
    }

    function _orderFor(address maker) internal returns (IEbbSettlement.Order memory o) {
        o.maker = maker;
        o.sellToken = address(qEth);
        o.buyToken = address(qUsd);
        o.recipient = address(0);
        o.sellAmount = 10e18;
        o.startBuyAmount = 31_000e6;
        o.endBuyAmount = 29_000e6;
        o.startTime = uint40(block.timestamp);
        o.endTime = uint40(block.timestamp + 600);
        o.deadline = uint40(block.timestamp + 1200);
        o.exclusiveFiller = address(0);
        o.exclusivityEnd = 0;
        o.epoch = settlement.makerEpoch(maker);
        o.partiallyFillable = true;
        o.salt = ++saltCounter;
    }

    function _hashes(bytes32 h) internal pure returns (bytes32[] memory out) {
        out = new bytes32[](1);
        out[0] = h;
    }

    function _fill(address filler, IEbbSettlement.Order memory o, bytes memory sig, uint128 amount) internal {
        vm.prank(filler);
        settlement.fill(o, sig, amount);
    }

    function _filled(IEbbSettlement.Order memory o) internal view returns (uint128 filledSell) {
        (filledSell,) = settlement.orderState(settlement.hashOrder(o));
    }

    function _approvedKeyHash(IEbbSettlement.Order memory o) internal view returns (bytes32 keyHash) {
        (, keyHash) = settlement.orderState(settlement.hashOrder(o));
    }
}
