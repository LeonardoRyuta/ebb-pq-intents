// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {EbbBase} from "./utils/EbbBase.sol";
import {EbbSettlement} from "../src/EbbSettlement.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";
import {ShortChangeToken} from "./mocks/TokenMocks.sol";

/// @notice Q-Day attacker's view. The attacker has broken ECDSA and holds alice's (and a solver's) classical key,
///         so `vm.prank(alice)` is exactly what they can do. They also control their own ML-DSA key (key 1,
///         registered to another account), but not alice's. Every attempt to move or freeze alice's funds is
///         refused; the honest flows still work afterwards.
contract QDayAttackTest is EbbBase {
    uint256 internal constant ATTACKER_PQC_KEY = BOB_KEY;
    address internal loot = makeAddr("attacker-loot");

    IEbbSettlement.Order internal honest;
    bytes internal honestSig;

    function setUp() public override {
        super.setUp();
        _deposit(alice, qUsd, 50_000e6);
        honest = _order();
        honestSig = _signOrder(ALICE_KEY, honest);
    }

    function _attackerSign(bytes memory message) internal returns (bytes memory) {
        return _sign(ATTACKER_PQC_KEY, message);
    }

    // ---------------------------------------------------------------------------------------------
    // Holding alice's ECDSA key (msg.sender == alice) gives no authority
    // ---------------------------------------------------------------------------------------------

    function test_attack_withdraw_asMakerEOA_noSig() public {
        vm.prank(alice);
        vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
        settlement.withdraw(alice, address(qEth), 100e18, loot, 0, T0, "");
    }

    function test_attack_withdraw_asMakerEOA_forgedSig() public {
        bytes memory forged =
            _attackerSign(settlement.withdrawMessage(alice, address(qEth), 100e18, loot, 0, T0));
        vm.prank(alice);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.withdraw(alice, address(qEth), 100e18, loot, 0, T0, forged);
        assertEq(qEth.balanceOf(loot), 0);
    }

    function test_attack_withdraw_redirectHonestSignature() public {
        // Alice signed a withdrawal to herself; the attacker front-runs it with `to = loot`.
        bytes memory aliceSig = _signWithdraw(ALICE_KEY, alice, address(qEth), 10e18, alice, 0, T0 + 60);
        vm.prank(alice);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.withdraw(alice, address(qEth), 10e18, loot, 0, T0 + 60, aliceSig);
        // The honest relay still goes through, to alice.
        settlement.withdraw(alice, address(qEth), 10e18, alice, 0, T0 + 60, aliceSig);
        assertEq(qEth.balanceOf(alice), 10e18);
    }

    function test_attack_withdraw_replayAfterUse() public {
        bytes memory aliceSig = _signWithdraw(ALICE_KEY, alice, address(qEth), 1e18, alice, 0, T0);
        settlement.withdraw(alice, address(qEth), 1e18, alice, 0, T0, aliceSig);
        vm.prank(alice);
        vm.expectRevert(IEbbSettlement.BadNonce.selector);
        settlement.withdraw(alice, address(qEth), 1e18, alice, 0, T0, aliceSig);
    }

    function test_attack_cancel_asMakerEOA() public {
        bytes32[] memory hs = _hashes(settlement.hashOrder(honest));
        bytes memory forged = _attackerSign(settlement.cancelMessage(alice, hs));
        vm.prank(alice);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.cancel(alice, hs, forged);
        vm.prank(alice);
        vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
        settlement.cancel(alice, hs, "");
        _fill(solver, honest, honestSig, 1e18); // the order is still live
    }

    function test_attack_griefCancelWithOwnRegisteredKey() public {
        // The attacker registers their own PQC key (bob's account here) and signs a perfectly valid CANCEL
        // naming alice's order. It is recorded under the attacker only; alice's order stays live.
        bytes32[] memory hs = _hashes(settlement.hashOrder(honest));
        bytes memory sig = _attackerSign(settlement.cancelMessage(bob, hs));
        settlement.cancel(bob, hs, sig);
        assertFalse(settlement.isCancelled(alice, hs[0]));
        _fill(solver, honest, honestSig, 10e18);
    }

    function test_attack_bumpEpoch_asMakerEOA() public {
        bytes memory forged = _attackerSign(settlement.epochMessage(alice, 1));
        vm.prank(alice);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.bumpEpoch(alice, 1, forged);
        assertEq(settlement.makerEpoch(alice), 0);
    }

    function test_attack_forgeOrder_dumpMakersBalance() public {
        // "Sell all 100 qETH for 1 wei of qUSD to me": signed with the attacker's own ML-DSA key.
        IEbbSettlement.Order memory evil = _order();
        evil.sellAmount = 100e18;
        evil.startBuyAmount = 1;
        evil.endBuyAmount = 1;
        bytes memory forged = _attackerSign(settlement.orderMessage(evil));
        vm.prank(alice);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.fill(evil, forged, 100e18);
        assertEq(settlement.balanceOf(alice, address(qEth)), 100e18);
    }

    function test_attack_tamperPrice() public {
        IEbbSettlement.Order memory t = honest;
        t.endBuyAmount = 1;
        t.startBuyAmount = 1;
        vm.prank(alice);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.fill(t, honestSig, 10e18);
    }

    function test_attack_tamperRecipient() public {
        IEbbSettlement.Order memory t = honest;
        t.recipient = loot;
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.fill(t, honestSig, 10e18);
    }

    function test_attack_tamperEveryField() public {
        for (uint256 i; i < 14; ++i) {
            IEbbSettlement.Order memory t = honest;
            if (i == 0) t.sellToken = address(0xbeef);
            if (i == 1) t.buyToken = address(0xdead);
            if (i == 2) t.recipient = loot;
            if (i == 3) t.sellAmount += 1;
            if (i == 4) t.startBuyAmount -= 1;
            if (i == 5) t.endBuyAmount -= 1;
            if (i == 6) t.startTime -= 1;
            if (i == 7) t.endTime -= 1;
            if (i == 8) t.deadline += 1;
            if (i == 9) t.exclusiveFiller = solver;
            if (i == 10) t.exclusivityEnd = T0 + 1;
            if (i == 11) t.partiallyFillable = false;
            if (i == 12) t.salt += 1;
            if (i == 13) t.maker = bob; // bob also has a key; alice's signature is not his
            vm.prank(solver);
            vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
            settlement.fill(t, honestSig, 10e18);
        }
    }

    function test_attack_tamperedOrderCannotRideTheCache() public {
        // Approve the honest order, then try a tampered copy with an empty sig: different hash, no cache.
        _fill(solver, honest, honestSig, 1e18);
        IEbbSettlement.Order memory t = honest;
        t.endBuyAmount = 1;
        t.startBuyAmount = 1;
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
        settlement.fill(t, "", 1e18);
    }

    function test_attack_replayFilledOrder() public {
        _fill(solver, honest, honestSig, 10e18);
        vm.prank(alice);
        vm.expectRevert(IEbbSettlement.Overfill.selector);
        settlement.fill(honest, honestSig, 10e18);
    }

    function test_attack_replayOnSecondDeployment() public {
        EbbSettlement second = new EbbSettlement(COSMOS_CHAIN_ID);
        qEth.mint(alice, 10e18);
        vm.startPrank(alice);
        qEth.approve(address(second), 10e18);
        second.deposit(address(qEth), 10e18, alice); // the attacker can even fund it via alice's EOA
        vm.stopPrank();
        vm.prank(solver);
        qUsd.approve(address(second), type(uint256).max);

        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        second.fill(honest, honestSig, 10e18);

        bytes memory wsig = _signWithdraw(ALICE_KEY, alice, address(qEth), 1e18, alice, 0, T0);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        second.withdraw(alice, address(qEth), 1e18, alice, 0, T0, wsig);
    }

    function test_attack_replayOnOtherChain() public {
        vm.chainId(1);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.fill(honest, honestSig, 10e18);
    }

    function test_attack_makerEOAOnlyAddsFunds() public {
        // The one thing alice's ECDSA key can do here is deposit more (into alice's own balance).
        qUsd.mint(alice, 5e6);
        vm.startPrank(alice);
        qUsd.approve(address(settlement), 5e6);
        settlement.deposit(address(qUsd), 5e6, alice);
        vm.stopPrank();
        assertEq(settlement.balanceOf(alice, address(qUsd)), 50_005e6);
    }

    // ---------------------------------------------------------------------------------------------
    // A stolen SOLVER key: can only fill at prices the maker signed
    // ---------------------------------------------------------------------------------------------

    function test_stolenSolverKey_cannotFillBelowCurve() public {
        // The fill price is not an input: the contract pulls exactly ceil(sellFill * decayed / sellAmount).
        vm.warp(T0 + 300); // curve: 30,000 qUSD for 10 qETH
        uint256 before = qUsd.balanceOf(solver);
        _fill(solver, honest, honestSig, 4e18);
        assertEq(before - qUsd.balanceOf(solver), 12_000e6, "paid exactly the curve");
        // Under-approving to pay less just fails.
        vm.prank(solver);
        qUsd.approve(address(settlement), 11_999e6);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.TransferFailed.selector);
        settlement.fill(honest, "", 4e18);
    }

    function test_stolenSolverKey_cannotRewriteFloor() public {
        IEbbSettlement.Order memory cheap = honest;
        cheap.endBuyAmount = 1; // "the maker would surely accept less"
        vm.warp(honest.endTime);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.fill(cheap, honestSig, 10e18);
    }

    function test_stolenSolverKey_cannotUnderpayWithLyingToken() public {
        ShortChangeToken t = new ShortChangeToken();
        t.setShortBy(1e6);
        t.mint(solver, 1e30);
        vm.prank(solver);
        t.approve(address(settlement), type(uint256).max);
        IEbbSettlement.Order memory o = _order();
        o.buyToken = address(t);
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.TransferShortfall.selector);
        settlement.fill(o, sig, 10e18);
    }

    function test_stolenSolverKey_cannotFillAfterCancelEpochOrExpiry() public {
        IEbbSettlement.Order memory a = _order();
        IEbbSettlement.Order memory b = _order();
        IEbbSettlement.Order memory c = _order();
        bytes memory sa = _signOrder(ALICE_KEY, a);
        bytes memory sb = _signOrder(ALICE_KEY, b);
        bytes memory sc = _signOrder(ALICE_KEY, c);

        bytes32[] memory hs = _hashes(settlement.hashOrder(a));
        settlement.cancel(alice, hs, _signCancel(ALICE_KEY, alice, hs));
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.OrderCancelled.selector);
        settlement.fill(a, sa, 1e18);

        vm.warp(c.deadline + 1);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.OrderExpired.selector);
        settlement.fill(c, sc, 1e18);

        vm.warp(T0);
        settlement.bumpEpoch(alice, 1, _signEpoch(ALICE_KEY, alice, 1));
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.StaleEpoch.selector);
        settlement.fill(b, sb, 1e18);
    }

    function test_stolenSolverKey_cannotRedirectProceeds() public {
        _fill(solver, honest, honestSig, 10e18);
        assertEq(
            settlement.balanceOf(alice, address(qUsd)),
            50_000e6 + 31_000e6,
            "proceeds to the signed recipient"
        );
        assertEq(settlement.balanceOf(solver, address(qUsd)), 0);
    }

    function test_stolenSolverKey_cannotJumpExclusivity() public {
        IEbbSettlement.Order memory o = _order();
        o.exclusiveFiller = solver2;
        o.exclusivityEnd = T0 + 30;
        bytes memory sig = _signOrder(ALICE_KEY, o);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.NotExclusiveFiller.selector);
        settlement.fill(o, sig, 1e18);
    }

    function test_keyRotation_suspendsOrdersWhileNewKeyIsRegistered() public {
        // Rotating the PQC key suspends every signed-but-unfilled order AND every cached partial-fill approval
        // for as long as the old key is not the registered key. It is NOT a durable cancel-all: rotating back
        // revives them (IR1 L-2). The durable cancel-all is bumpEpoch.
        IEbbSettlement.Order memory cached = _order();
        _fill(solver, cached, _signOrder(ALICE_KEY, cached), 1e18);
        keyStatus.rotate(alice, publicKeys[ROTATED_KEY]);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadPqcSignature.selector);
        settlement.fill(honest, honestSig, 1e18);
        vm.prank(solver);
        vm.expectRevert(IEbbSettlement.BadSignatureLength.selector);
        settlement.fill(cached, "", 1e18);
    }
}
