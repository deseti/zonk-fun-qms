import type { DatabaseRow } from "./database";
import { ApiError, DatabaseUnavailableError } from "./errors";

export interface ApiToken {
  address: string;
  curveAddress: string;
  creatorAddress: string;
  factoryAddress: string;
  name: string;
  symbol: string;
  totalSupply: string;
  transactionHash: string;
  logIndex: string;
  blockNumber: string;
  createdAt: string;
}

export interface ApiTrade {
  transactionHash: string;
  logIndex: string;
  factoryAddress: string;
  tokenAddress: string;
  curveAddress: string;
  side: "buy" | "sell";
  traderAddress: string;
  qmsGrossAmount: string;
  qmsNetAmount: string;
  qmsFeeAmount: string;
  tokenAmount: string;
  blockNumber: string;
  timestamp: string;
}

function requiredString(row: DatabaseRow, key: string): string {
  const value = row[key];
  if (typeof value !== "string") {
    throw new DatabaseUnavailableError();
  }
  return value;
}

function address(row: DatabaseRow, key: string): string {
  const value = requiredString(row, key);
  if (!/^0x[0-9a-f]{40}$/i.test(value)) {
    throw new DatabaseUnavailableError();
  }
  return value.toLowerCase();
}

function integerString(row: DatabaseRow, key: string): string {
  const value = requiredString(row, key);
  if (!/^\d+$/.test(value)) {
    throw new DatabaseUnavailableError();
  }
  return value;
}

function transactionHash(row: DatabaseRow): string {
  const value = requiredString(row, "tx_hash");
  if (!/^0x[0-9a-f]{64}$/i.test(value)) {
    throw new DatabaseUnavailableError();
  }
  return value.toLowerCase();
}

export function serializeToken(row: DatabaseRow): ApiToken {
  return {
    address: address(row, "token_address"),
    curveAddress: address(row, "curve_address"),
    creatorAddress: address(row, "creator_address"),
    factoryAddress: address(row, "factory_address"),
    name: requiredString(row, "name"),
    symbol: requiredString(row, "symbol"),
    totalSupply: integerString(row, "total_supply"),
    transactionHash: transactionHash(row),
    logIndex: integerString(row, "log_index"),
    blockNumber: integerString(row, "block_number"),
    createdAt: requiredString(row, "created_at"),
  };
}

export function serializeTrade(row: DatabaseRow): ApiTrade {
  const side = requiredString(row, "side");
  if (side !== "buy" && side !== "sell") {
    throw new DatabaseUnavailableError();
  }
  return {
    transactionHash: transactionHash(row),
    logIndex: integerString(row, "log_index"),
    factoryAddress: address(row, "factory_address"),
    tokenAddress: address(row, "token_address"),
    curveAddress: address(row, "curve_address"),
    side,
    traderAddress: address(row, "trader_address"),
    qmsGrossAmount: integerString(row, "qms_gross_amount"),
    qmsNetAmount: integerString(row, "qms_net_amount"),
    qmsFeeAmount: integerString(row, "qms_fee_amount"),
    tokenAmount: integerString(row, "token_amount"),
    blockNumber: integerString(row, "block_number"),
    timestamp: requiredString(row, "traded_at"),
  };
}

export function validateAddress(value: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new ApiError(400, "INVALID_ADDRESS", "Address must be a 20-byte hexadecimal value");
  }
  return value.toLowerCase();
}
