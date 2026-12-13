// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {ZonkFactory} from "../../src/factory/ZonkFactory.sol";
import {ZonkToken} from "../../src/token/ZonkToken.sol";
import {ZonkCurve} from "../../src/curve/ZonkCurve.sol";
import {IZonkFactory} from "../../src/interfaces/IZonkFactory.sol";
import {ZonkConstants} from "../../src/libraries/ZonkConstants.sol";
import {ZonkErrors} from "../../src/libraries/ZonkErrors.sol";
import {TestBase, Vm} from "../utils/TestBase.sol";

contract DuplicateRegistrationHarness is ZonkFactory {
    constructor() ZonkFactory(msg.sender, address(0xBEEF)) {}

    function registerForTest(address token, address curve, address creator) external {
        _registerToken(token, curve, creator);
    }
}

contract ZonkFactoryTest is TestBase {
    ZonkFactory private factory;
    address private constant TREASURY = address(0xBEEF);
    address private constant NEW_TREASURY = address(0xCAFE);
    address private constant UNAUTHORIZED = address(0xD00D);

    function setUp() public {
        factory = new ZonkFactory(address(this), TREASURY);
    }

    function testCreatesAndRegistersTokenAndCurve() public {
        VM.recordLogs();
        (address tokenAddress, address curveAddress) = _create("Zonk Test", "ZONKT");

        ZonkToken token = ZonkToken(tokenAddress);
        ZonkCurve curve = ZonkCurve(curveAddress);

        assert(factory.isTokenRegistered(tokenAddress));
        assertEq(factory.curveOf(tokenAddress), curveAddress);
        assertEq(factory.creatorOf(tokenAddress), address(this));
        assertEq(curve.factory(), address(factory));
        assertEq(curve.token(), tokenAddress);
        assertEq(token.totalSupply(), ZonkConstants.TOKEN_SUPPLY);
        assertEq(token.balanceOf(curveAddress), ZonkConstants.TOKEN_SUPPLY);

        _assertTokenCreatedEvent(VM.getRecordedLogs(), tokenAddress, curveAddress, address(this), "Zonk Test", "ZONKT");
    }

    function testRejectsDuplicateRegistration() public {
        DuplicateRegistrationHarness harness = new DuplicateRegistrationHarness();
        address tokenAddress = address(0xCAFE);

        harness.registerForTest(tokenAddress, address(0xD00D), address(this));

        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.DuplicateTokenRegistration.selector));
        harness.registerForTest(tokenAddress, address(0xBEEF), address(this));

        assert(harness.isTokenRegistered(tokenAddress));
        assertEq(harness.curveOf(tokenAddress), address(0xD00D));
    }

    function testRejectsZeroInitialTreasury() public {
        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.ZeroTreasury.selector));
        new ZonkFactory(address(this), address(0));
    }

    function testRejectsZeroUpdatedTreasury() public {
        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.ZeroTreasury.selector));
        factory.setTreasury(address(0));
    }

    function testRejectsEmptyTokenName() public {
        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.InvalidTokenName.selector));
        _create("", "ZONKT");
    }

    function testRejectsEmptyTokenSymbol() public {
        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.InvalidTokenSymbol.selector));
        _create("Zonk Test", "");
    }

    function testOnlyOwnerCanUpdateTreasury() public {
        VM.expectRevert(abi.encodeWithSelector(ZonkErrors.UnauthorizedTreasuryUpdate.selector, UNAUTHORIZED));
        VM.prank(UNAUTHORIZED);
        factory.setTreasury(NEW_TREASURY);
    }

    function testOwnerCanUpdateTreasuryAndEmitsEvent() public {
        VM.expectEmit(true, true, false, true, address(factory));
        emit IZonkFactory.TreasuryUpdated(TREASURY, NEW_TREASURY);

        factory.setTreasury(NEW_TREASURY);

        assertEq(factory.treasury(), NEW_TREASURY);
    }

    function _create(string memory name, string memory symbol) private returns (address token, address curve) {
        return factory.createToken(name, symbol);
    }

    function _assertTokenCreatedEvent(
        Vm.Log[] memory logs,
        address expectedToken,
        address expectedCurve,
        address expectedCreator,
        string memory expectedName,
        string memory expectedSymbol
    ) private pure {
        bytes32 eventSignature = keccak256("TokenCreated(address,address,address,string,string,uint256)");
        bool found;

        for (uint256 i; i < logs.length; ++i) {
            Vm.Log memory log = logs[i];
            if (log.topics.length != 4 || log.topics[0] != eventSignature) {
                continue;
            }

            assertEq(log.topics[1], bytes32(uint256(uint160(expectedToken))));
            assertEq(log.topics[2], bytes32(uint256(uint160(expectedCurve))));
            assertEq(log.topics[3], bytes32(uint256(uint160(expectedCreator))));

            (string memory name, string memory symbol, uint256 totalSupply) =
                abi.decode(log.data, (string, string, uint256));
            assertEq(name, expectedName);
            assertEq(symbol, expectedSymbol);
            assertEq(totalSupply, ZonkConstants.TOKEN_SUPPLY);
            found = true;
            break;
        }

        assert(found);
    }
}
