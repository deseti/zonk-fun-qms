// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {ZonkFactory} from "../../src/factory/ZonkFactory.sol";
import {ZonkCurve} from "../../src/curve/ZonkCurve.sol";
import {ZonkToken} from "../../src/token/ZonkToken.sol";
import {ZonkConstants} from "../../src/libraries/ZonkConstants.sol";
import {TestBase} from "../utils/TestBase.sol";

error ForcedCurveInitializationFailure();

contract FailingInitializationFactory is ZonkFactory {
    bool public failInitialization = true;

    constructor(address initialOwner, address initialTreasury) ZonkFactory(initialOwner, initialTreasury) {}

    function setFailInitialization(bool shouldFail) external {
        failInitialization = shouldFail;
    }

    function _initializeCurve(ZonkCurve curve, address token) internal override {
        if (failInitialization) {
            revert ForcedCurveInitializationFailure();
        }
        super._initializeCurve(curve, token);
    }
}

contract TokenCreationIntegrationTest is TestBase {
    address private constant TREASURY = address(0xBEEF);

    function testTokenAndCurveAreCreatedAtomicallyWithInventoryOnCurve() public {
        ZonkFactory factory = new ZonkFactory(address(this), TREASURY);

        (address tokenAddress, address curveAddress) = factory.createToken("Zonk Test", "ZONKT");

        ZonkToken token = ZonkToken(tokenAddress);
        ZonkCurve curve = ZonkCurve(curveAddress);

        assert(tokenAddress.code.length > 0);
        assert(curveAddress.code.length > 0);
        assert(factory.isTokenRegistered(tokenAddress));
        assertEq(factory.curveOf(tokenAddress), curveAddress);
        assertEq(curve.token(), tokenAddress);
        assertEq(token.balanceOf(curveAddress), ZonkConstants.TOKEN_SUPPLY);
        assertEq(token.balanceOf(address(factory)), 0);
        assertEq(token.balanceOf(address(this)), 0);
    }

    function testInitializationFailureRollsBackDeploymentAndRegistration() public {
        FailingInitializationFactory factory = new FailingInitializationFactory(address(this), TREASURY);
        string memory name = "Atomic Test";
        string memory symbol = "ATOMIC";
        uint256 nonce = VM.getNonce(address(factory));
        address expectedCurve = VM.computeCreateAddress(address(factory), nonce);
        address expectedToken = VM.computeCreateAddress(address(factory), nonce + 1);

        VM.expectRevert(abi.encodeWithSelector(ForcedCurveInitializationFailure.selector));
        factory.createToken(name, symbol);

        assert(!factory.isTokenRegistered(expectedToken));
        assertEq(factory.curveOf(expectedToken), address(0));
        assertEq(factory.creatorOf(expectedToken), address(0));
        assertEq(expectedCurve.code.length, 0);
        assertEq(expectedToken.code.length, 0);

        factory.setFailInitialization(false);
        (address tokenAddress, address curveAddress) = factory.createToken(name, symbol);

        assert(factory.isTokenRegistered(tokenAddress));
        assertEq(factory.curveOf(tokenAddress), curveAddress);
        assertEq(ZonkToken(tokenAddress).balanceOf(curveAddress), ZonkConstants.TOKEN_SUPPLY);
    }
}
