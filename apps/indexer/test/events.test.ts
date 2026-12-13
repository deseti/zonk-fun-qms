import {
  type Address,
  encodeAbiParameters,
  encodeEventTopics,
  getAddress,
  type Hash,
  type Hex,
  parseAbiParameters,
} from "viem";
import { describe, expect, it } from "vitest";
import {
  CURVE_EVENTS_ABI,
  decodeChainLog,
  deduplicateEvents,
  FACTORY_EVENTS_ABI,
  type RpcLog,
  serializeEvent,
  TOKEN_CREATED_TOPIC,
  TOKENS_BOUGHT_TOPIC,
  TOKENS_SOLD_TOPIC,
} from "../src/events";

const FACTORY = getAddress("0x1111111111111111111111111111111111111111");
const TOKEN = getAddress("0x2222222222222222222222222222222222222222");
const CURVE = getAddress("0x3333333333333333333333333333333333333333");
const CREATOR = getAddress("0x4444444444444444444444444444444444444444");
const TRADER = getAddress("0x5555555555555555555555555555555555555555");
const BLOCK_HASH = `0x${"a".repeat(64)}` as Hash;
const TX_HASH = `0x${"b".repeat(64)}` as Hash;

function log(address: Address, topics: readonly Hex[], data: Hex, logIndex: number): RpcLog {
  return {
    address,
    blockNumber: 114967n,
    blockHash: BLOCK_HASH,
    transactionHash: TX_HASH,
    logIndex,
    data,
    topics,
  };
}

function tokenCreatedLog(): RpcLog {
  const topics = encodeEventTopics({
    abi: FACTORY_EVENTS_ABI,
    eventName: "TokenCreated",
    args: { token: TOKEN, curve: CURVE, creator: CREATOR },
  }).filter((topic): topic is Hex => topic !== null);
  const data = encodeAbiParameters(
    parseAbiParameters("string name, string symbol, uint256 totalSupply"),
    ["Zonk Test Token", "ZTT", 1_000_000_000n * 10n ** 18n],
  );
  return log(FACTORY, topics, data, 0);
}

function tokensBoughtLog(): RpcLog {
  const topics = encodeEventTopics({
    abi: CURVE_EVENTS_ABI,
    eventName: "TokensBought",
    args: { buyer: TRADER },
  }).filter((topic): topic is Hex => topic !== null);
  const data = encodeAbiParameters(
    parseAbiParameters("uint256 grossQmsIn, uint256 netQmsIn, uint256 fee, uint256 tokenOut"),
    [100n, 99n, 1n, 1000n],
  );
  return log(CURVE, topics, data, 1);
}

function tokensSoldLog(): RpcLog {
  const topics = encodeEventTopics({
    abi: CURVE_EVENTS_ABI,
    eventName: "TokensSold",
    args: { seller: TRADER },
  }).filter((topic): topic is Hex => topic !== null);
  const data = encodeAbiParameters(
    parseAbiParameters("uint256 tokenIn, uint256 grossQmsOut, uint256 fee, uint256 netQmsOut"),
    [1000n, 90n, 0n, 90n],
  );
  return log(CURVE, topics, data, 2);
}

describe("QMS contract log decoding", () => {
  it("decodes the Factory TokenCreated event from the contract ABI", () => {
    const decoded = decodeChainLog(tokenCreatedLog(), FACTORY);

    expect(TOKEN_CREATED_TOPIC).toBe(tokenCreatedLog().topics[0]);
    expect(decoded).toMatchObject({
      eventName: "TokenCreated",
      address: FACTORY,
      blockNumber: 114967n,
      data: {
        token: TOKEN,
        curve: CURVE,
        creator: CREATOR,
        name: "Zonk Test Token",
        symbol: "ZTT",
        totalSupply: 1_000_000_000n * 10n ** 18n,
      },
    });
  });

  it("decodes actual TokensBought and TokensSold event fields", () => {
    const bought = decodeChainLog(tokensBoughtLog(), FACTORY);
    const sold = decodeChainLog(tokensSoldLog(), FACTORY);

    expect(TOKENS_BOUGHT_TOPIC).toBe(tokensBoughtLog().topics[0]);
    expect(TOKENS_SOLD_TOPIC).toBe(tokensSoldLog().topics[0]);
    expect(bought).toMatchObject({
      eventName: "TokensBought",
      data: {
        buyer: TRADER,
        grossQmsIn: 100n,
        netQmsIn: 99n,
        fee: 1n,
        tokenOut: 1000n,
      },
    });
    expect(sold).toMatchObject({
      eventName: "TokensSold",
      data: {
        seller: TRADER,
        tokenIn: 1000n,
        grossQmsOut: 90n,
        fee: 0n,
        netQmsOut: 90n,
      },
    });
  });

  it("rejects a TokenCreated log emitted by a different address", () => {
    expect(() => decodeChainLog(tokenCreatedLog(), CURVE)).toThrow(
      "TokenCreated log was emitted by an unexpected Factory address",
    );
  });

  it("deduplicates replayed logs by transaction hash and log index", () => {
    const event = decodeChainLog(tokenCreatedLog(), FACTORY);
    if (!event) {
      throw new Error("Expected TokenCreated event");
    }

    expect(deduplicateEvents([event, event])).toEqual([event]);
    expect(serializeEvent(event, 1_800_000_000n).event_data.totalSupply).toBe(
      (1_000_000_000n * 10n ** 18n).toString(),
    );
  });

  it("rejects conflicting payloads for a replayed event identity", () => {
    const event = decodeChainLog(tokensBoughtLog(), FACTORY);
    if (event?.eventName !== "TokensBought") {
      throw new Error("Expected TokensBought event");
    }

    const conflicting = {
      ...event,
      data: { ...event.data, grossQmsIn: 101n },
    };
    expect(() => deduplicateEvents([event, conflicting])).toThrow(
      "Conflicting RPC logs share event identity",
    );
  });
});
