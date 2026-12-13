# QMS Testnet deployment

The deployment script deploys only `ZonkFactory`. The Factory continues to
create and initialize each Token and Curve atomically through `createToken`.
The script requires QMS Testnet (chain ID `19480`) and the canonical RPC URL.

## Configuration

From `contracts/`, copy `.env.example` to `.env` and set:

| Variable | Required value |
| --- | --- |
| `QMS_RPC_URL` | `https://rpc.testnet.qms.finance` |
| `DEPLOYER_ADDRESS` | Public address that will submit the Factory deployment |
| `INITIAL_FACTORY_OWNER` | Deployed multisig address; this becomes Factory owner |
| `INITIAL_TREASURY` | Nonzero address that can receive native QMS |

The script rejects missing or zero addresses and checks the configured RPC
URL and live chain ID. It does not read or require a private key. Keep `.env`
local; only public addresses and the public RPC URL belong in it.
`INITIAL_FACTORY_OWNER` must be the approved, already-deployed multisig.

## Build and read-only checks

```sh
cd contracts
cp .env.example .env
# Edit .env and set the three addresses.
set -a
. ./.env
set +a

cast chain-id --rpc-url "$QMS_RPC_URL"
forge fmt --check
forge build
forge test
```

The chain-ID command should report `19480`. The script is simulated by default:
run it without `--broadcast` to simulate against the configured RPC without
sending a transaction:

```sh
forge script script/DeployQmsTestnet.s.sol:DeployQmsTestnet \
  --rpc-url qms_testnet \
  --sender "$DEPLOYER_ADDRESS" \
  -vvvv
```

The `qms_testnet` endpoint resolves from the same `QMS_RPC_URL`
environment variable that the script validates. The script also requires
`DEPLOYER_ADDRESS` to equal Foundry's configured `--sender` before it queues
the deployment transaction.

The script verifies the resulting Factory address has code and that its owner,
treasury, and chain ID match the requested configuration. Its
`DeploymentVerified` event is simulation output, not an on-chain event.

To confirm a sender mismatch is rejected without signing or broadcasting,
temporarily set `--sender` to a different nonzero address than
`DEPLOYER_ADDRESS` and run the same command without `--broadcast`. It must
revert with `DeployerSenderMismatch`.

## Future authorized broadcast

Do not add `--broadcast` unless deployment has been separately approved. For
an authorized broadcast, use a Foundry keystore account whose address matches
`DEPLOYER_ADDRESS`; Foundry prompts for the keystore password:

```sh
forge script script/DeployQmsTestnet.s.sol:DeployQmsTestnet \
  --rpc-url qms_testnet \
  --sender "$DEPLOYER_ADDRESS" \
  --account <foundry-keystore-account> \
  --broadcast \
  -vvvv
```

Never put private keys, keystore passwords, or seed phrases in this file,
source code, command arguments, or logs.
Foundry requires a loaded signer for the transaction sender and errors before
broadcasting if no wallet is associated with `DEPLOYER_ADDRESS`.

## Explorer verification

After an authorized deployment, verify the Factory with Solidity `0.8.39`,
optimizer enabled with 200 runs, and EVM target `prague`, supplying the exact
constructor arguments (`initialOwner`, `initialTreasury`). Factory-created
Token and Curve instances may require their own verification using the exact
creation metadata. Explorer verification was not run by the simulation.
