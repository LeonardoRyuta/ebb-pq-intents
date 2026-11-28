// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console2} from "forge-std/Test.sol";
import {EbbSettlement} from "../../src/EbbSettlement.sol";
import {IEbbSettlement} from "../../src/interfaces/IEbbSettlement.sol";
import {EbbTestToken} from "../../src/demo/EbbTestToken.sol";
import {MockPqcKeyStatus, FixturePqcVerify} from "../mocks/PqcMocks.sol";
import {Fixtures} from "../utils/Fixtures.sol";
import {EbbHandler} from "./EbbHandler.sol";

/// @notice Stateful invariants over random action sequences (fixture verifier; ffi would be far too slow).
contract EbbInvariantTest is Test {
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    EbbSettlement internal settlement;
    EbbHandler internal handler;
    EbbTestToken[2] internal tokens;

    function setUp() public {
        vm.warp(1_800_000_000);
        vm.etch(PQC_KEY_STATUS, address(new MockPqcKeyStatus()).code);
        vm.etch(PQC_VERIFY, address(new FixturePqcVerify()).code);
        settlement = new EbbSettlement("qorechain-diana");
        tokens[0] = new EbbTestToken("qETH", "qETH", 18, type(uint256).max);
        tokens[1] = new EbbTestToken("qUSD", "qUSD", 6, type(uint256).max);

        string memory json = vm.readFile(Fixtures.PATH);
        bytes[] memory pks = new bytes[](3);
        for (uint256 i; i < 3; ++i) {
            pks[i] = vm.parseJsonBytes(json, string.concat(".publicKey", vm.toString(i)));
        }
        handler = new EbbHandler(
            settlement, MockPqcKeyStatus(PQC_KEY_STATUS), FixturePqcVerify(PQC_VERIFY), tokens, pks
        );
        targetContract(address(handler));
        // Seed some state so early runs are not empty.
        handler.deposit(0, 0, 1e24, false);
        handler.deposit(1, 1, 1e24, false);
    }

    /// @notice Internal accounting is exactly backed: sum of internal balances == tokens held, per token.
    function invariant_balancesBackedExactly() public view {
        for (uint256 t; t < 2; ++t) {
            uint256 sum;
            for (uint256 i; i < 3; ++i) {
                sum += settlement.balanceOf(handler.owners(i), address(tokens[t]));
            }
            assertEq(sum, tokens[t].balanceOf(address(settlement)), "sum(internal) != held");
        }
    }

    /// @notice No order is ever filled beyond its sellAmount.
    function invariant_filledSellBounded() public view {
        uint256 n = handler.orderCount();
        for (uint256 i; i < n; ++i) {
            (IEbbSettlement.Order memory o, bytes32 h) = handler.orderAt(i);
            (uint128 filled,) = settlement.orderState(h);
            bool cancelled = settlement.isCancelled(o.maker, h);
            assertLe(filled, o.sellAmount, "filledSell > sellAmount");
            assertEq(cancelled, handler.ghostCancelled(h), "cancellation must be exactly the maker's own");
        }
    }

    /// @notice A cancelled or stale-epoch order is never filled afterwards; no withdraw replay is accepted.
    function invariant_noForbiddenAcceptance() public view {
        assertFalse(handler.violation(), handler.violationReason());
    }

    /// @notice Each withdraw nonce is used at most once, and the counter equals the number of withdrawals.
    function invariant_withdrawNoncesUsedOnce() public view {
        for (uint256 m; m < 2; ++m) {
            address maker = handler.makers(m);
            uint256 next = settlement.withdrawNonce(maker);
            assertEq(next, handler.ghostWithdrawals(maker), "nonce != successful withdrawals");
            for (uint256 n; n < next; ++n) {
                assertEq(handler.ghostNonceUses(maker, n), 1, "nonce reused");
            }
        }
    }

    function invariant_callSummary() public view {
        // Not an assertion: shows with -vv that fills actually happen (the invariants are not vacuous).
        console2.log("orders", handler.orderCount());
        console2.log("successful fills", handler.okFills());
        console2.log("refused fills", handler.refusedFills());
        console2.log("successful batches", handler.okBatches());
        console2.log("cross-maker cancels (no-ops)", handler.crossCancels());
        console2.log("  refused: overfill", handler.refusals(IEbbSettlement.Overfill.selector));
        console2.log("  refused: cancelled", handler.refusals(IEbbSettlement.OrderCancelled.selector));
        console2.log("  refused: stale epoch", handler.refusals(IEbbSettlement.StaleEpoch.selector));
        console2.log("  refused: expired", handler.refusals(IEbbSettlement.OrderExpired.selector));
        console2.log("  refused: exclusivity", handler.refusals(IEbbSettlement.NotExclusiveFiller.selector));
        console2.log("  refused: needs re-sign", handler.refusals(IEbbSettlement.BadSignatureLength.selector));
        console2.log(
            "  refused: partial rule", handler.refusals(IEbbSettlement.PartialFillNotAllowed.selector)
        );
    }
}
