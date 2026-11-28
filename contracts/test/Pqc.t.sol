// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {EbbBase} from "./utils/EbbBase.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";
import {EmptyPrecompile, RawPrecompile, FixturePqcVerify, GasBurnerPrecompile} from "./mocks/PqcMocks.sol";

/// @notice Precompile strictness (SPEC §3): every malformed, missing or negative answer fails closed.
contract PqcTest is EbbBase {
    // ---------------------------------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------------------------------

    /// @dev Calls each ML-DSA-authorised entrypoint for alice and expects `err` from all of them.
    function _expectAllRevert(bytes memory err) internal {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = new bytes(4627);

        vm.prank(solver);
        vm.expectRevert(err);
        settlement.fill(o, sig, 1e18);

        vm.expectRevert(err);
        settlement.cancel(alice, _hashes(keccak256("h")), sig);

        vm.expectRevert(err);
        settlement.bumpEpoch(alice, 1, sig);

        vm.expectRevert(err);
        settlement.withdraw(alice, address(qEth), 1e18, alice, 0, T0, sig);
    }

    function _rawKeyStatus(bytes memory raw) internal {
        vm.etch(PQC_KEY_STATUS, address(new RawPrecompile()).code);
        RawPrecompile(PQC_KEY_STATUS).program(raw, false);
    }

    function _rawVerify(bytes memory raw, bool shouldRevert) internal {
        vm.etch(PQC_VERIFY, address(new RawPrecompile()).code);
        RawPrecompile(PQC_VERIFY).program(raw, shouldRevert);
    }

    /// @dev A canonical 4-output return with arbitrary head words.
    function _status(uint256 registered, uint256 alg, uint256 offset, uint256 proven, bytes memory pk)
        internal
        pure
        returns (bytes memory)
    {
        return abi.encodePacked(
            registered, alg, offset, proven, pk.length, pk, new bytes((32 - pk.length % 32) % 32)
        );
    }

    // ---------------------------------------------------------------------------------------------
    // Inactive / failing precompiles => PqcUnavailable
    // ---------------------------------------------------------------------------------------------

    function test_keyStatus_empty0x_failsClosed() public {
        vm.etch(PQC_KEY_STATUS, address(new EmptyPrecompile()).code);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_keyStatus_codeless_failsClosed() public {
        vm.etch(PQC_KEY_STATUS, "");
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_keyStatus_reverting_failsClosed() public {
        vm.etch(PQC_KEY_STATUS, address(new RawPrecompile()).code);
        RawPrecompile(PQC_KEY_STATUS).program(hex"08c379a0", true);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_verify_empty0x_failsClosed() public {
        vm.etch(PQC_VERIFY, address(new EmptyPrecompile()).code);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_verify_codeless_failsClosed() public {
        vm.etch(PQC_VERIFY, "");
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_verify_reverting_failsClosed() public {
        _rawVerify("", true);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_bothEmpty_mainnetToday_failsClosed() public {
        vm.etch(PQC_VERIFY, address(new EmptyPrecompile()).code);
        vm.etch(PQC_KEY_STATUS, address(new EmptyPrecompile()).code);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_cacheHit_stillNeedsLiveKeyStatus() public {
        IEbbSettlement.Order memory o = _order();
        _fill(solver, o, _signOrder(ALICE_KEY, o), 1e18);
        // A cached order needs no pqcVerify call ...
        vm.etch(PQC_VERIFY, address(new EmptyPrecompile()).code);
        _fill(solver, o, "", 1e18);
        // ... but always needs the live key: with pqcKeyStatus gone, it fails closed.
        vm.etch(PQC_KEY_STATUS, address(new EmptyPrecompile()).code);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.PqcUnavailable.selector);
        settlement.fill(o, "", 1e18);
    }

    // ---------------------------------------------------------------------------------------------
    // Malformed pqcKeyStatus returndata => PqcUnavailable
    // ---------------------------------------------------------------------------------------------

    function test_keyStatus_threeOutputSdkAbi_failsClosed() public {
        // The @qorechain/evm ABI lists 3 outputs. Read as 4, word 3 is the pubkey length, not a bool.
        _rawKeyStatus(abi.encode(true, uint8(1), publicKeys[ALICE_KEY]));
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_keyStatus_159Bytes_failsClosed() public {
        bytes memory full = abi.encode(true, uint8(1), bytes(""), true);
        assertEq(full.length, 160);
        bytes memory short = new bytes(159);
        for (uint256 i; i < 159; ++i) {
            short[i] = full[i];
        }
        _rawKeyStatus(short);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_keyStatus_exactly160Bytes_emptyKey_notProven() public {
        _rawKeyStatus(abi.encode(true, uint8(1), bytes(""), true));
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, alice));
    }

    function test_keyStatus_nonCanonicalRegistered_failsClosed() public {
        _rawKeyStatus(_status(2, 1, 0x80, 1, publicKeys[ALICE_KEY]));
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_keyStatus_nonCanonicalProven_failsClosed() public {
        _rawKeyStatus(_status(1, 1, 0x80, 2, publicKeys[ALICE_KEY]));
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_keyStatus_algorithmIdOverflow_failsClosed() public {
        _rawKeyStatus(_status(1, 257, 0x80, 1, publicKeys[ALICE_KEY]));
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_keyStatus_offsetIntoHead_failsClosed() public {
        _rawKeyStatus(_status(1, 1, 0x60, 1, publicKeys[ALICE_KEY]));
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_keyStatus_offsetOutOfBounds_failsClosed() public {
        _rawKeyStatus(_status(1, 1, 1 << 200, 1, publicKeys[ALICE_KEY]));
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_keyStatus_lengthOutOfBounds_failsClosed() public {
        bytes memory raw = _status(1, 1, 0x80, 1, publicKeys[ALICE_KEY]);
        assembly {
            mstore(add(raw, 0xa0), 2593) // claim one byte more than present
        }
        _rawKeyStatus(raw);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_keyStatus_nonCanonicalButInBoundsOffset_isAccepted() public {
        // A later (non-canonical) offset is fine as long as it is in bounds and after the head.
        bytes memory pk = publicKeys[ALICE_KEY];
        _rawKeyStatus(
            abi.encodePacked(uint256(1), uint256(1), uint256(0xa0), uint256(1), uint256(0), pk.length, pk)
        );
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        _fill(solver, o, sig, 1e18);
    }

    // ---------------------------------------------------------------------------------------------
    // Key checks => PqcKeyNotProven(account)
    // ---------------------------------------------------------------------------------------------

    function test_key_unregistered() public {
        keyStatus.clear(alice);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, alice));
    }

    function test_key_registeredButNotProven() public {
        keyStatus.setRecord(alice, true, 1, publicKeys[ALICE_KEY], false);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, alice));
    }

    function test_key_provenButNotRegistered() public {
        keyStatus.setRecord(alice, false, 1, publicKeys[ALICE_KEY], true);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, alice));
    }

    function test_key_wrongAlgorithm() public {
        keyStatus.setRecord(alice, true, 2, publicKeys[ALICE_KEY], true);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, alice));
        keyStatus.setRecord(alice, true, 0, publicKeys[ALICE_KEY], true);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, alice));
    }

    function test_key_wrongLength() public {
        keyStatus.setRecord(alice, true, 1, new bytes(2591), true);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, alice));
        keyStatus.setRecord(alice, true, 1, new bytes(2593), true);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, alice));
        keyStatus.setRecord(alice, true, 1, "", true);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, alice));
    }

    function test_key_cachedOrderStopsWhenKeyUnproven() public {
        IEbbSettlement.Order memory o = _order();
        _fill(solver, o, _signOrder(ALICE_KEY, o), 1e18);
        keyStatus.setRecord(alice, true, 1, publicKeys[ALICE_KEY], false);
        vm.prank(solver);
        vm.expectRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, alice));
        settlement.fill(o, "", 1e18);
    }

    // ---------------------------------------------------------------------------------------------
    // Signature length and pqcVerify results
    // ---------------------------------------------------------------------------------------------

    function test_sig_wrongLengths() public {
        uint256[4] memory lens = [uint256(0), 4626, 4628, 2420];
        IEbbSettlement.Order memory o = _order();
        for (uint256 i; i < lens.length; ++i) {
            bytes memory sig = new bytes(lens[i]);
            vm.prank(solver);
            vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
            settlement.fill(o, sig, 1e18);
            vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
            settlement.cancel(alice, _hashes(keccak256("h")), sig);
            vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
            settlement.bumpEpoch(alice, 1, sig);
            vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
            settlement.withdraw(alice, address(qEth), 1e18, alice, 0, T0, sig);
        }
    }

    function test_sig_lengthCheckedBeforeVerifyCall() public {
        // With pqcVerify absent, a wrong-length signature still reports BadSignatureLength (no call made).
        vm.etch(PQC_VERIFY, "");
        IEbbSettlement.Order memory o = _order();
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
        settlement.fill(o, new bytes(1), 1e18);
    }

    function test_verify_returnsFalse_badSignature() public {
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.BadPqcSignature.selector));
    }

    function test_verify_nonCanonicalBool_failsClosed() public {
        _rawVerify(abi.encode(uint256(2)), false);
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_verify_wrongReturnLength_failsClosed() public {
        _rawVerify(abi.encode(true, true), false); // 64 bytes
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
        _rawVerify(hex"01", false); // 1 byte
        _expectAllRevert(abi.encodeWithSelector(IEbbSettlement.PqcUnavailable.selector));
    }

    function test_verify_alwaysTrueStandIn_showsKeyAndMessageAreWhatIsChecked() public {
        // If pqcVerify said "true" to everything, the contract would accept any sig: the precompile is the
        // trust root. This documents that the contract itself adds no second signature check.
        _rawVerify(abi.encode(true), false);
        IEbbSettlement.Order memory o = _order();
        _fill(solver, o, new bytes(4627), 1e18);
        assertEq(_filled(o), 1e18);
    }

    function test_wrongMakersKey_badSignature() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory bobSig = _signOrder(BOB_KEY, o); // bob signs alice's order
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.fill(o, bobSig, 1e18);
    }

    // ---------------------------------------------------------------------------------------------
    // Exact precompile calldata (selectors, argument order, message bytes)
    // ---------------------------------------------------------------------------------------------

    function test_exactPrecompileCalldata_fill() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory message = settlement.orderMessage(o);
        bytes memory sig = _sign(ALICE_KEY, message);
        vm.expectCall(PQC_KEY_STATUS, abi.encodeWithSelector(bytes4(0x850dfe51), alice));
        vm.expectCall(
            PQC_VERIFY, abi.encodeWithSelector(bytes4(0xf52bde0a), publicKeys[ALICE_KEY], sig, message)
        );
        _fill(solver, o, sig, 1e18);
    }

    function test_exactPrecompileCalldata_withdraw() public {
        bytes memory message = settlement.withdrawMessage(alice, address(qEth), 1e18, carol, 0, T0);
        bytes memory sig = _sign(ALICE_KEY, message);
        vm.expectCall(
            PQC_VERIFY, abi.encodeWithSelector(bytes4(0xf52bde0a), publicKeys[ALICE_KEY], sig, message)
        );
        settlement.withdraw(alice, address(qEth), 1e18, carol, 0, T0, sig);
    }

    function test_selectors() public pure {
        assertEq(bytes4(keccak256("pqcVerify(bytes,bytes,bytes)")), bytes4(0xf52bde0a));
        assertEq(bytes4(keccak256("pqcKeyStatus(address)")), bytes4(0x850dfe51));
    }

    function test_fixtureVerifier_rejectsUnregisteredTriples() public {
        if (ffiMode) return;
        FixturePqcVerify v = FixturePqcVerify(PQC_VERIFY);
        assertFalse(v.pqcVerify(publicKeys[0], new bytes(4627), "m"));
        v.accept(publicKeys[0], "m", new bytes(4627));
        assertTrue(v.pqcVerify(publicKeys[0], new bytes(4627), "m"));
        assertFalse(v.pqcVerify(publicKeys[1], new bytes(4627), "m"));
    }

    // ---------------------------------------------------------------------------------------------
    // Gas caps (R8: a reverting precompile burns all forwarded gas)
    // ---------------------------------------------------------------------------------------------

    function test_gasCap_verifyBurnerIsBounded() public {
        vm.etch(PQC_VERIFY, address(new GasBurnerPrecompile()).code);
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = new bytes(4627);
        uint256 before = gasleft();
        vm.prank(solver);
        try settlement.fill{gas: 10_000_000}(o, sig, 1e18) {
            fail();
        } catch (bytes memory err) {
            assertEq(bytes4(err), IEbbSettlement.PqcUnavailable.selector);
        }
        // Cap: 75,000 + 8 * ~7.6 KB of input ~= 136k burned, plus the fill's own work.
        assertLt(before - gasleft(), 400_000, "the burn is capped, not 10M");
    }

    function test_gasCap_keyStatusBurnerIsBounded() public {
        vm.etch(PQC_KEY_STATUS, address(new GasBurnerPrecompile()).code);
        uint256 before = gasleft();
        try settlement.bumpEpoch{gas: 10_000_000}(alice, 1, new bytes(4627)) {
            fail();
        } catch (bytes memory err) {
            assertEq(bytes4(err), IEbbSettlement.PqcUnavailable.selector);
        }
        assertLt(before - gasleft(), 200_000, "key-status burn capped at 100k");
    }

    function test_gasCap_starvedCallRevertsNeverSilentlyFalse() public {
        // Too little gas left for the capped call: the out-of-gas inside the precompile must surface as
        // PqcUnavailable (the whole tx reverts), never as an accepted or a rejected signature.
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.etch(PQC_VERIFY, address(new GasBurnerPrecompile()).code);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.PqcUnavailable.selector);
        settlement.fill{gas: 150_000}(o, sig, 1e18);
        assertEq(_filled(o), 0);
    }
}
