// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {EbbBase} from "./utils/EbbBase.sol";
import {EbbSettlement} from "../src/EbbSettlement.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";
import {EmptyPrecompile} from "./mocks/PqcMocks.sol";
import {FalseReturnToken} from "./mocks/TokenMocks.sol";

/// @notice Regression tests for docs/audit/internal-review-1.md (IR1), one per finding id.
contract InternalReview1Test is EbbBase {
    address internal cold = makeAddr("fresh-cold-wallet"); // has never registered a PQC key

    // ---------------------------------------------------------------------------------------------
    // M-1: every account that receives an internal credit must have a proven PQC key at credit time
    // ---------------------------------------------------------------------------------------------

    function test_IR1_M1_fillToUnregisteredRecipientReverts() public {
        IEbbSettlement.Order memory o = _order();
        o.recipient = cold;
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, cold));
        settlement.fill(o, sig, 1e18);
        assertEq(settlement.balanceOf(cold, address(qUsd)), 0);
    }

    function test_IR1_M1_fillToContractRecipientReverts() public {
        // A contract can never register a PQC key, so credits to it would be locked forever.
        IEbbSettlement.Order memory o = _order();
        o.recipient = address(qUsd);
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, address(qUsd)));
        settlement.fill(o, sig, 1e18);
    }

    function test_IR1_M1_fillToUnprovenRecipientReverts() public {
        keyStatus.setRecord(cold, true, 1, _syntheticKey("cold"), false);
        IEbbSettlement.Order memory o = _order();
        o.recipient = cold;
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, cold));
        settlement.fill(o, sig, 1e18);
    }

    function test_IR1_M1_fillToRegisteredRecipientWorks() public {
        keyStatus.setKey(cold, _syntheticKey("cold"));
        IEbbSettlement.Order memory o = _order();
        o.recipient = cold;
        _fill(solver, o, _signOrder(ALICE_KEY, o), 1e18);
        assertEq(settlement.balanceOf(cold, address(qUsd)), 3_100e6);
    }

    function test_IR1_M1_explicitRecipientEqualToMakerNeedsNoExtraCheck() public {
        IEbbSettlement.Order memory o = _order();
        o.recipient = alice;
        _fill(solver, o, _signOrder(ALICE_KEY, o), 1e18);
        assertEq(settlement.balanceOf(alice, address(qUsd)), 3_100e6);
    }

    function test_IR1_M1_depositOnBehalfOfUnregisteredReverts() public {
        qUsd.mint(carol, 100e6);
        vm.startPrank(carol);
        qUsd.approve(address(settlement), 100e6);
        vm.expectRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, cold));
        settlement.deposit(address(qUsd), 100e6, cold);
        vm.stopPrank();
        assertEq(qUsd.balanceOf(carol), 100e6, "nothing was pulled");
    }

    function test_IR1_M1_depositOnBehalfOfContractReverts() public {
        qUsd.mint(carol, 100e6);
        vm.startPrank(carol);
        qUsd.approve(address(settlement), 100e6);
        vm.expectRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, address(qEth)));
        settlement.deposit(address(qUsd), 100e6, address(qEth));
        vm.stopPrank();
    }

    function test_IR1_M1_firstRegistrantCannotClaimAnything() public {
        // The W7 PoC flow: credit a fresh wallet, then an attacker registers the first key for it. With the fix
        // the credit never happens, so there is nothing to steal.
        IEbbSettlement.Order memory o = _order();
        o.recipient = cold;
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, cold));
        settlement.fill(o, sig, 10e18);
        keyStatus.setKey(cold, publicKeys[BOB_KEY]); // attacker registers "their" key for cold
        assertEq(settlement.balanceOf(cold, address(qUsd)), 0);
        assertEq(settlement.balanceOf(cold, address(qEth)), 0);
    }

    function test_IR1_M1_recipientKeyCheckedEveryFill_evenOnCacheHit() public {
        keyStatus.setKey(cold, _syntheticKey("cold"));
        IEbbSettlement.Order memory o = _order();
        o.recipient = cold;
        _fill(solver, o, _signOrder(ALICE_KEY, o), 1e18);
        keyStatus.clear(cold);
        vm.prank(solver);
        vm.expectRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, cold));
        settlement.fill(o, "", 1e18);
    }

    // ---------------------------------------------------------------------------------------------
    // L-1: deposit fails closed where the precompiles are inactive
    // ---------------------------------------------------------------------------------------------

    function test_IR1_L1_depositFailsClosedOnInactivePrecompiles() public {
        vm.etch(PQC_KEY_STATUS, address(new EmptyPrecompile()).code);
        vm.etch(PQC_VERIFY, address(new EmptyPrecompile()).code);
        qUsd.mint(alice, 1e6);
        vm.startPrank(alice);
        qUsd.approve(address(settlement), 1e6);
        vm.expectRevert(IEbbSettlement.PqcUnavailable.selector);
        settlement.deposit(address(qUsd), 1e6, alice);
        vm.stopPrank();
        assertEq(qUsd.balanceOf(alice), 1e6);
    }

    // ---------------------------------------------------------------------------------------------
    // L-3: no credits to the settlement itself
    // ---------------------------------------------------------------------------------------------

    function test_IR1_L3_depositOnBehalfOfSettlementReverts() public {
        vm.expectRevert(IEbbSettlement.ZeroAddress.selector);
        settlement.deposit(address(qUsd), 1e6, address(settlement));
    }

    function test_IR1_L3_fillWithSettlementRecipientReverts() public {
        IEbbSettlement.Order memory o = _order();
        o.recipient = address(settlement);
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.ZeroAddress.selector);
        settlement.fill(o, sig, 1e18);
    }

    // ---------------------------------------------------------------------------------------------
    // L-2: rotation suspends orders only while the old key is not registered; bumpEpoch is the durable kill
    // ---------------------------------------------------------------------------------------------

    function test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt() public {
        IEbbSettlement.Order memory cached = _order();
        IEbbSettlement.Order memory signedOnly = _order();
        bytes memory signedOnlySig = _signOrder(ALICE_KEY, signedOnly);
        _fill(solver, cached, _signOrder(ALICE_KEY, cached), 1e18);

        // A -> B: both orders are suspended.
        keyStatus.rotate(alice, publicKeys[ROTATED_KEY]);
        _expectRevertFill(cached, "", IEbbSettlement.BadSignatureLength.selector);
        _expectRevertFill(signedOnly, signedOnlySig, IEbbSettlement.BadPqcSignature.selector);

        // B -> A (e.g. a wallet restore re-derives the canonical key): BOTH revive. The cached one needs no sig.
        keyStatus.rotate(alice, publicKeys[ALICE_KEY]);
        _fill(solver, cached, "", 1e18);
        _fill(solver, signedOnly, signedOnlySig, 1e18);

        // The durable cancel-all is bumpEpoch: after it, nothing signed for epoch 0 ever fills again, under any key.
        settlement.bumpEpoch(alice, 1, _signEpoch(ALICE_KEY, alice, 1));
        _expectRevertFill(cached, "", IEbbSettlement.StaleEpoch.selector);
        _expectRevertFill(signedOnly, signedOnlySig, IEbbSettlement.StaleEpoch.selector);
        keyStatus.rotate(alice, publicKeys[ROTATED_KEY]);
        keyStatus.rotate(alice, publicKeys[ALICE_KEY]);
        _expectRevertFill(cached, "", IEbbSettlement.StaleEpoch.selector);
    }

    function _expectRevertFill(IEbbSettlement.Order memory o, bytes memory sig, bytes4 err) internal {
        vm.prank(solver);
        vm.expectRevert(err);
        settlement.fill(o, sig, 1e18);
    }

    // ---------------------------------------------------------------------------------------------
    // I-1: fillBatch with the same order twice (second entry on the cache) is pinned
    // ---------------------------------------------------------------------------------------------

    function test_IR1_I1_fillBatchSameOrderTwiceSecondOnCache() public {
        IEbbSettlement.Order memory o = _order();
        IEbbSettlement.FillParams[] memory fs = new IEbbSettlement.FillParams[](2);
        fs[0] = IEbbSettlement.FillParams(o, _signOrder(ALICE_KEY, o), 4e18);
        fs[1] = IEbbSettlement.FillParams(o, "", 6e18);
        vm.prank(solver);
        settlement.fillBatch(fs);
        assertEq(_filled(o), 10e18);
    }

    // ---------------------------------------------------------------------------------------------
    // Test-quality (a): the gas caps are SUFFICIENT for real precompile prices at the maximum message size
    // ---------------------------------------------------------------------------------------------

    function test_IR1_TQa_maxSizeWithdrawFitsUnderRealGasCap() public {
        // Longest possible WITHDRAW: a 32-byte cosmos id, a 20-digit chain id and 78-digit amount/nonce/deadline.
        // The stand-ins charge the real prices (25,000 + 8/byte verify, ~10k key status).
        string memory id32 = "qorechain-diana-0123456789abcdef";
        assertEq(bytes(id32).length, 32);
        vm.chainId(type(uint64).max);
        EbbSettlement s = new EbbSettlement(id32);
        FalseReturnToken t = new FalseReturnToken(); // a standard bool-returning token unless told to fail
        t.mint(alice, type(uint256).max);
        vm.startPrank(alice);
        t.approve(address(s), type(uint256).max);
        s.deposit(address(t), type(uint256).max, alice);
        vm.stopPrank();
        // withdrawNonce is storage slot 3: jump to a 78-digit nonce.
        uint256 nonce = type(uint256).max - 1;
        vm.store(address(s), keccak256(abi.encode(alice, uint256(3))), bytes32(nonce));

        address to = address(type(uint160).max);
        uint256 amount = type(uint256).max;
        uint256 deadline = type(uint256).max;
        bytes memory message = s.withdrawMessage(alice, address(t), amount, to, nonce, deadline);
        bytes memory sig = _sign(ALICE_KEY, message);
        uint256 input = 4 + 32 * 3 + 3 * 32 + 2592 + 4627 + message.length + 64; // ABI-encoded, generously padded
        uint256 realVerifyCost = 25_000 + 8 * input;
        uint256 cap = 75_000 + 8 * input;
        assertGt(cap, realVerifyCost + 40_000, "headroom above the real price");

        s.withdraw(alice, address(t), amount, to, nonce, deadline, sig);
        assertEq(t.balanceOf(to), amount);
    }
}
