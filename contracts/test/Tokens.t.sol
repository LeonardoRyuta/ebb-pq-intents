// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {EbbBase} from "./utils/EbbBase.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";
import {
    BaseMockToken,
    FeeOnTransferToken,
    FalseReturnToken,
    NoReturnToken,
    WeirdReturnToken,
    ShortChangeToken,
    DrainingToken,
    ReentrantToken
} from "./mocks/TokenMocks.sol";

/// @notice Hostile and non-standard tokens: fee-on-transfer, false-returning, no-return, malformed returns,
///         short-changing, and reentrancy through token callbacks.
contract TokensTest is EbbBase {
    function _depositMock(address who, BaseMockToken t, uint256 amount) internal {
        t.mint(who, amount);
        vm.startPrank(who);
        t.approve(address(settlement), type(uint256).max);
        settlement.deposit(address(t), amount, who);
        vm.stopPrank();
    }

    function _orderWith(address sellToken, address buyToken)
        internal
        returns (IEbbSettlement.Order memory o)
    {
        o = _order();
        o.sellToken = sellToken;
        o.buyToken = buyToken;
    }

    // ---------------------------------------------------------------------------------------------
    // Fee-on-transfer
    // ---------------------------------------------------------------------------------------------

    function test_feeOnTransfer_depositCreditsReceivedAmount() public {
        FeeOnTransferToken t = new FeeOnTransferToken(100); // 1%
        t.mint(carol, 1000);
        vm.startPrank(carol);
        t.approve(address(settlement), 1000);
        vm.expectEmit(address(settlement));
        emit IEbbSettlement.Deposited(carol, carol, address(t), 990);
        settlement.deposit(address(t), 1000, carol);
        vm.stopPrank();
        assertEq(settlement.balanceOf(carol, address(t)), 990);
        assertEq(t.balanceOf(address(settlement)), 990);
    }

    function test_feeOnTransfer_fullFeeDepositRevertsZero() public {
        FeeOnTransferToken t = new FeeOnTransferToken(10_000); // 100%
        t.mint(carol, 1000);
        vm.startPrank(carol);
        t.approve(address(settlement), 1000);
        vm.expectRevert(IEbbSettlement.ZeroAmount.selector);
        settlement.deposit(address(t), 1000, carol);
        vm.stopPrank();
    }

    function test_feeOnTransfer_asBuyToken_revertsShortfall() public {
        FeeOnTransferToken t = new FeeOnTransferToken(30);
        t.mint(solver, 1e30);
        vm.prank(solver);
        t.approve(address(settlement), type(uint256).max);
        IEbbSettlement.Order memory o = _orderWith(address(qEth), address(t));
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.TransferShortfall.selector);
        settlement.fill(o, sig, 1e18);
    }

    function test_shortChange_asBuyToken_revertsShortfall() public {
        ShortChangeToken t = new ShortChangeToken();
        t.setShortBy(1);
        t.mint(solver, 1e30);
        vm.prank(solver);
        t.approve(address(settlement), type(uint256).max);
        IEbbSettlement.Order memory o = _orderWith(address(qEth), address(t));
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.TransferShortfall.selector);
        settlement.fill(o, sig, 1e18);
        // Exactly what is owed passes.
        t.setShortBy(0);
        _fill(solver, o, sig, 1e18);
    }

    function test_balanceDecreasingToken_revertsShortfall() public {
        DrainingToken t = new DrainingToken();
        t.mint(address(settlement), 10); // the settlement holds some (donated) balance
        vm.prank(carol);
        vm.expectRevert(IEbbSettlement.TransferShortfall.selector);
        settlement.deposit(address(t), 5, carol);
    }

    function test_feeOnTransfer_asSellToken_fillerBearsTheFee() public {
        FeeOnTransferToken t = new FeeOnTransferToken(100);
        _depositMock(alice, t, 100e18); // credited 99e18
        IEbbSettlement.Order memory o = _orderWith(address(t), address(qUsd));
        _fill(solver, o, _signOrder(ALICE_KEY, o), 10e18);
        assertEq(settlement.balanceOf(alice, address(t)), 89e18);
        assertEq(t.balanceOf(solver), 9.9e18, "the filler priced the fee in");
        assertEq(t.balanceOf(address(settlement)), 89e18, "internal accounting still matches holdings");
    }

    // ---------------------------------------------------------------------------------------------
    // false / no-return / malformed returns
    // ---------------------------------------------------------------------------------------------

    function test_falseReturn_depositReverts() public {
        FalseReturnToken t = new FalseReturnToken();
        t.mint(carol, 1000);
        t.setFailing(true);
        vm.startPrank(carol);
        t.approve(address(settlement), 1000);
        vm.expectRevert(IEbbSettlement.TransferFailed.selector);
        settlement.deposit(address(t), 1000, carol);
        vm.stopPrank();
    }

    function test_falseReturn_withdrawRevertsAndRollsBack() public {
        FalseReturnToken t = new FalseReturnToken();
        _depositMock(alice, t, 1000);
        t.setFailing(true);
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(t), 1000, alice, 0, T0);
        vm.expectRevert(IEbbSettlement.TransferFailed.selector);
        settlement.withdraw(alice, address(t), 1000, alice, 0, T0, sig);
        assertEq(settlement.withdrawNonce(alice), 0);
        assertEq(settlement.balanceOf(alice, address(t)), 1000);
        // Once the token works again, the same signature is still usable (the nonce was never consumed).
        t.setFailing(false);
        settlement.withdraw(alice, address(t), 1000, alice, 0, T0, sig);
        assertEq(t.balanceOf(alice), 1000);
    }

    function test_falseReturn_asSellToken_fillReverts() public {
        FalseReturnToken t = new FalseReturnToken();
        _depositMock(alice, t, 100e18);
        t.setFailing(true);
        IEbbSettlement.Order memory o = _orderWith(address(t), address(qUsd));
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.TransferFailed.selector);
        settlement.fill(o, sig, 1e18);
    }

    function test_falseReturn_asBuyToken_fillReverts() public {
        FalseReturnToken t = new FalseReturnToken();
        t.mint(solver, 1e30);
        vm.prank(solver);
        t.approve(address(settlement), type(uint256).max);
        t.setFailing(true);
        IEbbSettlement.Order memory o = _orderWith(address(qEth), address(t));
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.TransferFailed.selector);
        settlement.fill(o, sig, 1e18);
    }

    function test_noReturnToken_worksEverywhere() public {
        NoReturnToken sellT = new NoReturnToken();
        NoReturnToken buyT = new NoReturnToken();
        _depositMock(alice, sellT, 100e18);
        buyT.mint(solver, 1e30);
        vm.prank(solver);
        buyT.approve(address(settlement), type(uint256).max);

        IEbbSettlement.Order memory o = _orderWith(address(sellT), address(buyT));
        _fill(solver, o, _signOrder(ALICE_KEY, o), 10e18);
        assertEq(sellT.balanceOf(solver), 10e18);
        assertEq(settlement.balanceOf(alice, address(buyT)), 31_000e6);

        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(buyT), 31_000e6, alice, 0, T0);
        settlement.withdraw(alice, address(buyT), 31_000e6, alice, 0, T0, sig);
        assertEq(buyT.balanceOf(alice), 31_000e6);
    }

    function test_nonCanonicalTrueReturn_rejected() public {
        WeirdReturnToken t = new WeirdReturnToken();
        t.mint(carol, 1000);
        t.setMode(1); // returns uint256(2)
        vm.startPrank(carol);
        t.approve(address(settlement), 1000);
        vm.expectRevert(IEbbSettlement.TransferFailed.selector);
        settlement.deposit(address(t), 1000, carol);
        vm.stopPrank();
    }

    function test_shortReturn_rejected() public {
        WeirdReturnToken t = new WeirdReturnToken();
        _depositMock(alice, t, 1000);
        t.setMode(2); // returns 1 byte
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(t), 1000, alice, 0, T0);
        vm.expectRevert(IEbbSettlement.TransferFailed.selector);
        settlement.withdraw(alice, address(t), 1000, alice, 0, T0, sig);
    }

    function test_codelessSellToken_cannotBePaidOut() public {
        // Internal balances of a codeless "token" can only exist via storage manipulation; even then the payout
        // is refused (a call to an EOA "succeeds" with no data, which SafeTransfer rejects).
        address ghost = makeAddr("ghost-token");
        bytes32 slot = keccak256(abi.encode(ghost, keccak256(abi.encode(alice, uint256(0)))));
        vm.store(address(settlement), slot, bytes32(uint256(100)));
        assertEq(settlement.balanceOf(alice, ghost), 100);
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, ghost, 100, alice, 0, T0);
        vm.expectRevert(IEbbSettlement.TransferFailed.selector);
        settlement.withdraw(alice, ghost, 100, alice, 0, T0, sig);
    }

    // ---------------------------------------------------------------------------------------------
    // Reentrancy through a malicious token
    // ---------------------------------------------------------------------------------------------

    function _reentryPayloads(IEbbSettlement.Order memory o, bytes memory sig)
        internal
        view
        returns (bytes[] memory p)
    {
        p = new bytes[](6);
        p[0] = abi.encodeCall(settlement.fill, (o, sig, 1));
        IEbbSettlement.FillParams[] memory fs = new IEbbSettlement.FillParams[](1);
        fs[0] = IEbbSettlement.FillParams(o, sig, 1);
        p[1] = abi.encodeCall(settlement.fillBatch, (fs));
        p[2] = abi.encodeCall(settlement.withdraw, (alice, address(qEth), 1, solver, 0, T0, sig));
        p[3] = abi.encodeCall(settlement.cancel, (alice, _hashes(bytes32(uint256(1))), sig));
        p[4] = abi.encodeCall(settlement.bumpEpoch, (alice, 9, sig));
        p[5] = abi.encodeCall(settlement.deposit, (address(qUsd), 1, alice));
    }

    function test_reentrancy_viaSellTokenPayout_everyEntrypointBlocked() public {
        ReentrantToken t = new ReentrantToken();
        _depositMock(alice, t, 100e18);
        for (uint256 i; i < 6; ++i) {
            IEbbSettlement.Order memory o = _orderWith(address(t), address(qUsd));
            bytes memory sig = _signOrder(ALICE_KEY, o);
            bytes[] memory payloads = _reentryPayloads(o, sig);
            t.arm(address(settlement), payloads[i]);
            _fill(solver, o, sig, 1e18);
            assertTrue(t.reentered());
            assertEq(t.lastRevertData(), abi.encodeWithSelector(IEbbSettlement.Reentrancy.selector));
            assertEq(_filled(o), 1e18, "outer fill completed exactly once");
        }
    }

    function test_reentrancy_viaBuyTokenPull_blocked() public {
        ReentrantToken t = new ReentrantToken();
        t.mint(solver, 1e30);
        vm.prank(solver);
        t.approve(address(settlement), type(uint256).max);
        IEbbSettlement.Order memory o = _orderWith(address(qEth), address(t));
        bytes memory sig = _signOrder(ALICE_KEY, o);
        // Try to fill the same order again from inside the pull (classic overfill attempt).
        t.arm(address(settlement), abi.encodeCall(settlement.fill, (o, sig, 10e18)));
        _fill(solver, o, sig, 10e18);
        assertEq(t.lastRevertData(), abi.encodeWithSelector(IEbbSettlement.Reentrancy.selector));
        assertEq(_filled(o), 10e18);
    }

    function test_reentrancy_viaDepositAndWithdraw_blocked() public {
        ReentrantToken t = new ReentrantToken();
        t.mint(carol, 1000);
        vm.prank(carol);
        t.approve(address(settlement), type(uint256).max);
        t.arm(address(settlement), abi.encodeCall(settlement.deposit, (address(t), 1, carol)));
        vm.prank(carol);
        settlement.deposit(address(t), 500, carol);
        assertEq(t.lastRevertData(), abi.encodeWithSelector(IEbbSettlement.Reentrancy.selector));
        assertEq(settlement.balanceOf(carol, address(t)), 500);

        _depositMock(alice, t, 100);
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(t), 50, alice, 0, T0);
        t.arm(
            address(settlement),
            abi.encodeCall(settlement.withdraw, (alice, address(t), 50, alice, 0, T0, sig))
        );
        settlement.withdraw(alice, address(t), 50, alice, 0, T0, sig);
        assertEq(t.lastRevertData(), abi.encodeWithSelector(IEbbSettlement.Reentrancy.selector));
        assertEq(settlement.balanceOf(alice, address(t)), 50);
        assertEq(settlement.withdrawNonce(alice), 1);
    }

    function test_reentrancy_lockReleasedAfterCall() public {
        // Two consecutive top-level calls in one transaction context both succeed: the transient lock clears.
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        _fill(solver, o, sig, 1e18);
        _fill(solver, o, "", 1e18);
        assertEq(_filled(o), 2e18);
    }
}
