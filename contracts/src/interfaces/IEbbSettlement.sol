// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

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
