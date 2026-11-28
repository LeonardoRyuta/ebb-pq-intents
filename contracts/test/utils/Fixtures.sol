// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IEbbSettlement} from "../../src/interfaces/IEbbSettlement.sol";

/// @notice The fixed world that `test/fixtures/mldsa87.json` was generated in (by script/GenFixtures.s.sol).
///         Tests recreate it (same chain id, same addresses) so the committed real signatures stay valid.
library Fixtures {
    string internal constant PATH = "test/fixtures/mldsa87.json";
    string internal constant COSMOS_CHAIN_ID = "qorechain-diana";
    uint256 internal constant CHAIN_ID = 31337;
    uint256 internal constant KEY_COUNT = 3;

    function settlement() internal pure returns (address) {
        return address(uint160(uint256(keccak256("ebb.fixture.settlement"))));
    }

    function maker() internal pure returns (address) {
        return address(uint160(uint256(keccak256("ebb.fixture.maker"))));
    }

    function qUsd() internal pure returns (address) {
        return address(uint160(uint256(keccak256("ebb.fixture.qusd"))));
    }

    function qEth() internal pure returns (address) {
        return address(uint160(uint256(keccak256("ebb.fixture.qeth"))));
    }

    /// @notice Sells 1 qETH for 3100 -> 2900 qUSD over 10 minutes, partially fillable.
    function order() internal pure returns (IEbbSettlement.Order memory o) {
        o.maker = maker();
        o.sellToken = qEth();
        o.buyToken = qUsd();
        o.recipient = address(0);
        o.sellAmount = 1e18;
        o.startBuyAmount = 3100e6;
        o.endBuyAmount = 2900e6;
        o.startTime = 1_800_000_000;
        o.endTime = 1_800_000_600;
        o.deadline = 1_800_001_200;
        o.exclusiveFiller = address(0);
        o.exclusivityEnd = 0;
        o.epoch = 0;
        o.partiallyFillable = true;
        o.salt = uint256(keccak256("ebb.fixture.salt"));
    }

    uint256 internal constant WITHDRAW_AMOUNT = 1000e6;
    uint256 internal constant WITHDRAW_DEADLINE = 1_800_001_000;
    uint32 internal constant NEW_EPOCH = 1;
}
