import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpcClient, RpcClient, HttpHandler } = vi.hoisted(() => {
  const rpcClient = {
    getLatestBlock: vi.fn(),
    queryGlobalStateByStateHash: vi.fn(),
    getDictionaryItemByIdentifier: vi.fn(),
  };
  return {
    rpcClient,
    RpcClient: vi.fn(function () {
      return rpcClient;
    }),
    HttpHandler: vi.fn(function () {
      return {};
    }),
  };
});

vi.mock("casper-js-sdk", async importOriginal => ({
  ...(await importOriginal<typeof import("casper-js-sdk")>()),
  RpcClient,
  HttpHandler,
}));

import { readChainView } from "../../src/upto/facilitator/state";
import { cep18AllowanceKey, cep18BalanceKey, permit2NonceKey } from "../../src/chainstate";

const STATE_ROOT = "ab".repeat(32);
const PERMIT2 = "11".repeat(32);
const TOKEN = "22".repeat(32);
const PERMIT2_CONTRACT = "33".repeat(32);
const TOKEN_CONTRACT = "44".repeat(32);
const contracts = { permit2Package: PERMIT2, proxyPackage: "55".repeat(32) };
const owner = new Uint8Array([0x00, ...new Array(32).fill(0x66)]);

const packageValue = (hash: string) => ({
  storedValue: {
    contractPackage: {
      disabledVersions: [],
      versions: [
        {
          contractVersion: 1,
          protocolVersionMajor: 2,
          contractHash: { hash: { toHex: () => hash } },
        },
      ],
    },
  },
});
const uref = (name: string) => ({
  name,
  key: { uRef: { toPrefixedString: () => `uref-${name}-007` } },
});
const contractValue = (names: string[]) => ({
  storedValue: { contract: { namedKeys: names.map(uref) } },
});

const missing = () => ({
  sourceErr: { code: -32003, data: "value was not found in the global state" },
});
const u256 = (v: string) => ({ storedValue: { clValue: { ui256: { toString: () => v } } } });
const bool = (v: boolean) => ({ storedValue: { clValue: { bool: { getValue: () => v } } } });

type Identifier = { uRef?: { seedUref: string; dictionaryItemKey: string } };

function route(values: Record<string, unknown>) {
  rpcClient.getDictionaryItemByIdentifier.mockImplementation(
    async (_root: string, id: Identifier) => {
      const value = values[id.uRef!.seedUref];
      if (value instanceof Error || (value && "sourceErr" in (value as object))) throw value;
      return value;
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  rpcClient.getLatestBlock.mockResolvedValue({
    block: {
      stateRootHash: { toHex: () => STATE_ROOT },
      timestamp: { toMilliseconds: () => 1_700_000_123_456 },
      protocolVersion: "2.0.0",
    },
  });
  rpcClient.queryGlobalStateByStateHash.mockImplementation(async (_root: string, key: string) => {
    if (key === `hash-${PERMIT2}`) return packageValue(PERMIT2_CONTRACT);
    if (key === `hash-${TOKEN}`) return packageValue(TOKEN_CONTRACT);
    if (key === `hash-${PERMIT2_CONTRACT}`) return contractValue(["used_nonces"]);
    if (key === `hash-${TOKEN_CONTRACT}`) return contractValue(["allowances", "balances"]);
    throw new Error(`unexpected key ${key}`);
  });
});

describe("readChainView", () => {
  it("reads everything at one state root from one latest block", async () => {
    route({
      "uref-used_nonces-007": bool(true),
      "uref-allowances-007": u256("5"),
      "uref-balances-007": u256("7"),
    });
    const view = await readChainView("http://rpc", contracts, TOKEN, owner, 9n);
    expect(view).toEqual({
      chainTime: 1_700_000_123n,
      nonceUsed: true,
      allowance: 5n,
      balance: 7n,
    });
    expect(RpcClient).toHaveBeenCalledTimes(1);
    expect(rpcClient.getLatestBlock).toHaveBeenCalledTimes(1);
    for (const call of rpcClient.queryGlobalStateByStateHash.mock.calls) {
      expect(call[0]).toBe(STATE_ROOT);
    }
    const calls = rpcClient.getDictionaryItemByIdentifier.mock.calls;
    expect(calls).toHaveLength(3);
    for (const call of calls) expect(call[0]).toBe(STATE_ROOT);
    const keyFor = (seed: string) =>
      (calls.find(c => c[1].uRef.seedUref === seed)![1] as Identifier).uRef!.dictionaryItemKey;
    const spender = new Uint8Array([0x01, ...new Array(32).fill(0x11)]);
    expect(keyFor("uref-used_nonces-007")).toBe(permit2NonceKey(owner, 9n));
    expect(keyFor("uref-allowances-007")).toBe(cep18AllowanceKey(owner, spender));
    expect(keyFor("uref-balances-007")).toBe(cep18BalanceKey(owner));
  });

  it("treats missing items as unused and zero", async () => {
    route({
      "uref-used_nonces-007": missing() as never,
      "uref-allowances-007": missing() as never,
      "uref-balances-007": missing() as never,
    });
    const view = await readChainView("http://rpc", contracts, TOKEN, owner, 1n);
    expect(view).toMatchObject({ nonceUsed: false, allowance: 0n, balance: 0n });
  });

  it("rejects a used_nonces value that is not a Bool", async () => {
    route({
      "uref-used_nonces-007": u256("1"),
      "uref-allowances-007": u256("5"),
      "uref-balances-007": u256("7"),
    });
    await expect(readChainView("http://rpc", contracts, TOKEN, owner, 1n)).rejects.toThrow(
      "permit2 used_nonces: missing Bool value",
    );
  });

  it("prefixes a non-missing balances error", async () => {
    route({
      "uref-used_nonces-007": bool(false),
      "uref-allowances-007": u256("5"),
      "uref-balances-007": new Error("boom"),
    });
    await expect(readChainView("http://rpc", contracts, TOKEN, owner, 1n)).rejects.toThrow(
      "token balances: boom",
    );
  });

  it("prefixes a non-missing allowances error and a non-U256 value", async () => {
    route({
      "uref-used_nonces-007": bool(false),
      "uref-allowances-007": bool(true),
      "uref-balances-007": u256("7"),
    });
    await expect(readChainView("http://rpc", contracts, TOKEN, owner, 1n)).rejects.toThrow(
      "token allowances: missing U256 value",
    );
  });

  it("prefixes a non-missing used_nonces error", async () => {
    route({ "uref-used_nonces-007": new Error("down") });
    await expect(readChainView("http://rpc", contracts, TOKEN, owner, 1n)).rejects.toThrow(
      "permit2 used_nonces: down",
    );
  });

  it("fails with the permit2 prefix when the package is not a contract package", async () => {
    rpcClient.queryGlobalStateByStateHash.mockResolvedValue({ storedValue: {} });
    await expect(readChainView("http://rpc", contracts, TOKEN, owner, 1n)).rejects.toThrow(
      /^permit2: /,
    );
  });

  it("fails with the token prefix when the token package is not a contract package", async () => {
    rpcClient.queryGlobalStateByStateHash.mockImplementation(async (_r: string, key: string) =>
      key === `hash-${PERMIT2}`
        ? packageValue(PERMIT2_CONTRACT)
        : key === `hash-${PERMIT2_CONTRACT}`
          ? contractValue(["used_nonces"])
          : { storedValue: {} },
    );
    route({ "uref-used_nonces-007": bool(false) });
    await expect(readChainView("http://rpc", contracts, TOKEN, owner, 1n)).rejects.toThrow(
      /^token: /,
    );
  });
});
