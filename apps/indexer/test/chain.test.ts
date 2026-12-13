import { custom } from "viem";
import { describe, expect, it } from "vitest";
import { createQmsPublicClient, validateQmsRpc } from "../src/chain";
import type { Env } from "../src/env";

const env: Env = {
  QMS_RPC_URL: "https://rpc.testnet.qms.finance",
  QMS_CHAIN_ID: "19480",
};

function chainIdTransport(response: string | Error) {
  return custom({
    request: async ({ method }) => {
      if (method !== "eth_chainId") {
        throw new Error(`Unexpected RPC method: ${method}`);
      }
      if (response instanceof Error) {
        throw response;
      }
      return response;
    },
  });
}

describe("QMS RPC validation", () => {
  it("accepts the expected remote chain ID", async () => {
    await expect(validateQmsRpc(env, chainIdTransport("0x4c18"))).resolves.toBeUndefined();
  });

  it("fails closed when the remote chain ID differs", async () => {
    await expect(validateQmsRpc(env, chainIdTransport("0x1"))).rejects.toThrow(
      "QMS Testnet chain ID mismatch: expected 19480, received 1",
    );
  });

  it("fails closed when the RPC request errors", async () => {
    await expect(
      validateQmsRpc(env, chainIdTransport(new Error("RPC unavailable"))),
    ).rejects.toThrow("RPC unavailable");
  });

  it.each([
    ["missing", undefined],
    ["malformed", "not a URL"],
    ["non-HTTPS", "http://rpc.testnet.qms.finance"],
  ])("rejects a %s RPC URL before sending a request", async (_label, rpcUrl) => {
    expect(() => createQmsPublicClient({ QMS_RPC_URL: rpcUrl })).toThrow(/QMS_RPC_URL/);
  });

  it("rejects a configured chain ID other than QMS Testnet", async () => {
    await expect(
      validateQmsRpc({ ...env, QMS_CHAIN_ID: "1" }, chainIdTransport("0x1")),
    ).rejects.toThrow("QMS_CHAIN_ID must be 19480");
  });
});
