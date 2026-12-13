import { describe, expect, it } from "vitest";
import { mergePendingToken, minimumOutput, validateTokenInput } from "./dapp-utils";

describe("mergePendingToken", () => {
  it("shows a newly created token before it is indexed", () => {
    const indexed = [{ address: "0x1111", name: "Indexed" }];
    const pending = { address: "0x2222", name: "Pending" };

    expect(mergePendingToken(indexed, pending)).toEqual([pending, ...indexed]);
  });

  it("does not duplicate a token once the indexer returns it", () => {
    const indexed = [{ address: "0xAbCd", name: "Indexed" }];
    const pending = { address: "0xabcd", name: "Pending" };

    expect(mergePendingToken(indexed, pending)).toBe(indexed);
  });
});

describe("minimumOutput", () => {
  it("applies slippage and rounds down to the smallest token unit", () => {
    expect(minimumOutput(BigInt(101), 100)).toBe(BigInt(99));
  });

  it("rejects zero output and out-of-range slippage", () => {
    expect(() => minimumOutput(BigInt(0), 100)).toThrow("greater than zero");
    expect(() => minimumOutput(BigInt(100), 10_000)).toThrow("between 0 and 99.99");
  });
});

describe("validateTokenInput", () => {
  it("trims valid token metadata", () => {
    expect(validateTokenInput("  Zonk Token ", " ZTT ")).toEqual({
      name: "Zonk Token",
      symbol: "ZTT",
    });
  });

  it("rejects empty and excessive metadata", () => {
    expect(() => validateTokenInput(" ", "ZTT")).toThrow("Token name");
    expect(() => validateTokenInput("Zonk", "LONGSYMBOL123")).toThrow("Token symbol");
  });
});
