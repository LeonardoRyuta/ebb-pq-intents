// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {console2} from "forge-std/Test.sol";
import {EbbBase} from "./utils/EbbBase.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";
import {ReentrantToken, NoReturnToken} from "./mocks/TokenMocks.sol";

/// @notice Tests that pin the answers to the QCAI stage-1 audit (docs/audit/stage1-2026-11-29-qcai.md).
///         Each test is named after the finding it justifies.
contract QCAI1Test is EbbBase {
    address internal relayer = makeAddr("any-relayer");

    // ---------------------------------------------------------------------------------------------
    // 1 (HIGH, reentrancy via external calls in _pull): every entrypoint shares ONE transient lock, so a token
    //   that calls back from inside a pull (transferFrom) or a push (transfer) cannot enter any of them.
    // ---------------------------------------------------------------------------------------------

    function _payloads(IEbbSettlement.Order memory o, bytes memory sig)
        internal
        view
        returns (bytes[] memory p)
    {
        p = new bytes[](6);
        p[0] = abi.encodeCall(settlement.fill, (o, sig, 1));
        IEbbSettlement.FillParams[] memory fs = new IEbbSettlement.FillParams[](1);
        fs[0] = IEbbSettlement.FillParams(o, sig, 1);
        p[1] = abi.encodeCall(settlement.fillBatch, (fs));
        p[2] = abi.encodeCall(settlement.withdraw, (alice, o.sellToken, 1, alice, 0, T0, new bytes(4627)));
        p[3] = abi.encodeCall(settlement.cancel, (alice, _hashes(keccak256("x")), new bytes(4627)));
        p[4] = abi.encodeCall(settlement.bumpEpoch, (alice, 9, new bytes(4627)));
        p[5] = abi.encodeCall(settlement.deposit, (address(qUsd), 1, alice));
    }

    function _assertBlocked(ReentrantToken t) internal view {
        assertTrue(t.reentered(), "the hook ran");
        assertEq(t.lastRevertData(), abi.encodeWithSelector(IEbbSettlement.Reentrancy.selector));
    }

    /// @dev Re-entry from inside `_pull` during a FILL (the buy token's transferFrom).
    function test_QCAI1_1_reentryFromFillPull_everyEntrypointRefused() public {
        ReentrantToken t = new ReentrantToken();
        t.mint(solver, 1e30);
        vm.prank(solver);
        t.approve(address(settlement), type(uint256).max);
        for (uint256 i; i < 6; ++i) {
            IEbbSettlement.Order memory o = _order();
            o.buyToken = address(t);
            bytes memory sig = _signOrder(ALICE_KEY, o);
            t.arm(address(settlement), _payloads(o, sig)[i]);
            _fill(solver, o, sig, 1e18);
            _assertBlocked(t);
            assertEq(_filled(o), 1e18, "the outer fill completed exactly once");
        }
    }

    /// @dev Re-entry from inside `_pull` during a DEPOSIT.
    function test_QCAI1_1_reentryFromDepositPull_everyEntrypointRefused() public {
        ReentrantToken t = new ReentrantToken();
        t.mint(alice, 1e30);
        vm.prank(alice);
        t.approve(address(settlement), type(uint256).max);
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = _signOrder(ALICE_KEY, o);
        bytes[] memory p = _payloads(o, sig);
        for (uint256 i; i < 6; ++i) {
            t.arm(address(settlement), p[i]);
            vm.prank(alice);
            settlement.deposit(address(t), 100, alice);
            _assertBlocked(t);
        }
        assertEq(settlement.balanceOf(alice, address(t)), 600, "each outer deposit credited exactly once");
    }

    /// @dev Re-entry from inside the PUSH of a fill (the sell token's transfer to the filler) and of a withdraw.
    function test_QCAI1_1_reentryFromPayouts_everyEntrypointRefused() public {
        ReentrantToken t = new ReentrantToken();
        t.mint(alice, 1e30);
        vm.prank(alice);
        t.approve(address(settlement), type(uint256).max);
        vm.prank(alice);
        settlement.deposit(address(t), 1e24, alice);
        for (uint256 i; i < 6; ++i) {
            IEbbSettlement.Order memory o = _order();
            o.sellToken = address(t);
            bytes memory sig = _signOrder(ALICE_KEY, o);
            t.arm(address(settlement), _payloads(o, sig)[i]);
            _fill(solver, o, sig, 1e18);
            _assertBlocked(t);
        }
        for (uint256 i; i < 6; ++i) {
            IEbbSettlement.Order memory o = _order();
            o.sellToken = address(t);
            bytes memory wsig = _signWithdraw(ALICE_KEY, alice, address(t), 1, carol, i, T0);
            t.arm(address(settlement), _payloads(o, "")[i]);
            settlement.withdraw(alice, address(t), 1, carol, i, T0, wsig);
            _assertBlocked(t);
        }
        assertEq(settlement.withdrawNonce(alice), 6, "each outer withdraw ran exactly once");
        assertEq(t.balanceOf(carol), 6);
    }

    // ---------------------------------------------------------------------------------------------
    // 2 (MEDIUM, unchecked underflow in _settle): the subtraction runs only after
    //   `if (makerSellBalance < sellFill) revert InsufficientBalance();`, and the only calls in between are
    //   precompile STATICCALLs under the lock. The same holds for withdraw's debit.
    // ---------------------------------------------------------------------------------------------

    function test_QCAI1_2_fillOneAboveBalance_revertsInsufficientBalance() public {
        IEbbSettlement.Order memory o = _order();
        o.sellAmount = 100e18 + 1; // alice holds exactly 100e18
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.InsufficientBalance.selector);
        settlement.fill(o, sig, 100e18 + 1);
    }

    function test_QCAI1_2_fillExactBalance_leavesZero() public {
        IEbbSettlement.Order memory o = _order();
        o.sellAmount = 100e18;
        _fill(solver, o, _signOrder(ALICE_KEY, o), 100e18);
        assertEq(settlement.balanceOf(alice, address(qEth)), 0);
    }

    // ---------------------------------------------------------------------------------------------
    // 3 (MEDIUM, missing access control on deposit/withdraw): the authority is the ML-DSA signature, not
    //   msg.sender. Anyone may relay; only a valid maker signature moves funds, and only to the signed `to`.
    //   deposit only ever ADDS funds and credits only accounts with a proven PQC key.
    // ---------------------------------------------------------------------------------------------

    function test_QCAI1_3_anyRelayerCanSubmitValidWithdraw_fundsGoToSignedTo() public {
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(qEth), 5e18, carol, 0, T0);
        vm.prank(relayer);
        settlement.withdraw(alice, address(qEth), 5e18, carol, 0, T0, sig);
        assertEq(qEth.balanceOf(carol), 5e18);
        assertEq(qEth.balanceOf(relayer), 0);
    }

    function test_QCAI1_3_withdrawWithoutValidMakerSigRefused_evenFromMaker() public {
        bytes memory forged =
            _sign(BOB_KEY, settlement.withdrawMessage(alice, address(qEth), 5e18, relayer, 0, T0));
        vm.prank(relayer);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.withdraw(alice, address(qEth), 5e18, relayer, 0, T0, forged);
        vm.prank(alice); // the maker's own EOA is not an authority either
        vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
        settlement.withdraw(alice, address(qEth), 5e18, alice, 0, T0, "");
        assertEq(settlement.balanceOf(alice, address(qEth)), 100e18);
    }

    function test_QCAI1_3_depositIsPermissionlessButCreditsOnlyProvenKeys() public {
        qUsd.mint(relayer, 2e6);
        vm.startPrank(relayer);
        qUsd.approve(address(settlement), 2e6);
        settlement.deposit(address(qUsd), 1e6, alice); // anyone may fund a registered account
        address unregistered = makeAddr("unregistered");
        vm.expectRevert(abi.encodeWithSelector(IEbbSettlement.PqcKeyNotProven.selector, unregistered));
        settlement.deposit(address(qUsd), 1e6, unregistered);
        vm.stopPrank();
        assertEq(settlement.balanceOf(alice, address(qUsd)), 1e6);
        assertEq(qUsd.balanceOf(relayer), 1e6);
    }

    // ---------------------------------------------------------------------------------------------
    // 4 (LOW, unbounded loop in cancel): the loop runs over the CALLER's own calldata and writes only the
    //   signer's own `isCancelled[maker][*]` slots. Its cost is paid by whoever submits it, it cannot touch
    //   other users' state, and the block's 30M per-tx cap bounds a single call.
    // ---------------------------------------------------------------------------------------------

    function _cancelGas(uint256 n) internal returns (uint256 used) {
        bytes32[] memory hs = new bytes32[](n);
        for (uint256 i; i < n; ++i) {
            hs[i] = keccak256(abi.encode("order", n, i));
        }
        bytes memory sig = _signCancel(ALICE_KEY, alice, hs);
        uint256 g = gasleft();
        vm.prank(relayer);
        settlement.cancel(alice, hs, sig);
        used = g - gasleft();
    }

    function test_QCAI1_4_cancelGasIsLinearAndPaidByCaller_otherUsersUnaffected() public {
        // Bob's live order before and after a huge cancel by alice.
        IEbbSettlement.Order memory bobs = _orderFor(bob);
        bytes memory bobSig = _signOrder(BOB_KEY, bobs);

        uint256 g100 = _cancelGas(100);
        uint256 g500 = _cancelGas(500);
        uint256 perHash = (g500 - g100) / 400;
        console2.log("cancel N=100 gas", g100);
        console2.log("cancel N=500 gas", g500);
        console2.log("marginal gas per hash", perHash);
        console2.log("max hashes under the 30M per-tx cap (approx)", (30_000_000 - g100) / perHash + 100);

        assertLt(perHash, 30_000, "~one cold SSTORE + event per hash");
        assertLt(g500, 30_000_000, "N=500 fits in a single transaction");

        _fill(solver, bobs, bobSig, 10e18); // other makers' orders are untouched
        assertEq(_filled(bobs), 10e18);
        IEbbSettlement.Order memory alices = _order(); // and alice herself can still trade new orders
        _fill(solver, alices, _signOrder(ALICE_KEY, alices), 1e18);
    }

    // ---------------------------------------------------------------------------------------------
    // 5 (INFO, no ERC-20 interface inheritance): the settlement is not a token, so it implements no ERC-20.
    //   It CALLS tokens through low-level SafeTransfer on purpose: a typed IERC20 call would revert on tokens
    //   that return nothing (USDT-style), which this test shows are supported.
    // ---------------------------------------------------------------------------------------------

    function test_QCAI1_5_lowLevelCallsSupportNoReturnTokens() public {
        NoReturnToken t = new NoReturnToken();
        t.mint(alice, 1000);
        vm.startPrank(alice);
        t.approve(address(settlement), 1000);
        settlement.deposit(address(t), 1000, alice);
        vm.stopPrank();
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(t), 1000, carol, 0, T0);
        settlement.withdraw(alice, address(t), 1000, carol, 0, T0, sig);
        assertEq(t.balanceOf(carol), 1000);
    }
}

/// @notice Fuzz half of QCAI1 finding 2, always in fixture mode (ffi signing per run would be far too slow).
contract QCAI1FuzzTest is EbbBase {
    function _allowFfi() internal pure override returns (bool) {
        return false;
    }

    function testFuzz_QCAI1_2_fillDebitNeverUnderflows(uint128 balance, uint128 sellFill) public {
        address m = makeAddr("fuzz-maker");
        keyStatus.setKey(m, publicKeys[ROTATED_KEY]);
        uint256 bal = bound(balance, 1, 1e30);
        _deposit(m, qEth, bal);
        IEbbSettlement.Order memory o = _orderFor(m);
        o.sellAmount = uint128(bound(sellFill, 1, 2e30));
        o.startBuyAmount = 1e6;
        o.endBuyAmount = 1e6;
        bytes memory sig = _signOrder(ROTATED_KEY, o);
        vm.prank(solver);
        try settlement.fill(o, sig, o.sellAmount) {
            assertLe(o.sellAmount, bal);
            assertEq(settlement.balanceOf(m, address(qEth)), bal - o.sellAmount);
        } catch (bytes memory err) {
            assertGt(o.sellAmount, bal);
            assertEq(bytes4(err), IEbbSettlement.InsufficientBalance.selector);
            assertEq(settlement.balanceOf(m, address(qEth)), bal);
        }
    }

    function testFuzz_QCAI1_2_withdrawDebitNeverUnderflows(uint256 amount) public {
        amount = bound(amount, 1, 200e18);
        bytes memory sig = _signWithdraw(ALICE_KEY, alice, address(qEth), amount, alice, 0, T0);
        try settlement.withdraw(alice, address(qEth), amount, alice, 0, T0, sig) {
            assertLe(amount, 100e18);
            assertEq(settlement.balanceOf(alice, address(qEth)), 100e18 - amount);
        } catch (bytes memory err) {
            assertGt(amount, 100e18);
            assertEq(bytes4(err), IEbbSettlement.InsufficientBalance.selector);
        }
    }
}
