export const SLIPPAGE_DENOMINATOR = BigInt(10_000);

export function mergePendingToken<T extends { address: string }>(
  indexedTokens: T[],
  pendingToken: T | null,
): T[] {
  if (
    !pendingToken ||
    indexedTokens.some(
      (token) => token.address.toLowerCase() === pendingToken.address.toLowerCase(),
    )
  ) {
    return indexedTokens;
  }
  return [pendingToken, ...indexedTokens];
}

export function minimumOutput(expectedOutput: bigint, slippageBps: number): bigint {
  if (expectedOutput <= BigInt(0)) {
    throw new Error("Expected output must be greater than zero.");
  }
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps >= 10_000) {
    throw new Error("Slippage must be between 0 and 99.99 percent.");
  }
  return (expectedOutput * BigInt(10_000 - slippageBps)) / SLIPPAGE_DENOMINATOR;
}

export function validateTokenInput(
  nameValue: string,
  symbolValue: string,
): {
  name: string;
  symbol: string;
} {
  const name = nameValue.trim();
  const symbol = symbolValue.trim();
  if (!name || name.length > 64) {
    throw new Error("Token name must be between 1 and 64 characters.");
  }
  if (!symbol || symbol.length > 12) {
    throw new Error("Token symbol must be between 1 and 12 characters.");
  }
  return { name, symbol };
}
