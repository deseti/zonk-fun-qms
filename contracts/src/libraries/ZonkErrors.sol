// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

library ZonkErrors {
    error ZeroTreasury();
    error InvalidTokenName();
    error InvalidTokenSymbol();
    error InvalidCreationParameters();
    error DuplicateTokenRegistration();
    error UnauthorizedTreasuryUpdate(address caller);
    error InvalidTokenInitialization();
    error InvalidCurveInitialization();
    error UnauthorizedCurveInitialization(address caller);
    error IncorrectInitialInventory(uint256 expected, uint256 actual);
    error CurveNotInitialized();
    error ZeroTradeAmount();
    error ZeroTradeOutput();
    error InsufficientTokenInventory(uint256 available, uint256 required);
    error InsufficientQmsReserve(uint256 available, uint256 required);
    error BuySlippageExceeded(uint256 actual, uint256 minimum);
    error SellSlippageExceeded(uint256 actual, uint256 minimum);
    error NativeTransferFailed(address recipient, uint256 amount);
    error NoFeesToWithdraw();
    error QmsSolvencyViolation(uint256 balance, uint256 accounted);
}
