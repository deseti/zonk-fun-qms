// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

interface IZonkCurve {
    event CurveInitialized(
        address indexed token, uint256 virtualTokenReserve, uint256 virtualQmsReserve, uint256 initialTokenInventory
    );
    event TokensBought(address indexed buyer, uint256 grossQmsIn, uint256 netQmsIn, uint256 fee, uint256 tokenOut);
    event TokensSold(address indexed seller, uint256 tokenIn, uint256 grossQmsOut, uint256 fee, uint256 netQmsOut);
    event FeesWithdrawn(address indexed caller, address indexed treasury, uint256 amount);

    function factory() external view returns (address);
    function token() external view returns (address);
    function virtualTokenReserve() external view returns (uint256);
    function virtualQmsReserve() external view returns (uint256);
    function currentTokenReserve() external view returns (uint256);
    function curveQmsReserve() external view returns (uint256);
    function accruedFees() external view returns (uint256);
    function initialTokenInventory() external view returns (uint256);
    function initialized() external view returns (bool);
    function initialize(address token_) external;

    function buy(uint256 minTokenOut) external payable returns (uint256 tokenOut);
    function sell(uint256 tokenIn, uint256 minQmsOut) external returns (uint256 qmsOut);
    function quoteBuy(uint256 qmsIn) external view returns (uint256 tokenOut, uint256 fee);
    function quoteSell(uint256 tokenIn) external view returns (uint256 qmsOut, uint256 fee);
    function withdrawFees() external returns (uint256 amount);
}
