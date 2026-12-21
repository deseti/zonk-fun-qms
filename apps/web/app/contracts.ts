import { createPublicClient, defineChain, getAddress, http, isAddress, parseAbi } from "viem";

export const QMS_CHAIN_ID = 19480;
export const QMS_RPC_URL = "https://rpc.testnet.qms.finance";
export const QMS_EXPLORER_URL = "https://testnet.qmsscan.io";
export const DEFAULT_FACTORY_ADDRESS = "0x11CF478F1836DC69A309977E2d2B8350CE6238fd";

const configuredFactoryAddress =
  import.meta.env.VITE_FACTORY_ADDRESS?.trim() || DEFAULT_FACTORY_ADDRESS;

if (!isAddress(configuredFactoryAddress, { strict: false })) {
  throw new Error("VITE_FACTORY_ADDRESS must be a valid EVM address");
}

export const FACTORY_ADDRESS = getAddress(configuredFactoryAddress);

export const QMS_TESTNET = defineChain({
  id: QMS_CHAIN_ID,
  name: "QMS Testnet",
  nativeCurrency: { name: "QMS", symbol: "QMS", decimals: 18 },
  rpcUrls: { default: { http: [QMS_RPC_URL] } },
  blockExplorers: { default: { name: "QMSScan", url: QMS_EXPLORER_URL } },
  testnet: true,
});

export const publicClient = createPublicClient({
  chain: QMS_TESTNET,
  transport: http(QMS_RPC_URL, { timeout: 10_000 }),
});

export const FACTORY_ABI = parseAbi([
  "function createToken(string name, string symbol) returns (address token, address curve)",
  "function curveOf(address token) view returns (address curve)",
  "function creatorOf(address token) view returns (address creator)",
  "event TokenCreated(address indexed token, address indexed curve, address indexed creator, string name, string symbol, uint256 totalSupply)",
]);

export const CURVE_ABI = parseAbi([
  "function currentTokenReserve() view returns (uint256)",
  "function curveQmsReserve() view returns (uint256)",
  "function virtualTokenReserve() view returns (uint256)",
  "function virtualQmsReserve() view returns (uint256)",
  "function accruedFees() view returns (uint256)",
  "function buy(uint256 minTokenOut) payable returns (uint256 tokenOut)",
  "function sell(uint256 tokenIn, uint256 minQmsOut) returns (uint256 qmsOut)",
  "function quoteBuy(uint256 qmsIn) view returns (uint256 tokenOut, uint256 fee)",
  "function quoteSell(uint256 tokenIn) view returns (uint256 qmsOut, uint256 fee)",
]);

export const TOKEN_ABI = parseAbi([
  "function decimals() view returns (uint8)",
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 value) returns (bool)",
]);
