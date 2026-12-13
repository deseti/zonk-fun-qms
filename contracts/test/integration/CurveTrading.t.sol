// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {ZonkCurve} from "../../src/curve/ZonkCurve.sol";
import {ZonkFactory} from "../../src/factory/ZonkFactory.sol";
import {ZonkToken} from "../../src/token/ZonkToken.sol";
import {ZonkErrors} from "../../src/libraries/ZonkErrors.sol";
import {TestBase} from "../utils/TestBase.sol";

contract CurveTradingParticipant {
    receive() external payable {}

    function buy(ZonkCurve curve, uint256 minTokenOut) external payable returns (uint256) {
        return curve.buy{value: msg.value}(minTokenOut);
    }

    function approveTokens(ZonkToken token, address spender, uint256 amount) external {
        token.approve(spender, amount);
    }

    function sell(ZonkCurve curve, uint256 tokenIn, uint256 minQmsOut) external returns (uint256) {
        return curve.sell(tokenIn, minQmsOut);
    }

    function donateTokens(ZonkToken token, address recipient, uint256 amount) external {
        assert(token.transfer(recipient, amount));
    }
}

contract RejectingCurveTrader {
    receive() external payable {
        revert();
    }

    function buy(ZonkCurve curve) external payable returns (uint256) {
        return curve.buy{value: msg.value}(0);
    }

    function approveTokens(ZonkToken token, address spender, uint256 amount) external {
        token.approve(spender, amount);
    }

    function sell(ZonkCurve curve, uint256 tokenIn) external returns (uint256) {
        return curve.sell(tokenIn, 0);
    }
}

contract ReentrantFeeRecipient {
    ZonkCurve private immutable CURVE;
    bool public attemptedReentry;
    bool public reentrySucceeded;

    constructor(ZonkCurve curve_) {
        CURVE = curve_;
    }

    receive() external payable {
        attemptedReentry = true;
        (reentrySucceeded,) = address(CURVE).call(abi.encodeCall(CURVE.withdrawFees, ()));
    }
}

contract IntegrationForceQms {
    constructor(address payable target) payable {
        selfdestruct(target);
    }
}

contract CurveTradingIntegrationTest is TestBase {
    address private constant INITIAL_TREASURY = address(0xBEEF);
    address private constant UPDATED_TREASURY = address(0xCAFE);

    ZonkFactory private factory;
    ZonkCurve private curve;
    ZonkToken private token;

    function setUp() public {
        factory = new ZonkFactory(address(this), INITIAL_TREASURY);
        (address tokenAddress, address curveAddress) = factory.createToken("Trading Test", "TRADE");
        token = ZonkToken(tokenAddress);
        curve = ZonkCurve(payable(curveAddress));
    }

    function testFactoryCreatedCurveSupportsRepeatedTradesAndCurrentTreasuryWithdrawal() public {
        CurveTradingParticipant secondUser = new CurveTradingParticipant();
        VM.deal(address(this), 20 ether);
        VM.deal(address(secondUser), 20 ether);

        uint256 firstBuy = curve.buy{value: 10 ether}(0);
        uint256 firstSellAmount = firstBuy / 4;
        token.approve(address(curve), firstSellAmount);
        curve.sell(firstSellAmount, 0);

        uint256 secondBuy = secondUser.buy{value: 10 ether}(curve, 0);
        uint256 secondSellAmount = secondBuy / 4;
        secondUser.approveTokens(token, address(curve), secondSellAmount);
        secondUser.sell(curve, secondSellAmount, 0);

        uint256 feesBefore = curve.accruedFees();
        uint256 principalBefore = curve.curveQmsReserve();
        uint256 tokenReserveBefore = curve.currentTokenReserve();
        assert(feesBefore > 0);

        factory.setTreasury(UPDATED_TREASURY);
        VM.deal(UPDATED_TREASURY, 0);
        VM.prank(address(0xD00D));
        assertEq(curve.withdrawFees(), feesBefore);

        assertEq(UPDATED_TREASURY.balance, feesBefore);
        assertEq(curve.accruedFees(), 0);
        assertEq(curve.curveQmsReserve(), principalBefore);
        assertEq(curve.currentTokenReserve(), tokenReserveBefore);

        uint256 thirdBuy = secondUser.buy{value: 1 ether}(curve, 0);
        secondUser.approveTokens(token, address(curve), thirdBuy);
        secondUser.sell(curve, thirdBuy, 0);
        assert(curve.accruedFees() > 0);
        _assertSolvent();
    }

    function testSellerPayoutFailureRollsBackTradeAndTokenTransfer() public {
        RejectingCurveTrader seller = new RejectingCurveTrader();
        VM.deal(address(seller), 10 ether);
        uint256 bought = seller.buy{value: 10 ether}(curve);
        uint256 tokenIn = bought / 2;
        seller.approveTokens(token, address(curve), tokenIn);
        (uint256 qmsOut,) = curve.quoteSell(tokenIn);

        uint256 oldPrincipal = curve.curveQmsReserve();
        uint256 oldFees = curve.accruedFees();
        uint256 oldTokenReserve = curve.currentTokenReserve();
        uint256 oldSellerTokens = token.balanceOf(address(seller));

        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.NativeTransferFailed.selector, address(seller), qmsOut));
        seller.sell(curve, tokenIn);

        assertEq(curve.curveQmsReserve(), oldPrincipal);
        assertEq(curve.accruedFees(), oldFees);
        assertEq(curve.currentTokenReserve(), oldTokenReserve);
        assertEq(token.balanceOf(address(seller)), oldSellerTokens);
        assertEq(token.allowance(address(seller), address(curve)), tokenIn);
        _assertSolvent();
    }

    function testFeeTransferFailureRollsBackAndReentrantTreasuryIsBlocked() public {
        RejectingCurveTrader rejectingTreasury = new RejectingCurveTrader();
        factory.setTreasury(address(rejectingTreasury));

        VM.deal(address(this), 10 ether);
        curve.buy{value: 10 ether}(0);
        uint256 feesBefore = curve.accruedFees();
        uint256 principalBefore = curve.curveQmsReserve();

        VM.expectRevert(
            abi.encodeWithSelector(ZonkErrors.NativeTransferFailed.selector, address(rejectingTreasury), feesBefore)
        );
        curve.withdrawFees();
        assertEq(curve.accruedFees(), feesBefore);
        assertEq(curve.curveQmsReserve(), principalBefore);

        ReentrantFeeRecipient reentrantTreasury = new ReentrantFeeRecipient(curve);
        factory.setTreasury(address(reentrantTreasury));
        curve.withdrawFees();

        assert(reentrantTreasury.attemptedReentry());
        assert(!reentrantTreasury.reentrySucceeded());
        assertEq(curve.accruedFees(), 0);
        assertEq(curve.curveQmsReserve(), principalBefore);
        _assertSolvent();
    }

    function testForcedQmsAndTokenDonationDoNotAffectTrackedPricing() public {
        (uint256 quoteBefore, uint256 feeBefore) = curve.quoteBuy(1 ether);
        VM.deal(address(this), 2 ether);
        new IntegrationForceQms{value: 2 ether}(payable(address(curve)));

        (uint256 quoteAfterForce, uint256 feeAfterForce) = curve.quoteBuy(1 ether);
        assertEq(quoteAfterForce, quoteBefore);
        assertEq(feeAfterForce, feeBefore);
        assertEq(curve.curveQmsReserve(), 0);
        assertEq(curve.accruedFees(), 0);

        VM.deal(address(this), 10 ether);
        uint256 bought = curve.buy{value: 10 ether}(0);
        uint256 trackedTokenReserve = curve.currentTokenReserve();
        (uint256 sellQuoteBefore, uint256 sellFeeBefore) = curve.quoteSell(bought / 2);
        assert(token.transfer(address(curve), bought));

        (uint256 sellQuoteAfter, uint256 sellFeeAfter) = curve.quoteSell(bought / 2);
        assertEq(curve.currentTokenReserve(), trackedTokenReserve);
        assertEq(token.balanceOf(address(curve)), trackedTokenReserve + bought);
        assertEq(sellQuoteAfter, sellQuoteBefore);
        assertEq(sellFeeAfter, sellFeeBefore);
        _assertSolvent();
    }

    function testUnapprovedSellTransferRevertsWithoutChangingReserves() public {
        VM.deal(address(this), 10 ether);
        uint256 bought = curve.buy{value: 10 ether}(0);
        uint256 tokenIn = bought / 2;
        uint256 oldPrincipal = curve.curveQmsReserve();
        uint256 oldFees = curve.accruedFees();
        uint256 oldTokenReserve = curve.currentTokenReserve();

        VM.expectRevert();
        curve.sell(tokenIn, 0);

        assertEq(curve.curveQmsReserve(), oldPrincipal);
        assertEq(curve.accruedFees(), oldFees);
        assertEq(curve.currentTokenReserve(), oldTokenReserve);
        _assertSolvent();
    }

    function _assertSolvent() private view {
        assert(address(curve).balance >= curve.curveQmsReserve() + curve.accruedFees());
        assert(token.balanceOf(address(curve)) >= curve.currentTokenReserve());
    }
}
