// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {ZonkFactory} from "../src/factory/ZonkFactory.sol";

interface VmDeploy {
    function envOr(string calldata name, string calldata defaultValue) external returns (string memory);
    function envOr(string calldata name, address defaultValue) external returns (address);
    function startBroadcast(address signer) external;
    function stopBroadcast() external;
}

contract DeployQmsTestnet {
    VmDeploy private constant VM = VmDeploy(address(uint160(uint256(keccak256("hevm cheat code")))));

    uint256 private constant EXPECTED_CHAIN_ID = 19480;
    string private constant EXPECTED_RPC_URL = "https://rpc.testnet.qms.finance";

    event DeploymentVerified(
        address indexed factory, address indexed initialOwner, address indexed treasury, uint256 chainId
    );

    error MissingEnvironmentVariable(string name);
    error IncorrectQmsRpcUrl();
    error UnexpectedChainId(uint256 expected, uint256 actual);
    error ZeroDeployerAddress();
    error DeployerSenderMismatch(address expected, address actual);
    error ZeroInitialOwner();
    error ZeroTreasury();
    error FactoryDeploymentFailed();
    error FactoryOwnerMismatch(address expected, address actual);
    error TreasuryMismatch(address expected, address actual);
    error ChainIdMismatchAfterDeployment(uint256 expected, uint256 actual);

    function run() external returns (ZonkFactory factory) {
        string memory rpcUrl = VM.envOr("QMS_RPC_URL", "");
        if (bytes(rpcUrl).length == 0) {
            revert MissingEnvironmentVariable("QMS_RPC_URL");
        }
        if (keccak256(bytes(rpcUrl)) != keccak256(bytes(EXPECTED_RPC_URL))) {
            revert IncorrectQmsRpcUrl();
        }

        uint256 chainId = block.chainid;
        if (chainId != EXPECTED_CHAIN_ID) {
            revert UnexpectedChainId(EXPECTED_CHAIN_ID, chainId);
        }

        address deployer = VM.envOr("DEPLOYER_ADDRESS", address(0));
        if (deployer == address(0)) {
            revert ZeroDeployerAddress();
        }
        if (deployer != msg.sender) {
            revert DeployerSenderMismatch(deployer, msg.sender);
        }

        address initialOwner = VM.envOr("INITIAL_FACTORY_OWNER", address(0));
        if (initialOwner == address(0)) {
            revert ZeroInitialOwner();
        }

        address initialTreasury = VM.envOr("INITIAL_TREASURY", address(0));
        if (initialTreasury == address(0)) {
            revert ZeroTreasury();
        }

        VM.startBroadcast(deployer);
        factory = new ZonkFactory(initialOwner, initialTreasury);
        VM.stopBroadcast();

        address deployedFactory = address(factory);
        if (deployedFactory == address(0) || deployedFactory.code.length == 0) {
            revert FactoryDeploymentFailed();
        }

        address actualOwner = factory.owner();
        if (actualOwner != initialOwner) {
            revert FactoryOwnerMismatch(initialOwner, actualOwner);
        }

        address actualTreasury = factory.treasury();
        if (actualTreasury != initialTreasury) {
            revert TreasuryMismatch(initialTreasury, actualTreasury);
        }

        uint256 actualChainId = block.chainid;
        if (actualChainId != EXPECTED_CHAIN_ID) {
            revert ChainIdMismatchAfterDeployment(EXPECTED_CHAIN_ID, actualChainId);
        }

        emit DeploymentVerified(deployedFactory, actualOwner, actualTreasury, actualChainId);
    }
}
