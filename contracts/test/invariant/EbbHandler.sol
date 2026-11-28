// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {EbbSettlement} from "../../src/EbbSettlement.sol";
import {IEbbSettlement} from "../../src/interfaces/IEbbSettlement.sol";
import {EbbTestToken} from "../../src/demo/EbbTestToken.sol";
import {MockPqcKeyStatus, FixturePqcVerify} from "../mocks/PqcMocks.sol";

/// @notice Drives random sequences of deposits, orders, fills, batch fills, cancels, epoch bumps, withdrawals,
///         key rotations and time warps, while keeping ghost state for the invariants.
contract EbbHandler is Test {
    EbbSettlement public immutable settlement;
    MockPqcKeyStatus public immutable keyStatus;
    FixturePqcVerify public immutable verifier;
    EbbTestToken[2] public tokens;

    address[2] public makers;
    address[2] public solvers;
    address public constant CAROL = address(0xCA201);
    address[3] public owners; // every address that can hold an internal balance

    bytes[] internal pks; // 3 keys; makers start on 0 and 1, rotate to 2 (or back)
    mapping(address => uint256) public currentKey;

    struct Tracked {
        IEbbSettlement.Order order;
        bytes sig;
        bytes32 hash;
        uint256 signedKey; // key index + 1 that produced `sig`
    }

    /// @dev Ghost model of the verify-once cache: key index + 1 the order was last approved under (0 = never).
    mapping(bytes32 => uint256) public ghostApprovedUnder;

    Tracked[] internal orders;
    mapping(bytes32 => bool) public ghostCancelled;
    uint256 public crossCancels; // CANCELs signed by a maker naming the OTHER maker's order (must be no-ops)
    mapping(address => uint256) public ghostWithdrawals;
    mapping(address => mapping(uint256 => uint256)) public ghostNonceUses;

    /// @dev Set if the contract ever accepted something the ghost model says it must refuse.
    bool public violation;
    string public violationReason;

    uint256 internal salt;
    mapping(bytes4 => uint256) public calls;
    uint256 public okFills;
    uint256 public priceChecks;
    uint256 public okBatches;
    uint256 public refusedFills;
    mapping(bytes4 errorSelector => uint256) public refusals;

    constructor(
        EbbSettlement settlement_,
        MockPqcKeyStatus keyStatus_,
        FixturePqcVerify verifier_,
        EbbTestToken[2] memory tokens_,
        bytes[] memory pks_
    ) {
        settlement = settlement_;
        keyStatus = keyStatus_;
        verifier = verifier_;
        tokens = tokens_;
        for (uint256 i; i < pks_.length; ++i) {
            pks.push(pks_[i]);
        }
        makers = [address(0xA11CE), address(0xB0B)];
        solvers = [address(0x501), address(0x502)];
        owners = [makers[0], makers[1], CAROL];
        currentKey[makers[0]] = 0;
        currentKey[makers[1]] = 1;
        keyStatus.setKey(makers[0], pks[0]);
        keyStatus.setKey(makers[1], pks[1]);
        // CAROL only receives credits (deposits on her behalf, order recipient); she needs a proven key (IR1 M-1).
        keyStatus.setKey(CAROL, bytes.concat(keccak256("carol"), new bytes(2592 - 32)));
        for (uint256 i; i < 2; ++i) {
            for (uint256 t; t < 2; ++t) {
                vm.prank(solvers[i]);
                tokens[t].approve(address(settlement), type(uint256).max);
                vm.prank(makers[i]);
                tokens[t].approve(address(settlement), type(uint256).max);
            }
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Signing (fixture verifier)
    // ---------------------------------------------------------------------------------------------

    function _sign(address maker, bytes memory message) internal returns (bytes memory sig) {
        uint256 k = currentKey[maker];
        sig = bytes.concat(keccak256(abi.encode(k, message)), new bytes(4627 - 32));
        verifier.accept(pks[k], message, sig);
    }

    function orderCount() external view returns (uint256) {
        return orders.length;
    }

    function orderAt(uint256 i) external view returns (IEbbSettlement.Order memory, bytes32) {
        return (orders[i].order, orders[i].hash);
    }

    // ---------------------------------------------------------------------------------------------
    // Actions
    // ---------------------------------------------------------------------------------------------

    function deposit(uint256 makerSeed, uint256 tokenSeed, uint256 amount, bool toCarol) external {
        calls[this.deposit.selector]++;
        address maker = makers[makerSeed % 2];
        EbbTestToken t = tokens[tokenSeed % 2];
        amount = bound(amount, 1, 1e30);
        t.mint(maker, amount);
        vm.prank(maker);
        settlement.deposit(address(t), amount, toCarol ? CAROL : maker);
    }

    function createOrder(
        uint256 makerSeed,
        uint256 tokenSeed,
        uint128 sellAmount,
        uint128 startBuy,
        uint128 endBuy,
        uint32 duration,
        uint8 recipientSeed,
        bool partialFill,
        bool exclusive
    ) external {
        calls[this.createOrder.selector]++;
        address maker = makers[makerSeed % 2];
        IEbbSettlement.Order memory o;
        o.maker = maker;
        o.sellToken = address(tokens[tokenSeed % 2]);
        o.buyToken = address(tokens[(tokenSeed + 1) % 2]);
        uint256 r = recipientSeed % 3;
        o.recipient = r == 0 ? address(0) : (r == 1 ? CAROL : makers[(makerSeed + 1) % 2]);
        o.sellAmount = uint128(bound(sellAmount, 1, 1e24));
        o.endBuyAmount = uint128(bound(endBuy, 1, 1e24));
        o.startBuyAmount = uint128(bound(startBuy, o.endBuyAmount, 2e24));
        o.startTime = uint40(block.timestamp);
        o.endTime = uint40(block.timestamp + bound(duration, 0, 3 days));
        o.deadline = uint40(uint256(o.endTime) + 1 days);
        if (exclusive) {
            o.exclusiveFiller = solvers[0];
            o.exclusivityEnd = uint40(block.timestamp + 60);
        }
        o.epoch = settlement.makerEpoch(maker);
        o.partiallyFillable = partialFill;
        o.salt = ++salt;
        bytes memory sig = _sign(maker, settlement.orderMessage(o));
        orders.push(Tracked(o, sig, settlement.hashOrder(o), currentKey[maker] + 1));
    }

    /// @dev Snapshot taken before a fill, checked after it (kept in memory to stay within the stack limit).
    struct FillCheck {
        bytes32 hash;
        address solver;
        address buyToken;
        uint128 amt;
        uint128 sellAmount;
        uint128 filledBefore;
        uint256 paidBefore;
        uint256 decayedNow;
        uint256 cur;
        bool mustRefuse;
        bool authorised;
    }

    function fill(uint256 orderSeed, uint256 solverSeed, uint128 amount, bool omitSig) external {
        if (orders.length == 0) return;
        calls[this.fill.selector]++;
        // Bias towards recent orders, which are more likely to still be live.
        uint256 n = orders.length;
        uint256 idx = orderSeed % 4 == 0 ? orderSeed % n : n - 1 - (orderSeed % (n < 3 ? n : 3));
        Tracked storage tr = orders[idx];
        IEbbSettlement.Order memory o = tr.order;
        FillCheck memory c;
        c.hash = tr.hash;
        // Usually the exclusive filler (solvers[0]) so exclusivity rarely blocks; sometimes the other one.
        c.solver = solvers[solverSeed % 5 == 0 ? 1 : 0];
        c.buyToken = o.buyToken;
        c.sellAmount = o.sellAmount;
        (c.filledBefore,) = settlement.orderState(tr.hash);
        uint256 remaining = o.sellAmount - c.filledBefore;
        c.amt = o.partiallyFillable
            ? uint128(bound(amount, 1, remaining == 0 ? o.sellAmount : remaining))
            : o.sellAmount;
        _fundSolver(c.solver, o);
        _ensureMakerBalance(o, c.amt);
        bool sendSig = !omitSig || solverSeed % 3 != 0;

        c.mustRefuse = ghostCancelled[tr.hash] || o.epoch != settlement.makerEpoch(o.maker);
        c.cur = currentKey[o.maker] + 1;
        c.authorised = ghostApprovedUnder[tr.hash] == c.cur || (sendSig && tr.signedKey == c.cur);
        c.decayedNow = settlement.decayedBuyAmount(o, block.timestamp);
        c.paidBefore = EbbTestToken(o.buyToken).balanceOf(c.solver);
        vm.prank(c.solver);
        try settlement.fill(o, sendSig ? tr.sig : bytes(""), c.amt) {
            _afterFill(c);
        } catch (bytes memory err) {
            refusedFills++;
            refusals[bytes4(err)]++;
            if (bytes4(err) == IEbbSettlement.OrderCancelled.selector && !ghostCancelled[c.hash]) {
                _flag("order refused as cancelled although its own maker never cancelled it");
            }
        }
    }

    function _afterFill(FillCheck memory c) internal {
        if (c.mustRefuse) _flag("filled a cancelled or stale-epoch order");
        if (!c.authorised) _flag("filled without a signature or cache entry under the CURRENT key");
        (uint128 filledAfter,) = settlement.orderState(c.hash);
        if (filledAfter != c.filledBefore + c.amt) _flag("filledSell did not grow by sellFill");
        uint256 paid = c.paidBefore - EbbTestToken(c.buyToken).balanceOf(c.solver);
        if (paid * c.sellAmount < c.decayedNow * c.amt) _flag("filled below the signed price curve");
        ghostApprovedUnder[c.hash] = c.cur;
        okFills++;
        priceChecks++;
    }

    function fillBatch(uint256 seedA, uint256 seedB, uint128 amountA, uint128 amountB) external {
        if (orders.length == 0) return;
        calls[this.fillBatch.selector]++;
        Tracked storage a = orders[seedA % orders.length];
        Tracked storage b = orders[seedB % orders.length];
        IEbbSettlement.FillParams[] memory fs = new IEbbSettlement.FillParams[](2);
        fs[0] = IEbbSettlement.FillParams(
            a.order,
            a.sig,
            a.order.partiallyFillable ? uint128(bound(amountA, 1, a.order.sellAmount)) : a.order.sellAmount
        );
        fs[1] = IEbbSettlement.FillParams(
            b.order,
            b.sig,
            b.order.partiallyFillable ? uint128(bound(amountB, 1, b.order.sellAmount)) : b.order.sellAmount
        );
        _fundSolver(solvers[0], a.order);
        _fundSolver(solvers[0], b.order);
        _ensureMakerBalance(a.order, a.order.sellAmount);
        _ensureMakerBalance(b.order, b.order.sellAmount);
        bool mustRefuse = ghostCancelled[a.hash] || ghostCancelled[b.hash]
            || a.order.epoch != settlement.makerEpoch(a.order.maker)
            || b.order.epoch != settlement.makerEpoch(b.order.maker);
        uint256 curA = currentKey[a.order.maker] + 1;
        uint256 curB = currentKey[b.order.maker] + 1;
        bool authorised = (ghostApprovedUnder[a.hash] == curA || a.signedKey == curA)
            && (ghostApprovedUnder[b.hash] == curB || b.signedKey == curB);
        vm.prank(solvers[0]);
        try settlement.fillBatch(fs) {
            if (mustRefuse) _flag("batch filled a cancelled or stale-epoch order");
            if (!authorised) {
                _flag("batch filled without a valid signature or cache entry under the current key");
            }
            ghostApprovedUnder[a.hash] = curA;
            ghostApprovedUnder[b.hash] = curB;
            okBatches++;
        } catch {}
    }

    function cancel(uint256 orderSeed) external {
        if (orders.length == 0 || orderSeed % 3 != 0) return; // rarer than fills
        calls[this.cancel.selector]++;
        Tracked storage tr = orders[orderSeed % orders.length];
        bytes32[] memory hs = new bytes32[](1);
        hs[0] = tr.hash;
        address maker = tr.order.maker;
        bytes memory sig = _sign(maker, settlement.cancelMessage(maker, hs));
        settlement.cancel(maker, hs, sig);
        ghostCancelled[tr.hash] = true;
    }

    /// @notice The OTHER maker signs a valid CANCEL naming this order's hash: it must have no effect on it.
    function crossCancel(uint256 orderSeed) external {
        if (orders.length == 0) return;
        calls[this.crossCancel.selector]++;
        Tracked storage tr = orders[orderSeed % orders.length];
        address griefer = tr.order.maker == makers[0] ? makers[1] : makers[0];
        bytes32[] memory hs = new bytes32[](1);
        hs[0] = tr.hash;
        bytes memory sig = _sign(griefer, settlement.cancelMessage(griefer, hs));
        settlement.cancel(griefer, hs, sig);
        crossCancels++;
    }

    function bumpEpoch(uint256 makerSeed, uint8 by) external {
        if (makerSeed % 6 > 1) return; // rare: it kills every open order of the maker
        calls[this.bumpEpoch.selector]++;
        address maker = makers[makerSeed % 2];
        uint32 next = settlement.makerEpoch(maker) + uint32(bound(by, 1, 3));
        bytes memory sig = _sign(maker, settlement.epochMessage(maker, next));
        settlement.bumpEpoch(maker, next, sig);
    }

    function withdraw(uint256 makerSeed, uint256 tokenSeed, uint256 amount, bool tryReplay) external {
        calls[this.withdraw.selector]++;
        address maker = makers[makerSeed % 2];
        address token = address(tokens[tokenSeed % 2]);
        uint256 bal = settlement.balanceOf(maker, token);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        uint256 nonce = settlement.withdrawNonce(maker);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig =
            _sign(maker, settlement.withdrawMessage(maker, token, amount, maker, nonce, deadline));
        settlement.withdraw(maker, token, amount, maker, nonce, deadline, sig);
        ghostNonceUses[maker][nonce]++;
        ghostWithdrawals[maker]++;
        if (tryReplay) {
            try settlement.withdraw(maker, token, amount, maker, nonce, deadline, sig) {
                ghostNonceUses[maker][nonce]++;
                _flag("withdraw replay accepted");
            } catch {}
        }
    }

    function rotateKey(uint256 makerSeed) external {
        calls[this.rotateKey.selector]++;
        address maker = makers[makerSeed % 2];
        uint256 home = makerSeed % 2 == 0 ? 0 : 1;
        uint256 next = currentKey[maker] == 2 ? home : 2;
        // Only one maker may hold key 2 at a time, to keep keys unique per account.
        address other = makers[(makerSeed + 1) % 2];
        if (next == 2 && currentKey[other] == 2) return;
        currentKey[maker] = next;
        keyStatus.rotate(maker, pks[next]);
        // Deliberately NO re-signing here (IR1 test-quality 2): stale signatures and cached approvals stay in
        // play, so a cache that wrongly survived a rotation would be caught by the `authorised` ghost check.
    }

    /// @notice The maker re-signs one of its orders with its CURRENT key (what a wallet does after rotating).
    function resign(uint256 orderSeed) external {
        if (orders.length == 0) return;
        calls[this.resign.selector]++;
        Tracked storage tr = orders[orderSeed % orders.length];
        tr.sig = _sign(tr.order.maker, settlement.orderMessage(tr.order));
        tr.signedKey = currentKey[tr.order.maker] + 1;
    }

    function warp(uint32 dt) external {
        calls[this.warp.selector]++;
        vm.warp(block.timestamp + bound(dt, 1, 2 hours));
    }

    // ---------------------------------------------------------------------------------------------

    /// @dev Tops up the maker's internal sell balance through a real deposit (keeps the accounting honest).
    function _ensureMakerBalance(IEbbSettlement.Order memory o, uint256 amt) internal {
        uint256 bal = settlement.balanceOf(o.maker, o.sellToken);
        if (bal >= amt) return;
        uint256 need = amt - bal;
        EbbTestToken(o.sellToken).mint(o.maker, need);
        vm.prank(o.maker);
        settlement.deposit(o.sellToken, need, o.maker);
    }

    function _fundSolver(address solver, IEbbSettlement.Order memory o) internal {
        EbbTestToken(o.buyToken).mint(solver, uint256(o.startBuyAmount) + 1);
    }

    function _flag(string memory reason) internal {
        violation = true;
        violationReason = reason;
    }
}
