// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice TEST-ONLY minimal ERC-20 base with overridable transfer hooks.
contract BaseMockToken {
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    string public name = "Mock";
    string public symbol = "MOCK";
    uint8 public decimals = 18;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
        emit Transfer(address(0), to, amount);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function _move(address from, address to, uint256 amount) internal virtual {
        require(balanceOf[from] >= amount, "balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }

    function _spend(address from, uint256 amount) internal {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) {
            require(a >= amount, "allowance");
            allowance[from][msg.sender] = a - amount;
        }
    }
}

/// @notice Burns `feeBps` of every transfer (the receiver gets less than `amount`).
contract FeeOnTransferToken is BaseMockToken {
    uint256 public immutable feeBps;

    constructor(uint256 feeBps_) {
        feeBps = feeBps_;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        _spend(from, amount);
        _move(from, to, amount);
        return true;
    }

    function _move(address from, address to, uint256 amount) internal override {
        require(balanceOf[from] >= amount, "balance");
        uint256 fee = amount * feeBps / 10_000;
        balanceOf[from] -= amount;
        balanceOf[to] += amount - fee;
        totalSupply -= fee;
        emit Transfer(from, to, amount - fee);
    }
}

/// @notice Returns `false` instead of reverting (moves nothing) once `failing` is set.
contract FalseReturnToken is BaseMockToken {
    bool public failing;

    function setFailing(bool f) external {
        failing = f;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        if (failing) return false;
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        if (failing) return false;
        _spend(from, amount);
        _move(from, to, amount);
        return true;
    }
}

/// @notice USDT-style: transfer functions return nothing.
contract NoReturnToken is BaseMockToken {
    function transfer(address to, uint256 amount) external {
        _move(msg.sender, to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) external {
        _spend(from, amount);
        _move(from, to, amount);
    }
}

/// @notice Returns a non-canonical bool word (2) or a too-short (1 byte) return, for strictness tests.
contract WeirdReturnToken is BaseMockToken {
    uint256 public mode; // 1 = returns uint256(2), 2 = returns 1 byte

    function setMode(uint256 m) external {
        mode = m;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        _weird();
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        _spend(from, amount);
        _move(from, to, amount);
        _weird();
        return true;
    }

    function _weird() private view {
        uint256 m = mode;
        if (m == 1) {
            assembly {
                mstore(0, 2)
                return(0, 32)
            }
        }
        if (m == 2) {
            assembly {
                mstore(0, shl(248, 1))
                return(0, 1)
            }
        }
    }
}

/// @notice Lies about balances: `transferFrom` reports success but moves less than asked (`shortBy`).
contract ShortChangeToken is BaseMockToken {
    uint256 public shortBy;

    function setShortBy(uint256 s) external {
        shortBy = s;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        _spend(from, amount);
        _move(from, to, amount > shortBy ? amount - shortBy : 0);
        return true;
    }
}

/// @notice A hostile token whose `transferFrom` reports success but LOWERS the receiver's balance.
contract DrainingToken is BaseMockToken {
    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address, address to, uint256) external returns (bool) {
        balanceOf[to] -= 1;
        return true;
    }
}

/// @notice On transfer/transferFrom, calls back into `target` with `payload` once, records the revert data
///         (expected: the `Reentrancy()` selector) and then completes the transfer normally.
contract ReentrantToken is BaseMockToken {
    address public target;
    bytes public payload;
    bool public armed;
    bytes public lastRevertData;
    bool public reentered;

    function arm(address target_, bytes calldata payload_) external {
        target = target_;
        payload = payload_;
        armed = true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _hook();
        _move(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        _hook();
        _spend(from, amount);
        _move(from, to, amount);
        return true;
    }

    function _hook() private {
        if (!armed) return;
        armed = false;
        reentered = true;
        (bool ok, bytes memory ret) = target.call(payload);
        require(!ok, "reentry unexpectedly succeeded");
        lastRevertData = ret;
    }
}
