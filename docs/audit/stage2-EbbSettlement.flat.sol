// SPDX-License-Identifier: MIT
pragma solidity =0.8.28;

// src/lib/EbbMessages.sol

/// @title EbbMessages
/// @notice Builds the exact bytes a maker's ML-DSA-87 key signs (SPEC §2), byte for byte:
///         `SIGNED = "qorechain-msg-v1|" || COSMOS_CHAIN_ID || "|" || DATA`.
/// @dev This is the ONLY on-chain place the message format lives; its TypeScript twin is
///      `packages/ebb-sdk/src/messages.ts`, and `test/CrossLang.t.sol` pins the two together.
///      DATA lines are joined with "\n" with no trailing newline; addresses and hashes are `0x` + lowercase
///      hex; integers are base-10 without leading zeros.
/// @dev Why `abi.encodePacked` is safe here although it packs several dynamic values: the output is never hashed
///      or split by the contract; it is the exact text the maker signs. Every variable field is fixed-width hex or
///      a decimal string, each is introduced by a distinct literal label ("chain:", "maker:", ...) on its own
///      line, and no field can contain a newline or a colon, so the line structure is unambiguous and two
///      different inputs never produce the same bytes (fuzzed in test/EbbMessages.t.sol).
library EbbMessages {
    bytes16 private constant HEX_DIGITS = "0123456789abcdef";

    /// @notice `"qorechain-msg-v1|" || cosmosChainId || "|"`.
    function prefix(bytes memory cosmosChainId) internal pure returns (bytes memory) {
        return abi.encodePacked("qorechain-msg-v1|", cosmosChainId, "|");
    }

    /// @notice ORDER: `Ebb order v1\nchain:<CHAIN>\nsettlement:<SETTLEMENT>\norder:<orderHash>`.
    function orderMessage(bytes memory pre, uint256 chainId, address settlement, bytes32 orderHash)
        internal
        pure
        returns (bytes memory)
    {
        return abi.encodePacked(
            pre, "Ebb order v1", _header(chainId, settlement), "\norder:", toHexString(orderHash)
        );
    }

    /// @notice CANCEL: `Ebb cancel v1\nchain:..\nsettlement:..\nmaker:<maker>\norders:<ordersDigest>`.
    /// @param digest `keccak256(abi.encodePacked(orderHashes))`, see `ordersDigest`.
    function cancelMessage(
        bytes memory pre,
        uint256 chainId,
        address settlement,
        address maker,
        bytes32 digest
    ) internal pure returns (bytes memory) {
        return abi.encodePacked(
            pre,
            "Ebb cancel v1",
            _header(chainId, settlement),
            "\nmaker:",
            toHexString(maker),
            "\norders:",
            toHexString(digest)
        );
    }

    /// @notice EPOCH: `Ebb epoch v1\nchain:..\nsettlement:..\nmaker:<maker>\nepoch:<newEpoch>`.
    function epochMessage(
        bytes memory pre,
        uint256 chainId,
        address settlement,
        address maker,
        uint32 newEpoch
    ) internal pure returns (bytes memory) {
        return abi.encodePacked(
            pre,
            "Ebb epoch v1",
            _header(chainId, settlement),
            "\nmaker:",
            toHexString(maker),
            "\nepoch:",
            toDecimalString(newEpoch)
        );
    }

    /// @notice The variable part of a WITHDRAW message, so that the builder stays within the stack limit.
    struct Withdrawal {
        address maker;
        address token;
        uint256 amount;
        address to;
        uint256 nonce;
        uint256 deadline;
    }

    /// @notice WITHDRAW: `Ebb withdraw v1\nchain:..\nsettlement:..\nmaker:..\ntoken:..\namount:..\nto:..\nnonce:..\ndeadline:..`.
    function withdrawMessage(bytes memory pre, uint256 chainId, address settlement, Withdrawal memory w)
        internal
        pure
        returns (bytes memory)
    {
        bytes memory head = abi.encodePacked(
            pre,
            "Ebb withdraw v1",
            _header(chainId, settlement),
            "\nmaker:",
            toHexString(w.maker),
            "\ntoken:",
            toHexString(w.token)
        );
        return abi.encodePacked(
            head,
            "\namount:",
            toDecimalString(w.amount),
            "\nto:",
            toHexString(w.to),
            "\nnonce:",
            toDecimalString(w.nonce),
            "\ndeadline:",
            toDecimalString(w.deadline)
        );
    }

    /// @notice `keccak256(abi.encodePacked(bytes32[] orderHashes))`, i.e. the hash of the concatenated hashes.
    function ordersDigest(bytes32[] memory orderHashes) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked(orderHashes));
    }

    /// @dev `\nchain:<CHAIN>\nsettlement:<SETTLEMENT>`, the lines shared by every message after its title.
    function _header(uint256 chainId, address settlement) private pure returns (bytes memory) {
        return
            abi.encodePacked("\nchain:", toDecimalString(chainId), "\nsettlement:", toHexString(settlement));
    }

    // ---------------------------------------------------------------------------------------------
    // Encoders
    // ---------------------------------------------------------------------------------------------

    /// @notice `0x` followed by 40 lowercase hex digits.
    function toHexString(address account) internal pure returns (bytes memory) {
        return _toHex(uint256(uint160(account)), 20);
    }

    /// @notice `0x` followed by 64 lowercase hex digits.
    function toHexString(bytes32 value) internal pure returns (bytes memory) {
        return _toHex(uint256(value), 32);
    }

    /// @notice Base-10 digits without leading zeros (`"0"` for zero).
    function toDecimalString(uint256 value) internal pure returns (bytes memory out) {
        if (value == 0) return "0";
        uint256 digits = 0;
        for (uint256 v = value; v != 0; v /= 10) {
            ++digits;
        }
        out = new bytes(digits);
        // Write digits right to left with MSTORE8 (no per-byte bounds checks). `digits` is exactly the number
        // of decimal digits of `value`, so every write lands inside `out`.
        assembly ("memory-safe") {
            let p := add(add(out, 0x20), digits)
            for {} value {} {
                p := sub(p, 1)
                mstore8(p, add(48, mod(value, 10)))
                value := div(value, 10)
            }
        }
    }

    /// @dev Writes the low `byteCount` bytes of `value` as `0x` + 2*byteCount lowercase hex digits.
    function _toHex(uint256 value, uint256 byteCount) private pure returns (bytes memory out) {
        uint256 len = 2 + 2 * byteCount;
        out = new bytes(len);
        bytes16 digits = HEX_DIGITS;
        // Right to left with MSTORE8; `len` bytes were allocated, and the loop writes positions [2, len).
        assembly ("memory-safe") {
            let start := add(out, 0x20)
            mstore8(start, 0x30) // "0"
            mstore8(add(start, 1), 0x78) // "x"
            for { let p := add(start, len) } gt(p, add(start, 2)) {} {
                p := sub(p, 1)
                mstore8(p, byte(and(value, 0xf), digits))
                value := shr(4, value)
            }
        }
    }
}

// src/interfaces/IEbbSettlement.sol

/// @title IEbbSettlement
/// @notice External surface of the Ebb post-quantum Dutch-auction intents settlement (docs/SPEC.md §4).
/// @dev Every way a token leaves the contract (a fill inside the signed price curve, a withdrawal) and every
///      way an order is invalidated (cancel, epoch bump) is authorised by an ML-DSA-87 signature that is
///      checked on chain by the `pqcVerify` precompile against the key `pqcKeyStatus` reports at call time.
interface IEbbSettlement {
    // ---------------------------------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------------------------------

    /// @notice A maker's signed Dutch-auction intent (SPEC §1). Field order is part of the EIP-712-style
    ///         type hash and of `abi.encode` hashing, so it must never change.
    struct Order {
        /// @dev Owner of the internal sell balance; its registered PQC key signs the order.
        address maker;
        /// @dev Token the maker sells (debited from the maker's internal balance).
        address sellToken;
        /// @dev Token the maker buys (pulled from the filler, credited internally to the recipient).
        address buyToken;
        /// @dev Credited internally with `buyToken`; `address(0)` means the maker. Any other recipient must hold a
        ///      proven PQC key when the order is filled, and may not be the settlement itself.
        address recipient;
        /// @dev Total amount of `sellToken` on offer; must be > 0.
        uint128 sellAmount;
        /// @dev Buy amount owed for the full `sellAmount` at or before `startTime`.
        uint128 startBuyAmount;
        /// @dev Reserve: buy amount owed for the full `sellAmount` at or after `endTime`.
        uint128 endBuyAmount;
        /// @dev Decay start (unix seconds).
        uint40 startTime;
        /// @dev Decay end (unix seconds); `startTime <= endTime`.
        uint40 endTime;
        /// @dev Last second at which the order may be filled; `endTime <= deadline`.
        uint40 deadline;
        /// @dev If non-zero, only this address may fill while `block.timestamp < exclusivityEnd`.
        address exclusiveFiller;
        /// @dev End of the exclusive-filler window (exclusive bound).
        uint40 exclusivityEnd;
        /// @dev Must equal `makerEpoch[maker]` at fill time.
        uint32 epoch;
        /// @dev If false the order is fill-or-kill: one fill of exactly `sellAmount`.
        bool partiallyFillable;
        /// @dev Random 256-bit value that makes otherwise identical orders distinct.
        uint256 salt;
    }

    /// @notice One element of a `fillBatch` call.
    struct FillParams {
        Order order;
        /// @dev The maker's ML-DSA-87 signature over `orderMessage(order)`; may be empty on a cache hit.
        bytes sig;
        uint128 sellFill;
    }

    // ---------------------------------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------------------------------

    /// @notice `amount` (the measured balance increase) of `token` was credited to `owner`, paid by `from`.
    event Deposited(address indexed from, address indexed owner, address indexed token, uint256 amount);
    /// @notice The order's ML-DSA signature was verified against the key whose hash is `keyHash`.
    event OrderApproved(bytes32 indexed orderHash, address indexed maker, bytes32 keyHash);
    /// @notice `filler` bought `sellFill` of `sellToken` for `buyAmount` of `buyToken`, credited to `recipient`.
    event Filled(
        bytes32 indexed orderHash,
        address indexed maker,
        address indexed filler,
        address sellToken,
        address buyToken,
        uint256 sellFill,
        uint256 buyAmount,
        address recipient
    );
    /// @notice `maker` cancelled `orderHash` with an ML-DSA-signed CANCEL message.
    event Cancelled(address indexed maker, bytes32 indexed orderHash);
    /// @notice `maker` moved to `epoch`; every order signed for an older epoch is dead.
    event EpochBumped(address indexed maker, uint32 epoch);
    /// @notice `amount` of `token` left `maker`'s internal balance for `to` under withdraw nonce `nonce`.
    event Withdrawn(
        address indexed maker, address indexed token, address indexed to, uint256 amount, uint256 nonce
    );

    // ---------------------------------------------------------------------------------------------
    // Errors
    // ---------------------------------------------------------------------------------------------

    /// @notice A PQC precompile call failed or returned malformed data (e.g. the empty `0x` of an inactive one).
    error PqcUnavailable();
    /// @notice `account` has no registered, possession-proven ML-DSA-87 key of the right size. Raised for the
    ///         signer of an action, and also for an account about to receive an internal credit (a deposit's
    ///         `onBehalfOf`, a fill's third-party recipient), which must be able to withdraw later.
    error PqcKeyNotProven(address account);
    /// @notice A signature that must be verified is not exactly 4627 bytes long.
    error BadSignatureLength();
    /// @notice `pqcVerify` returned false.
    error BadPqcSignature();
    /// @notice The order breaks a SPEC §1 validity rule.
    error InvalidOrder();
    /// @notice `block.timestamp > order.deadline`.
    error OrderExpired();
    /// @notice The order was cancelled.
    error OrderCancelled();
    /// @notice `order.epoch != makerEpoch[maker]`.
    error StaleEpoch();
    /// @notice The exclusivity window is open and `msg.sender` is not the exclusive filler.
    error NotExclusiveFiller();
    /// @notice The fill would exceed `sellAmount`.
    error Overfill();
    /// @notice A fill-or-kill order was filled partially or twice.
    error PartialFillNotAllowed();
    /// @notice A zero amount (or an empty list) where a positive one is required.
    error ZeroAmount();
    /// @notice The internal balance is too small.
    error InsufficientBalance();
    /// @notice The withdraw nonce is not the maker's next nonce.
    error BadNonce();
    /// @notice `block.timestamp` is past the withdrawal deadline.
    error WithdrawExpired();
    /// @notice `newEpoch <= makerEpoch[maker]`.
    error EpochNotIncreasing();
    /// @notice A required address is zero, or is the settlement itself where that would lock funds (a withdrawal
    ///         target, a deposit's `onBehalfOf`, an order's recipient).
    error ZeroAddress();
    /// @notice A token call failed, returned false, or the token has no code.
    error TransferFailed();
    /// @notice The settlement received less of a token than it was owed.
    error TransferShortfall();
    /// @notice A guarded function was re-entered.
    error Reentrancy();
    /// @notice The constructor's Cosmos chain id is empty, longer than 32 bytes, or not printable ASCII without `|`.
    error InvalidCosmosChainId();

    // ---------------------------------------------------------------------------------------------
    // State-changing functions
    // ---------------------------------------------------------------------------------------------

    /// @notice Pulls `amount` of `token` from `msg.sender` and credits the measured balance increase to
    ///         `onBehalfOf`. Fee-on-transfer tokens are credited only what actually arrived.
    /// @dev `onBehalfOf` must hold a registered, possession-proven ML-DSA-87 key now (else `PqcKeyNotProven`);
    ///      where the precompiles are inactive this reverts `PqcUnavailable`, so funds can never get stuck.
    /// @param token The ERC-20 to deposit.
    /// @param amount The amount to `transferFrom` the caller.
    /// @param onBehalfOf The internal-balance owner to credit; not zero, not the settlement.
    function deposit(address token, uint256 amount, address onBehalfOf) external;

    /// @notice Fills `sellFill` of `order`. `msg.sender` pays the decayed buy amount in `buyToken` and
    ///         receives `sellFill` of `sellToken`.
    /// @param order The signed order.
    /// @param sig The maker's ML-DSA-87 signature over `orderMessage(order)`. Ignored (may be empty) when the
    ///        order was already approved under the maker's current key.
    /// @param sellFill The amount of `sellToken` to buy.
    function fill(Order calldata order, bytes calldata sig, uint128 sellFill) external;

    /// @notice Executes several fills atomically: all succeed or the whole call reverts.
    /// @dev Because it is all-or-nothing, one entry that became unfillable (the maker withdrew, cancelled or
    ///      bumped the epoch, possibly front-running the batch) reverts the whole batch, and the solver pays the
    ///      gas. Solvers should simulate against the pending state (`eth_call`) before sending (IR1 I-1).
    /// @param fills The fills, executed in order. Must be non-empty.
    function fillBatch(FillParams[] calldata fills) external;

    /// @notice Cancels `orderHashes` of `maker` with one ML-DSA-signed CANCEL message. Idempotent; anyone may
    ///         relay. Only orders whose `order.maker == maker` are affected (`isCancelled[maker][hash]`).
    /// @param maker The signer.
    /// @param orderHashes The orders to cancel. Must be non-empty.
    /// @param sig The maker's signature over `cancelMessage(maker, orderHashes)`.
    function cancel(address maker, bytes32[] calldata orderHashes, bytes calldata sig) external;

    /// @notice Moves `maker` to `newEpoch`, killing every order signed for an older epoch. Anyone may relay.
    /// @param maker The signer.
    /// @param newEpoch Must be strictly greater than the current epoch.
    /// @param sig The maker's signature over `epochMessage(maker, newEpoch)`.
    function bumpEpoch(address maker, uint32 newEpoch, bytes calldata sig) external;

    /// @notice Withdraws `amount` of `token` from `maker`'s internal balance to `to`. Anyone may relay.
    /// @param maker The internal-balance owner and signer.
    /// @param token The token to withdraw.
    /// @param amount The amount; must be > 0.
    /// @param to The receiver; must not be zero or the settlement.
    /// @param nonce Must equal `withdrawNonce[maker]`.
    /// @param deadline The signature is valid while `block.timestamp <= deadline`.
    /// @param sig The maker's signature over `withdrawMessage(maker, token, amount, to, nonce, deadline)`.
    function withdraw(
        address maker,
        address token,
        uint256 amount,
        address to,
        uint256 nonce,
        uint256 deadline,
        bytes calldata sig
    ) external;

    // ---------------------------------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------------------------------

    /// @notice The order type hash (SPEC §1).
    function ORDER_TYPEHASH() external view returns (bytes32);

    /// @notice The Cosmos chain id bound into every signed message (e.g. "qorechain-diana").
    function cosmosChainId() external view returns (string memory);

    /// @notice Internal balance of `token` held for `owner`.
    function balanceOf(address owner, address token) external view returns (uint256);

    /// @notice Per-order state.
    /// @return filledSell Cumulative `sellToken` filled so far.
    /// @return approvedKeyHash `keccak256(pubkey)` the signature was verified under, or zero.
    function orderState(bytes32 orderHash) external view returns (uint128 filledSell, bytes32 approvedKeyHash);

    /// @notice Whether `maker` cancelled `orderHash` with a signed CANCEL. Cancellation is scoped to the signer:
    ///         a CANCEL by one maker naming another maker's order hash has no effect on that order.
    function isCancelled(address maker, bytes32 orderHash) external view returns (bool);

    /// @notice The maker's current epoch; orders must carry exactly this value.
    function makerEpoch(address maker) external view returns (uint32);

    /// @notice The maker's next withdraw nonce.
    function withdrawNonce(address maker) external view returns (uint256);

    /// @notice `keccak256(abi.encode(ORDER_TYPEHASH, order...))`.
    function hashOrder(Order calldata order) external view returns (bytes32);

    /// @notice Buy amount owed for the FULL `sellAmount` at time `t` (rounded up, maker-favourable).
    function decayedBuyAmount(Order calldata order, uint256 t) external view returns (uint256);

    /// @notice Buy amount owed for a fill of `sellFill` at time `t`: `ceil(sellFill * decayed / sellAmount)`.
    function quoteFill(Order calldata order, uint128 sellFill, uint256 t) external view returns (uint256);

    /// @notice The exact bytes the maker signs to authorise `order` (SPEC §2, prefix included).
    function orderMessage(Order calldata order) external view returns (bytes memory);

    /// @notice The exact bytes the maker signs to cancel `orderHashes`.
    function cancelMessage(address maker, bytes32[] calldata orderHashes) external view returns (bytes memory);

    /// @notice The exact bytes the maker signs to move to `newEpoch`.
    function epochMessage(address maker, uint32 newEpoch) external view returns (bytes memory);

    /// @notice The exact bytes the maker signs to authorise a withdrawal.
    function withdrawMessage(
        address maker,
        address token,
        uint256 amount,
        address to,
        uint256 nonce,
        uint256 deadline
    ) external view returns (bytes memory);
}

// src/lib/SafeTransfer.sol

/// @title SafeTransfer
/// @notice Minimal ERC-20 call helpers that tolerate tokens returning no value and reject everything else
///         that is not an unambiguous success.
/// @dev A call succeeds only if it did not revert AND either
///        - it returned nothing and the token has code (no-return tokens such as USDT), or
///        - it returned at least 32 bytes whose first word is exactly 1 (`true`).
///      A `false` return, a short return, or a codeless "token" all revert `TransferFailed()`.
///      Return data is copied into scratch space only (at most 32 bytes), so a token cannot return-bomb us.
library SafeTransfer {
    /// @notice A token call failed, returned false, or the token has no code.
    error TransferFailed();

    /// @notice `token.transfer(to, amount)` with the checks above.
    function safeTransfer(address token, address to, uint256 amount) internal {
        bool ok;
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            mstore(ptr, shl(224, 0xa9059cbb)) // transfer(address,uint256)
            mstore(add(ptr, 0x04), and(to, 0xffffffffffffffffffffffffffffffffffffffff))
            mstore(add(ptr, 0x24), amount)
            ok := call(gas(), token, 0, ptr, 0x44, 0, 0x20)
            ok := _checkReturn(ok, token)

            function _checkReturn(success, tkn) -> result {
                switch returndatasize()
                case 0 { result := and(success, gt(extcodesize(tkn), 0)) }
                default { result := and(success, and(gt(returndatasize(), 0x1f), eq(mload(0), 1))) }
            }
        }
        if (!ok) revert TransferFailed();
    }

    /// @notice `token.transferFrom(from, to, amount)` with the checks above.
    function safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        bool ok;
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            mstore(ptr, shl(224, 0x23b872dd)) // transferFrom(address,address,uint256)
            mstore(add(ptr, 0x04), and(from, 0xffffffffffffffffffffffffffffffffffffffff))
            mstore(add(ptr, 0x24), and(to, 0xffffffffffffffffffffffffffffffffffffffff))
            mstore(add(ptr, 0x44), amount)
            ok := call(gas(), token, 0, ptr, 0x64, 0, 0x20)
            ok := _checkReturn(ok, token)

            function _checkReturn(success, tkn) -> result {
                switch returndatasize()
                case 0 { result := and(success, gt(extcodesize(tkn), 0)) }
                default { result := and(success, and(gt(returndatasize(), 0x1f), eq(mload(0), 1))) }
            }
        }
        if (!ok) revert TransferFailed();
    }

    /// @notice `token.balanceOf(account)`; reverts `TransferFailed()` if the call fails or returns < 32 bytes.
    function balanceOf(address token, address account) internal view returns (uint256 bal) {
        bool ok;
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            mstore(ptr, shl(224, 0x70a08231)) // balanceOf(address)
            mstore(add(ptr, 0x04), and(account, 0xffffffffffffffffffffffffffffffffffffffff))
            // Two statements on purpose: Yul evaluates arguments right to left, so returndatasize() must be
            // read only after the call has returned.
            ok := staticcall(gas(), token, ptr, 0x24, 0, 0x20)
            ok := and(ok, gt(returndatasize(), 0x1f))
            bal := mload(0)
        }
        if (!ok) revert TransferFailed();
    }
}

// src/lib/TransientReentrancyGuard.sol

/// @title TransientReentrancyGuard
/// @notice A single-slot reentrancy lock in EIP-1153 transient storage (TSTORE/TLOAD, live on QoreChain).
/// @dev The lock clears itself at the end of the transaction even if a guarded call reverts mid-way, and costs
///      ~200 gas instead of the ~5k+ of a storage lock. Reverts with the selector of `Reentrancy()`, which the
///      inheriting contract declares (so that it appears in its ABI exactly once).
abstract contract TransientReentrancyGuard {
    /// @dev keccak256("ebb.settlement.reentrancy"). A fixed, collision-free slot in the transient space.
    uint256 private constant _LOCK_SLOT = 0xb2680fabd76f9367cda9b1c72b1f003abbea8d0f5ddf82020672e7aab286a2d9;
    /// @dev bytes4(keccak256("Reentrancy()")).
    uint256 private constant _REENTRANCY_SELECTOR = 0xab143c06;

    modifier nonReentrant() {
        assembly ("memory-safe") {
            if tload(_LOCK_SLOT) {
                mstore(0, shl(224, _REENTRANCY_SELECTOR))
                revert(0, 4)
            }
            tstore(_LOCK_SLOT, 1)
        }
        _;
        assembly ("memory-safe") {
            tstore(_LOCK_SLOT, 0)
        }
    }
}

// src/lib/OrderLib.sol

/// @title OrderLib
/// @notice Order hashing, validity rules and Dutch-auction pricing (SPEC §1).
library OrderLib {
    /// @notice keccak256 of the canonical order type string.
    bytes32 internal constant ORDER_TYPEHASH = keccak256(
        "EbbOrder(address maker,address sellToken,address buyToken,address recipient,uint128 sellAmount,"
        "uint128 startBuyAmount,uint128 endBuyAmount,uint40 startTime,uint40 endTime,uint40 deadline,"
        "address exclusiveFiller,uint40 exclusivityEnd,uint32 epoch,bool partiallyFillable,uint256 salt)"
    );

    /// @notice `keccak256(abi.encode(ORDER_TYPEHASH, maker, sellToken, ..., salt))`.
    /// @dev `Order` has only static members, so `abi.encode(ORDER_TYPEHASH, order)` is byte-identical to encoding
    ///      the fields one by one (every member padded to 32 bytes, no offsets). A test pins this equivalence.
    function hash(IEbbSettlement.Order calldata order) internal pure returns (bytes32) {
        return keccak256(abi.encode(ORDER_TYPEHASH, order));
    }

    /// @notice SPEC §1 validity: `maker != 0`, `sellToken != buyToken`, `sellAmount > 0`,
    ///         `0 < endBuyAmount <= startBuyAmount`, `startTime <= endTime <= deadline`.
    function isValid(IEbbSettlement.Order calldata order) internal pure returns (bool) {
        return order.maker != address(0) && order.sellToken != order.buyToken && order.sellAmount != 0
            && order.endBuyAmount != 0 && order.endBuyAmount <= order.startBuyAmount
            && order.startTime <= order.endTime && order.endTime <= order.deadline;
    }

    /// @notice Buy amount owed for the full `sellAmount` at time `t`.
    function decayed(IEbbSettlement.Order calldata order, uint256 t) internal pure returns (uint256) {
        return decay(order.startBuyAmount, order.endBuyAmount, order.startTime, order.endTime, t);
    }

    /// @notice Buy amount owed for `sellFill` at time `t`: `ceil(sellFill * decayed(t) / sellAmount)`.
    function buyOwed(IEbbSettlement.Order calldata order, uint256 sellFill, uint256 t)
        internal
        pure
        returns (uint256)
    {
        return mulDivUp(sellFill, decayed(order, t), order.sellAmount);
    }

    /// @notice Linear decay from `startBuy` to `endBuy`, rounded up (only the subtracted part is floored).
    /// @dev `t >= endTime` is checked first, so `startTime == endTime` never divides by zero. Requires
    ///      `endBuy <= startBuy` and `startTime <= endTime` (guaranteed for valid orders; checked arithmetic
    ///      reverts otherwise). With 128-bit amounts and 40-bit times the product cannot overflow.
    function decay(uint256 startBuy, uint256 endBuy, uint256 startTime, uint256 endTime, uint256 t)
        internal
        pure
        returns (uint256)
    {
        if (t >= endTime) return endBuy;
        if (t <= startTime) return startBuy;
        return startBuy - ((startBuy - endBuy) * (t - startTime)) / (endTime - startTime);
    }

    /// @notice `ceil(a * b / d)`. Requires `d > 0` and `a * b` to fit in 256 bits (true for 128-bit inputs).
    function mulDivUp(uint256 a, uint256 b, uint256 d) internal pure returns (uint256) {
        uint256 p = a * b;
        unchecked {
            // d > 0 is a precondition; p / d and p % d cannot overflow.
            return p / d + (p % d == 0 ? 0 : 1);
        }
    }
}

// src/lib/PqcLib.sol

/// @title PqcLib
/// @notice Strict wrappers for QoreChain's PQC precompiles (SPEC §3). Every failure mode fails closed with a
///         named error, including the empty `0x` an inactive precompile returns on mainnet today.
/// @dev Calls are raw `staticcall`s so that we control length checks and error names instead of relying on
///      the ABI decoder's anonymous revert.
library PqcLib {
    /// @notice `pqcVerify(bytes pubkey, bytes signature, bytes message) returns (bool)`.
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    /// @notice `pqcKeyStatus(address) returns (bool registered, uint8 algorithmId, bytes pubkey, bool proven)`.
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;

    /// @dev bytes4(keccak256("pqcVerify(bytes,bytes,bytes)")).
    bytes4 internal constant VERIFY_SELECTOR = 0xf52bde0a;
    /// @dev bytes4(keccak256("pqcKeyStatus(address)")).
    bytes4 internal constant KEY_STATUS_SELECTOR = 0x850dfe51;

    /// @notice The chain's algorithm id for ML-DSA-87.
    uint8 internal constant ALG_ML_DSA_87 = 1;
    /// @notice ML-DSA-87 public key size (FIPS 204).
    uint256 internal constant PUBKEY_LENGTH = 2592;
    /// @notice ML-DSA-87 signature size (FIPS 204).
    uint256 internal constant SIGNATURE_LENGTH = 4627;

    /// @notice Gas forwarded to `pqcKeyStatus`. Measured on testnet at roughly 10k for a registered account; the
    ///         cap bounds the damage if the call ever misbehaves (a precompile revert burns all forwarded gas).
    uint256 internal constant KEY_STATUS_GAS = 100_000;
    /// @notice Base of the gas forwarded to `pqcVerify`: `VERIFY_GAS_BASE + 8 * calldata.length`. The precompile
    ///         charges 25,000 + 8 per input byte (91,425 measured for a real 2592/4627/183-byte call), so this
    ///         leaves a 50k margin while capping a malformed call (which would burn ALL forwarded gas, ~4.9M
    ///         observed) to ~135k.
    uint256 internal constant VERIFY_GAS_BASE = 75_000;
    uint256 internal constant VERIFY_GAS_PER_BYTE = 8;

    /// @dev Four head words (registered, algorithmId, pubkey offset, possessionProven) plus the pubkey length word.
    uint256 private constant MIN_KEY_STATUS_RETURN = 160;
    /// @dev Size of the static head of the 4-output return; the pubkey tail must start at or after it.
    uint256 private constant KEY_STATUS_HEAD = 128;

    /// @notice Returns `account`'s registered, possession-proven ML-DSA-87 public key.
    /// @dev Reverts `PqcUnavailable` if the call fails or the returndata is short or malformed (non-canonical
    ///      bools, an out-of-range uint8, or an out-of-bounds pubkey). Reverts `PqcKeyNotProven(account)` unless
    ///      `registered && algorithmId == 1 && possessionProven && pubkey.length == 2592`.
    ///      The returned `bytes` aliases the returndata buffer in memory (no copy).
    function provenKey(address account) internal view returns (bytes memory pubkey) {
        // The callee is the chain's fixed precompile, not user-supplied code, so its returndata is trusted.
        // forge-lint: disable-start(return-bomb)
        (bool ok, bytes memory ret) = PQC_KEY_STATUS.staticcall{gas: KEY_STATUS_GAS}(
            abi.encodeWithSelector(KEY_STATUS_SELECTOR, account)
        );
        // forge-lint: disable-end(return-bomb)
        if (!ok || ret.length < MIN_KEY_STATUS_RETURN) revert IEbbSettlement.PqcUnavailable();

        uint256 registered;
        uint256 algorithmId;
        uint256 offset;
        uint256 proven;
        assembly ("memory-safe") {
            registered := mload(add(ret, 0x20))
            algorithmId := mload(add(ret, 0x40))
            offset := mload(add(ret, 0x60))
            proven := mload(add(ret, 0x80))
        }
        if (registered > 1 || proven > 1 || algorithmId > type(uint8).max) {
            revert IEbbSettlement.PqcUnavailable();
        }
        // The length word must lie inside the returndata, after the head. ret.length >= 160 so no underflow.
        if (offset < KEY_STATUS_HEAD || offset > ret.length - 32) revert IEbbSettlement.PqcUnavailable();

        uint256 len;
        assembly ("memory-safe") {
            pubkey := add(add(ret, 0x20), offset)
            len := mload(pubkey)
        }
        if (len > ret.length - 32 - offset) revert IEbbSettlement.PqcUnavailable();

        if (registered == 0 || algorithmId != ALG_ML_DSA_87 || proven == 0 || len != PUBKEY_LENGTH) {
            revert IEbbSettlement.PqcKeyNotProven(account);
        }
    }

    /// @notice Reverts unless `sig` is a valid ML-DSA-87 signature by `pubkey` over `message`.
    /// @dev `BadSignatureLength` before any call; `PqcUnavailable` if the call fails or does not return exactly
    ///      one canonical bool word; `BadPqcSignature` on `false`. Gas-capped, see `VERIFY_GAS_BASE`.
    function verify(bytes memory pubkey, bytes calldata sig, bytes memory message) internal view {
        if (sig.length != SIGNATURE_LENGTH) revert IEbbSettlement.BadSignatureLength();
        bytes memory input = abi.encodeWithSelector(VERIFY_SELECTOR, pubkey, sig, message);
        // If less gas than the cap is left, the EVM forwards 63/64 of it; an out-of-gas inside the precompile then
        // surfaces as `PqcUnavailable` and the whole transaction reverts (never a silent "false").
        // forge-lint: disable-start(return-bomb)
        (bool ok, bytes memory ret) =
            PQC_VERIFY.staticcall{gas: VERIFY_GAS_BASE + VERIFY_GAS_PER_BYTE * input.length}(input);
        // forge-lint: disable-end(return-bomb)
        if (!ok || ret.length != 32) revert IEbbSettlement.PqcUnavailable();
        uint256 result;
        assembly ("memory-safe") {
            result := mload(add(ret, 0x20))
        }
        if (result == 1) return;
        if (result == 0) revert IEbbSettlement.BadPqcSignature();
        revert IEbbSettlement.PqcUnavailable();
    }

    /// @notice Verifies `sig` by `account`'s current proven key over `message`.
    /// @return keyHash `keccak256(pubkey)` of the key that signed.
    function authorize(address account, bytes calldata sig, bytes memory message)
        internal
        view
        returns (bytes32 keyHash)
    {
        bytes memory pubkey = provenKey(account);
        verify(pubkey, sig, message);
        keyHash = keccak256(pubkey);
    }
}

// src/EbbSettlement.sol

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
