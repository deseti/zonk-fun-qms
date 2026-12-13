// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {ZonkCurve} from "../../src/curve/ZonkCurve.sol";
import {ZonkToken} from "../../src/token/ZonkToken.sol";
import {IZonkCurve} from "../../src/interfaces/IZonkCurve.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ZonkConstants} from "../../src/libraries/ZonkConstants.sol";
import {ZonkErrors} from "../../src/libraries/ZonkErrors.sol";
import {TestBase} from "../utils/TestBase.sol";

contract UnitRejectingQmsReceiver {
    receive() external payable {
        revert();
    }
}

contract UnitForceQms {
    constructor(address payable target) payable {
        selfdestruct(target);
    }
}

contract ZonkCurveTest is TestBase {
    ZonkCurve private curve;
    ZonkToken private token;
    address public treasury = address(0xBEEF);

    function setUp() public {
        curve = new ZonkCurve(ZonkConstants.VIRTUAL_TOKEN_RESERVE, ZonkConstants.VIRTUAL_QMS_RESERVE);
        token = new ZonkToken("Zonk Test", "ZONKT", address(curve));

        VM.expectEmit(true, false, false, true, address(curve));
        emit IZonkCurve.CurveInitialized(
            address(token),
            ZonkConstants.VIRTUAL_TOKEN_RESERVE,
            ZonkConstants.VIRTUAL_QMS_RESERVE,
            ZonkConstants.TOKEN_SUPPLY
        );
        curve.initialize(address(token));
    }

    function testAssociationsAndReserves() public view {
        assertEq(curve.factory(), address(this));
        assertEq(curve.token(), address(token));
        assertEq(curve.virtualTokenReserve(), ZonkConstants.VIRTUAL_TOKEN_RESERVE);
        assertEq(curve.virtualQmsReserve(), ZonkConstants.VIRTUAL_QMS_RESERVE);
        assertEq(curve.currentTokenReserve(), ZonkConstants.VIRTUAL_TOKEN_RESERVE);
        assertEq(curve.curveQmsReserve(), 0);
        assertEq(curve.accruedFees(), 0);
        assertEq(curve.initialTokenInventory(), ZonkConstants.TOKEN_SUPPLY);
        assert(curve.initialized());
    }

    function testInitialInventoryIsEntireFixedSupply() public view {
        assertEq(token.totalSupply(), ZonkConstants.TOKEN_SUPPLY);
        assertEq(token.balanceOf(address(curve)), ZonkConstants.TOKEN_SUPPLY);
        assertEq(address(curve).balance, 0);
    }

    function testOnlyFactoryCanInitialize() public {
        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.UnauthorizedCurveInitialization.selector, address(0xBEEF)));
        VM.prank(address(0xBEEF));
        curve.initialize(address(token));
    }

    function testCannotInitializeMoreThanOnce() public {
        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.InvalidCurveInitialization.selector));
        curve.initialize(address(token));
    }

    function testRejectsTokenAddressWithoutCode() public {
        ZonkCurve uninitializedCurve =
            new ZonkCurve(ZonkConstants.VIRTUAL_TOKEN_RESERVE, ZonkConstants.VIRTUAL_QMS_RESERVE);

        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.InvalidCurveInitialization.selector));
        uninitializedCurve.initialize(address(0xBEEF));
    }

    function testRejectsIncorrectInitialInventory() public {
        ZonkCurve uninitializedCurve =
            new ZonkCurve(ZonkConstants.VIRTUAL_TOKEN_RESERVE, ZonkConstants.VIRTUAL_QMS_RESERVE);
        ZonkCurve otherCurve = new ZonkCurve(ZonkConstants.VIRTUAL_TOKEN_RESERVE, ZonkConstants.VIRTUAL_QMS_RESERVE);
        ZonkToken misplacedToken = new ZonkToken("Misplaced", "MISS", address(otherCurve));

        VM.expectRevert(
            abi.encodeWithSelector(ZonkErrors.IncorrectInitialInventory.selector, ZonkConstants.TOKEN_SUPPLY, 0)
        );
        uninitializedCurve.initialize(address(misplacedToken));
    }

    function testInitializationRollbackPreservesStateAndAllowsRetry() public {
        ZonkCurve uninitializedCurve =
            new ZonkCurve(ZonkConstants.VIRTUAL_TOKEN_RESERVE, ZonkConstants.VIRTUAL_QMS_RESERVE);
        ZonkCurve otherCurve = new ZonkCurve(ZonkConstants.VIRTUAL_TOKEN_RESERVE, ZonkConstants.VIRTUAL_QMS_RESERVE);
        ZonkToken misplacedToken = new ZonkToken("Misplaced", "MISS", address(otherCurve));

        VM.expectRevert(
            abi.encodeWithSelector(ZonkErrors.IncorrectInitialInventory.selector, ZonkConstants.TOKEN_SUPPLY, 0)
        );
        uninitializedCurve.initialize(address(misplacedToken));

        assert(!uninitializedCurve.initialized());
        assertEq(uninitializedCurve.token(), address(0));

        ZonkToken validToken = new ZonkToken("Valid Token", "VALID", address(uninitializedCurve));
        uninitializedCurve.initialize(address(validToken));

        assert(uninitializedCurve.initialized());
        assertEq(uninitializedCurve.token(), address(validToken));
        assertEq(validToken.balanceOf(address(uninitializedCurve)), ZonkConstants.TOKEN_SUPPLY);
    }

    function testHasNoInventoryWithdrawalFunction() public {
        (bool success,) =
            address(curve).call(abi.encodeWithSignature("withdrawTokens(address,uint256)", address(token), 1));

        assert(!success);
        assertEq(token.balanceOf(address(curve)), ZonkConstants.TOKEN_SUPPLY);
    }

    function testRejectsInvalidVirtualReserveConfiguration() public {
        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.InvalidCreationParameters.selector));
        new ZonkCurve(ZonkConstants.VIRTUAL_TOKEN_RESERVE - 1, ZonkConstants.VIRTUAL_QMS_RESERVE);
    }

    function testBuyMatchesQuoteAndUpdatesAccounting() public {
        uint256 grossQmsIn = 10 ether;
        (uint256 expectedTokenOut, uint256 expectedFee) = curve.quoteBuy(grossQmsIn);
        uint256 expectedNetQmsIn = grossQmsIn - expectedFee;

        VM.deal(address(this), grossQmsIn);
        VM.expectEmit(true, false, false, true, address(curve));
        emit IZonkCurve.TokensBought(address(this), grossQmsIn, expectedNetQmsIn, expectedFee, expectedTokenOut);
        uint256 tokenOut = curve.buy{value: grossQmsIn}(expectedTokenOut);

        assertEq(tokenOut, expectedTokenOut);
        assertEq(token.balanceOf(address(this)), tokenOut);
        assertEq(token.balanceOf(address(curve)), ZonkConstants.TOKEN_SUPPLY - tokenOut);
        assertEq(curve.currentTokenReserve(), ZonkConstants.TOKEN_SUPPLY - tokenOut);
        assertEq(curve.curveQmsReserve(), expectedNetQmsIn);
        assertEq(curve.accruedFees(), expectedFee);
        _assertQmsSolvent();
    }

    function testFuzzTinyBuysHaveZeroFloorFee(uint16 rawQmsIn) public {
        uint256 grossQmsIn = uint256(rawQmsIn) % 99 + 1;
        (uint256 quotedOut, uint256 fee) = curve.quoteBuy(grossQmsIn);

        assert(quotedOut > 0);
        assertEq(fee, 0);
        VM.deal(address(this), grossQmsIn);
        assertEq(curve.buy{value: grossQmsIn}(quotedOut), quotedOut);
        assertEq(curve.accruedFees(), 0);
        _assertQmsSolvent();
    }

    function testFuzzLargeBuyQuoteIsBounded(uint256 qmsIn) public view {
        if (qmsIn == 0) {
            qmsIn = 1;
        }

        (uint256 tokenOut, uint256 fee) = curve.quoteBuy(qmsIn);

        assert(tokenOut > 0);
        assert(tokenOut < curve.currentTokenReserve());
        assert(fee <= qmsIn);
        assertEq(fee, Math.mulDiv(qmsIn, ZonkConstants.PROTOCOL_FEE_BPS, ZonkConstants.FEE_DENOMINATOR));
    }

    function testBuyRejectsZeroInput() public {
        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.ZeroTradeAmount.selector));
        curve.buy(0);
    }

    function testBuyRejectsSlippage() public {
        uint256 grossQmsIn = 1 ether;
        (uint256 tokenOut,) = curve.quoteBuy(grossQmsIn);
        VM.deal(address(this), grossQmsIn);

        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.BuySlippageExceeded.selector, tokenOut, tokenOut + 1));
        curve.buy{value: grossQmsIn}(tokenOut + 1);
    }

    function testBuyRejectsInsufficientTokenInventory() public {
        VM.prank(address(curve));
        assert(token.transfer(address(this), 1 ether));

        uint256 inventory = token.balanceOf(address(curve));
        VM.expectRevert(
            abi.encodeWithSelector(
                ZonkErrors.InsufficientTokenInventory.selector, inventory, ZonkConstants.TOKEN_SUPPLY
            )
        );
        curve.quoteBuy(1 ether);
    }

    function testTinyBuyCanHaveZeroFee() public {
        (uint256 tokenOut, uint256 fee) = curve.quoteBuy(1);
        assert(tokenOut > 0);
        assertEq(fee, 0);

        VM.deal(address(this), 1);
        assertEq(curve.buy{value: 1}(tokenOut), tokenOut);
        assertEq(curve.accruedFees(), 0);
    }

    function testSellMatchesQuoteAndUpdatesAccounting() public {
        uint256 grossQmsIn = 10 ether;
        uint256 boughtTokens = _buy(grossQmsIn);
        uint256 tokenIn = boughtTokens / 2;
        token.approve(address(curve), tokenIn);
        (uint256 expectedQmsOut, uint256 expectedFee) = curve.quoteSell(tokenIn);
        uint256 expectedGrossQmsOut = expectedQmsOut + expectedFee;
        uint256 expectedNetQmsIn =
            grossQmsIn - grossQmsIn * ZonkConstants.PROTOCOL_FEE_BPS / ZonkConstants.FEE_DENOMINATOR;

        VM.expectEmit(true, false, false, true, address(curve));
        emit IZonkCurve.TokensSold(address(this), tokenIn, expectedGrossQmsOut, expectedFee, expectedQmsOut);
        uint256 qmsOut = curve.sell(tokenIn, expectedQmsOut);

        assertEq(qmsOut, expectedQmsOut);
        assertEq(token.balanceOf(address(this)), boughtTokens - tokenIn);
        assertEq(token.balanceOf(address(curve)), curve.currentTokenReserve());
        assertEq(curve.currentTokenReserve(), ZonkConstants.TOKEN_SUPPLY - boughtTokens + tokenIn);
        assertEq(curve.curveQmsReserve(), expectedNetQmsIn - expectedGrossQmsOut);
        assertEq(
            curve.accruedFees(),
            grossQmsIn * ZonkConstants.PROTOCOL_FEE_BPS / ZonkConstants.FEE_DENOMINATOR + expectedFee
        );
        _assertQmsSolvent();
    }

    function testFuzzTinySellsRejectZeroGrossOutput(uint32 rawTokenIn) public {
        uint256 tokenIn = uint256(rawTokenIn) % 1_000_000 + 1;

        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.ZeroTradeOutput.selector));
        curve.quoteSell(tokenIn);
    }

    function testSellRejectsZeroInputAndZeroOutput() public {
        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.ZeroTradeAmount.selector));
        curve.sell(0, 0);

        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.ZeroTradeOutput.selector));
        curve.quoteSell(1);
    }

    function testSellRejectsInsufficientActualQmsReserve() public {
        uint256 tokenIn = 1 ether;
        uint256 grossQmsOut =
            Math.mulDiv(ZonkConstants.VIRTUAL_QMS_RESERVE, tokenIn, ZonkConstants.VIRTUAL_TOKEN_RESERVE + tokenIn);

        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.InsufficientQmsReserve.selector, uint256(0), grossQmsOut));
        curve.quoteSell(tokenIn);
    }

    function testSellCannotSpendAccruedFeesAsPrincipal() public {
        _buy(10 ether);
        uint256 principal = curve.curveQmsReserve();
        uint256 fees = curve.accruedFees();
        uint256 qmsPricingReserve = curve.virtualQmsReserve() + principal;
        uint256 grossQmsOut = principal + 1;
        uint256 tokenIn =
            Math.mulDiv(grossQmsOut, curve.currentTokenReserve(), qmsPricingReserve - grossQmsOut, Math.Rounding.Ceil);
        uint256 actualGrossQmsOut = Math.mulDiv(qmsPricingReserve, tokenIn, curve.currentTokenReserve() + tokenIn);

        assert(actualGrossQmsOut > principal);
        assert(actualGrossQmsOut <= principal + fees);
        VM.prank(address(curve));
        assert(token.transfer(address(this), tokenIn));

        VM.expectRevert(
            abi.encodeWithSelector(ZonkErrors.InsufficientQmsReserve.selector, principal, actualGrossQmsOut)
        );
        curve.quoteSell(tokenIn);
    }

    function testSellRejectsSlippage() public {
        uint256 boughtTokens = _buy(10 ether);
        uint256 tokenIn = boughtTokens / 2;
        token.approve(address(curve), tokenIn);
        (uint256 qmsOut,) = curve.quoteSell(tokenIn);

        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.SellSlippageExceeded.selector, qmsOut, qmsOut + 1));
        curve.sell(tokenIn, qmsOut + 1);
    }

    function testSellAccountingRollsBackOnTokenTransferFailure() public {
        uint256 boughtTokens = _buy(10 ether);
        uint256 tokenIn = boughtTokens / 2;
        uint256 reserveBefore = curve.curveQmsReserve();
        uint256 feesBefore = curve.accruedFees();
        uint256 tokenReserveBefore = curve.currentTokenReserve();

        VM.expectRevert();
        curve.sell(tokenIn, 0);

        assertEq(curve.curveQmsReserve(), reserveBefore);
        assertEq(curve.accruedFees(), feesBefore);
        assertEq(curve.currentTokenReserve(), tokenReserveBefore);
    }

    function testPermissionlessFeeWithdrawalUsesCurrentTreasury() public {
        uint256 grossQmsIn = 10 ether;
        _buy(grossQmsIn);
        uint256 fees = curve.accruedFees();
        uint256 principalBefore = curve.curveQmsReserve();
        uint256 tokenReserveBefore = curve.currentTokenReserve();
        address newTreasury = address(0xCAFE);
        treasury = newTreasury;
        VM.deal(newTreasury, 0);

        VM.expectEmit(true, true, false, true, address(curve));
        emit IZonkCurve.FeesWithdrawn(address(0xD00D), newTreasury, fees);
        VM.prank(address(0xD00D));
        assertEq(curve.withdrawFees(), fees);

        assertEq(newTreasury.balance, fees);
        assertEq(curve.accruedFees(), 0);
        assertEq(curve.curveQmsReserve(), principalBefore);
        assertEq(curve.currentTokenReserve(), tokenReserveBefore);
        _assertQmsSolvent();

        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.NoFeesToWithdraw.selector));
        curve.withdrawFees();
    }

    function testFeeWithdrawalRollsBackAccountingOnFailure() public {
        _buy(10 ether);
        uint256 feesBefore = curve.accruedFees();
        uint256 principalBefore = curve.curveQmsReserve();
        UnitRejectingQmsReceiver receiver = new UnitRejectingQmsReceiver();
        treasury = address(receiver);

        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.NativeTransferFailed.selector, address(receiver), feesBefore));
        curve.withdrawFees();

        assertEq(curve.accruedFees(), feesBefore);
        assertEq(curve.curveQmsReserve(), principalBefore);
        _assertQmsSolvent();
    }

    function testForcedQmsDoesNotChangeQuotesOrAccounting() public {
        uint256 qmsIn = 1 ether;
        (uint256 quoteBefore, uint256 feeBefore) = curve.quoteBuy(qmsIn);
        VM.deal(address(this), 2 ether);
        new UnitForceQms{value: 2 ether}(payable(address(curve)));

        (uint256 quoteAfter, uint256 feeAfter) = curve.quoteBuy(qmsIn);
        assertEq(address(curve).balance, 2 ether);
        assertEq(curve.curveQmsReserve(), 0);
        assertEq(curve.accruedFees(), 0);
        assertEq(quoteAfter, quoteBefore);
        assertEq(feeAfter, feeBefore);
        _assertQmsSolvent();
    }

    function testDirectTokenDonationDoesNotChangePricingState() public {
        uint256 boughtTokens = _buy(10 ether);
        uint256 tokenIn = boughtTokens / 2;
        (uint256 quoteBefore, uint256 feeBefore) = curve.quoteSell(tokenIn);
        uint256 reserveBefore = curve.currentTokenReserve();
        assert(token.transfer(address(curve), boughtTokens));

        (uint256 quoteAfter, uint256 feeAfter) = curve.quoteSell(tokenIn);
        assertEq(curve.currentTokenReserve(), reserveBefore);
        assertEq(token.balanceOf(address(curve)), reserveBefore + boughtTokens);
        assertEq(quoteAfter, quoteBefore);
        assertEq(feeAfter, feeBefore);
    }

    function testBuyThenSellRoundTripDoesNotProfitFromRounding() public {
        uint256 grossQmsIn = 10 ether;
        uint256 boughtTokens = _buy(grossQmsIn);
        token.approve(address(curve), boughtTokens);
        (uint256 qmsOut,) = curve.quoteSell(boughtTokens);
        uint256 balanceBeforeSell = address(this).balance;

        curve.sell(boughtTokens, qmsOut);

        assert(qmsOut < grossQmsIn);
        assert(address(this).balance - balanceBeforeSell == qmsOut);
        assertEq(token.balanceOf(address(curve)), curve.currentTokenReserve());
        _assertQmsSolvent();
    }

    function testFuzzBuyQuoteExecutionAndInvariant(uint96 rawQmsIn) public {
        uint256 grossQmsIn = uint256(rawQmsIn) % (1_000 ether) + 1;
        uint256 oldX = curve.currentTokenReserve();
        uint256 oldY = curve.virtualQmsReserve() + curve.curveQmsReserve();
        (uint256 quotedOut, uint256 quotedFee) = curve.quoteBuy(grossQmsIn);

        VM.deal(address(this), grossQmsIn);
        uint256 actualOut = curve.buy{value: grossQmsIn}(quotedOut);

        uint256 newX = curve.currentTokenReserve();
        uint256 newY = curve.virtualQmsReserve() + curve.curveQmsReserve();
        assertEq(actualOut, quotedOut);
        assertEq(curve.accruedFees(), quotedFee);
        assert(quotedFee <= grossQmsIn);
        assertEq(quotedFee, grossQmsIn * ZonkConstants.PROTOCOL_FEE_BPS / ZonkConstants.FEE_DENOMINATOR);
        assert(newX * newY >= oldX * oldY);
        _assertQmsSolvent();
    }

    function testFuzzSellQuoteExecutionAndInvariant(uint64 rawTokenIn) public {
        uint256 boughtTokens = _buy(100 ether);
        uint256 maxWholeTokens = boughtTokens / 1 ether;
        uint256 tokenIn = (uint256(rawTokenIn) % maxWholeTokens + 1) * 1 ether;
        token.approve(address(curve), tokenIn);

        uint256 oldX = curve.currentTokenReserve();
        uint256 oldY = curve.virtualQmsReserve() + curve.curveQmsReserve();
        (uint256 quotedOut, uint256 quotedFee) = curve.quoteSell(tokenIn);
        uint256 actualOut = curve.sell(tokenIn, quotedOut);

        uint256 newX = curve.currentTokenReserve();
        uint256 newY = curve.virtualQmsReserve() + curve.curveQmsReserve();
        uint256 grossQmsOut = quotedOut + quotedFee;
        assertEq(actualOut, quotedOut);
        assert(quotedFee <= grossQmsOut);
        assertEq(quotedFee, grossQmsOut * ZonkConstants.PROTOCOL_FEE_BPS / ZonkConstants.FEE_DENOMINATOR);
        assert(newX * newY >= oldX * oldY);
        _assertQmsSolvent();
    }

    function testExtremeBuyQuoteRemainsBelowTrackedInventory() public view {
        (uint256 tokenOut, uint256 fee) = curve.quoteBuy(type(uint256).max);

        assert(tokenOut > 0);
        assert(tokenOut < curve.currentTokenReserve());
        assertEq(fee, Math.mulDiv(type(uint256).max, ZonkConstants.PROTOCOL_FEE_BPS, ZonkConstants.FEE_DENOMINATOR));
    }

    function testMaximumQmsBuyPreservesAccountingAndLeavesInventory() public {
        uint256 grossQmsIn = type(uint256).max;
        VM.deal(address(this), grossQmsIn);

        uint256 tokenOut = curve.buy{value: grossQmsIn}(0);

        assertEq(curve.currentTokenReserve(), 1);
        assertEq(token.balanceOf(address(curve)), 1);
        assertEq(curve.curveQmsReserve() + curve.accruedFees(), grossQmsIn);
        assertEq(address(curve).balance, grossQmsIn);
        assertEq(token.balanceOf(address(this)), tokenOut);
        _assertQmsSolvent();
    }

    function testExtremeSellQuoteUsesCheckedDenominatorAddition() public {
        VM.expectRevert();
        curve.quoteSell(type(uint256).max);
    }

    function _buy(uint256 grossQmsIn) private returns (uint256 tokenOut) {
        VM.deal(address(this), grossQmsIn);
        tokenOut = curve.buy{value: grossQmsIn}(0);
    }

    function _assertQmsSolvent() private view {
        assert(address(curve).balance >= curve.curveQmsReserve() + curve.accruedFees());
    }
}
