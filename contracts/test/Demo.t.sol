// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {EbbTestToken} from "../src/demo/EbbTestToken.sol";
import {MiniAMM} from "../src/demo/MiniAMM.sol";
import {SafeTransfer} from "../src/lib/SafeTransfer.sol";
import {ReentrantToken, FeeOnTransferToken} from "./mocks/TokenMocks.sol";

contract EbbTestTokenTest is Test {
    EbbTestToken internal t;
    address internal a = makeAddr("a");
    address internal b = makeAddr("b");

    function setUp() public {
        t = new EbbTestToken("Test USD", "qUSD", 6, 1_000e6);
    }

    function test_metadata() public view {
        assertEq(t.name(), "Test USD");
        assertEq(t.symbol(), "qUSD");
        assertEq(t.decimals(), 6);
        assertEq(t.mintCap(), 1_000e6);
    }

    function test_mint_capPerCall() public {
        vm.expectEmit(address(t));
        emit EbbTestToken.Transfer(address(0), a, 1_000e6);
        t.mint(a, 1_000e6);
        t.mint(a, 1_000e6); // per call, not per account
        assertEq(t.balanceOf(a), 2_000e6);
        assertEq(t.totalSupply(), 2_000e6);
        vm.expectRevert(EbbTestToken.MintCapExceeded.selector);
        t.mint(a, 1_000e6 + 1);
        vm.expectRevert(EbbTestToken.InvalidReceiver.selector);
        t.mint(address(0), 1);
    }

    function test_transfer() public {
        t.mint(a, 100);
        vm.prank(a);
        vm.expectEmit(address(t));
        emit EbbTestToken.Transfer(a, b, 40);
        assertTrue(t.transfer(b, 40));
        assertEq(t.balanceOf(a), 60);
        assertEq(t.balanceOf(b), 40);
        vm.prank(a);
        vm.expectRevert(EbbTestToken.InsufficientTokenBalance.selector);
        t.transfer(b, 61);
        vm.prank(a);
        vm.expectRevert(EbbTestToken.InvalidReceiver.selector);
        t.transfer(address(0), 1);
    }

    function test_approveAndTransferFrom() public {
        t.mint(a, 100);
        vm.prank(a);
        vm.expectEmit(address(t));
        emit EbbTestToken.Approval(a, b, 50);
        assertTrue(t.approve(b, 50));
        vm.prank(b);
        assertTrue(t.transferFrom(a, b, 30));
        assertEq(t.allowance(a, b), 20);
        vm.prank(b);
        vm.expectRevert(EbbTestToken.InsufficientAllowance.selector);
        t.transferFrom(a, b, 21);
    }

    function test_infiniteAllowanceNotDecremented() public {
        t.mint(a, 100);
        vm.prank(a);
        t.approve(b, type(uint256).max);
        vm.prank(b);
        t.transferFrom(a, b, 100);
        assertEq(t.allowance(a, b), type(uint256).max);
    }

    function testFuzz_transferConservesSupply(uint256 x, uint256 y) public {
        x = bound(x, 0, 1_000e6);
        t.mint(a, x);
        y = bound(y, 0, x);
        vm.prank(a);
        t.transfer(b, y);
        assertEq(t.balanceOf(a) + t.balanceOf(b), t.totalSupply());
    }
}

contract MiniAMMTest is Test {
    EbbTestToken internal usd;
    EbbTestToken internal eth;
    MiniAMM internal amm;
    address internal lp = makeAddr("lp");
    address internal trader = makeAddr("trader");

    function setUp() public {
        usd = new EbbTestToken("qUSD", "qUSD", 6, type(uint256).max);
        eth = new EbbTestToken("qETH", "qETH", 18, type(uint256).max);
        amm = new MiniAMM(address(usd), address(eth));
        usd.mint(lp, 3_000_000e6);
        eth.mint(lp, 1_000e18);
        vm.startPrank(lp);
        usd.approve(address(amm), type(uint256).max);
        eth.approve(address(amm), type(uint256).max);
        vm.expectEmit(address(amm));
        emit MiniAMM.LiquidityAdded(lp, 3_000_000e6, 1_000e18);
        amm.addLiquidity(3_000_000e6, 1_000e18);
        vm.stopPrank();
        usd.mint(trader, 1_000_000e6);
        eth.mint(trader, 1_000e18);
        vm.startPrank(trader);
        usd.approve(address(amm), type(uint256).max);
        eth.approve(address(amm), type(uint256).max);
        vm.stopPrank();
    }

    function test_constructor_rejectsBadPairs() public {
        vm.expectRevert(MiniAMM.InvalidPair.selector);
        new MiniAMM(address(usd), address(usd));
        vm.expectRevert(MiniAMM.InvalidPair.selector);
        new MiniAMM(address(0), address(usd));
        vm.expectRevert(MiniAMM.InvalidPair.selector);
        new MiniAMM(address(usd), address(0));
    }

    function test_getAmountOut_formula() public view {
        uint256 amountIn = 1e18;
        uint256 expected = (amountIn * 997 * 3_000_000e6) / (1_000e18 * 1000 + amountIn * 997);
        assertEq(amm.getAmountOut(address(eth), amountIn), expected);
        assertApproxEqRel(expected, 2_991e6, 0.001e18); // ~3000 minus 0.3% minus impact
    }

    function test_swap_updatesReservesAndK() public {
        uint256 k0 = amm.reserve0() * amm.reserve1();
        uint256 quoted = amm.getAmountOut(address(eth), 1e18);
        vm.prank(trader);
        uint256 out = amm.swap(address(eth), 1e18, quoted, trader);
        assertEq(out, quoted);
        assertEq(usd.balanceOf(trader), 1_000_000e6 + out);
        assertEq(amm.reserve1(), 1_001e18);
        assertEq(amm.reserve0(), 3_000_000e6 - out);
        assertGe(amm.reserve0() * amm.reserve1(), k0, "k never decreases");
        assertEq(usd.balanceOf(address(amm)), amm.reserve0());
    }

    function test_swap_otherDirection() public {
        vm.prank(trader);
        uint256 out = amm.swap(address(usd), 3_000e6, 0, trader);
        assertGt(out, 0.99e18);
        assertLt(out, 1e18);
    }

    function test_swap_slippage() public {
        uint256 quoted = amm.getAmountOut(address(eth), 1e18);
        vm.prank(trader);
        vm.expectRevert(abi.encodeWithSelector(MiniAMM.SlippageExceeded.selector, quoted, quoted + 1));
        amm.swap(address(eth), 1e18, quoted + 1, trader);
    }

    function test_swap_reverts() public {
        vm.startPrank(trader);
        vm.expectRevert(MiniAMM.ZeroAmount.selector);
        amm.swap(address(eth), 0, 0, trader);
        vm.expectRevert(MiniAMM.UnknownToken.selector);
        amm.swap(address(0xdead), 1, 0, trader);
        vm.expectRevert(MiniAMM.InvalidReceiver.selector);
        amm.swap(address(eth), 1, 0, address(0));
        vm.expectRevert(MiniAMM.InvalidReceiver.selector);
        amm.swap(address(eth), 1, 0, address(amm));
        vm.expectRevert(MiniAMM.ZeroAmount.selector);
        amm.swap(address(eth), 1, 0, trader); // 1 wei of qETH rounds to zero qUSD
        vm.stopPrank();
        vm.expectRevert(MiniAMM.UnknownToken.selector);
        amm.getAmountOut(address(0xdead), 1);
    }

    function test_emptyPool_reverts() public {
        MiniAMM empty = new MiniAMM(address(usd), address(eth));
        vm.expectRevert(MiniAMM.ZeroAmount.selector);
        empty.getAmountOut(address(usd), 1e6);
        vm.expectRevert(MiniAMM.ZeroAmount.selector);
        empty.addLiquidity(0, 0);
    }

    function test_addLiquidity_oneSided() public {
        usd.mint(lp, 10e6);
        vm.prank(lp);
        amm.addLiquidity(10e6, 0);
        assertEq(amm.reserve0(), 3_000_010e6);
        (uint256 r0, uint256 r1) = amm.reserves();
        assertEq(r0, 3_000_010e6);
        assertEq(r1, 1_000e18);
        assertEq(amm.token0(), address(usd));
        assertEq(amm.token1(), address(eth));
    }

    function test_swap_feeOnTransferInputPricedOnReceived() public {
        FeeOnTransferToken fot = new FeeOnTransferToken(100);
        MiniAMM pool = new MiniAMM(address(fot), address(usd));
        fot.mint(lp, 1_000e18);
        usd.mint(lp, 1_000e6);
        vm.startPrank(lp);
        fot.approve(address(pool), type(uint256).max);
        usd.approve(address(pool), type(uint256).max);
        pool.addLiquidity(1_000e18, 1_000e6);
        vm.stopPrank();
        assertEq(pool.reserve0(), 990e18, "reserve is what arrived");
        fot.mint(trader, 10e18);
        vm.startPrank(trader);
        fot.approve(address(pool), type(uint256).max);
        uint256 out = pool.swap(address(fot), 10e18, 0, trader);
        vm.stopPrank();
        uint256 received = 9.9e18;
        uint256 expected = (received * 997 * 1_000e6) / (990e18 * 1000 + received * 997);
        assertEq(out, expected);
        assertEq(fot.balanceOf(address(pool)), pool.reserve0());
    }

    function test_swap_reentrancyBlocked() public {
        ReentrantToken rt = new ReentrantToken();
        MiniAMM pool = new MiniAMM(address(rt), address(usd));
        rt.mint(lp, 1_000e18);
        usd.mint(lp, 1_000e6);
        vm.startPrank(lp);
        rt.approve(address(pool), type(uint256).max);
        usd.approve(address(pool), type(uint256).max);
        pool.addLiquidity(1_000e18, 1_000e6);
        vm.stopPrank();
        rt.mint(trader, 10e18);
        vm.prank(trader);
        rt.approve(address(pool), type(uint256).max);
        rt.arm(address(pool), abi.encodeCall(pool.swap, (address(rt), 1e18, 0, trader)));
        vm.prank(trader);
        pool.swap(address(rt), 1e18, 0, trader);
        assertEq(rt.lastRevertData(), abi.encodeWithSelector(MiniAMM.Reentrancy.selector));
    }

    function testFuzz_swap_kNonDecreasing(uint256 amountIn, bool ethIn) public {
        amountIn = bound(amountIn, ethIn ? 1e12 : 1e3, ethIn ? 1_000e18 : 1_000_000e6);
        uint256 k0 = amm.reserve0() * amm.reserve1();
        address tokenIn = ethIn ? address(eth) : address(usd);
        vm.prank(trader);
        try amm.swap(tokenIn, amountIn, 0, trader) {
            assertGe(amm.reserve0() * amm.reserve1(), k0);
        } catch (bytes memory err) {
            assertEq(bytes4(err), MiniAMM.ZeroAmount.selector);
        }
        assertEq(usd.balanceOf(address(amm)), amm.reserve0());
        assertEq(eth.balanceOf(address(amm)), amm.reserve1());
    }
}

/// @notice Direct SafeTransfer checks not reachable through the settlement.
contract SafeTransferTest is Test {
    function callBalanceOf(address token) external view returns (uint256) {
        return SafeTransfer.balanceOf(token, address(this));
    }

    function test_balanceOf_codelessReverts() public {
        vm.expectRevert(SafeTransfer.TransferFailed.selector);
        this.callBalanceOf(makeAddr("eoa"));
    }

    function test_balanceOf_ok() public {
        EbbTestToken t = new EbbTestToken("a", "a", 18, 10);
        t.mint(address(this), 7);
        assertEq(this.callBalanceOf(address(t)), 7);
    }
}
