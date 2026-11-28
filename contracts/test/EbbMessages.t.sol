// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {EbbSettlement} from "../src/EbbSettlement.sol";
import {IEbbSettlement} from "../src/interfaces/IEbbSettlement.sol";
import {EbbMessages} from "../src/lib/EbbMessages.sol";

/// @notice The signed bytes (SPEC §2), pinned against hand-written literals and against forge's own encoders.
contract EbbMessagesTest is Test {
    EbbSettlement internal s;
    address internal constant AT = address(0xEbb);
    address internal constant MAKER = address(0xaa);
    address internal constant TOKEN = address(0xbb);
    address internal constant TO = address(0xcc);

    function setUp() public {
        vm.chainId(9800);
        vm.etch(AT, address(new EbbSettlement("qorechain-diana")).code);
        s = EbbSettlement(AT);
    }

    // ---------------------------------------------------------------------------------------------
    // Literal vectors (independent of any encoder)
    // ---------------------------------------------------------------------------------------------

    function test_literal_withdraw() public view {
        assertEq(
            string(s.withdrawMessage(MAKER, TOKEN, 1_000_000, TO, 0, 1_800_000_000)),
            "qorechain-msg-v1|qorechain-diana|Ebb withdraw v1\nchain:9800\nsettlement:0x0000000000000000000000000000000000000ebb\nmaker:0x00000000000000000000000000000000000000aa\ntoken:0x00000000000000000000000000000000000000bb\namount:1000000\nto:0x00000000000000000000000000000000000000cc\nnonce:0\ndeadline:1800000000"
        );
    }

    function test_literal_epoch() public view {
        assertEq(
            string(s.epochMessage(MAKER, 4_294_967_295)),
            "qorechain-msg-v1|qorechain-diana|Ebb epoch v1\nchain:9800\nsettlement:0x0000000000000000000000000000000000000ebb\nmaker:0x00000000000000000000000000000000000000aa\nepoch:4294967295"
        );
    }

    function test_literal_cancel() public view {
        bytes32[] memory hs = new bytes32[](2);
        hs[0] = bytes32(uint256(1));
        hs[1] = bytes32(uint256(2));
        assertEq(
            string(s.cancelMessage(MAKER, hs)),
            "qorechain-msg-v1|qorechain-diana|Ebb cancel v1\nchain:9800\nsettlement:0x0000000000000000000000000000000000000ebb\nmaker:0x00000000000000000000000000000000000000aa\norders:0xe90b7bceb6e7df5418fb78d8ee546e97c83a08bbccc01a0644d599ccd2a7c2e0"
        );
    }

    function test_literal_cancel_empty() public view {
        assertEq(
            string(s.cancelMessage(MAKER, new bytes32[](0))),
            "qorechain-msg-v1|qorechain-diana|Ebb cancel v1\nchain:9800\nsettlement:0x0000000000000000000000000000000000000ebb\nmaker:0x00000000000000000000000000000000000000aa\norders:0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
        );
    }

    function test_literal_order() public view {
        IEbbSettlement.Order memory o;
        o.maker = MAKER;
        o.sellToken = TOKEN;
        o.buyToken = TO;
        o.sellAmount = 1;
        o.startBuyAmount = 1;
        o.endBuyAmount = 1;
        bytes32 h = s.hashOrder(o);
        assertEq(
            string(s.orderMessage(o)),
            string.concat(
                "qorechain-msg-v1|qorechain-diana|Ebb order v1\nchain:9800\nsettlement:0x0000000000000000000000000000000000000ebb\norder:",
                vm.toString(h)
            )
        );
    }

    function test_noTrailingNewline_andAsciiOnly() public view {
        bytes memory m = s.withdrawMessage(MAKER, TOKEN, type(uint256).max, TO, type(uint256).max, 0);
        assertTrue(m[m.length - 1] != 0x0a);
        for (uint256 i; i < m.length; ++i) {
            assertTrue(m[i] == 0x0a || (m[i] >= 0x20 && m[i] < 0x7f), "printable ASCII or LF");
        }
    }

    function test_maxValues_decimal() public view {
        string memory m = string(s.withdrawMessage(MAKER, TOKEN, type(uint256).max, TO, 0, 0));
        assertTrue(
            _contains(
                m, "\namount:115792089237316195423570985008687907853269984665640564039457584007913129639935\n"
            )
        );
        assertTrue(_contains(m, "\nnonce:0\ndeadline:0"));
    }

    function test_chainIdAndSettlementAreBound() public {
        bytes memory m1 = s.epochMessage(MAKER, 1);
        vm.chainId(1);
        bytes memory m2 = s.epochMessage(MAKER, 1);
        assertTrue(keccak256(m1) != keccak256(m2));
        vm.chainId(9800);
        EbbSettlement other = new EbbSettlement("qorechain-diana");
        assertTrue(keccak256(other.epochMessage(MAKER, 1)) != keccak256(m1));
        EbbSettlement otherCosmos = new EbbSettlement("qorechain-mainnet");
        vm.etch(AT, address(otherCosmos).code);
        assertTrue(keccak256(s.epochMessage(MAKER, 1)) != keccak256(m1), "cosmos chain id is bound");
    }

    function test_messageKindsAreDomainSeparated() public view {
        // Each message starts with a distinct title line right after the prefix.
        bytes32[] memory hs = new bytes32[](0);
        IEbbSettlement.Order memory o;
        assertTrue(_contains(string(s.orderMessage(o)), "|Ebb order v1\n"));
        assertTrue(_contains(string(s.cancelMessage(MAKER, hs)), "|Ebb cancel v1\n"));
        assertTrue(_contains(string(s.epochMessage(MAKER, 0)), "|Ebb epoch v1\n"));
        assertTrue(_contains(string(s.withdrawMessage(MAKER, TOKEN, 0, TO, 0, 0)), "|Ebb withdraw v1\n"));
    }

    // ---------------------------------------------------------------------------------------------
    // Encoders vs forge's encoders
    // ---------------------------------------------------------------------------------------------

    function testFuzz_decimal(uint256 v) public pure {
        assertEq(string(EbbMessages.toDecimalString(v)), vm.toString(v));
    }

    function test_decimal_edges() public pure {
        assertEq(string(EbbMessages.toDecimalString(0)), "0");
        assertEq(string(EbbMessages.toDecimalString(9)), "9");
        assertEq(string(EbbMessages.toDecimalString(10)), "10");
        assertEq(string(EbbMessages.toDecimalString(1e18)), "1000000000000000000");
    }

    function testFuzz_hexAddress(address a) public pure {
        assertEq(string(EbbMessages.toHexString(a)), vm.toLowercase(vm.toString(a)));
        assertEq(EbbMessages.toHexString(a).length, 42);
    }

    function testFuzz_hexBytes32(bytes32 h) public pure {
        assertEq(string(EbbMessages.toHexString(h)), vm.toString(h));
        assertEq(EbbMessages.toHexString(h).length, 66);
    }

    function testFuzz_withdrawMessage_matchesConcat(
        address maker,
        address token,
        uint256 amount,
        address to,
        uint256 nonce,
        uint256 deadline
    ) public view {
        string memory expected = string.concat(
            "qorechain-msg-v1|qorechain-diana|Ebb withdraw v1\nchain:9800\nsettlement:0x0000000000000000000000000000000000000ebb\nmaker:",
            vm.toLowercase(vm.toString(maker)),
            "\ntoken:",
            vm.toLowercase(vm.toString(token)),
            "\namount:",
            vm.toString(amount),
            string.concat(
                "\nto:",
                vm.toLowercase(vm.toString(to)),
                "\nnonce:",
                vm.toString(nonce),
                "\ndeadline:",
                vm.toString(deadline)
            )
        );
        assertEq(string(s.withdrawMessage(maker, token, amount, to, nonce, deadline)), expected);
    }

    function testFuzz_cancelDigest(bytes32 a, bytes32 b, bytes32 c) public view {
        bytes32[] memory hs = new bytes32[](3);
        hs[0] = a;
        hs[1] = b;
        hs[2] = c;
        string memory m = string(s.cancelMessage(MAKER, hs));
        assertTrue(
            _contains(m, string.concat("\norders:", vm.toString(keccak256(abi.encodePacked(a, b, c)))))
        );
    }

    function testFuzz_epochMessages_injective(address m1, uint32 e1, address m2, uint32 e2) public view {
        vm.assume(m1 != m2 || e1 != e2);
        assertTrue(keccak256(s.epochMessage(m1, e1)) != keccak256(s.epochMessage(m2, e2)));
    }

    function _contains(string memory hay, string memory needle) internal pure returns (bool) {
        bytes memory h = bytes(hay);
        bytes memory n = bytes(needle);
        if (n.length > h.length) return false;
        for (uint256 i; i + n.length <= h.length; ++i) {
            bool ok = true;
            for (uint256 j; j < n.length; ++j) {
                if (h[i + j] != n[j]) {
                    ok = false;
                    break;
                }
            }
            if (ok) return true;
        }
        return false;
    }
}
