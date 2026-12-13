// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

interface Vm {
    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }

    function expectEmit(bool checkTopic1, bool checkTopic2, bool checkTopic3, bool checkData, address emitter) external;
    function expectRevert() external;
    function expectRevert(bytes calldata revertData) external;
    function prank(address sender) external;
    function deal(address account, uint256 newBalance) external;
    function recordLogs() external;
    function getRecordedLogs() external returns (Log[] memory);
    function getNonce(address account) external view returns (uint64 nonce);
    function computeCreateAddress(address deployer, uint256 nonce) external pure returns (address);
}

abstract contract TestBase {
    Vm internal constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    receive() external payable {}

    function assertEq(address actual, address expected) internal pure {
        assert(actual == expected);
    }

    function assertEq(uint256 actual, uint256 expected) internal pure {
        assert(actual == expected);
    }

    function assertEq(bytes32 actual, bytes32 expected) internal pure {
        assert(actual == expected);
    }

    function assertEq(string memory actual, string memory expected) internal pure {
        assert(keccak256(bytes(actual)) == keccak256(bytes(expected)));
    }
}
