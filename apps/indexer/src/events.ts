import {
  type Address,
  decodeEventLog,
  getAddress,
  type Hash,
  type Hex,
  parseAbi,
  toEventSelector,
} from "viem";

export const FACTORY_EVENTS_ABI = parseAbi([
  "event TokenCreated(address indexed token, address indexed curve, address indexed creator, string name, string symbol, uint256 totalSupply)",
]);

export const CURVE_EVENTS_ABI = parseAbi([
  "event TokensBought(address indexed buyer, uint256 grossQmsIn, uint256 netQmsIn, uint256 fee, uint256 tokenOut)",
  "event TokensSold(address indexed seller, uint256 tokenIn, uint256 grossQmsOut, uint256 fee, uint256 netQmsOut)",
]);

export const TOKEN_CREATED_TOPIC = toEventSelector(FACTORY_EVENTS_ABI[0]);
export const TOKENS_BOUGHT_TOPIC = toEventSelector(CURVE_EVENTS_ABI[0]);
export const TOKENS_SOLD_TOPIC = toEventSelector(CURVE_EVENTS_ABI[1]);

export interface RpcLog {
  address: Address;
  blockNumber: bigint | null;
  blockHash: Hash | null;
  transactionHash: Hash | null;
  logIndex: number | null;
  data: Hex;
  topics: readonly Hex[];
}

interface EventPosition {
  address: Address;
  blockNumber: bigint;
  blockHash: Hash;
  transactionHash: Hash;
  logIndex: number;
}

export type DecodedChainEvent =
  | (EventPosition & {
      eventName: "TokenCreated";
      data: {
        token: Address;
        curve: Address;
        creator: Address;
        name: string;
        symbol: string;
        totalSupply: bigint;
      };
    })
  | (EventPosition & {
      eventName: "TokensBought";
      data: {
        buyer: Address;
        grossQmsIn: bigint;
        netQmsIn: bigint;
        fee: bigint;
        tokenOut: bigint;
      };
    })
  | (EventPosition & {
      eventName: "TokensSold";
      data: {
        seller: Address;
        tokenIn: bigint;
        grossQmsOut: bigint;
        fee: bigint;
        netQmsOut: bigint;
      };
    });

export interface SerializedChainEvent {
  event_name: DecodedChainEvent["eventName"];
  address: string;
  block_number: string;
  block_hash: Hash;
  tx_hash: Hash;
  log_index: number;
  block_timestamp: string;
  event_data: Record<string, string>;
}

function getPosition(log: RpcLog): EventPosition {
  if (
    log.blockNumber === null ||
    log.blockHash === null ||
    log.transactionHash === null ||
    log.logIndex === null
  ) {
    throw new Error("Cannot index a log without block and transaction identity");
  }

  return {
    address: getAddress(log.address),
    blockNumber: log.blockNumber,
    blockHash: log.blockHash,
    transactionHash: log.transactionHash,
    logIndex: log.logIndex,
  };
}

function getTopics(log: RpcLog): [Hex, ...Hex[]] {
  if (log.topics.length === 0) {
    throw new Error("Cannot decode a log without an event signature topic");
  }
  return [...log.topics] as [Hex, ...Hex[]];
}

export function decodeChainLog(log: RpcLog, factoryAddress: Address): DecodedChainEvent | null {
  const topic = log.topics[0]?.toLowerCase();
  if (
    topic !== TOKEN_CREATED_TOPIC.toLowerCase() &&
    topic !== TOKENS_BOUGHT_TOPIC.toLowerCase() &&
    topic !== TOKENS_SOLD_TOPIC.toLowerCase()
  ) {
    return null;
  }
  const position = getPosition(log);

  if (topic === TOKEN_CREATED_TOPIC.toLowerCase()) {
    if (position.address.toLowerCase() !== factoryAddress.toLowerCase()) {
      throw new Error("TokenCreated log was emitted by an unexpected Factory address");
    }

    const { args } = decodeEventLog({
      abi: FACTORY_EVENTS_ABI,
      data: log.data,
      topics: getTopics(log),
      strict: true,
    });
    if (args.token === undefined || args.curve === undefined || args.creator === undefined) {
      throw new Error("TokenCreated log is missing indexed addresses");
    }

    return {
      ...position,
      eventName: "TokenCreated",
      data: {
        token: getAddress(args.token),
        curve: getAddress(args.curve),
        creator: getAddress(args.creator),
        name: args.name,
        symbol: args.symbol,
        totalSupply: args.totalSupply,
      },
    };
  }

  if (topic === TOKENS_BOUGHT_TOPIC.toLowerCase()) {
    const { args } = decodeEventLog({
      abi: [CURVE_EVENTS_ABI[0]],
      data: log.data,
      topics: getTopics(log),
      strict: true,
    });
    if (args.buyer === undefined) {
      throw new Error("TokensBought log is missing its buyer");
    }

    return {
      ...position,
      eventName: "TokensBought",
      data: {
        buyer: getAddress(args.buyer),
        grossQmsIn: args.grossQmsIn,
        netQmsIn: args.netQmsIn,
        fee: args.fee,
        tokenOut: args.tokenOut,
      },
    };
  }

  if (topic === TOKENS_SOLD_TOPIC.toLowerCase()) {
    const { args } = decodeEventLog({
      abi: [CURVE_EVENTS_ABI[1]],
      data: log.data,
      topics: getTopics(log),
      strict: true,
    });
    if (args.seller === undefined) {
      throw new Error("TokensSold log is missing its seller");
    }

    return {
      ...position,
      eventName: "TokensSold",
      data: {
        seller: getAddress(args.seller),
        tokenIn: args.tokenIn,
        grossQmsOut: args.grossQmsOut,
        fee: args.fee,
        netQmsOut: args.netQmsOut,
      },
    };
  }

  return null;
}

function stableEventData(event: DecodedChainEvent): string {
  return JSON.stringify(event, (_key, value: unknown) =>
    typeof value === "bigint" ? value.toString() : value,
  );
}

export function deduplicateEvents(events: readonly DecodedChainEvent[]): DecodedChainEvent[] {
  const unique = new Map<string, DecodedChainEvent>();
  for (const event of events) {
    const identity = `${event.transactionHash.toLowerCase()}:${event.logIndex}`;
    const existing = unique.get(identity);
    if (existing && stableEventData(existing) !== stableEventData(event)) {
      throw new Error(`Conflicting RPC logs share event identity ${identity}`);
    }
    unique.set(identity, event);
  }

  return [...unique.values()].sort((left, right) => {
    if (left.blockNumber !== right.blockNumber) {
      return left.blockNumber < right.blockNumber ? -1 : 1;
    }
    return left.logIndex - right.logIndex;
  });
}

export function serializeEvent(
  event: DecodedChainEvent,
  blockTimestamp: bigint,
): SerializedChainEvent {
  const eventData = Object.fromEntries(
    Object.entries(event.data).map(([key, value]) => [
      key,
      typeof value === "bigint"
        ? value.toString()
        : ["token", "curve", "creator", "buyer", "seller"].includes(key)
          ? value.toLowerCase()
          : value,
    ]),
  );

  return {
    event_name: event.eventName,
    address: event.address.toLowerCase(),
    block_number: event.blockNumber.toString(),
    block_hash: event.blockHash,
    tx_hash: event.transactionHash,
    log_index: event.logIndex,
    block_timestamp: new Date(Number(blockTimestamp) * 1000).toISOString(),
    event_data: eventData,
  };
}
