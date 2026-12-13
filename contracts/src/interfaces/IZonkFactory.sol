// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

interface IZonkFactory {
    event TokenCreated(
        address indexed token,
        address indexed curve,
        address indexed creator,
        string name,
        string symbol,
        uint256 totalSupply
    );
    event TreasuryUpdated(address indexed previousTreasury, address indexed newTreasury);

    function createToken(string calldata name, string calldata symbol) external returns (address token, address curve);

    function setTreasury(address newTreasury) external;
    function treasury() external view returns (address);
    function curveOf(address token) external view returns (address);
    function creatorOf(address token) external view returns (address);
    function isTokenRegistered(address token) external view returns (bool);
}
