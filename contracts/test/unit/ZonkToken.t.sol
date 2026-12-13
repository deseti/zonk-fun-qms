// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {ZonkToken} from "../../src/token/ZonkToken.sol";
import {ZonkConstants} from "../../src/libraries/ZonkConstants.sol";
import {ZonkErrors} from "../../src/libraries/ZonkErrors.sol";
import {TestBase} from "../utils/TestBase.sol";

contract ZonkTokenTest is TestBase {
    ZonkToken private token;
    address private constant SPENDER = address(0xBEEF);
    address private constant RECIPIENT = address(0xCAFE);

    function setUp() public {
        token = new ZonkToken("Zonk Test", "ZONKT", address(this));
    }

    function testMetadataAndFixedSupply() public view {
        assertEq(token.name(), "Zonk Test");
        assertEq(token.symbol(), "ZONKT");
        assertEq(token.decimals(), 18);
        assertEq(token.totalSupply(), ZonkConstants.TOKEN_SUPPLY);
        assertEq(token.balanceOf(address(this)), ZonkConstants.TOKEN_SUPPLY);
    }

    function testNoExternalMintOrBurnFunction() public {
        (bool mintSucceeded,) = address(token).call(abi.encodeWithSignature("mint(address,uint256)", RECIPIENT, 1));
        (bool burnSucceeded,) = address(token).call(abi.encodeWithSignature("burn(uint256)", 1));

        assert(!mintSucceeded);
        assert(!burnSucceeded);
        assertEq(token.totalSupply(), ZonkConstants.TOKEN_SUPPLY);
    }

    function testRejectsZeroCurveAddress() public {
        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.InvalidTokenInitialization.selector));
        new ZonkToken("Invalid", "INVALID", address(0));
    }

    function testRejectsCurveAddressWithoutCode() public {
        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.InvalidTokenInitialization.selector));
        new ZonkToken("Invalid", "INVALID", address(0xBEEF));
    }

    function testStandardTransferAndApprovalBehavior() public {
        uint256 transferAmount = 10 ether;
        uint256 approvedAmount = 4 ether;

        assert(token.transfer(RECIPIENT, transferAmount));
        assertEq(token.balanceOf(RECIPIENT), transferAmount);

        assert(token.approve(SPENDER, approvedAmount));
        assertEq(token.allowance(address(this), SPENDER), approvedAmount);

        VM.prank(SPENDER);
        assert(token.transferFrom(address(this), RECIPIENT, approvedAmount));

        assertEq(token.balanceOf(RECIPIENT), transferAmount + approvedAmount);
        assertEq(token.allowance(address(this), SPENDER), 0);
    }
}
