// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title EbbTestToken
/// @notice DEMO / TESTNET ONLY. A from-scratch ERC-20 with an open faucet `mint` capped per call.
///         Used for qUSD (6 decimals) and qETH (18 decimals). It has no value and no owner.
contract EbbTestToken {
    /// @notice ERC-20 Transfer event (also emitted for mints, from `address(0)`).
    event Transfer(address indexed from, address indexed to, uint256 value);
    /// @notice ERC-20 Approval event.
    event Approval(address indexed owner, address indexed spender, uint256 value);

    /// @notice The balance is too small.
    error InsufficientTokenBalance();
    /// @notice The allowance is too small.
    error InsufficientAllowance();
    /// @notice Transfer or mint to the zero address.
    error InvalidReceiver();
    /// @notice A single `mint` exceeded `mintCap`.
    error MintCapExceeded();

    /// @notice Token name.
    string public name;
    /// @notice Token symbol.
    string public symbol;
    /// @notice Token decimals.
    uint8 public immutable decimals;
    /// @notice Maximum amount a single `mint` call may create.
    uint256 public immutable mintCap;

    /// @notice Total supply.
    uint256 public totalSupply;
    /// @notice Balances.
    mapping(address account => uint256) public balanceOf;
    /// @notice Allowances.
    mapping(address owner => mapping(address spender => uint256)) public allowance;

    /// @param name_ Token name.
    /// @param symbol_ Token symbol.
    /// @param decimals_ Token decimals.
    /// @param mintCap_ Per-call faucet cap, in base units.
    constructor(string memory name_, string memory symbol_, uint8 decimals_, uint256 mintCap_) {
        name = name_;
        symbol = symbol_;
        decimals = decimals_;
        mintCap = mintCap_;
    }

    /// @notice Faucet: anyone may mint up to `mintCap` per call. Testnet only.
    /// @param to Receiver.
    /// @param amount Amount, at most `mintCap`.
    function mint(address to, uint256 amount) external {
        if (amount > mintCap) revert MintCapExceeded();
        if (to == address(0)) revert InvalidReceiver();
        totalSupply += amount;
        unchecked {
            // Cannot overflow: balanceOf[to] <= totalSupply, which was checked above.
            balanceOf[to] += amount;
        }
        emit Transfer(address(0), to, amount);
    }

    /// @notice ERC-20 approve.
    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    /// @notice ERC-20 transfer.
    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    /// @notice ERC-20 transferFrom. An allowance of `type(uint256).max` is treated as infinite.
    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        if (allowed != type(uint256).max) {
            if (allowed < amount) revert InsufficientAllowance();
            unchecked {
                allowance[from][msg.sender] = allowed - amount;
            }
        }
        _transfer(from, to, amount);
        return true;
    }

    function _transfer(address from, address to, uint256 amount) private {
        if (to == address(0)) revert InvalidReceiver();
        uint256 bal = balanceOf[from];
        if (bal < amount) revert InsufficientTokenBalance();
        unchecked {
            balanceOf[from] = bal - amount;
            // Cannot overflow: the sum of all balances is totalSupply.
            balanceOf[to] += amount;
        }
        emit Transfer(from, to, amount);
    }
}
