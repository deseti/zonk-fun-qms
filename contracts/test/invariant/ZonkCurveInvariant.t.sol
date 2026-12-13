// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ZonkCurve} from "../../src/curve/ZonkCurve.sol";
import {ZonkFactory} from "../../src/factory/ZonkFactory.sol";
import {ZonkToken} from "../../src/token/ZonkToken.sol";
import {ZonkConstants} from "../../src/libraries/ZonkConstants.sol";
import {TestBase, Vm} from "../utils/TestBase.sol";

contract InvariantForceQms {
    constructor(address payable target) payable {
        selfdestruct(target);
    }
}

contract ZonkCurveHandler {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    ZonkCurve private immutable CURVE;
    ZonkToken private immutable TOKEN;

    constructor(ZonkCurve curve_, ZonkToken token_) {
        CURVE = curve_;
        TOKEN = token_;
    }

    receive() external payable {}

    function buy(uint96 rawQmsIn) external {
        uint256 qmsIn = uint256(rawQmsIn) % (10 ether) + 1;
        VM.deal(address(this), qmsIn);
        try CURVE.buy{value: qmsIn}(0) {} catch {}
    }

    function sell(uint96 rawTokenIn) external {
        uint256 tokenBalance = TOKEN.balanceOf(address(this));
        if (tokenBalance == 0) {
            return;
        }

        uint256 tokenIn = uint256(rawTokenIn) % tokenBalance + 1;
        TOKEN.approve(address(CURVE), tokenIn);
        try CURVE.sell(tokenIn, 0) {} catch {}
    }

    function withdrawFees() external {
        try CURVE.withdrawFees() {} catch {}
    }

    function donateTokens(uint96 rawTokenAmount) external {
        uint256 tokenBalance = TOKEN.balanceOf(address(this));
        if (tokenBalance == 0) {
            return;
        }

        uint256 amount = uint256(rawTokenAmount) % tokenBalance + 1;
        assert(TOKEN.transfer(address(CURVE), amount));
    }

    function forceQms(uint64 rawQmsAmount) external {
        uint256 amount = uint256(rawQmsAmount) % 1 ether + 1;
        VM.deal(address(this), amount);
        new InvariantForceQms{value: amount}(payable(address(CURVE)));
    }
}

contract ZonkCurveInvariantTest is TestBase {
    ZonkCurve private curve;
    ZonkToken private token;
    ZonkCurveHandler private handler;
    address[] private targets;

    function setUp() public {
        ZonkFactory factory = new ZonkFactory(address(this), address(0xBEEF));
        (address tokenAddress, address curveAddress) = factory.createToken("Invariant Test", "INV");
        token = ZonkToken(tokenAddress);
        curve = ZonkCurve(payable(curveAddress));
        handler = new ZonkCurveHandler(curve, token);
        targets.push(address(handler));
    }

    function targetContracts() external view returns (address[] memory) {
        return targets;
    }

    function invariantQmsBalanceCoversPrincipalAndFees() public view {
        assert(address(curve).balance >= curve.curveQmsReserve() + curve.accruedFees());
    }

    function invariantTokenBalanceCoversTrackedTokenReserve() public view {
        assert(token.balanceOf(address(curve)) >= curve.currentTokenReserve());
    }

    function invariantSupplyAndInitialVirtualReservesRemainFixed() public view {
        assertEq(token.totalSupply(), ZonkConstants.TOKEN_SUPPLY);
        assertEq(curve.virtualTokenReserve(), ZonkConstants.VIRTUAL_TOKEN_RESERVE);
        assertEq(curve.virtualQmsReserve(), ZonkConstants.VIRTUAL_QMS_RESERVE);
    }

    function invariantQuotesFollowCurrentTrackedReserves() public view {
        uint256 qmsIn = 1 ether;
        uint256 fee = Math.mulDiv(qmsIn, ZonkConstants.PROTOCOL_FEE_BPS, ZonkConstants.FEE_DENOMINATOR);
        uint256 netQmsIn = qmsIn - fee;
        uint256 expectedOut = Math.mulDiv(
            curve.currentTokenReserve(), netQmsIn, curve.virtualQmsReserve() + curve.curveQmsReserve() + netQmsIn
        );
        (uint256 quote, uint256 quoteFee) = curve.quoteBuy(qmsIn);

        assertEq(quote, expectedOut);
        assertEq(quoteFee, fee);
    }
}
