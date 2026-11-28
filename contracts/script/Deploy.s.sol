// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {EbbSettlement} from "../src/EbbSettlement.sol";
import {EbbTestToken} from "../src/demo/EbbTestToken.sol";
import {MiniAMM} from "../src/demo/MiniAMM.sol";

/// @notice Deploys EbbSettlement, the demo tokens (qUSD 6 dec, qETH 18 dec) and the MiniAMM, seeds the AMM from
///         the deployer, and writes the addresses to `../deployments/<chainid>.json`. TESTNET ONLY.
/// @dev The signer comes from forge's own flags, never from this script:
///        cd contracts
///        forge script script/Deploy.s.sol --rpc-url qore_testnet --broadcast --account <keystore> --sender <addr>
///      Env (all optional): COSMOS_CHAIN_ID (default "qorechain-diana"), QUSD_MINT_CAP, QETH_MINT_CAP,
///      AMM_SEED_QUSD, AMM_SEED_QETH. On QoreChain every tx needs an open EVM window: this script sends
///      4 contract creations plus ceil(seed/cap) mints per token, 2 approvals and 1 addLiquidity
///      (11 txs with the defaults), so open a window with enough maxTxs and NO allowedTargets
///      (scoped windows refuse contract creation).
contract Deploy is Script {
    struct Deployed {
        address settlement;
        address qUsd;
        address qEth;
        address amm;
    }

    function run() external returns (Deployed memory d) {
        string memory cosmosChainId = vm.envOr("COSMOS_CHAIN_ID", string("qorechain-diana"));
        uint256 qUsdCap = vm.envOr("QUSD_MINT_CAP", uint256(1_000_000e6));
        uint256 qEthCap = vm.envOr("QETH_MINT_CAP", uint256(1_000e18));
        uint256 seedUsd = vm.envOr("AMM_SEED_QUSD", uint256(3_000_000e6));
        uint256 seedEth = vm.envOr("AMM_SEED_QETH", uint256(1_000e18)); // 3000 qUSD per qETH

        // Fail BEFORE broadcasting if the output file cannot be written (forge only grants write access to an
        // existing directory: run `mkdir deployments` at the repo root first).
        string memory path = string.concat("../deployments/", vm.toString(block.chainid), ".json");
        try vm.writeFile(path, "{}") {}
        catch {
            revert(
                "Deploy: cannot write ../deployments/<chainid>.json; run `mkdir deployments` at the repo root"
            );
        }

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();

        EbbSettlement settlement = new EbbSettlement(cosmosChainId);
        EbbTestToken qUsd = new EbbTestToken("Ebb Test USD", "qUSD", 6, qUsdCap);
        EbbTestToken qEth = new EbbTestToken("Ebb Test Ether", "qETH", 18, qEthCap);
        MiniAMM amm = new MiniAMM(address(qUsd), address(qEth));

        _mintChunked(qUsd, deployer, seedUsd, qUsdCap);
        _mintChunked(qEth, deployer, seedEth, qEthCap);
        qUsd.approve(address(amm), seedUsd);
        qEth.approve(address(amm), seedEth);
        amm.addLiquidity(seedUsd, seedEth);
        vm.stopBroadcast();

        d = Deployed(address(settlement), address(qUsd), address(qEth), address(amm));
        _write(d, cosmosChainId, deployer, path);
    }

    function _mintChunked(EbbTestToken token, address to, uint256 amount, uint256 cap) internal {
        while (amount != 0) {
            uint256 chunk = amount < cap ? amount : cap;
            token.mint(to, chunk);
            amount -= chunk;
        }
    }

    function _write(Deployed memory d, string memory cosmosChainId, address deployer, string memory path)
        internal
    {
        string memory key = "deployment";
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeString(key, "cosmosChainId", cosmosChainId);
        vm.serializeAddress(key, "deployer", deployer);
        vm.serializeUint(key, "block", block.number);
        vm.serializeAddress(key, "settlement", d.settlement);
        vm.serializeAddress(key, "qUSD", d.qUsd);
        vm.serializeAddress(key, "qETH", d.qEth);
        string memory json = vm.serializeAddress(key, "amm", d.amm);

        vm.writeJson(json, path);
        console2.log("settlement", d.settlement);
        console2.log("qUSD      ", d.qUsd);
        console2.log("qETH      ", d.qEth);
        console2.log("MiniAMM   ", d.amm);
        console2.log("wrote", path);
    }
}
