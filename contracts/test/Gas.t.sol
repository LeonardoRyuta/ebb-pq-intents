// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {console2} from "forge-std/Test.sol";
import {EbbBase} from "./utils/EbbBase.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";
import {RawPrecompile} from "./mocks/PqcMocks.sol";

/// @notice Execution-gas measurements. The pqcVerify stand-in here is near-free, so add the real verify cost on top
///         (91,425, measured on testnet in R8). The pqcKeyStatus stand-in already charges a realistic ~10k
///         (IR-1 TQ-a), so it is included. Also add the tx intrinsic/calldata cost (EIP-7623 floor ~185k for a
///         4.6 KB signature).
///         Run with: forge test --mc GasTest -vv
contract GasTest is EbbBase {
    function _allowFfi() internal pure override returns (bool) {
        return false;
    }

    function setUp() public override {
        super.setUp();
        // pqcVerify stand-in that always answers `true` at negligible cost.
        vm.etch(PQC_VERIFY, address(new RawPrecompile()).code);
        RawPrecompile(PQC_VERIFY).program(abi.encode(true), false);
    }

    function test_gas_fillColdVerify_cacheHit_withdraw() public {
        IEbbSettlement.Order memory o = _order();
        bytes memory sig = new bytes(4627);

        vm.prank(solver);
        uint256 g = gasleft();
        settlement.fill(o, sig, 5e18);
        uint256 cold = g - gasleft();

        vm.prank(solver2);
        g = gasleft();
        settlement.fill(o, "", 5e18);
        uint256 hit = g - gasleft();

        g = gasleft();
        settlement.withdraw(alice, address(qUsd), 1e6, alice, 0, T0, sig);
        uint256 wd = g - gasleft();

        console2.log("fill, first (verify + approve), exec gas excl. precompiles:", cold);
        console2.log("fill, cache hit (no verify), exec gas excl. precompiles:   ", hit);
        console2.log("withdraw, exec gas excl. precompiles:                       ", wd);
        assertLt(hit, cold);
    }
}
