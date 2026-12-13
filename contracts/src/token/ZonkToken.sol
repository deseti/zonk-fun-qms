// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ZonkConstants} from "../libraries/ZonkConstants.sol";
import {ZonkErrors} from "../libraries/ZonkErrors.sol";

contract ZonkToken is ERC20 {
    uint256 public constant TOTAL_SUPPLY = ZonkConstants.TOKEN_SUPPLY;

    constructor(string memory name_, string memory symbol_, address curve_) ERC20(name_, symbol_) {
        if (curve_ == address(0) || curve_.code.length == 0) {
            revert ZonkErrors.InvalidTokenInitialization();
        }

        _mint(curve_, TOTAL_SUPPLY);
    }
}
