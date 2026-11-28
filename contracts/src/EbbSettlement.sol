// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IEbbSettlement} from "./interfaces/IEbbSettlement.sol";
import {EbbMessages} from "./lib/EbbMessages.sol";
import {OrderLib} from "./lib/OrderLib.sol";
import {PqcLib} from "./lib/PqcLib.sol";
import {SafeTransfer} from "./lib/SafeTransfer.sol";
import {TransientReentrancyGuard} from "./lib/TransientReentrancyGuard.sol";

/// @title EbbSettlement
/// @notice Post-quantum Dutch-auction intents settlement for QoreChain's EVM lane (docs/SPEC.md).
///         Makers deposit into internal balances and sign orders, cancels, epoch bumps and withdrawals with
///         ML-DSA-87. Solvers fill orders inside the signed price curve. A maker's ECDSA key alone can move
///         nothing out of the contract.
/// @dev No owner, no admin, no upgradability, no ETH handling. Every state-changing entrypoint shares one
///      transient-storage reentrancy lock. Fills, cancels, epoch bumps and withdrawals follow
///      checks-effects-interactions; `deposit` necessarily credits AFTER its token pull (the credited amount is the
///      measured balance delta), which is safe because the global lock blocks every re-entry (IR1 I-5).
///      Every address that receives an internal credit (a deposit's `onBehalfOf`, a fill's recipient) must hold a
///      registered, possession-proven ML-DSA-87 key at credit time, so that nobody can later claim the credit by
///      registering a first key for an empty account (IR1 M-1).
contract EbbSettlement is IEbbSettlement, TransientReentrancyGuard {
    /// @dev Per-order state, two slots: {filledSell} and {approvedKeyHash}. Cancellation is kept per maker in
    ///      `isCancelled`, so that one maker's CANCEL can never touch another maker's order.
    struct OrderState {
        uint128 filledSell;
        bytes32 approvedKeyHash;
    }

    /// @inheritdoc IEbbSettlement
    bytes32 public constant override ORDER_TYPEHASH = OrderLib.ORDER_TYPEHASH;

    /// @dev The signed-message prefix `"qorechain-msg-v1|" || cosmosChainId || "|"` (at most 50 bytes), packed
    ///      into two immutable words so that building a message costs no SLOAD.
    bytes32 private immutable _PREFIX_WORD0;
    bytes32 private immutable _PREFIX_WORD1;
    uint256 private immutable _PREFIX_LENGTH;
    /// @dev `bytes("qorechain-msg-v1|").length`.
    uint256 private constant _PREFIX_HEAD_LENGTH = 17;

    /// @inheritdoc IEbbSettlement
    mapping(address owner => mapping(address token => uint256)) public override balanceOf;
    /// @inheritdoc IEbbSettlement
    mapping(bytes32 orderHash => OrderState) public override orderState;
    /// @inheritdoc IEbbSettlement
    mapping(address maker => uint32) public override makerEpoch;
    /// @inheritdoc IEbbSettlement
    mapping(address maker => uint256) public override withdrawNonce;
    /// @inheritdoc IEbbSettlement
    mapping(address maker => mapping(bytes32 orderHash => bool)) public override isCancelled;

    /// @param cosmosChainId_ The Cosmos chain id bound into every signed message (`"qorechain-diana"` on
    ///        testnet). 1 to 32 bytes of printable ASCII (0x21..0x7e) other than `|`.
    constructor(string memory cosmosChainId_) {
        bytes memory id = bytes(cosmosChainId_);
        uint256 n = id.length;
        if (n == 0 || n > 32) revert InvalidCosmosChainId();
        for (uint256 i; i < n; ++i) {
            bytes1 c = id[i];
            if (c < 0x21 || c > 0x7e || c == "|") revert InvalidCosmosChainId();
        }
        bytes memory pre = EbbMessages.prefix(id); // 19 to 50 bytes
        // Copy into a zeroed 64-byte buffer so that bytes past the prefix are canonical zeros.
        bytes memory buf = new bytes(64);
        for (uint256 i; i < pre.length; ++i) {
            buf[i] = pre[i];
        }
        bytes32 w0;
        bytes32 w1;
        assembly ("memory-safe") {
            w0 := mload(add(buf, 0x20))
            w1 := mload(add(buf, 0x40))
        }
        _PREFIX_WORD0 = w0;
        _PREFIX_WORD1 = w1;
        _PREFIX_LENGTH = pre.length;
    }

    // ---------------------------------------------------------------------------------------------
    // Deposits
    // ---------------------------------------------------------------------------------------------

    /// @inheritdoc IEbbSettlement
    function deposit(address token, uint256 amount, address onBehalfOf) external override nonReentrant {
        if (onBehalfOf == address(0) || onBehalfOf == address(this)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        // The owner must be able to withdraw: it needs a proven PQC key now (IR1 M-1). This also makes deposit fail
        // closed with PqcUnavailable where the precompiles are inactive (IR1 L-1).
        PqcLib.provenKey(onBehalfOf);
        uint256 received = _pull(token, msg.sender, amount);
        if (received == 0) revert ZeroAmount();
        balanceOf[onBehalfOf][token] += received;
        // The credited amount is only known after the pull; the call is under the global reentrancy lock.
        // forge-lint: disable-next-line(reentrancy-events)
        emit Deposited(msg.sender, onBehalfOf, token, received);
    }

    // ---------------------------------------------------------------------------------------------
    // Fills
    // ---------------------------------------------------------------------------------------------

    /// @inheritdoc IEbbSettlement
    function fill(Order calldata order, bytes calldata sig, uint128 sellFill) external override nonReentrant {
        _fill(order, sig, sellFill);
    }

    /// @inheritdoc IEbbSettlement
    function fillBatch(FillParams[] calldata fills) external override nonReentrant {
        uint256 n = fills.length;
        if (n == 0) revert ZeroAmount();
        for (uint256 i; i < n; ++i) {
            FillParams calldata f = fills[i];
            _fill(f.order, f.sig, f.sellFill);
        }
    }

    /// @dev SPEC §4 fill algorithm: checks (steps 1-4), effects (5), interactions (6).
    function _fill(Order calldata order, bytes calldata sig, uint128 sellFill) private {
        bytes32 orderHash = OrderLib.hash(order);
        OrderState storage st = orderState[orderHash];

        // 1. Cheap checks first, so a raced or stale fill never pays for a signature verification.
        _checkFillable(order, orderHash, st, sellFill);
        // 2-3. The maker's key as the chain reports it right now; verify once per (order, key).
        _approve(order.maker, orderHash, st, sig);
        // 4-6.
        _settle(order, orderHash, st, sellFill);
    }

    /// @dev Steps 2-3. Reads the maker's proven key; if the order is not yet approved under THIS key, verifies
    ///      `sig` and caches `keccak256(pubkey)`. Rotation changes the hash and so suspends every cached
    ///      approval while the new key is registered; rotating BACK to the old key revives them (IR1 L-2), so the
    ///      durable cancel-all is `bumpEpoch`.
    function _approve(address maker, bytes32 orderHash, OrderState storage st, bytes calldata sig) private {
        bytes memory pubkey = PqcLib.provenKey(maker);
        bytes32 keyHash = keccak256(pubkey);
        if (st.approvedKeyHash != keyHash) {
            PqcLib.verify(pubkey, sig, _orderMessage(orderHash));
            st.approvedKeyHash = keyHash;
            // The only prior calls are STATICCALLs to the PQC precompiles, which cannot re-enter or log.
            // forge-lint: disable-next-line(reentrancy-events)
            emit OrderApproved(orderHash, maker, keyHash);
        }
    }

    /// @dev Steps 4-6: price, balance check, effects, then the measured pull and the payout.
    function _settle(Order calldata order, bytes32 orderHash, OrderState storage st, uint128 sellFill)
        private
    {
        address maker = order.maker;
        address recipient = order.recipient == address(0) ? maker : order.recipient;
        // A third-party recipient must already hold a proven PQC key (IR1 M-1); the maker's was just read.
        if (recipient != maker) PqcLib.provenKey(recipient);
        address sellToken = order.sellToken;
        address buyToken = order.buyToken;
        uint256 owed = OrderLib.buyOwed(order, sellFill, block.timestamp);
        mapping(address => uint256) storage makerBalances = balanceOf[maker];
        uint256 makerSellBalance = makerBalances[sellToken];
        if (makerSellBalance < sellFill) revert InsufficientBalance();

        // filledSell + sellFill <= sellAmount (a uint128) was checked, so this cannot overflow.
        st.filledSell += sellFill;
        unchecked {
            makerBalances[sellToken] = makerSellBalance - sellFill;
        }
        balanceOf[recipient][buyToken] += owed;
        // Emitted before any token call; the only earlier calls are precompile STATICCALLs.
        // forge-lint: disable-next-line(reentrancy-events)
        emit Filled(orderHash, maker, msg.sender, sellToken, buyToken, sellFill, owed, recipient);

        if (_pull(buyToken, msg.sender, owed) < owed) revert TransferShortfall();
        SafeTransfer.safeTransfer(sellToken, msg.sender, sellFill);
    }

    /// @dev SPEC §4 step 1: validity, deadline, epoch, cancellation, exclusivity, amounts, partial-fill rule.
    function _checkFillable(Order calldata order, bytes32 orderHash, OrderState storage st, uint128 sellFill)
        private
        view
    {
        if (!OrderLib.isValid(order)) revert InvalidOrder();
        if (order.recipient == address(this)) revert ZeroAddress(); // would be locked forever (IR1 L-3)
        if (block.timestamp > order.deadline) revert OrderExpired();
        if (order.epoch != makerEpoch[order.maker]) revert StaleEpoch();
        if (isCancelled[order.maker][orderHash]) revert OrderCancelled();
        if (
            order.exclusiveFiller != address(0) && block.timestamp < order.exclusivityEnd
                && msg.sender != order.exclusiveFiller
        ) revert NotExclusiveFiller();
        if (sellFill == 0) revert ZeroAmount();
        uint256 filled = st.filledSell;
        if (filled + sellFill > order.sellAmount) revert Overfill();
        if (!order.partiallyFillable && (filled != 0 || sellFill != order.sellAmount)) {
            revert PartialFillNotAllowed();
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Maker actions (ML-DSA authorised, anyone may relay)
    // ---------------------------------------------------------------------------------------------

    /// @inheritdoc IEbbSettlement
    function cancel(address maker, bytes32[] calldata orderHashes, bytes calldata sig)
        external
        override
        nonReentrant
    {
        uint256 n = orderHashes.length;
        if (n == 0) revert ZeroAmount();
        PqcLib.authorize(maker, sig, _cancelMessage(maker, orderHashes));
        for (uint256 i; i < n; ++i) {
            bytes32 orderHash = orderHashes[i];
            isCancelled[maker][orderHash] = true;
            emit Cancelled(maker, orderHash);
        }
    }

    /// @inheritdoc IEbbSettlement
    function bumpEpoch(address maker, uint32 newEpoch, bytes calldata sig) external override nonReentrant {
        if (newEpoch <= makerEpoch[maker]) revert EpochNotIncreasing();
        PqcLib.authorize(maker, sig, _epochMessage(maker, newEpoch));
        makerEpoch[maker] = newEpoch;
        emit EpochBumped(maker, newEpoch);
    }

    /// @inheritdoc IEbbSettlement
    function withdraw(
        address maker,
        address token,
        uint256 amount,
        address to,
        uint256 nonce,
        uint256 deadline,
        bytes calldata sig
    ) external override nonReentrant {
        if (to == address(0) || to == address(this)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        if (block.timestamp > deadline) revert WithdrawExpired();
        if (nonce != withdrawNonce[maker]) revert BadNonce();
        if (balanceOf[maker][token] < amount) revert InsufficientBalance();
        _executeWithdraw(_withdrawal(maker, token, amount, to, nonce, deadline), sig);
    }

    /// @dev Authorises, then applies the withdrawal (nonce bump, debit, event, transfer).
    function _executeWithdraw(EbbMessages.Withdrawal memory w, bytes calldata sig) private {
        PqcLib.authorize(
            w.maker, sig, EbbMessages.withdrawMessage(_prefix(), block.chainid, address(this), w)
        );
        withdrawNonce[w.maker] = w.nonce + 1;
        // The balance was checked by the caller and nothing in between can lower it.
        unchecked {
            balanceOf[w.maker][w.token] -= w.amount;
        }
        emit Withdrawn(w.maker, w.token, w.to, w.amount, w.nonce);
        SafeTransfer.safeTransfer(w.token, w.to, w.amount);
    }

    // ---------------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------------

    /// @inheritdoc IEbbSettlement
    function cosmosChainId() external view override returns (string memory) {
        bytes memory pre = _prefix();
        // Strip "qorechain-msg-v1|" and the trailing "|".
        uint256 n = pre.length - _PREFIX_HEAD_LENGTH - 1;
        bytes memory id = new bytes(n);
        for (uint256 i; i < n; ++i) {
            id[i] = pre[_PREFIX_HEAD_LENGTH + i];
        }
        return string(id);
    }

    /// @inheritdoc IEbbSettlement
    function hashOrder(Order calldata order) external pure override returns (bytes32) {
        return OrderLib.hash(order);
    }

    /// @inheritdoc IEbbSettlement
    function decayedBuyAmount(Order calldata order, uint256 t) external pure override returns (uint256) {
        if (!OrderLib.isValid(order)) revert InvalidOrder();
        return OrderLib.decayed(order, t);
    }

    /// @inheritdoc IEbbSettlement
    function quoteFill(Order calldata order, uint128 sellFill, uint256 t)
        external
        pure
        override
        returns (uint256)
    {
        if (!OrderLib.isValid(order)) revert InvalidOrder();
        return OrderLib.buyOwed(order, sellFill, t);
    }

    /// @inheritdoc IEbbSettlement
    function orderMessage(Order calldata order) external view override returns (bytes memory) {
        return _orderMessage(OrderLib.hash(order));
    }

    /// @inheritdoc IEbbSettlement
    function cancelMessage(address maker, bytes32[] calldata orderHashes)
        external
        view
        override
        returns (bytes memory)
    {
        return _cancelMessage(maker, orderHashes);
    }

    /// @inheritdoc IEbbSettlement
    function epochMessage(address maker, uint32 newEpoch) external view override returns (bytes memory) {
        return _epochMessage(maker, newEpoch);
    }

    /// @inheritdoc IEbbSettlement
    function withdrawMessage(
        address maker,
        address token,
        uint256 amount,
        address to,
        uint256 nonce,
        uint256 deadline
    ) external view override returns (bytes memory) {
        return EbbMessages.withdrawMessage(
            _prefix(), block.chainid, address(this), _withdrawal(maker, token, amount, to, nonce, deadline)
        );
    }

    // ---------------------------------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------------------------------

    /// @dev Packs the withdrawal fields into memory field by field (keeps the stack shallow).
    function _withdrawal(
        address maker,
        address token,
        uint256 amount,
        address to,
        uint256 nonce,
        uint256 deadline
    ) private pure returns (EbbMessages.Withdrawal memory w) {
        w.maker = maker;
        w.token = token;
        w.amount = amount;
        w.to = to;
        w.nonce = nonce;
        w.deadline = deadline;
    }

    /// @dev Pulls `amount` of `token` from `from` and returns the measured increase of our balance.
    function _pull(address token, address from, uint256 amount) private returns (uint256 received) {
        uint256 before = SafeTransfer.balanceOf(token, address(this));
        SafeTransfer.safeTransferFrom(token, from, address(this), amount);
        uint256 afterBal = SafeTransfer.balanceOf(token, address(this));
        if (afterBal < before) revert TransferShortfall();
        unchecked {
            received = afterBal - before;
        }
    }

    function _orderMessage(bytes32 orderHash) private view returns (bytes memory) {
        return EbbMessages.orderMessage(_prefix(), block.chainid, address(this), orderHash);
    }

    function _cancelMessage(address maker, bytes32[] calldata orderHashes)
        private
        view
        returns (bytes memory)
    {
        return EbbMessages.cancelMessage(
            _prefix(), block.chainid, address(this), maker, EbbMessages.ordersDigest(orderHashes)
        );
    }

    function _epochMessage(address maker, uint32 newEpoch) private view returns (bytes memory) {
        return EbbMessages.epochMessage(_prefix(), block.chainid, address(this), maker, newEpoch);
    }

    /// @dev Rebuilds `"qorechain-msg-v1|" || cosmosChainId || "|"` from the immutables.
    function _prefix() private view returns (bytes memory pre) {
        bytes32 w0 = _PREFIX_WORD0;
        bytes32 w1 = _PREFIX_WORD1;
        uint256 n = _PREFIX_LENGTH;
        assembly ("memory-safe") {
            pre := mload(0x40)
            mstore(pre, n)
            mstore(add(pre, 0x20), w0)
            mstore(add(pre, 0x40), w1)
            mstore(0x40, add(pre, 0x60))
        }
    }
}
