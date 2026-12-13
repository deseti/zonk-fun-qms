// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IZonkCurve} from "../interfaces/IZonkCurve.sol";
import {IZonkFactory} from "../interfaces/IZonkFactory.sol";
import {IZonkToken} from "../interfaces/IZonkToken.sol";
import {ZonkConstants} from "../libraries/ZonkConstants.sol";
import {ZonkErrors} from "../libraries/ZonkErrors.sol";

contract ZonkCurve is IZonkCurve, ReentrancyGuard {
    using SafeERC20 for IERC20;

    address private immutable FACTORY;
    address public override token;
    uint256 private immutable VIRTUAL_TOKEN_RESERVE;
    uint256 private immutable VIRTUAL_QMS_RESERVE;
    uint256 private constant INITIAL_TOKEN_INVENTORY = ZonkConstants.TOKEN_SUPPLY;
    bool public override initialized;
    uint256 public override currentTokenReserve;
    uint256 public override curveQmsReserve;
    uint256 public override accruedFees;

    constructor(uint256 virtualTokenReserve_, uint256 virtualQmsReserve_) {
        if (
            virtualTokenReserve_ != ZonkConstants.VIRTUAL_TOKEN_RESERVE
                || virtualQmsReserve_ != ZonkConstants.VIRTUAL_QMS_RESERVE
        ) {
            revert ZonkErrors.InvalidCreationParameters();
        }

        FACTORY = msg.sender;
        VIRTUAL_TOKEN_RESERVE = virtualTokenReserve_;
        VIRTUAL_QMS_RESERVE = virtualQmsReserve_;
    }

    function factory() external view override returns (address) {
        return FACTORY;
    }

    function virtualTokenReserve() external view override returns (uint256) {
        return VIRTUAL_TOKEN_RESERVE;
    }

    function virtualQmsReserve() external view override returns (uint256) {
        return VIRTUAL_QMS_RESERVE;
    }

    function initialTokenInventory() external pure override returns (uint256) {
        return INITIAL_TOKEN_INVENTORY;
    }

    function initialize(address token_) external override {
        if (msg.sender != FACTORY) {
            revert ZonkErrors.UnauthorizedCurveInitialization(msg.sender);
        }
        if (initialized || token_ == address(0) || token_.code.length == 0) {
            revert ZonkErrors.InvalidCurveInitialization();
        }

        uint256 totalSupply;
        uint256 inventory;
        try IZonkToken(token_).totalSupply() returns (uint256 result) {
            totalSupply = result;
        } catch {
            revert ZonkErrors.InvalidCurveInitialization();
        }
        try IZonkToken(token_).balanceOf(address(this)) returns (uint256 result) {
            inventory = result;
        } catch {
            revert ZonkErrors.InvalidCurveInitialization();
        }

        if (totalSupply != INITIAL_TOKEN_INVENTORY) {
            revert ZonkErrors.IncorrectInitialInventory(INITIAL_TOKEN_INVENTORY, totalSupply);
        }
        if (inventory != INITIAL_TOKEN_INVENTORY) {
            revert ZonkErrors.IncorrectInitialInventory(INITIAL_TOKEN_INVENTORY, inventory);
        }

        token = token_;
        initialized = true;
        currentTokenReserve = VIRTUAL_TOKEN_RESERVE;

        emit CurveInitialized(token_, VIRTUAL_TOKEN_RESERVE, VIRTUAL_QMS_RESERVE, inventory);
    }

    function buy(uint256 minTokenOut) external payable override nonReentrant returns (uint256 tokenOut) {
        uint256 fee;
        uint256 netQmsIn;
        (tokenOut, fee, netQmsIn) = _calculateBuy(msg.value);
        if (tokenOut < minTokenOut) {
            revert ZonkErrors.BuySlippageExceeded(tokenOut, minTokenOut);
        }

        currentTokenReserve -= tokenOut;
        curveQmsReserve += netQmsIn;
        accruedFees += fee;
        _assertQmsSolvency();

        IERC20(token).safeTransfer(msg.sender, tokenOut);
        emit TokensBought(msg.sender, msg.value, netQmsIn, fee, tokenOut);
    }

    function sell(uint256 tokenIn, uint256 minQmsOut) external override nonReentrant returns (uint256 qmsOut) {
        uint256 grossQmsOut;
        uint256 fee;
        (qmsOut, fee, grossQmsOut) = _calculateSell(tokenIn);
        if (qmsOut < minQmsOut) {
            revert ZonkErrors.SellSlippageExceeded(qmsOut, minQmsOut);
        }

        currentTokenReserve += tokenIn;
        curveQmsReserve -= grossQmsOut;
        accruedFees += fee;

        IERC20(token).safeTransferFrom(msg.sender, address(this), tokenIn);
        (bool success,) = payable(msg.sender).call{value: qmsOut}("");
        if (!success) {
            revert ZonkErrors.NativeTransferFailed(msg.sender, qmsOut);
        }
        _assertQmsSolvency();

        emit TokensSold(msg.sender, tokenIn, grossQmsOut, fee, qmsOut);
    }

    function quoteBuy(uint256 qmsIn) external view override returns (uint256 tokenOut, uint256 fee) {
        (tokenOut, fee,) = _calculateBuy(qmsIn);
    }

    function quoteSell(uint256 tokenIn) external view override returns (uint256 qmsOut, uint256 fee) {
        (qmsOut, fee,) = _calculateSell(tokenIn);
    }

    function withdrawFees() external override nonReentrant returns (uint256 amount) {
        amount = accruedFees;
        if (amount == 0) {
            revert ZonkErrors.NoFeesToWithdraw();
        }

        address treasury = IZonkFactory(FACTORY).treasury();
        if (treasury == address(0)) {
            revert ZonkErrors.ZeroTreasury();
        }

        accruedFees = 0;
        (bool success,) = payable(treasury).call{value: amount}("");
        if (!success) {
            revert ZonkErrors.NativeTransferFailed(treasury, amount);
        }
        _assertQmsSolvency();

        emit FeesWithdrawn(msg.sender, treasury, amount);
    }

    function _calculateBuy(uint256 grossQmsIn) private view returns (uint256 tokenOut, uint256 fee, uint256 netQmsIn) {
        if (!initialized) {
            revert ZonkErrors.CurveNotInitialized();
        }
        if (grossQmsIn == 0) {
            revert ZonkErrors.ZeroTradeAmount();
        }

        fee = Math.mulDiv(grossQmsIn, ZonkConstants.PROTOCOL_FEE_BPS, ZonkConstants.FEE_DENOMINATOR);
        netQmsIn = grossQmsIn - fee;

        uint256 qmsPricingReserve = VIRTUAL_QMS_RESERVE + curveQmsReserve;
        tokenOut = Math.mulDiv(currentTokenReserve, netQmsIn, qmsPricingReserve + netQmsIn);
        if (tokenOut == 0) {
            revert ZonkErrors.ZeroTradeOutput();
        }

        uint256 inventory = IERC20(token).balanceOf(address(this));
        if (inventory < currentTokenReserve || inventory < tokenOut) {
            revert ZonkErrors.InsufficientTokenInventory(inventory, currentTokenReserve);
        }
    }

    function _calculateSell(uint256 tokenIn) private view returns (uint256 qmsOut, uint256 fee, uint256 grossQmsOut) {
        if (!initialized) {
            revert ZonkErrors.CurveNotInitialized();
        }
        if (tokenIn == 0) {
            revert ZonkErrors.ZeroTradeAmount();
        }

        uint256 qmsPricingReserve = VIRTUAL_QMS_RESERVE + curveQmsReserve;
        grossQmsOut = Math.mulDiv(qmsPricingReserve, tokenIn, currentTokenReserve + tokenIn);
        if (grossQmsOut == 0) {
            revert ZonkErrors.ZeroTradeOutput();
        }
        if (grossQmsOut > curveQmsReserve) {
            revert ZonkErrors.InsufficientQmsReserve(curveQmsReserve, grossQmsOut);
        }

        fee = Math.mulDiv(grossQmsOut, ZonkConstants.PROTOCOL_FEE_BPS, ZonkConstants.FEE_DENOMINATOR);
        qmsOut = grossQmsOut - fee;
        if (qmsOut == 0) {
            revert ZonkErrors.ZeroTradeOutput();
        }
    }

    function _assertQmsSolvency() private view {
        uint256 accounted = curveQmsReserve + accruedFees;
        uint256 balance = address(this).balance;
        if (balance < accounted) {
            revert ZonkErrors.QmsSolvencyViolation(balance, accounted);
        }
    }
}
