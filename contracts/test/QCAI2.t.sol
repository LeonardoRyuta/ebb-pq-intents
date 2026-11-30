// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {EbbBase} from "./utils/EbbBase.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";
import {FalseReturnToken} from "./mocks/TokenMocks.sol";
import {SafeTransfer} from "../src/lib/SafeTransfer.sol";

/// @notice Tests that pin the answers to the QCAI stage-2 audit (docs/audit/stage2-2026-11-30-qcai.md).
///         Q2-2 and Q2-4 repeat stage-1 findings and stay covered by QCAI1.t.sol; the rest are here.
contract QCAI2Test is EbbBase {
    address internal stranger = makeAddr("stranger");

    // ---------------------------------------------------------------------------------------------
    // Q2-1 (MEDIUM, "anyone can bump a maker's epoch"): anyone may RELAY a bump, but only the maker's
    //   ML-DSA signature over that exact (maker, epoch) chooses the value. Predicting the next epoch buys nothing.
    // ---------------------------------------------------------------------------------------------

    function test_QCAI2_1_strangerCannotBumpWithoutMakersSig() public {
        // Signed by a different registered key (Bob's) for Alice's epoch.
        bytes memory bobSig = _signEpoch(BOB_KEY, alice, 1);
        vm.prank(stranger);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.bumpEpoch(alice, 1, bobSig);
        // Garbage of the right length.
        vm.prank(stranger);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.bumpEpoch(alice, 1, new bytes(4627));
        assertEq(settlement.makerEpoch(alice), 0, "unchanged");
    }

    function test_QCAI2_1_relayedBumpAppliesOnlyTheSignedValue() public {
        bytes memory sig = _signEpoch(ALICE_KEY, alice, 5);
        // The signature does not stretch to another epoch, nor to another maker.
        vm.startPrank(stranger);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.bumpEpoch(alice, 6, sig);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.bumpEpoch(alice, type(uint32).max, sig);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.bumpEpoch(bob, 5, sig);
        // Relaying it exactly as signed does what the maker asked, and only once.
        settlement.bumpEpoch(alice, 5, sig);
        vm.expectRevert(IEbbSettlement.EpochNotIncreasing.selector);
        settlement.bumpEpoch(alice, 5, sig);
        vm.stopPrank();
        assertEq(settlement.makerEpoch(alice), 5);
        assertEq(settlement.makerEpoch(bob), 0);
    }

    // ---------------------------------------------------------------------------------------------
    // Q2-3 (MEDIUM, "withdraw's external call could fail or revert"): a failing payout reverts the whole
    //   call, so the debit and the nonce bump roll back with it. The re-entry case is Q1-1's payout test.
    // ---------------------------------------------------------------------------------------------

    function test_QCAI2_3_failedWithdrawPayoutRollsBackDebitAndNonce() public {
        FalseReturnToken t = new FalseReturnToken();
        t.mint(alice, 1_000);
        vm.startPrank(alice);
        t.approve(address(settlement), 1_000);
        settlement.deposit(address(t), 1_000, alice);
        vm.stopPrank();

        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(t), 400, carol, 0, T0 + 60);
        t.setFailing(true);
        vm.prank(stranger);
        vm.expectRevert(SafeTransfer.TransferFailed.selector);
        settlement.withdraw(alice, address(t), 400, carol, 0, T0 + 60, sig);
        assertEq(settlement.balanceOf(alice, address(t)), 1_000, "debit rolled back");
        assertEq(settlement.withdrawNonce(alice), 0, "nonce rolled back");
        assertEq(t.balanceOf(carol), 0);

        // The same signature still works once the token behaves, exactly once.
        t.setFailing(false);
        settlement.withdraw(alice, address(t), 400, carol, 0, T0 + 60, sig);
        assertEq(t.balanceOf(carol), 400);
        assertEq(settlement.withdrawNonce(alice), 1);
    }

    // ---------------------------------------------------------------------------------------------
    // Q2-5 (INFO, "no front-running protection for batch fills"): whoever lands first pays the maker the
    //   curve price for that block; the maker can't be underpaid by the race. The loser reverts in the cheap
    //   checks, before any signature verification. Makers who want a protected window sign `exclusiveFiller`.
    // ---------------------------------------------------------------------------------------------

    function test_QCAI2_5_frontRunnerPaysMakerTheSameCurvePrice() public {
        IEbbSettlement.Order memory o = _order();
        o.partiallyFillable = false;
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.warp(T0 + 120);
        uint256 expected = settlement.quoteFill(o, o.sellAmount, block.timestamp);

        // solver2 copies solver's pending batch and lands first.
        IEbbSettlement.FillParams[] memory fs = new IEbbSettlement.FillParams[](1);
        fs[0] = IEbbSettlement.FillParams(o, sig, o.sellAmount);
        vm.prank(solver2);
        settlement.fillBatch(fs);
        assertEq(settlement.balanceOf(alice, address(qUsd)), expected, "maker paid the curve price");

        // The original solver's batch fails in step 1 (`Overfill` is only raised by `_checkFillable`, before the
        // signature is touched), and nothing else changes.
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.Overfill.selector);
        settlement.fillBatch(fs);
        assertEq(settlement.balanceOf(alice, address(qUsd)), expected);
    }

    function test_QCAI2_5_exclusivityWindowBlocksFrontRunners() public {
        IEbbSettlement.Order memory o = _order();
        o.exclusiveFiller = solver;
        o.exclusivityEnd = uint40(T0 + 30);
        bytes memory sig = _signOrder(ALICE_KEY, o);
        IEbbSettlement.FillParams[] memory fs = new IEbbSettlement.FillParams[](1);
        fs[0] = IEbbSettlement.FillParams(o, sig, 1e18);

        vm.prank(solver2);
        vm.expectRevert(IEbbSettlement.NotExclusiveFiller.selector);
        settlement.fillBatch(fs);
        vm.prank(solver);
        settlement.fillBatch(fs);
        assertEq(_filled(o), 1e18);
    }
}
