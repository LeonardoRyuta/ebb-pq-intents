// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {EbbBase} from "./utils/EbbBase.sol";
import {EbbSettlement} from "../src/EbbSettlement.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";

/// @notice Unit tests: every function, every revert, events and state.
contract EbbSettlementTest is EbbBase {
    // ---------------------------------------------------------------------------------------------
    // Constructor and constants
    // ---------------------------------------------------------------------------------------------

    function test_constructor_storesCosmosChainId() public view {
        assertEq(settlement.cosmosChainId(), COSMOS_CHAIN_ID);
    }

    function test_constructor_acceptsBoundaryLengths() public {
        assertEq(new EbbSettlement("x").cosmosChainId(), "x");
        string memory id32 = "abcdefghijklmnopqrstuvwxyz-01234";
        assertEq(bytes(id32).length, 32);
        EbbSettlement s = new EbbSettlement(id32);
        assertEq(s.cosmosChainId(), id32);
        assertEq(
            string(s.epochMessage(alice, 1)),
            string.concat(
                "qorechain-msg-v1|",
                id32,
                "|Ebb epoch v1\nchain:31337\nsettlement:",
                vm.toLowercase(vm.toString(address(s))),
                "\nmaker:",
                vm.toLowercase(vm.toString(alice)),
                "\nepoch:1"
            )
        );
    }

    function test_constructor_revertsOnBadChainId() public {
        vm.expectRevert(IEbbSettlement.InvalidCosmosChainId.selector);
        new EbbSettlement("");
        vm.expectRevert(IEbbSettlement.InvalidCosmosChainId.selector);
        new EbbSettlement("abcdefghijklmnopqrstuvwxyz-012345"); // 33 bytes
        vm.expectRevert(IEbbSettlement.InvalidCosmosChainId.selector);
        new EbbSettlement("qore|chain");
        vm.expectRevert(IEbbSettlement.InvalidCosmosChainId.selector);
        new EbbSettlement("qore chain");
        vm.expectRevert(IEbbSettlement.InvalidCosmosChainId.selector);
        new EbbSettlement("qore\nchain");
        vm.expectRevert(IEbbSettlement.InvalidCosmosChainId.selector);
        new EbbSettlement(string(hex"7f"));
    }

    function test_orderTypehash_matchesSpec() public view {
        assertEq(
            settlement.ORDER_TYPEHASH(),
            keccak256(
                "EbbOrder(address maker,address sellToken,address buyToken,address recipient,uint128 sellAmount,uint128 startBuyAmount,uint128 endBuyAmount,uint40 startTime,uint40 endTime,uint40 deadline,address exclusiveFiller,uint40 exclusivityEnd,uint32 epoch,bool partiallyFillable,uint256 salt)"
            )
        );
    }

    function test_hashOrder_equalsFieldByFieldEncoding() public {
        IEbbSettlement.Order memory o = _order();
        o.recipient = carol;
        o.exclusiveFiller = solver;
        o.exclusivityEnd = T0 + 30;
        o.epoch = 7;
        o.partiallyFillable = false;
        bytes memory a = abi.encode(
            settlement.ORDER_TYPEHASH(),
            o.maker,
            o.sellToken,
            o.buyToken,
            o.recipient,
            o.sellAmount,
            o.startBuyAmount
        );
        bytes memory b = abi.encode(o.endBuyAmount, o.startTime, o.endTime, o.deadline, o.exclusiveFiller);
        bytes memory c = abi.encode(o.exclusivityEnd, o.epoch, o.partiallyFillable, o.salt);
        assertEq(settlement.hashOrder(o), keccak256(bytes.concat(a, b, c)));
    }

    // ---------------------------------------------------------------------------------------------
    // deposit
    // ---------------------------------------------------------------------------------------------

    function test_deposit_creditsOnBehalfOf() public {
        qUsd.mint(carol, 500e6);
        vm.startPrank(carol);
        qUsd.approve(address(settlement), 500e6);
        vm.expectEmit(address(settlement));
        emit IEbbSettlement.Deposited(carol, bob, address(qUsd), 500e6);
        settlement.deposit(address(qUsd), 500e6, bob);
        vm.stopPrank();
        assertEq(settlement.balanceOf(bob, address(qUsd)), 500e6);
        assertEq(settlement.balanceOf(carol, address(qUsd)), 0);
        assertEq(qUsd.balanceOf(address(settlement)), 500e6);
    }

    function test_deposit_revertsZeroAddress() public {
        vm.expectRevert(IEbbSettlement.ZeroAddress.selector);
        settlement.deposit(address(qUsd), 1, address(0));
    }

    function test_deposit_revertsZeroAmount() public {
        vm.expectRevert(IEbbSettlement.ZeroAmount.selector);
        settlement.deposit(address(qUsd), 0, alice);
    }

    function test_deposit_revertsWithoutAllowance() public {
        qUsd.mint(carol, 1e6);
        vm.prank(carol);
        vm.expectRevert(IEbbSettlement.TransferFailed.selector);
        settlement.deposit(address(qUsd), 1e6, carol);
    }

    function test_deposit_revertsOnCodelessToken() public {
        vm.expectRevert(IEbbSettlement.TransferFailed.selector);
        settlement.deposit(makeAddr("not-a-token"), 1, alice);
    }

    // ---------------------------------------------------------------------------------------------
    // fill: happy paths
    // ---------------------------------------------------------------------------------------------

    function test_fill_full_atStartPrice() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        bytes32 h = settlement.hashOrder(o);
        bytes32 keyHash = keccak256(publicKeys[ALICE_KEY]);

        uint256 solverUsdBefore = qUsd.balanceOf(solver);
        vm.expectEmit(address(settlement));
        emit IEbbSettlement.OrderApproved(h, alice, keyHash);
        vm.expectEmit(address(settlement));
        emit IEbbSettlement.Filled(h, alice, solver, address(qEth), address(qUsd), 10e18, 31_000e6, alice);
        _fill(solver, o, sig, 10e18);

        assertEq(qEth.balanceOf(solver), 10e18);
        assertEq(qUsd.balanceOf(solver), solverUsdBefore - 31_000e6);
        assertEq(settlement.balanceOf(alice, address(qEth)), 90e18);
        assertEq(settlement.balanceOf(alice, address(qUsd)), 31_000e6);
        (uint128 filledSell, bytes32 approved) = settlement.orderState(h);
        bool cancelled = settlement.isCancelled(alice, h);
        assertEq(filledSell, 10e18);
        assertFalse(cancelled);
        assertEq(approved, keyHash);
    }

    function test_fill_atEndPriceAndUntilDeadline() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.warp(o.deadline); // inclusive
        _fill(solver, o, sig, 10e18);
        assertEq(settlement.balanceOf(alice, address(qUsd)), 29_000e6);
    }

    function test_fill_midDecay() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.warp(T0 + 150); // a quarter of the way: 31000 - 2000/4 = 30500
        _fill(solver, o, sig, 10e18);
        assertEq(settlement.balanceOf(alice, address(qUsd)), 30_500e6);
    }

    function test_fill_beforeStartTime_paysStartPrice() public {
        IEbbSettlement.Order memory o = _order();
        o.startTime = T0 + 100;
        o.endTime = T0 + 700;
        bytes memory sig = _signOrder(ALICE_KEY, o);
        _fill(solver, o, sig, 10e18);
        assertEq(settlement.balanceOf(alice, address(qUsd)), 31_000e6);
    }

    function test_fill_creditsRecipientInternally() public {
        IEbbSettlement.Order memory o = _order();
        o.recipient = carol;
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.expectEmit(address(settlement));
        emit IEbbSettlement.Filled(
            settlement.hashOrder(o), alice, solver, address(qEth), address(qUsd), 10e18, 31_000e6, carol
        );
        _fill(solver, o, sig, 10e18);
        assertEq(settlement.balanceOf(carol, address(qUsd)), 31_000e6);
        assertEq(settlement.balanceOf(alice, address(qUsd)), 0);
        assertEq(qUsd.balanceOf(carol), 0, "credited internally, not transferred");
    }

    function test_fill_fixedPriceOrder_startEqualsEnd() public {
        IEbbSettlement.Order memory o = _order();
        o.endTime = o.startTime;
        o.endBuyAmount = 30_000e6;
        bytes memory sig = _signOrder(ALICE_KEY, o);
        _fill(solver, o, sig, 10e18);
        assertEq(settlement.balanceOf(alice, address(qUsd)), 30_000e6, "endBuyAmount from t >= endTime");
    }

    function test_fill_makerCanFillOwnOrder() public {
        _fundSolver(alice, 100_000e6);
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        _fill(alice, o, sig, 10e18);
        assertEq(qEth.balanceOf(alice), 10e18);
    }

    // ---------------------------------------------------------------------------------------------
    // fill: partial fills and the verify-once cache
    // ---------------------------------------------------------------------------------------------

    function test_fill_partial_thenCacheHitWithEmptySig() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        _fill(solver, o, sig, 4e18);
        assertEq(_filled(o), 4e18);
        assertEq(settlement.balanceOf(alice, address(qUsd)), 12_400e6);

        // Cache hit: no signature needed, and no OrderApproved event.
        vm.recordLogs();
        _fill(solver2, o, "", 6e18);
        assertEq(vm.getRecordedLogs().length, 3, "Filled + two token Transfers, no OrderApproved");
        assertEq(_filled(o), 10e18);
        assertEq(settlement.balanceOf(alice, address(qUsd)), 31_000e6);
        assertEq(qEth.balanceOf(solver2), 6e18);
    }

    function test_fill_cacheHit_ignoresGarbageSig() public {
        IEbbSettlement.Order memory o = _order();
        _fill(solver, o, _signOrder(ALICE_KEY, o), 1e18);
        _fill(solver, o, hex"deadbeef", 1e18);
        assertEq(_filled(o), 2e18);
    }

    function test_fill_partialRoundsUpForMaker() public {
        IEbbSettlement.Order memory o = _order();
        o.sellAmount = 3;
        o.startBuyAmount = 10;
        o.endBuyAmount = 10;
        bytes memory sig = _signOrder(ALICE_KEY, o);
        _fill(solver, o, sig, 1); // ceil(1 * 10 / 3) = 4
        assertEq(settlement.balanceOf(alice, address(qUsd)), 4);
        _fill(solver, o, "", 1); // 4 again
        _fill(solver, o, "", 1);
        assertEq(settlement.balanceOf(alice, address(qUsd)), 12, "sum of ceilings >= 10");
    }

    function test_fill_revertsOverfill() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        _fill(solver, o, sig, 7e18);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.Overfill.selector);
        settlement.fill(o, "", 3e18 + 1);
    }

    function test_fill_revertsOverfill_singleFill() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.Overfill.selector);
        settlement.fill(o, sig, 10e18 + 1);
    }

    function test_fill_revertsOverfill_maxUint128() public {
        IEbbSettlement.Order memory o = _order();
        _fill(solver, o, _signOrder(ALICE_KEY, o), 1);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.Overfill.selector);
        settlement.fill(o, "", type(uint128).max);
    }

    function test_fill_fillOrKill_full() public {
        IEbbSettlement.Order memory o = _order();
        o.partiallyFillable = false;
        _fill(solver, o, _signOrder(ALICE_KEY, o), 10e18);
        assertEq(_filled(o), 10e18);
    }

    function test_fill_fillOrKill_revertsPartial() public {
        IEbbSettlement.Order memory o = _order();
        o.partiallyFillable = false;
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.PartialFillNotAllowed.selector);
        settlement.fill(o, sig, 5e18);
    }

    function test_fill_fillOrKill_revertsSecondFill() public {
        IEbbSettlement.Order memory o = _order();
        o.partiallyFillable = false;
        bytes memory sig = _signOrder(ALICE_KEY, o);
        _fill(solver, o, sig, 10e18);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.Overfill.selector);
        settlement.fill(o, sig, 10e18);
    }

    function test_fill_fillOrKill_revertsOnPriorFillState() public {
        // A fill-or-kill order with prior fill state (only reachable if the same hash were partially filled)
        // is rejected by the partial-fill rule. Simulate the state with vm.store.
        IEbbSettlement.Order memory o = _order();
        o.partiallyFillable = false;
        bytes32 h = settlement.hashOrder(o);
        bytes32 slot = keccak256(abi.encode(h, uint256(1))); // orderState is storage slot 1
        vm.store(address(settlement), slot, bytes32(uint256(1)));
        assertEq(_filled(o), 1);
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.PartialFillNotAllowed.selector);
        settlement.fill(o, sig, 10e18 - 1);
    }

    // ---------------------------------------------------------------------------------------------
    // fill: key rotation suspends cached approvals (while the new key is registered; see IR1 L-2)
    // ---------------------------------------------------------------------------------------------

    function test_fill_keyRotation_suspendsCachedApproval() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory oldSig = _signOrder(ALICE_KEY, o);
        _fill(solver, o, oldSig, 2e18);
        assertEq(_approvedKeyHash(o), keccak256(publicKeys[ALICE_KEY]));

        keyStatus.rotate(alice, publicKeys[ROTATED_KEY]);

        // The cached approval no longer counts: an empty sig now fails the length check ...
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
        settlement.fill(o, "", 1e18);
        // ... and the old key's signature does not verify under the new key.
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.fill(o, oldSig, 1e18);

        // A re-signature by the new key re-approves the order under the new key hash.
        bytes memory newSig = _signOrder(ROTATED_KEY, o);
        bytes32 newKeyHash = keccak256(publicKeys[ROTATED_KEY]);
        vm.expectEmit(address(settlement));
        emit IEbbSettlement.OrderApproved(settlement.hashOrder(o), alice, newKeyHash);
        _fill(solver, o, newSig, 1e18);
        assertEq(_approvedKeyHash(o), newKeyHash);
        _fill(solver, o, "", 1e18); // and the cache works again
        assertEq(_filled(o), 4e18);
    }

    function test_fill_rotateABA_afterReapprovalUnderB_needsFreshVerifyUnderA() public {
        // A -> B -> A AFTER the order was re-approved under B: the cache holds B's hash, so going back to A needs
        // a fresh verification under A. (Without a re-approval under B, going back to A revives the A approval;
        // see test_IR1_L2_rotateBackRevivesCachedApproval_bumpEpochKillsIt.)
        IEbbSettlement.Order memory o = _order();
        _fill(solver, o, _signOrder(ALICE_KEY, o), 1e18);
        keyStatus.rotate(alice, publicKeys[ROTATED_KEY]);
        _fill(solver, o, _signOrder(ROTATED_KEY, o), 1e18);
        keyStatus.rotate(alice, publicKeys[ALICE_KEY]);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
        settlement.fill(o, "", 1e18);
    }

    // ---------------------------------------------------------------------------------------------
    // fill: reverts
    // ---------------------------------------------------------------------------------------------

    function _expectFillRevert(IEbbSettlement.Order memory o, bytes memory sig, uint128 amount, bytes4 err)
        internal
    {
        vm.prank(solver);
        vm.expectRevert(err);
        settlement.fill(o, sig, amount);
    }

    function test_fill_invalidOrder_zeroMaker() public {
        IEbbSettlement.Order memory o = _order();
        o.maker = address(0);
        _expectFillRevert(o, "", 1, IEbbSettlement.InvalidOrder.selector);
    }

    function test_fill_invalidOrder_sameTokens() public {
        IEbbSettlement.Order memory o = _order();
        o.buyToken = o.sellToken;
        _expectFillRevert(o, "", 1, IEbbSettlement.InvalidOrder.selector);
    }

    function test_fill_invalidOrder_zeroSellAmount() public {
        IEbbSettlement.Order memory o = _order();
        o.sellAmount = 0;
        _expectFillRevert(o, "", 1, IEbbSettlement.InvalidOrder.selector);
    }

    function test_fill_invalidOrder_zeroEndBuy() public {
        IEbbSettlement.Order memory o = _order();
        o.endBuyAmount = 0;
        _expectFillRevert(o, "", 1, IEbbSettlement.InvalidOrder.selector);
    }

    function test_fill_invalidOrder_endAboveStart() public {
        IEbbSettlement.Order memory o = _order();
        o.endBuyAmount = o.startBuyAmount + 1;
        _expectFillRevert(o, "", 1, IEbbSettlement.InvalidOrder.selector);
    }

    function test_fill_invalidOrder_startAfterEnd() public {
        IEbbSettlement.Order memory o = _order();
        o.startTime = o.endTime + 1;
        _expectFillRevert(o, "", 1, IEbbSettlement.InvalidOrder.selector);
    }

    function test_fill_invalidOrder_endAfterDeadline() public {
        IEbbSettlement.Order memory o = _order();
        o.endTime = o.deadline + 1;
        _expectFillRevert(o, "", 1, IEbbSettlement.InvalidOrder.selector);
    }

    function test_fill_revertsExpired() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.warp(o.deadline + 1);
        _expectFillRevert(o, sig, 1, IEbbSettlement.OrderExpired.selector);
    }

    function test_fill_revertsStaleEpoch_past() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        settlement.bumpEpoch(alice, 1, _signEpoch(ALICE_KEY, alice, 1));
        _expectFillRevert(o, sig, 1, IEbbSettlement.StaleEpoch.selector);
    }

    function test_fill_revertsStaleEpoch_future() public {
        IEbbSettlement.Order memory o = _order();
        o.epoch = 1;
        bytes memory sig = _signOrder(ALICE_KEY, o);
        _expectFillRevert(o, sig, 1, IEbbSettlement.StaleEpoch.selector);
    }

    function test_fill_revertsCancelled() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        bytes32[] memory hs = _hashes(settlement.hashOrder(o));
        settlement.cancel(alice, hs, _signCancel(ALICE_KEY, alice, hs));
        _expectFillRevert(o, sig, 1, IEbbSettlement.OrderCancelled.selector);
    }

    function test_fill_revertsZeroAmount() public {
        IEbbSettlement.Order memory o = _order();
        _expectFillRevert(o, _signOrder(ALICE_KEY, o), 0, IEbbSettlement.ZeroAmount.selector);
    }

    function test_fill_revertsInsufficientMakerBalance() public {
        IEbbSettlement.Order memory o = _order();
        o.sellAmount = 101e18;
        _expectFillRevert(o, _signOrder(ALICE_KEY, o), 101e18, IEbbSettlement.InsufficientBalance.selector);
    }

    function test_fill_revertsWhenSolverCannotPay() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(carol); // no qUSD, no allowance
        vm.expectRevert(IEbbSettlement.TransferFailed.selector);
        settlement.fill(o, sig, 1e18);
    }

    // ---------------------------------------------------------------------------------------------
    // fill: exclusivity
    // ---------------------------------------------------------------------------------------------

    function test_fill_exclusivity_onlyExclusiveFillerDuringWindow() public {
        IEbbSettlement.Order memory o = _order();
        o.exclusiveFiller = solver;
        o.exclusivityEnd = T0 + 60;
        bytes memory sig = _signOrder(ALICE_KEY, o);

        vm.prank(solver2);
        vm.expectRevert(IEbbSettlement.NotExclusiveFiller.selector);
        settlement.fill(o, sig, 1e18);

        _fill(solver, o, sig, 1e18); // the exclusive filler may

        vm.warp(T0 + 59);
        vm.prank(solver2);
        vm.expectRevert(IEbbSettlement.NotExclusiveFiller.selector);
        settlement.fill(o, "", 1e18);

        vm.warp(T0 + 60); // window end is exclusive: anyone from here on
        _fill(solver2, o, "", 1e18);
        assertEq(_filled(o), 2e18);
    }

    function test_fill_exclusivity_zeroFillerMeansOpen() public {
        IEbbSettlement.Order memory o = _order();
        o.exclusiveFiller = address(0);
        o.exclusivityEnd = T0 + 1000;
        _fill(solver2, o, _signOrder(ALICE_KEY, o), 1e18);
    }

    // ---------------------------------------------------------------------------------------------
    // fillBatch
    // ---------------------------------------------------------------------------------------------

    function test_fillBatch_fillsAll() public {
        IEbbSettlement.Order memory o1 = _order();
        IEbbSettlement.Order memory o2 = _orderFor(bob);
        IEbbSettlement.FillParams[] memory fs = new IEbbSettlement.FillParams[](3);
        fs[0] = IEbbSettlement.FillParams(o1, _signOrder(ALICE_KEY, o1), 5e18);
        fs[1] = IEbbSettlement.FillParams(o2, _signOrder(BOB_KEY, o2), 10e18);
        fs[2] = IEbbSettlement.FillParams(o1, "", 5e18); // same order again: cache hit within the batch
        vm.prank(solver);
        settlement.fillBatch(fs);
        assertEq(_filled(o1), 10e18);
        assertEq(_filled(o2), 10e18);
        assertEq(qEth.balanceOf(solver), 20e18);
        assertEq(settlement.balanceOf(alice, address(qUsd)), 31_000e6);
        assertEq(settlement.balanceOf(bob, address(qUsd)), 31_000e6);
    }

    function test_fillBatch_isAtomic() public {
        IEbbSettlement.Order memory o1 = _order();
        IEbbSettlement.Order memory o2 = _orderFor(bob);
        IEbbSettlement.FillParams[] memory fs = new IEbbSettlement.FillParams[](2);
        fs[0] = IEbbSettlement.FillParams(o1, _signOrder(ALICE_KEY, o1), 5e18);
        fs[1] = IEbbSettlement.FillParams(o2, _signOrder(ALICE_KEY, o2), 10e18); // wrong key for bob
        uint256 solverUsd = qUsd.balanceOf(solver);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.fillBatch(fs);
        assertEq(_filled(o1), 0, "first fill rolled back");
        assertEq(_approvedKeyHash(o1), bytes32(0), "approval rolled back");
        assertEq(qUsd.balanceOf(solver), solverUsd);
        assertEq(settlement.balanceOf(alice, address(qEth)), 100e18);
    }

    function test_fillBatch_revertsEmpty() public {
        vm.expectRevert(IEbbSettlement.ZeroAmount.selector);
        settlement.fillBatch(new IEbbSettlement.FillParams[](0));
    }

    function test_fillBatch_overfillAcrossEntriesReverts() public {
        IEbbSettlement.Order memory o = _order();
        IEbbSettlement.FillParams[] memory fs = new IEbbSettlement.FillParams[](2);
        fs[0] = IEbbSettlement.FillParams(o, _signOrder(ALICE_KEY, o), 6e18);
        fs[1] = IEbbSettlement.FillParams(o, "", 6e18);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.Overfill.selector);
        settlement.fillBatch(fs);
    }

    // ---------------------------------------------------------------------------------------------
    // cancel
    // ---------------------------------------------------------------------------------------------

    function test_cancel_marksAllAndEmits() public {
        IEbbSettlement.Order memory o1 = _order();
        IEbbSettlement.Order memory o2 = _order();
        bytes32[] memory hs = new bytes32[](2);
        hs[0] = settlement.hashOrder(o1);
        hs[1] = settlement.hashOrder(o2);
        bytes memory sig = _signCancel(ALICE_KEY, alice, hs);
        vm.expectEmit(address(settlement));
        emit IEbbSettlement.Cancelled(alice, hs[0]);
        vm.expectEmit(address(settlement));
        emit IEbbSettlement.Cancelled(alice, hs[1]);
        vm.prank(carol); // anyone may relay
        settlement.cancel(alice, hs, sig);
        bool c1 = settlement.isCancelled(alice, hs[0]);
        bool c2 = settlement.isCancelled(alice, hs[1]);
        assertTrue(c1 && c2);
    }

    function test_cancel_isIdempotent_replayIsHarmless() public {
        IEbbSettlement.Order memory o = _order();
        bytes32[] memory hs = _hashes(settlement.hashOrder(o));
        bytes memory sig = _signCancel(ALICE_KEY, alice, hs);
        settlement.cancel(alice, hs, sig);
        settlement.cancel(alice, hs, sig); // replay: still cancelled, nothing else changes
        bool c = settlement.isCancelled(alice, hs[0]);
        assertTrue(c);
    }

    function test_cancel_partiallyFilledOrderStopsFilling() public {
        IEbbSettlement.Order memory o = _order();
        _fill(solver, o, _signOrder(ALICE_KEY, o), 3e18);
        bytes32[] memory hs = _hashes(settlement.hashOrder(o));
        settlement.cancel(alice, hs, _signCancel(ALICE_KEY, alice, hs));
        _expectFillRevert(o, "", 1e18, IEbbSettlement.OrderCancelled.selector);
        assertEq(_filled(o), 3e18);
    }

    function test_cancel_crossMaker_hasNoEffect() public {
        // Bob (a registered maker with his own valid key) signs a CANCEL naming ALICE's order hash.
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        bytes32[] memory hs = _hashes(settlement.hashOrder(o));
        bytes memory bobSig = _signCancel(BOB_KEY, bob, hs);
        vm.expectEmit(address(settlement));
        emit IEbbSettlement.Cancelled(bob, hs[0]);
        settlement.cancel(bob, hs, bobSig);
        assertTrue(settlement.isCancelled(bob, hs[0]), "recorded under bob only");
        assertFalse(settlement.isCancelled(alice, hs[0]));
        _fill(solver, o, sig, 10e18); // alice's order is untouched
        assertEq(_filled(o), 10e18);
    }

    function test_cancel_ownCancelStillWorksAfterCrossMakerAttempt() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        bytes32[] memory hs = _hashes(settlement.hashOrder(o));
        settlement.cancel(bob, hs, _signCancel(BOB_KEY, bob, hs));
        settlement.cancel(alice, hs, _signCancel(ALICE_KEY, alice, hs));
        assertTrue(settlement.isCancelled(alice, hs[0]));
        _expectFillRevert(o, sig, 1e18, IEbbSettlement.OrderCancelled.selector);
    }

    function test_cancel_aliceSigCannotBeRelabelledAsBob() public {
        bytes32[] memory hs = _hashes(keccak256("x"));
        bytes memory sig = _signCancel(ALICE_KEY, alice, hs);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.cancel(bob, hs, sig);
    }

    function test_cancel_revertsEmpty() public {
        vm.expectRevert(IEbbSettlement.ZeroAmount.selector);
        settlement.cancel(alice, new bytes32[](0), "");
    }

    function test_cancel_revertsBadSig() public {
        bytes32[] memory hs = _hashes(keccak256("x"));
        bytes memory sig = _signCancel(BOB_KEY, alice, hs);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.cancel(alice, hs, sig);
    }

    function test_cancel_revertsSigForDifferentHashes() public {
        bytes32[] memory signed = _hashes(keccak256("a"));
        bytes memory sig = _signCancel(ALICE_KEY, alice, signed);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.cancel(alice, _hashes(keccak256("b")), sig);
    }

    function test_cancel_revertsBadLength() public {
        vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
        settlement.cancel(alice, _hashes(keccak256("a")), new bytes(4626));
    }

    function test_cancel_revertsUnregisteredMaker() public {
        address nobody = makeAddr("nobody");
        vm.expectRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, nobody));
        settlement.cancel(nobody, _hashes(keccak256("a")), new bytes(4627));
    }

    // ---------------------------------------------------------------------------------------------
    // bumpEpoch
    // ---------------------------------------------------------------------------------------------

    function test_bumpEpoch_setsAndEmits() public {
        bytes memory sig = _signEpoch(ALICE_KEY, alice, 5);
        vm.expectEmit(address(settlement));
        emit IEbbSettlement.EpochBumped(alice, 5);
        vm.prank(carol);
        settlement.bumpEpoch(alice, 5, sig);
        assertEq(settlement.makerEpoch(alice), 5);
        assertEq(settlement.makerEpoch(bob), 0);
    }

    function test_bumpEpoch_killsAllOpenOrders_newEpochOrdersWork() public {
        IEbbSettlement.Order memory o1 = _order();
        IEbbSettlement.Order memory o2 = _order();
        bytes memory s1 = _signOrder(ALICE_KEY, o1);
        _fill(solver, o2, _signOrder(ALICE_KEY, o2), 1e18); // cached
        settlement.bumpEpoch(alice, 1, _signEpoch(ALICE_KEY, alice, 1));
        _expectFillRevert(o1, s1, 1e18, IEbbSettlement.StaleEpoch.selector);
        _expectFillRevert(o2, "", 1e18, IEbbSettlement.StaleEpoch.selector);
        IEbbSettlement.Order memory o3 = _order();
        assertEq(o3.epoch, 1);
        _fill(solver, o3, _signOrder(ALICE_KEY, o3), 1e18);
    }

    function test_bumpEpoch_revertsNotIncreasing_andReplay() public {
        bytes memory sig = _signEpoch(ALICE_KEY, alice, 2);
        settlement.bumpEpoch(alice, 2, sig);
        vm.expectRevert(IEbbSettlement.EpochNotIncreasing.selector);
        settlement.bumpEpoch(alice, 2, sig); // replay
        vm.expectRevert(IEbbSettlement.EpochNotIncreasing.selector);
        settlement.bumpEpoch(alice, 1, sig);
        vm.expectRevert(IEbbSettlement.EpochNotIncreasing.selector);
        settlement.bumpEpoch(bob, 0, sig);
    }

    function test_bumpEpoch_revertsSigForOtherEpoch() public {
        bytes memory sig = _signEpoch(ALICE_KEY, alice, 2);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.bumpEpoch(alice, 3, sig);
    }

    function test_bumpEpoch_toMaxThenStuck() public {
        settlement.bumpEpoch(alice, type(uint32).max, _signEpoch(ALICE_KEY, alice, type(uint32).max));
        assertEq(settlement.makerEpoch(alice), type(uint32).max);
        vm.expectRevert(IEbbSettlement.EpochNotIncreasing.selector);
        settlement.bumpEpoch(alice, type(uint32).max, "");
    }

    // ---------------------------------------------------------------------------------------------
    // withdraw
    // ---------------------------------------------------------------------------------------------

    function test_withdraw_transfersAndBumpsNonce() public {
        uint256 deadline = T0 + 100;
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(qEth), 40e18, carol, 0, deadline);
        vm.expectEmit(address(settlement));
        emit IEbbSettlement.Withdrawn(alice, address(qEth), carol, 40e18, 0);
        vm.prank(solver); // anyone may relay
        settlement.withdraw(alice, address(qEth), 40e18, carol, 0, deadline, sig);
        assertEq(qEth.balanceOf(carol), 40e18);
        assertEq(settlement.balanceOf(alice, address(qEth)), 60e18);
        assertEq(settlement.withdrawNonce(alice), 1);
    }

    function test_withdraw_replayFails() public {
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(qEth), 1e18, alice, 0, T0);
        settlement.withdraw(alice, address(qEth), 1e18, alice, 0, T0, sig);
        vm.expectRevert(IEbbSettlement.BadNonce.selector);
        settlement.withdraw(alice, address(qEth), 1e18, alice, 0, T0, sig);
        // The same signature cannot be re-labelled with the next nonce either.
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.withdraw(alice, address(qEth), 1e18, alice, 1, T0, sig);
    }

    function test_withdraw_sequentialNonces() public {
        for (uint256 n; n < 3; ++n) {
            bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(qEth), 1e18, alice, n, T0);
            settlement.withdraw(alice, address(qEth), 1e18, alice, n, T0, sig);
        }
        assertEq(settlement.withdrawNonce(alice), 3);
        assertEq(qEth.balanceOf(alice), 3e18);
    }

    function test_withdraw_futureNonceRejected() public {
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(qEth), 1e18, alice, 1, T0);
        vm.expectRevert(IEbbSettlement.BadNonce.selector);
        settlement.withdraw(alice, address(qEth), 1e18, alice, 1, T0, sig);
    }

    function test_withdraw_revertsZeroTo() public {
        vm.expectRevert(IEbbSettlement.ZeroAddress.selector);
        settlement.withdraw(alice, address(qEth), 1, address(0), 0, T0, "");
    }

    function test_withdraw_revertsToSettlement() public {
        vm.expectRevert(IEbbSettlement.ZeroAddress.selector);
        settlement.withdraw(alice, address(qEth), 1, address(settlement), 0, T0, "");
    }

    function test_withdraw_revertsZeroAmount() public {
        vm.expectRevert(IEbbSettlement.ZeroAmount.selector);
        settlement.withdraw(alice, address(qEth), 0, alice, 0, T0, "");
    }

    function test_withdraw_revertsExpired() public {
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(qEth), 1, alice, 0, T0 - 1);
        vm.expectRevert(IEbbSettlement.WithdrawExpired.selector);
        settlement.withdraw(alice, address(qEth), 1, alice, 0, T0 - 1, sig);
    }

    function test_withdraw_revertsInsufficientBalance() public {
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(qEth), 100e18 + 1, alice, 0, T0);
        vm.expectRevert(IEbbSettlement.InsufficientBalance.selector);
        settlement.withdraw(alice, address(qEth), 100e18 + 1, alice, 0, T0, sig);
    }

    function test_withdraw_revertsTamperedFields() public {
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(qEth), 1e18, alice, 0, T0 + 10);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.withdraw(alice, address(qEth), 2e18, alice, 0, T0 + 10, sig); // amount
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.withdraw(alice, address(qEth), 1e18, carol, 0, T0 + 10, sig); // to
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.withdraw(alice, address(qEth), 1e18, alice, 0, T0 + 11, sig); // deadline
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.withdraw(bob, address(qEth), 1e18, alice, 0, T0 + 10, sig); // maker
    }

    function test_withdraw_revertsTokenFieldTampered() public {
        _deposit(alice, qUsd, 10e6);
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(qEth), 1e6, alice, 0, T0);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.withdraw(alice, address(qUsd), 1e6, alice, 0, T0, sig);
    }

    function test_withdraw_proceedsAfterFill() public {
        IEbbSettlement.Order memory o = _order();
        _fill(solver, o, _signOrder(ALICE_KEY, o), 10e18);
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(qUsd), 31_000e6, alice, 0, T0);
        settlement.withdraw(alice, address(qUsd), 31_000e6, alice, 0, T0, sig);
        assertEq(qUsd.balanceOf(alice), 31_000e6);
    }

    // ---------------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------------

    function test_decayedBuyAmount_andQuoteFill() public {
        IEbbSettlement.Order memory o = _order();
        assertEq(settlement.decayedBuyAmount(o, T0), 31_000e6);
        assertEq(settlement.decayedBuyAmount(o, T0 + 300), 30_000e6);
        assertEq(settlement.decayedBuyAmount(o, T0 + 600), 29_000e6);
        assertEq(settlement.quoteFill(o, 1e18, T0 + 300), 3_000e6);
        assertEq(settlement.quoteFill(o, 1, T0), 1, "ceil(1 * 31000e6 / 10e18) = 1");
    }

    function test_views_revertOnInvalidOrder() public {
        IEbbSettlement.Order memory o = _order();
        o.endBuyAmount = 0;
        vm.expectRevert(IEbbSettlement.InvalidOrder.selector);
        settlement.decayedBuyAmount(o, T0);
        vm.expectRevert(IEbbSettlement.InvalidOrder.selector);
        settlement.quoteFill(o, 1, T0);
    }

    function test_settlementHoldsNoEther() public {
        vm.deal(carol, 1 ether);
        vm.prank(carol);
        (bool ok,) = address(settlement).call{value: 1}("");
        assertFalse(ok, "no receive/fallback");
    }

    function test_tokenDecimalsAreIndependent() public view {
        assertEq(qEth.decimals(), 18);
        assertEq(qUsd.decimals(), 6);
    }
}
