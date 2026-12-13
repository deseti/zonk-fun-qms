// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IZonkFactory} from "../interfaces/IZonkFactory.sol";
import {ZonkCurve} from "../curve/ZonkCurve.sol";
import {ZonkToken} from "../token/ZonkToken.sol";
import {ZonkConstants} from "../libraries/ZonkConstants.sol";
import {ZonkErrors} from "../libraries/ZonkErrors.sol";

contract ZonkFactory is Ownable2Step, IZonkFactory {
    address public override treasury;

    mapping(address token => address curve) public override curveOf;
    mapping(address token => address creator) public override creatorOf;
    mapping(address token => bool registered) public override isTokenRegistered;

    constructor(address initialOwner, address initialTreasury) Ownable(initialOwner) {
        if (initialTreasury == address(0)) {
            revert ZonkErrors.ZeroTreasury();
        }

        treasury = initialTreasury;
        emit TreasuryUpdated(address(0), initialTreasury);
    }

    function createToken(string calldata name, string calldata symbol)
        external
        override
        returns (address tokenAddress, address curveAddress)
    {
        if (bytes(name).length == 0) {
            revert ZonkErrors.InvalidTokenName();
        }
        if (bytes(symbol).length == 0) {
            revert ZonkErrors.InvalidTokenSymbol();
        }

        ZonkCurve curve = new ZonkCurve(ZonkConstants.VIRTUAL_TOKEN_RESERVE, ZonkConstants.VIRTUAL_QMS_RESERVE);
        ZonkToken token = new ZonkToken(name, symbol, address(curve));
        _initializeCurve(curve, address(token));

        tokenAddress = address(token);
        curveAddress = address(curve);
        _registerToken(tokenAddress, curveAddress, msg.sender);

        emit TokenCreated(tokenAddress, curveAddress, msg.sender, name, symbol, ZonkConstants.TOKEN_SUPPLY);
    }

    function setTreasury(address newTreasury) external override {
        if (msg.sender != owner()) {
            revert ZonkErrors.UnauthorizedTreasuryUpdate(msg.sender);
        }
        if (newTreasury == address(0)) {
            revert ZonkErrors.ZeroTreasury();
        }

        address previousTreasury = treasury;
        treasury = newTreasury;
        emit TreasuryUpdated(previousTreasury, newTreasury);
    }

    function _initializeCurve(ZonkCurve curve, address token) internal virtual {
        curve.initialize(token);
    }

    function _registerToken(address token, address curve, address creator) internal {
        if (isTokenRegistered[token] || curveOf[token] != address(0)) {
            revert ZonkErrors.DuplicateTokenRegistration();
        }

        isTokenRegistered[token] = true;
        curveOf[token] = curve;
        creatorOf[token] = creator;
    }
}
