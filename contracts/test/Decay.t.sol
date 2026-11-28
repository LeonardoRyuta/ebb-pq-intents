// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {EbbBase} from "./utils/EbbBase.sol";
import {OrderLib} from "../src/lib/OrderLib.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";

/// @notice Decay table, rounding direction and pricing fuzz (SPEC §1).
contract DecayTest is Test {
    uint256 internal constant S = 31_000e6;
    uint256 internal constant E = 29_000e6;
    uint256 internal constant TS = 1000;
    uint256 internal constant TE = 1600;

    function test_decayTable() public pure {
        // t          expected
        assertEq(OrderLib.decay(S, E, TS, TE, 0), S);
        assertEq(OrderLib.decay(S, E, TS, TE, TS - 1), S);
        assertEq(OrderLib.decay(S, E, TS, TE, TS), S);
        // (S-E) * 1 / 600 = 3_333_333.33 -> floor 3_333_333 subtracted -> rounds the result UP
        assertEq(OrderLib.decay(S, E, TS, TE, TS + 1), S - 3_333_333);
        assertEq(OrderLib.decay(S, E, TS, TE, TS + 150), 30_500e6);
        assertEq(OrderLib.decay(S, E, TS, TE, TS + 300), 30_000e6);
        assertEq(OrderLib.decay(S, E, TS, TE, TS + 450), 29_500e6);
        assertEq(OrderLib.decay(S, E, TS, TE, TE - 1), E + 3_333_334); // 2000e6*599/600 floored
        assertEq(OrderLib.decay(S, E, TS, TE, TE), E);
        assertEq(OrderLib.decay(S, E, TS, TE, TE + 1), E);
        assertEq(OrderLib.decay(S, E, TS, TE, type(uint40).max), E);
    }

    function test_decay_startEqualsEnd_isStepFunction() public pure {
        assertEq(OrderLib.decay(S, E, TS, TS, TS - 1), S);
        assertEq(OrderLib.decay(S, E, TS, TS, TS), E, "t >= endTime is checked first");
        assertEq(OrderLib.decay(S, E, TS, TS, TS + 1), E);
    }

    function test_decay_flatPrice() public pure {
        for (uint256 t = TS - 2; t < TE + 2; t += 37) {
            assertEq(OrderLib.decay(E, E, TS, TE, t), E);
        }
    }

    function test_decay_oneUnitSpread_staysAtStartUntilEnd() public pure {
        uint256 te = TS + 365 days;
        assertEq(OrderLib.decay(E + 1, E, TS, te, TS + 1), E + 1);
        assertEq(OrderLib.decay(E + 1, E, TS, te, te - 1), E + 1);
        assertEq(OrderLib.decay(E + 1, E, TS, te, te), E);
    }

    function test_decay_extremes_noOverflow() public pure {
        uint256 maxA = type(uint128).max;
        uint256 maxT = type(uint40).max;
        assertEq(OrderLib.decay(maxA, 1, 0, maxT, maxT - 1), maxA - ((maxA - 1) * (maxT - 1)) / maxT);
        assertEq(OrderLib.decay(maxA, 1, 0, maxT, 1), maxA - (maxA - 1) / maxT);
    }

    function test_mulDivUp_table() public pure {
        assertEq(OrderLib.mulDivUp(0, 7, 3), 0);
        assertEq(OrderLib.mulDivUp(1, 10, 3), 4);
        assertEq(OrderLib.mulDivUp(3, 10, 3), 10);
        assertEq(OrderLib.mulDivUp(1, 1, type(uint128).max), 1);
        assertEq(
            OrderLib.mulDivUp(type(uint128).max, type(uint128).max, type(uint128).max), type(uint128).max
        );
    }

    // ---------------------------------------------------------------------------------------------
    // Fuzz
    // ---------------------------------------------------------------------------------------------

    function _bound(uint128 s, uint128 e, uint40 ts, uint40 te)
        internal
        pure
        returns (uint256 sb, uint256 eb, uint256 t0, uint256 t1)
    {
        eb = bound(e, 1, type(uint128).max);
        sb = bound(s, eb, type(uint128).max);
        t0 = bound(ts, 0, type(uint40).max);
        t1 = bound(te, t0, type(uint40).max);
    }

    function testFuzz_decay_boundedAndMonotonic(
        uint128 s,
        uint128 e,
        uint40 ts,
        uint40 te,
        uint40 ta,
        uint40 tb
    ) public pure {
        (uint256 sb, uint256 eb, uint256 t0, uint256 t1) = _bound(s, e, ts, te);
        (uint256 a, uint256 b) = ta <= tb ? (uint256(ta), uint256(tb)) : (uint256(tb), uint256(ta));
        uint256 da = OrderLib.decay(sb, eb, t0, t1, a);
        uint256 db = OrderLib.decay(sb, eb, t0, t1, b);
        assertGe(da, db, "non-increasing in time");
        assertLe(da, sb);
        assertGe(db, eb);
    }

    function testFuzz_decay_roundsUpForMaker(uint128 s, uint128 e, uint40 ts, uint40 te, uint40 t)
        public
        pure
    {
        (uint256 sb, uint256 eb, uint256 t0, uint256 t1) = _bound(s, e, ts, te);
        vm.assume(t1 > t0 + 1);
        uint256 tt = bound(t, t0 + 1, t1 - 1);
        uint256 d = OrderLib.decay(sb, eb, t0, t1, tt);
        // Exact value is sb - (sb-eb)*(tt-t0)/(t1-t0) over the rationals. d >= exact and d < exact + 1:
        uint256 subtracted = sb - d;
        assertLe(subtracted * (t1 - t0), (sb - eb) * (tt - t0), "never below the exact curve");
        assertGt((subtracted + 1) * (t1 - t0), (sb - eb) * (tt - t0), "within one unit of it");
    }

    function testFuzz_buyOwed_ceilsInMakersFavour(uint128 sellAmount, uint128 sellFill, uint128 decayed)
        public
        pure
    {
        uint256 sa = bound(sellAmount, 1, type(uint128).max);
        uint256 sf = bound(sellFill, 1, sa);
        uint256 d = bound(decayed, 1, type(uint128).max);
        uint256 owed = OrderLib.mulDivUp(sf, d, sa);
        assertGe(owed * sa, d * sf, "buyOwed * sellAmount >= decayed * sellFill");
        assertLt(owed * sa, d * sf + sa, "and by less than one unit");
        assertGe(owed, 1, "a positive fill always owes something");
        assertLe(owed, d, "never more than the full-order price");
    }
}

/// @notice Partial-fill fuzzing against the deployed settlement (fixture mode only, for speed).
contract PartialFillFuzzTest is EbbBase {
    function _allowFfi() internal pure override returns (bool) {
        return false;
    }

    /// @dev Fuzzed order SHAPE (amounts up to 1e30, prices below and above 1 unit per unit, any duration) and a
    ///      sequence of fills bounded to the remaining amount, so most sequences are valid multi-fill runs (IR1
    ///      test-quality 5). One fill in eight deliberately over-asks by one unit and must revert Overfill.
    function testFuzz_partialFills_sumBoundedAndPaidAtLeastCurve(
        uint128 sellAmount,
        uint128 startBuy,
        uint128 endBuy,
        uint16 duration,
        uint128[6] memory fills,
        uint16[6] memory dts
    ) public {
        IEbbSettlement.Order memory o = _order();
        o.sellAmount = uint128(bound(sellAmount, 1, 1e30));
        o.endBuyAmount = uint128(bound(endBuy, 1, 1e30));
        o.startBuyAmount = uint128(bound(startBuy, o.endBuyAmount, 2e30));
        o.endTime = uint40(uint256(o.startTime) + bound(duration, 0, 3600));
        o.deadline = uint40(uint256(o.endTime) + 1 days);
        _deposit(alice, qEth, o.sellAmount);
        _fundSolver(solver, 2e30 + 1);
        bytes memory sig = _signOrder(ALICE_KEY, o);

        uint256 total;
        uint256 makerUsd;
        uint256 minOwedSum; // sum of decayed(t_i) * fill_i, i.e. the exact amounts scaled by sellAmount
        for (uint256 i; i < fills.length; ++i) {
            vm.warp(block.timestamp + (dts[i] % 900));
            uint256 remaining = o.sellAmount - total;
            if (remaining == 0) break;
            if (fills[i] % 8 == 0) {
                vm.prank(solver);
                vm.expectRevert(IEbbSettlement.Overfill.selector);
                settlement.fill(o, sig, uint128(remaining + 1));
                continue;
            }
            uint128 amt = uint128(bound(fills[i], 1, remaining));
            uint256 decayedNow = settlement.decayedBuyAmount(o, block.timestamp);
            _fill(solver, o, sig, amt);
            sig = ""; // later fills ride the cache
            total += amt;
            minOwedSum += decayedNow * amt;
            uint256 newUsd = settlement.balanceOf(alice, address(qUsd));
            assertGe((newUsd - makerUsd) * o.sellAmount, decayedNow * amt, "each fill pays >= curve");
            makerUsd = newUsd;
        }
        assertEq(_filled(o), total);
        assertLe(total, o.sellAmount);
        assertGe(makerUsd * o.sellAmount, minOwedSum, "the sum of fills is never below the curve");
    }

    function testFuzz_fill_neverBelowCurve(uint40 t, uint128 amount) public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.warp(bound(t, T0, o.deadline));
        uint128 amt = uint128(bound(amount, 1, o.sellAmount));
        uint256 solverBefore = qUsd.balanceOf(solver);
        _fill(solver, o, sig, amt);
        uint256 paid = solverBefore - qUsd.balanceOf(solver);
        uint256 curve =
            OrderLib.decay(o.startBuyAmount, o.endBuyAmount, o.startTime, o.endTime, block.timestamp);
        assertGe(paid * o.sellAmount, curve * amt);
        assertGe(curve, o.endBuyAmount);
        assertEq(paid, settlement.quoteFill(o, amt, block.timestamp));
    }
}
