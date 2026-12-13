import { describe, expect, it } from "vitest";
import { minimumOutput, validateTokenInput } from "./dapp-utils";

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
