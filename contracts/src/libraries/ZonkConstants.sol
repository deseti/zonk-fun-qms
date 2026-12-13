// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

library ZonkConstants {
    uint256 internal constant TOKEN_SUPPLY = 1_000_000_000 ether;
    uint256 internal constant VIRTUAL_TOKEN_RESERVE = 1_000_000_000 ether;
    uint256 internal constant VIRTUAL_QMS_RESERVE = 100 ether;
    uint256 internal constant FEE_DENOMINATOR = 10_000;
    uint256 internal constant PROTOCOL_FEE_BPS = 100;
}
