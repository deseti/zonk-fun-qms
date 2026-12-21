"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createWalletClient,
  custom,
  formatUnits,
  getAddress,
  isAddress,
  parseEther,
  parseEventLogs,
  parseUnits,
  type Address,
  type Hash,
} from "viem";
import { checkApiReady, fetchRecentTrades, fetchTokenTrades, fetchTokens, type ApiToken, type ApiTrade } from "./api";
import {
  CURVE_ABI,
  FACTORY_ABI,
  FACTORY_ADDRESS,
  publicClient,
  QMS_TESTNET,
  TOKEN_ABI,
} from "./contracts";
import { mergePendingToken, minimumOutput, validateTokenInput } from "./dapp-utils";

const TOKEN_PAGE_SIZE = 24;
const DEFAULT_SLIPPAGE_BPS = 100;

type WalletContext = {
  account: Address;
  client: ReturnType<typeof createWalletClient>;
};

type CreatedToken = {
  indexingPending: true;
} & ApiToken;

type CurveState = {
  currentTokenReserve: bigint;
  curveQmsReserve: bigint;
  virtualTokenReserve: bigint;
  virtualQmsReserve: bigint;
  accruedFees: bigint;
};

type Holding = { token: ApiToken; balance: bigint };

type TradeQuote = {
  output: bigint;
  fee: bigint;
};

type TransactionSuccess = {
  label: string;
  hash: Hash;
  blockNumber: string;
  token?: {
    address: Address;
    name: string;
    symbol: string;
  };
};

function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function formatAmount(value: bigint, decimals: number, precision = 6): string {
  const formatted = formatUnits(value, decimals);
  const [whole, fraction = ""] = formatted.split(".");
  const trimmedFraction = fraction.slice(0, precision).replace(/0+$/, "");
  return trimmedFraction ? `${whole}.${trimmedFraction}` : whole;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));
}

function transactionUrl(hash: string): string {
  return `${QMS_TESTNET.blockExplorers.default.url}/tx/${hash}`;
}

function addressUrl(address: string): string {
  return `${QMS_TESTNET.blockExplorers.default.url}/address/${address}`;
}

function rpcCode(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  const code = error.code;
  return typeof code === "number" ? code : undefined;
}

function userFacingError(error: unknown): string {
  if (rpcCode(error) === 4001) {
    return "The request was rejected in your wallet.";
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "The request could not be completed. Check your wallet and try again.";
}

async function switchToQmsTestnet(): Promise<void> {
  const provider = window.ethereum;
  if (!provider) {
    throw new Error("No browser wallet was found. Install a wallet to continue.");
  }

  const currentChainId = await provider.request({ method: "eth_chainId" });
  if (typeof currentChainId !== "string") {
    throw new Error("The wallet returned an invalid network identifier.");
  }
  if (BigInt(currentChainId) === BigInt(QMS_TESTNET.id)) {
    return;
  }

  const chainIdHex = `0x${QMS_TESTNET.id.toString(16)}`;
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chainIdHex }],
    });
  } catch (error) {
    if (rpcCode(error) !== 4902) {
      throw error;
    }
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: chainIdHex,
          chainName: QMS_TESTNET.name,
          nativeCurrency: QMS_TESTNET.nativeCurrency,
          rpcUrls: [QMS_TESTNET.rpcUrls.default.http[0]],
          blockExplorerUrls: [QMS_TESTNET.blockExplorers.default.url],
        },
      ],
    });
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chainIdHex }],
    });
  }
}

async function getWalletContext(): Promise<WalletContext> {
  const provider = window.ethereum;
  if (!provider) {
    throw new Error("No browser wallet was found. Install a wallet to continue.");
  }

  const chainId = await provider.request({ method: "eth_chainId" });
  if (typeof chainId !== "string" || BigInt(chainId) !== BigInt(QMS_TESTNET.id)) {
    throw new Error("Switch your wallet to QMS Testnet before sending a transaction.");
  }

  const accounts = await provider.request({ method: "eth_accounts" });
  if (
    !Array.isArray(accounts) ||
    typeof accounts[0] !== "string" ||
    !isAddress(accounts[0], { strict: false })
  ) {
    throw new Error("Connect a wallet account before sending a transaction.");
  }

  const account = getAddress(accounts[0]);
  return {
    account,
    client: createWalletClient({
      account,
      chain: QMS_TESTNET,
      transport: custom(provider),
    }),
  };
}

function TokenCard({ token, onSelect }: { token: ApiToken; onSelect: () => void }) {
  return (
    <button
      className="group rounded-2xl border border-white/10 bg-slate-900 p-5 text-left transition hover:-translate-y-0.5 hover:border-lime-300/50 hover:bg-slate-900/80 focus-visible:outline-2 focus-visible:outline-lime-300"
      onClick={onSelect}
      type="button"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-lime-300/15 font-bold text-lime-200">
            {token.symbol.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-lg font-semibold text-white">{token.name}</h3>
            <p className="text-sm font-medium text-lime-200">${token.symbol}</p>
          </div>
        </div>
        <span className="rounded-full border border-lime-300/20 px-2.5 py-1 text-[10px] font-semibold tracking-wider text-lime-200">
          {"indexingPending" in token && token.indexingPending ? "INDEXING" : "TESTNET"}
        </span>
      </div>
      <dl className="mt-5 grid gap-3 border-t border-white/10 pt-4 text-xs">
        <div className="flex items-center justify-between gap-3">
          <dt className="text-slate-400">Token address</dt>
          <dd className="font-mono text-slate-200">{shortenAddress(token.address)}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-slate-400">Creator</dt>
          <dd className="font-mono text-slate-200">{shortenAddress(token.creatorAddress)}</dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-slate-400">Created</dt>
          <dd className="text-slate-300">Block {BigInt(token.blockNumber).toLocaleString("en")}</dd>
        </div>
      </dl>
      <span className="mt-5 inline-flex text-sm font-semibold text-lime-200 group-hover:text-lime-100">
        Open token{" "}
        <span aria-hidden="true" className="ml-1">
          →
        </span>
      </span>
    </button>
  );
}

export default function Dapp() {
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [hasMoreTokens, setHasMoreTokens] = useState(false);
  const [loadingTokens, setLoadingTokens] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [apiReady, setApiReady] = useState(false);
  const [apiError, setApiError] = useState("");
  const [selectedToken, setSelectedToken] = useState<ApiToken | null>(null);
  const [trades, setTrades] = useState<ApiTrade[]>([]);
  const [tradesError, setTradesError] = useState("");
  const [loadingTrades, setLoadingTrades] = useState(false);
  const [walletAddress, setWalletAddress] = useState<Address | null>(null);
  const [walletError, setWalletError] = useState("");
  const [qmsBalance, setQmsBalance] = useState<bigint | null>(null);
  const [tokenBalance, setTokenBalance] = useState<bigint | null>(null);
  const [tokenDecimals, setTokenDecimals] = useState(18);
  const [view, setView] = useState<"explore" | "create" | "portfolio">("explore");
  const [curveState, setCurveState] = useState<CurveState | null>(null);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [createdByWallet, setCreatedByWallet] = useState<ApiToken[]>([]);
  const [walletTrades, setWalletTrades] = useState<ApiTrade[]>([]);
  const [loadingPortfolio, setLoadingPortfolio] = useState(false);
  const [portfolioError, setPortfolioError] = useState("");
  const [tokenName, setTokenName] = useState("");
  const [tokenSymbol, setTokenSymbol] = useState("");
  const [createdToken, setCreatedToken] = useState<CreatedToken | null>(null);
  const [buyAmount, setBuyAmount] = useState("");
  const [sellAmount, setSellAmount] = useState("");
  const [buyQuote, setBuyQuote] = useState<TradeQuote | null>(null);
  const [sellQuote, setSellQuote] = useState<TradeQuote | null>(null);
  const [slippageBps, setSlippageBps] = useState(DEFAULT_SLIPPAGE_BPS);
  const [pendingAction, setPendingAction] = useState("");
  const [actionError, setActionError] = useState("");
  const [latestTransaction, setLatestTransaction] = useState<{
    label: string;
    hash: Hash;
  } | null>(null);
  const [transactionSuccess, setTransactionSuccess] = useState<TransactionSuccess | null>(null);

  const refreshTokens = useCallback(async () => {
    setLoadingTokens(true);
    setApiError("");
    try {
      await checkApiReady();
      const page = await fetchTokens(0, TOKEN_PAGE_SIZE);
      setTokens(page.data);
      setHasMoreTokens(page.hasMore);
      setApiReady(true);
    } catch (error) {
      setApiReady(false);
      setApiError(userFacingError(error));
    } finally {
      setLoadingTokens(false);
    }
  }, []);

  const loadMoreTokens = useCallback(async () => {
    if (loadingMore) {
      return;
    }
    setLoadingMore(true);
    setApiError("");
    try {
      const page = await fetchTokens(tokens.length, TOKEN_PAGE_SIZE);
      setTokens((current) => [...current, ...page.data]);
      setHasMoreTokens(page.hasMore);
    } catch (error) {
      setApiError(userFacingError(error));
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, tokens.length]);

  const refreshWallet = useCallback(async () => {
    const provider = window.ethereum;
    if (!provider) {
      return;
    }
    try {
      const [accounts, chainId] = await Promise.all([
        provider.request({ method: "eth_accounts" }),
        provider.request({ method: "eth_chainId" }),
      ]);
      if (!Array.isArray(accounts) || typeof chainId !== "string") {
        return;
      }
      const account =
        typeof accounts[0] === "string" && isAddress(accounts[0], { strict: false })
          ? getAddress(accounts[0])
          : null;
      if (BigInt(chainId) !== BigInt(QMS_TESTNET.id)) {
        setWalletAddress(null);
        setWalletError(account ? "Your wallet is connected to the wrong network." : "");
        return;
      }
      setWalletAddress(account);
      setWalletError("");
    } catch {
      setWalletAddress(null);
      setWalletError("Wallet status could not be checked. Reconnect your wallet.");
    }
  }, []);

  const refreshBalances = useCallback(
    async (account: Address | null = walletAddress) => {
      const nativeBalanceRequest: Promise<bigint | null> = account
        ? publicClient.getBalance({ address: account })
        : Promise.resolve(null);
      const tokenInfoRequest: Promise<[number, bigint | null] | null> = selectedToken
        ? Promise.all([
            publicClient.readContract({
              address: selectedToken.address,
              abi: TOKEN_ABI,
              functionName: "decimals",
            }),
            account
              ? publicClient.readContract({
                  address: selectedToken.address,
                  abi: TOKEN_ABI,
                  functionName: "balanceOf",
                  args: [account],
                })
              : Promise.resolve(null),
          ])
        : Promise.resolve(null);
      const [nativeBalance, tokenInfo] = await Promise.allSettled([
        nativeBalanceRequest,
        tokenInfoRequest,
      ]);
      setQmsBalance(nativeBalance.status === "fulfilled" ? nativeBalance.value : null);
      if (tokenInfo.status === "fulfilled" && tokenInfo.value) {
        setTokenDecimals(Number(tokenInfo.value[0]));
        setTokenBalance(tokenInfo.value[1]);
      } else {
        setTokenBalance(null);
      }
    },
    [selectedToken, walletAddress],
  );

  useEffect(() => {
    void refreshTokens();
  }, [refreshTokens]);

  useEffect(() => {
    const provider = window.ethereum;
    if (!provider) {
      return;
    }
    const handleChange = () => {
      void refreshWallet();
    };
    provider.on("accountsChanged", handleChange);
    provider.on("chainChanged", handleChange);
    void refreshWallet();
    return () => {
      provider.removeListener("accountsChanged", handleChange);
      provider.removeListener("chainChanged", handleChange);
    };
  }, [refreshWallet]);

  useEffect(() => {
    void refreshBalances();
  }, [refreshBalances]);

  useEffect(() => {
    if (!selectedToken) {
      setTrades([]);
      setTokenBalance(null);
      setBuyQuote(null);
      setSellQuote(null);
      return;
    }
    const controller = new AbortController();
    let active = true;
    setLoadingTrades(true);
    setTradesError("");
    void fetchTokenTrades(selectedToken.address, controller.signal)
      .then((result) => {
        if (active) {
          setTrades(result);
        }
      })
      .catch((error: unknown) => {
        if (active && !controller.signal.aborted) {
          setTradesError(userFacingError(error));
        }
      })
      .finally(() => {
        if (active) {
          setLoadingTrades(false);
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [selectedToken]);

  useEffect(() => {
    if (!selectedToken) {
      setCurveState(null);
      return;
    }
    let active = true;
    const curve = selectedToken.curveAddress;
    void Promise.all([
      publicClient.readContract({ address: curve, abi: CURVE_ABI, functionName: "currentTokenReserve" }),
      publicClient.readContract({ address: curve, abi: CURVE_ABI, functionName: "curveQmsReserve" }),
      publicClient.readContract({ address: curve, abi: CURVE_ABI, functionName: "virtualTokenReserve" }),
      publicClient.readContract({ address: curve, abi: CURVE_ABI, functionName: "virtualQmsReserve" }),
      publicClient.readContract({ address: curve, abi: CURVE_ABI, functionName: "accruedFees" }),
    ])
      .then(([currentTokenReserve, curveQmsReserve, virtualTokenReserve, virtualQmsReserve, accruedFees]) => {
        if (active) {
          setCurveState({ currentTokenReserve, curveQmsReserve, virtualTokenReserve, virtualQmsReserve, accruedFees });
        }
      })
      .catch(() => {
        if (active) setCurveState(null);
      });
    return () => {
      active = false;
    };
  }, [selectedToken]);

  useEffect(() => {
    if (view !== "portfolio" || !walletAddress) {
      return;
    }
    let active = true;
    setLoadingPortfolio(true);
    setPortfolioError("");
    void (async () => {
      try {
        const all: ApiToken[] = [];
        for (let offset = 0; offset < 2000; offset += 100) {
          const page = await fetchTokens(offset, 100);
          all.push(...page.data);
          if (!page.hasMore) break;
        }
        const mine = all.filter(
          (token) => token.creatorAddress.toLowerCase() === walletAddress.toLowerCase(),
        );
        const found: Holding[] = [];
        for (let i = 0; i < all.length; i += 40) {
          const chunk = all.slice(i, i + 40);
          const results = await Promise.allSettled(
            chunk.map((token) =>
              publicClient.readContract({
                address: token.address,
                abi: TOKEN_ABI,
                functionName: "balanceOf",
                args: [walletAddress],
              }),
            ),
          );
          results.forEach((result, index) => {
            if (result.status === "fulfilled" && result.value > BigInt(0)) {
              found.push({ token: chunk[index], balance: result.value });
            }
          });
        }
        const recentPages = await Promise.all(
          [0, 100, 200, 300, 400, 500, 600, 700, 800, 900].map((offset) =>
            fetchRecentTrades(offset, 100).catch(() => [] as ApiTrade[]),
          ),
        );
        const myTrades = recentPages
          .flat()
          .filter((trade) => trade.traderAddress.toLowerCase() === walletAddress.toLowerCase());
        if (active) {
          setHoldings(found);
          setCreatedByWallet(mine);
          setWalletTrades(myTrades);
        }
      } catch (error) {
        if (active) setPortfolioError(userFacingError(error));
      } finally {
        if (active) setLoadingPortfolio(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [view, walletAddress]);

  const walletLabel = useMemo(() => {
    if (!walletAddress) {
      return "Connect wallet";
    }
    return shortenAddress(walletAddress);
  }, [walletAddress]);

  const marketTokens = useMemo(
    () => mergePendingToken(tokens, createdToken),
    [createdToken, tokens],
  );

  useEffect(() => {
    if (!transactionSuccess) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setTransactionSuccess(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [transactionSuccess]);

  async function connectWallet() {
    setWalletError("");
    try {
      const provider = window.ethereum;
      if (!provider) {
        throw new Error("No browser wallet was found. Install a wallet to continue.");
      }
      const accounts = await provider.request({ method: "eth_requestAccounts" });
      if (
        !Array.isArray(accounts) ||
        typeof accounts[0] !== "string" ||
        !isAddress(accounts[0], { strict: false })
      ) {
        throw new Error("The wallet did not return a valid account.");
      }
      await switchToQmsTestnet();
      await refreshWallet();
    } catch (error) {
      setWalletError(userFacingError(error));
    }
  }

  async function requireWallet(): Promise<WalletContext> {
    const wallet = await getWalletContext();
    if (!walletAddress || wallet.account.toLowerCase() !== walletAddress.toLowerCase()) {
      setWalletAddress(wallet.account);
    }
    return wallet;
  }

  async function createToken() {
    setActionError("");
    setLatestTransaction(null);
    setTransactionSuccess(null);
    try {
      const input = validateTokenInput(tokenName, tokenSymbol);
      const wallet = await requireWallet();
      setPendingAction("Waiting for token creation confirmation…");
      const { request } = await publicClient.simulateContract({
        account: wallet.account,
        address: FACTORY_ADDRESS,
        abi: FACTORY_ABI,
        functionName: "createToken",
        args: [input.name, input.symbol],
      });
      const hash = await wallet.client.writeContract(request);
      setLatestTransaction({ label: "Token creation submitted", hash });
      setPendingAction("Waiting for the token creation transaction…");
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") {
        throw new Error("The token creation transaction reverted.");
      }
      const event = parseEventLogs({
        abi: FACTORY_ABI,
        logs: receipt.logs,
        eventName: "TokenCreated",
      })[0];
      if (!event) {
        throw new Error("The transaction succeeded but no TokenCreated event was found.");
      }
      if (event.logIndex === null) {
        throw new Error("The token creation event is missing its log index.");
      }
      setLatestTransaction({ label: "Token creation confirmed", hash });
      setTransactionSuccess({
        label: "Token created successfully",
        hash,
        blockNumber: receipt.blockNumber.toString(),
        token: {
          address: event.args.token,
          name: event.args.name,
          symbol: event.args.symbol,
        },
      });
      setCreatedToken({
        address: event.args.token,
        curveAddress: event.args.curve,
        creatorAddress: event.args.creator,
        factoryAddress: FACTORY_ADDRESS,
        name: event.args.name,
        symbol: event.args.symbol,
        totalSupply: event.args.totalSupply.toString(),
        transactionHash: hash,
        logIndex: event.logIndex.toString(),
        blockNumber: receipt.blockNumber.toString(),
        createdAt: new Date().toISOString(),
        indexingPending: true,
      });
      setTokenName("");
      setTokenSymbol("");
      setView("explore");
      await refreshBalances(wallet.account);
      await refreshTokens();
    } catch (error) {
      setActionError(userFacingError(error));
    } finally {
      setPendingAction("");
    }
  }

  async function quoteBuy() {
    setActionError("");
    setBuyQuote(null);
    try {
      if (!selectedToken) {
        throw new Error("Select a token before requesting a quote.");
      }
      const amount = parseEther(buyAmount);
      if (amount <= BigInt(0)) {
        throw new Error("Enter a QMS amount greater than zero.");
      }
      const [output, fee] = await publicClient.readContract({
        address: selectedToken.curveAddress,
        abi: CURVE_ABI,
        functionName: "quoteBuy",
        args: [amount],
      });
      setBuyQuote({ output, fee });
    } catch (error) {
      setActionError(userFacingError(error));
    }
  }

  async function buyTokens() {
    setActionError("");
    setLatestTransaction(null);
    setTransactionSuccess(null);
    try {
      if (!selectedToken) {
        throw new Error("Select a token before buying.");
      }
      const amount = parseEther(buyAmount);
      if (amount <= BigInt(0)) {
        throw new Error("Enter a QMS amount greater than zero.");
      }
      const wallet = await requireWallet();
      const [output] = await publicClient.readContract({
        address: selectedToken.curveAddress,
        abi: CURVE_ABI,
        functionName: "quoteBuy",
        args: [amount],
      });
      const minOut = minimumOutput(output, slippageBps);
      setPendingAction("Waiting for buy confirmation…");
      const { request } = await publicClient.simulateContract({
        account: wallet.account,
        address: selectedToken.curveAddress,
        abi: CURVE_ABI,
        functionName: "buy",
        args: [minOut],
        value: amount,
      });
      const hash = await wallet.client.writeContract(request);
      setLatestTransaction({ label: "Buy submitted", hash });
      setPendingAction("Waiting for the buy transaction…");
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") {
        throw new Error("The buy transaction reverted.");
      }
      setLatestTransaction({ label: "Buy confirmed", hash });
      setTransactionSuccess({
        label: `Buy of ${selectedToken.symbol} confirmed`,
        hash,
        blockNumber: receipt.blockNumber.toString(),
      });
      setBuyAmount("");
      setBuyQuote(null);
      await refreshWallet();
      await refreshBalances(wallet.account);
      await refreshTokens();
    } catch (error) {
      setActionError(userFacingError(error));
    } finally {
      setPendingAction("");
    }
  }

  async function quoteSell() {
    setActionError("");
    setSellQuote(null);
    try {
      if (!selectedToken) {
        throw new Error("Select a token before requesting a quote.");
      }
      const amount = parseUnits(sellAmount, tokenDecimals);
      if (amount <= BigInt(0)) {
        throw new Error("Enter a token amount greater than zero.");
      }
      const [output, fee] = await publicClient.readContract({
        address: selectedToken.curveAddress,
        abi: CURVE_ABI,
        functionName: "quoteSell",
        args: [amount],
      });
      setSellQuote({ output, fee });
    } catch (error) {
      setActionError(userFacingError(error));
    }
  }

  async function sellTokens() {
    setActionError("");
    setLatestTransaction(null);
    setTransactionSuccess(null);
    try {
      if (!selectedToken) {
        throw new Error("Select a token before selling.");
      }
      const amount = parseUnits(sellAmount, tokenDecimals);
      if (amount <= BigInt(0)) {
        throw new Error("Enter a token amount greater than zero.");
      }
      const wallet = await requireWallet();
      const [output] = await publicClient.readContract({
        address: selectedToken.curveAddress,
        abi: CURVE_ABI,
        functionName: "quoteSell",
        args: [amount],
      });
      const minOut = minimumOutput(output, slippageBps);
      const allowance = await publicClient.readContract({
        address: selectedToken.address,
        abi: TOKEN_ABI,
        functionName: "allowance",
        args: [wallet.account, selectedToken.curveAddress],
      });

      if (allowance < amount) {
        setPendingAction("Approve the exact token amount in your wallet…");
        const approval = await publicClient.simulateContract({
          account: wallet.account,
          address: selectedToken.address,
          abi: TOKEN_ABI,
          functionName: "approve",
          args: [selectedToken.curveAddress, amount],
        });
        const approvalHash = await wallet.client.writeContract(approval.request);
        setLatestTransaction({ label: "Token approval submitted", hash: approvalHash });
        setPendingAction("Waiting for token approval…");
        const approvalReceipt = await publicClient.waitForTransactionReceipt({
          hash: approvalHash,
        });
        if (approvalReceipt.status !== "success") {
          throw new Error("The token approval transaction reverted.");
        }
      }

      setPendingAction("Confirm the sell transaction in your wallet…");
      const sell = await publicClient.simulateContract({
        account: wallet.account,
        address: selectedToken.curveAddress,
        abi: CURVE_ABI,
        functionName: "sell",
        args: [amount, minOut],
      });
      const hash = await wallet.client.writeContract(sell.request);
      setLatestTransaction({ label: "Sell submitted", hash });
      setPendingAction("Waiting for the sell transaction…");
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") {
        throw new Error("The sell transaction reverted.");
      }
      setLatestTransaction({ label: "Sell confirmed", hash });
      setTransactionSuccess({
        label: `Sell of ${selectedToken.symbol} confirmed`,
        hash,
        blockNumber: receipt.blockNumber.toString(),
      });
      setSellAmount("");
      setSellQuote(null);
      await refreshWallet();
      await refreshBalances(wallet.account);
      await refreshTokens();
    } catch (error) {
      setActionError(userFacingError(error));
    } finally {
      setPendingAction("");
    }
  }

  const selectedTradeRows = trades.map((trade) => (
    <tr className="border-t border-white/10" key={`${trade.transactionHash}:${trade.logIndex}`}>
      <td className="py-3 pr-4">
        <span
          className={
            trade.side === "buy"
              ? "rounded-full bg-lime-300/10 px-2.5 py-1 text-xs font-semibold text-lime-200"
              : "rounded-full bg-rose-300/10 px-2.5 py-1 text-xs font-semibold text-rose-200"
          }
        >
          {trade.side.toUpperCase()}
        </span>
      </td>
      <td className="py-3 pr-4 font-mono text-xs text-slate-300">
        {formatAmount(BigInt(trade.tokenAmount), tokenDecimals)} {selectedToken?.symbol}
      </td>
      <td className="py-3 pr-4 font-mono text-xs text-slate-300">
        {formatAmount(BigInt(trade.qmsNetAmount), 18)} QMS
      </td>
      <td className="py-3 pr-4 text-xs text-slate-400">{formatDate(trade.timestamp)}</td>
      <td className="py-3 text-right">
        <a
          className="font-mono text-xs text-lime-200 hover:text-lime-100"
          href={transactionUrl(trade.transactionHash)}
          rel="noreferrer"
          target="_blank"
        >
          {shortenAddress(trade.transactionHash)}
        </a>
      </td>
    </tr>
  ));

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-7xl px-5 py-5 sm:px-8 sm:py-7">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5">
          <a aria-label="Zonk.fun home" className="text-xl font-bold tracking-tight" href="/">
            zonk<span className="text-lime-300">.fun</span>
          </a>
          <nav aria-label="Main navigation" className="flex items-center gap-2 sm:gap-5">
            <button
              className="px-2 py-2 text-sm font-medium text-slate-300 hover:text-white"
              onClick={() => {
                setSelectedToken(null);
                setView("explore");
              }}
              type="button"
            >
              Explore
            </button>
            <button
              className="px-2 py-2 text-sm font-medium text-slate-300 hover:text-white"
              onClick={() => {
                setSelectedToken(null);
                setView("create");
              }}
              type="button"
            >
              Create token
            </button>
            <button
              className="px-2 py-2 text-sm font-medium text-slate-300 hover:text-white"
              onClick={() => {
                setSelectedToken(null);
                setView("portfolio");
              }}
              type="button"
            >
              Portfolio
            </button>
            <a
              className="px-2 py-2 text-sm font-medium text-slate-300 hover:text-white"
              href="https://stats.zonk.fun"
              rel="noreferrer"
              target="_blank"
            >
              Stats ↗
            </a>
            <button
              className="rounded-full border border-lime-300/50 bg-lime-300 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-lime-200"
              onClick={() => void connectWallet()}
              type="button"
            >
              {walletLabel}
            </button>
          </nav>
        </header>

        {transactionSuccess && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
            <section
              aria-labelledby="transaction-success-title"
              aria-modal="true"
              className="w-full max-w-lg rounded-3xl border border-lime-300/30 bg-slate-900 p-6 shadow-2xl sm:p-8"
              role="dialog"
            >
              <span className="inline-flex size-12 items-center justify-center rounded-full bg-lime-300/15 text-2xl font-bold text-lime-200">
                ✓
              </span>
              <p className="mt-5 text-xs font-semibold uppercase tracking-[0.2em] text-lime-300">
                Confirmed on QMS Testnet
              </p>
              <h2
                className="mt-2 text-2xl font-semibold text-white"
                id="transaction-success-title"
              >
                Transaction successful
              </h2>
              <p className="mt-2 text-sm text-slate-300">{transactionSuccess.label}</p>
              <p className="mt-3 text-xs text-slate-400">
                Confirmed in block {transactionSuccess.blockNumber}
              </p>
              {transactionSuccess.token && (
                <div className="mt-4 rounded-xl border border-white/10 bg-slate-950 p-4">
                  <p className="text-sm font-semibold text-white">
                    {transactionSuccess.token.name} (${transactionSuccess.token.symbol})
                  </p>
                  <p className="mt-1 break-all font-mono text-xs text-slate-300">
                    {transactionSuccess.token.address}
                  </p>
                </div>
              )}
              <a
                className="mt-5 inline-block text-sm font-semibold text-lime-200 hover:text-lime-100"
                href={transactionUrl(transactionSuccess.hash)}
                rel="noreferrer"
                target="_blank"
              >
                View transaction on QMSScan ↗
              </a>
              <p className="mt-2 break-all font-mono text-xs text-slate-500">
                {transactionSuccess.hash}
              </p>
              {transactionSuccess.token && (
                <a
                  className="mt-3 inline-block text-sm font-semibold text-lime-200 hover:text-lime-100"
                  href={addressUrl(transactionSuccess.token.address)}
                  rel="noreferrer"
                  target="_blank"
                >
                  View token on QMSScan ↗
                </a>
              )}
              <button
                autoFocus
                className="mt-6 w-full rounded-full bg-lime-300 px-5 py-3 font-semibold text-slate-950 transition hover:bg-lime-200"
                onClick={() => setTransactionSuccess(null)}
                type="button"
              >
                Close
              </button>
            </section>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 rounded-full border border-lime-300/20 bg-lime-300/5 px-3 py-1.5 text-xs font-semibold tracking-wide text-lime-200">
            <span className="size-2 rounded-full bg-lime-300" />
            QMS TESTNET · CHAIN {QMS_TESTNET.id}
          </span>
          <a
            className="text-xs font-medium text-slate-400 hover:text-lime-200"
            href={addressUrl(FACTORY_ADDRESS)}
            rel="noreferrer"
            target="_blank"
          >
            Factory {shortenAddress(FACTORY_ADDRESS)} ↗
          </a>
        </div>

        {walletError && (
          <div className="mt-4 rounded-xl border border-amber-300/20 bg-amber-300/5 px-4 py-3 text-sm text-amber-100">
            {walletError}
          </div>
        )}

        {apiError && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/20 bg-amber-300/5 px-4 py-3 text-sm text-amber-100">
            <span>Indexed market data is unavailable: {apiError}</span>
            <button
              className="font-semibold underline underline-offset-2"
              onClick={() => void refreshTokens()}
              type="button"
            >
              Retry
            </button>
          </div>
        )}

        {createdToken && (
          <div className="mt-4 rounded-xl border border-lime-300/30 bg-lime-300/5 px-4 py-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-lime-100">
                  {createdToken.name} (${createdToken.symbol}) was created on QMS Testnet.
                </p>
                <p className="mt-1 text-xs text-slate-300">
                  It is shown in the market now and will sync with indexed data shortly.
                </p>
                <a
                  className="mt-2 inline-block font-mono text-xs text-lime-200 hover:text-lime-100"
                  href={addressUrl(createdToken.address)}
                  rel="noreferrer"
                  target="_blank"
                >
                  Token {createdToken.address} ↗
                </a>
                <p className="mt-1 font-mono text-xs text-slate-400">
                  Curve {createdToken.curveAddress}
                </p>
              </div>
              <a
                className="text-xs font-semibold text-lime-200 hover:text-lime-100"
                href={transactionUrl(createdToken.transactionHash)}
                rel="noreferrer"
                target="_blank"
              >
                View transaction ↗
              </a>
            </div>
          </div>
        )}

        {latestTransaction && (
          <div className="mt-4 rounded-xl border border-white/10 bg-slate-900 px-4 py-3 text-sm">
            <span className="mr-2 text-slate-300">{latestTransaction.label}</span>
            <a
              className="font-mono text-xs text-lime-200 hover:text-lime-100"
              href={transactionUrl(latestTransaction.hash)}
              rel="noreferrer"
              target="_blank"
            >
              {shortenAddress(latestTransaction.hash)} ↗
            </a>
          </div>
        )}

        {view === "portfolio" ? (
          <section className="py-10 sm:py-14">
            <p className="text-sm font-semibold uppercase tracking-[0.2em] text-lime-300">Your dashboard</p>
            <h1 className="mt-4 text-4xl font-semibold tracking-tight">Portfolio</h1>
            {!walletAddress ? (
              <div className="mt-8 rounded-3xl border border-white/10 bg-slate-900 p-6 sm:p-8">
                <p className="text-slate-300">Connect your wallet to see the tokens you hold, the tokens you created, and your recent trades.</p>
                <button className="mt-5 rounded-full bg-lime-300 px-5 py-3 font-semibold text-slate-950 hover:bg-lime-200" onClick={() => void connectWallet()} type="button">
                  Connect wallet
                </button>
              </div>
            ) : (
              <>
                <p className="mt-3 font-mono text-sm text-slate-400">{walletAddress}</p>
                {portfolioError && <p className="mt-5 rounded-xl border border-amber-300/20 bg-amber-300/5 px-4 py-3 text-sm text-amber-100">{portfolioError}</p>}
                {loadingPortfolio ? (
                  <p aria-live="polite" className="py-16 text-center text-sm text-slate-400">Loading your holdings from QMS Testnet…</p>
                ) : (
                  <>
                    <h2 className="mt-10 text-2xl font-semibold">Holdings ({holdings.length})</h2>
                    {holdings.length === 0 ? (
                      <p className="mt-4 rounded-2xl border border-dashed border-white/15 px-5 py-8 text-sm text-slate-400">This wallet does not hold any Zonk.fun tokens yet.</p>
                    ) : (
                      <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                        {holdings.map(({ token, balance }) => (
                          <button className="rounded-2xl border border-white/10 bg-slate-900 p-5 text-left transition hover:border-lime-300/50" key={token.address} onClick={() => { setSelectedToken(token); setView("explore"); }} type="button">
                            <p className="text-lg font-semibold text-white">{token.name} <span className="text-sm text-lime-200">${token.symbol}</span></p>
                            <p className="mt-3 font-mono text-sm text-slate-200">{formatAmount(balance, 18, 2)} {token.symbol}</p>
                            <p className="mt-1 font-mono text-xs text-slate-500">{shortenAddress(token.address)}</p>
                          </button>
                        ))}
                      </div>
                    )}
                    <h2 className="mt-12 text-2xl font-semibold">Created by you ({createdByWallet.length})</h2>
                    {createdByWallet.length === 0 ? (
                      <p className="mt-4 rounded-2xl border border-dashed border-white/15 px-5 py-8 text-sm text-slate-400">This wallet has not created any tokens yet.</p>
                    ) : (
                      <div className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                        {createdByWallet.map((token) => (
                          <TokenCard key={token.address} onSelect={() => { setSelectedToken(token); setView("explore"); }} token={token} />
                        ))}
                      </div>
                    )}
                    <h2 className="mt-12 text-2xl font-semibold">Your recent trades ({walletTrades.length})</h2>
                    <p className="mt-2 text-sm text-slate-400">Found in the latest 1,000 indexed trades across Zonk.fun.</p>
                    {walletTrades.length === 0 ? (
                      <p className="mt-4 rounded-2xl border border-dashed border-white/15 px-5 py-8 text-sm text-slate-400">No recent trades from this wallet in the latest indexed activity.</p>
                    ) : (
                      <div className="mt-5 overflow-x-auto rounded-3xl border border-white/10 bg-slate-900 p-6">
                        <table className="w-full min-w-[640px] text-left">
                          <thead>
                            <tr className="text-[11px] uppercase tracking-wider text-slate-500">
                              <th className="pb-3 pr-4 font-medium">Side</th>
                              <th className="pb-3 pr-4 font-medium">Token</th>
                              <th className="pb-3 pr-4 font-medium">Token amount</th>
                              <th className="pb-3 pr-4 font-medium">Net QMS</th>
                              <th className="pb-3 pr-4 font-medium">Time (UTC)</th>
                              <th className="pb-3 text-right font-medium">Transaction</th>
                            </tr>
                          </thead>
                          <tbody>
                            {walletTrades.map((trade) => (
                              <tr className="border-t border-white/10" key={`${trade.transactionHash}:${trade.logIndex}`}>
                                <td className="py-3 pr-4">
                                  <span className={trade.side === "buy" ? "rounded-full bg-lime-300/10 px-2.5 py-1 text-xs font-semibold text-lime-200" : "rounded-full bg-rose-300/10 px-2.5 py-1 text-xs font-semibold text-rose-200"}>
                                    {trade.side.toUpperCase()}
                                  </span>
                                </td>
                                <td className="py-3 pr-4 font-mono text-xs text-slate-300">{shortenAddress(trade.tokenAddress)}</td>
                                <td className="py-3 pr-4 font-mono text-xs text-slate-300">{formatAmount(BigInt(trade.tokenAmount), 18, 2)}</td>
                                <td className="py-3 pr-4 font-mono text-xs text-slate-300">{formatAmount(BigInt(trade.qmsNetAmount), 18)} QMS</td>
                                <td className="py-3 pr-4 text-xs text-slate-400">{formatDate(trade.timestamp)}</td>
                                <td className="py-3 text-right">
                                  <a className="font-mono text-xs text-lime-200 hover:text-lime-100" href={transactionUrl(trade.transactionHash)} rel="noreferrer" target="_blank">
                                    {shortenAddress(trade.transactionHash)}
                                  </a>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </section>
        ) : view === "create" ? (
          <section className="mx-auto grid max-w-5xl gap-10 py-12 md:grid-cols-[1fr_0.7fr] md:py-16">
            <div>
              <button
                className="mb-6 text-sm font-medium text-slate-400 hover:text-white"
                onClick={() => setView("explore")}
                type="button"
              >
                ← Back to tokens
              </button>
              <p className="text-sm font-semibold uppercase tracking-[0.2em] text-lime-300">
                Permissionless token creation
              </p>
              <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">
                Create a token on QMS.
              </h1>
              <p className="mt-5 max-w-xl leading-7 text-slate-300">
                Your token and bonding curve are deployed together by the verified Zonk Factory. The
                full fixed supply is minted to the curve. Creation requires a wallet transaction and
                QMS for network fees.
              </p>
              <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.03] p-5">
                <h2 className="font-semibold text-white">Before you create</h2>
                <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-300">
                  <li>Connect a wallet on QMS Testnet (chain ID 19480).</li>
                  <li>Use a unique, clear name and ticker for your community.</li>
                  <li>Review the transaction details in your wallet before confirming.</li>
                </ul>
              </div>
            </div>
            <form
              className="h-fit rounded-3xl border border-white/10 bg-slate-900 p-6 sm:p-8"
              onSubmit={(event) => {
                event.preventDefault();
                void createToken();
              }}
            >
              <h2 className="text-xl font-semibold">Token details</h2>
              <label className="mt-6 block text-sm font-medium text-slate-200" htmlFor="token-name">
                Token name
              </label>
              <input
                autoComplete="off"
                className="mt-2 w-full rounded-xl border border-white/10 bg-slate-950 px-4 py-3 text-white outline-none placeholder:text-slate-600 focus:border-lime-300/70"
                id="token-name"
                maxLength={64}
                onChange={(event) => setTokenName(event.target.value)}
                placeholder="e.g. Zonk Token"
                required
                value={tokenName}
              />
              <label
                className="mt-5 block text-sm font-medium text-slate-200"
                htmlFor="token-symbol"
              >
                Token symbol
              </label>
              <input
                autoComplete="off"
                className="mt-2 w-full rounded-xl border border-white/10 bg-slate-950 px-4 py-3 uppercase text-white outline-none placeholder:normal-case placeholder:text-slate-600 focus:border-lime-300/70"
                id="token-symbol"
                maxLength={12}
                onChange={(event) => setTokenSymbol(event.target.value)}
                placeholder="e.g. ZTT"
                required
                value={tokenSymbol}
              />
              {actionError && (
                <p className="mt-4 rounded-xl border border-rose-300/20 bg-rose-300/5 px-3 py-2 text-sm text-rose-200">
                  {actionError}
                </p>
              )}
              {pendingAction && (
                <p aria-live="polite" className="mt-4 text-sm text-lime-200">
                  {pendingAction}
                </p>
              )}
              <button
                className="mt-6 w-full rounded-full bg-lime-300 px-5 py-3 font-semibold text-slate-950 transition hover:bg-lime-200 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={Boolean(pendingAction)}
                type="submit"
              >
                {pendingAction ? "Transaction pending…" : "Create token"}
              </button>
              {!walletAddress && (
                <p className="mt-3 text-center text-xs text-slate-400">
                  Connect your wallet before creating a token.
                </p>
              )}
            </form>
          </section>
        ) : selectedToken ? (
          <section className="py-10 sm:py-14">
            <button
              className="mb-7 text-sm font-medium text-slate-400 hover:text-white"
              onClick={() => setSelectedToken(null)}
              type="button"
            >
              ← Back to tokens
            </button>
            <div className="grid gap-8 xl:grid-cols-[1fr_390px]">
              <div className="min-w-0">
                <div className="rounded-3xl border border-white/10 bg-slate-900 p-6 sm:p-8">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex items-center gap-4">
                      <span className="flex size-14 items-center justify-center rounded-full bg-lime-300/15 text-2xl font-bold text-lime-200">
                        {selectedToken.symbol.slice(0, 1).toUpperCase()}
                      </span>
                      <div>
                        <h1 className="text-3xl font-semibold text-white">{selectedToken.name}</h1>
                        <p className="mt-1 font-medium text-lime-200">${selectedToken.symbol}</p>
                      </div>
                    </div>
                    <span className="rounded-full border border-lime-300/20 px-3 py-1.5 text-xs font-semibold tracking-wider text-lime-200">
                      QMS TESTNET
                    </span>
                  </div>
                  <dl className="mt-7 grid gap-4 border-t border-white/10 pt-5 sm:grid-cols-2">
                    <div>
                      <dt className="text-xs uppercase tracking-wider text-slate-500">Token</dt>
                      <dd className="mt-1 break-all font-mono text-sm text-slate-200">
                        {selectedToken.address}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs uppercase tracking-wider text-slate-500">
                        Bonding curve
                      </dt>
                      <dd className="mt-1 break-all font-mono text-sm text-slate-200">
                        {selectedToken.curveAddress}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs uppercase tracking-wider text-slate-500">Creator</dt>
                      <dd className="mt-1 font-mono text-sm text-slate-200">
                        {shortenAddress(selectedToken.creatorAddress)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs uppercase tracking-wider text-slate-500">
                        Created at
                      </dt>
                      <dd className="mt-1 text-sm text-slate-200">
                        {"indexingPending" in selectedToken && selectedToken.indexingPending
                          ? `Block ${selectedToken.blockNumber} · indexing`
                          : formatDate(selectedToken.createdAt)}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-6 flex flex-wrap gap-3 border-t border-white/10 pt-5">
                    <a
                      className="text-sm font-semibold text-lime-200 hover:text-lime-100"
                      href={addressUrl(selectedToken.address)}
                      rel="noreferrer"
                      target="_blank"
                    >
                      View token on QMSScan ↗
                    </a>
                    <a
                      className="text-sm font-semibold text-lime-200 hover:text-lime-100"
                      href={addressUrl(selectedToken.curveAddress)}
                      rel="noreferrer"
                      target="_blank"
                    >
                      View curve on QMSScan ↗
                    </a>
                  </div>
                </div>


                <div className="mt-7 rounded-3xl border border-white/10 bg-slate-900 p-6 sm:p-8">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-semibold">Bonding curve</h2>
                      <p className="mt-1 text-sm text-slate-400">
                        Price is set by the curve reserves. Buying pushes the price up, selling
                        pushes it down. There is no order book and no graduation step.
                      </p>
                    </div>
                    <span className="rounded-full bg-lime-300/10 px-2.5 py-1 text-[10px] font-semibold text-lime-200">
                      1% FEE
                    </span>
                  </div>
                  {curveState ? (
                    <>
                      {(() => {
                        const pricingQms = curveState.virtualQmsReserve + curveState.curveQmsReserve;
                        const price = Number(pricingQms) / Number(curveState.currentTokenReserve);
                        const marketCapQms = price * Number(BigInt(selectedToken.totalSupply) / BigInt(10) ** BigInt(18));
                        const sold =
                          curveState.virtualTokenReserve > curveState.currentTokenReserve
                            ? curveState.virtualTokenReserve - curveState.currentTokenReserve
                            : BigInt(0);
                        const soldPct =
                          curveState.virtualTokenReserve > BigInt(0)
                            ? Math.min(100, (Number(sold) / Number(curveState.virtualTokenReserve)) * 100)
                            : 0;
                        return (
                          <>
                            <dl className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                              <div className="rounded-2xl border border-white/10 bg-slate-950 p-4">
                                <dt className="text-xs uppercase tracking-wider text-slate-500">Spot price</dt>
                                <dd className="mt-1 font-mono text-sm text-white">
                                  {price.toExponential(3)} QMS
                                </dd>
                              </div>
                              <div className="rounded-2xl border border-white/10 bg-slate-950 p-4">
                                <dt className="text-xs uppercase tracking-wider text-slate-500">Market cap</dt>
                                <dd className="mt-1 font-mono text-sm text-white">
                                  {marketCapQms.toLocaleString("en", { maximumFractionDigits: 2 })} QMS
                                </dd>
                              </div>
                              <div className="rounded-2xl border border-white/10 bg-slate-950 p-4">
                                <dt className="text-xs uppercase tracking-wider text-slate-500">QMS in curve</dt>
                                <dd className="mt-1 font-mono text-sm text-white">
                                  {formatAmount(curveState.curveQmsReserve, 18)} QMS
                                </dd>
                              </div>
                              <div className="rounded-2xl border border-white/10 bg-slate-950 p-4">
                                <dt className="text-xs uppercase tracking-wider text-slate-500">Accrued fees</dt>
                                <dd className="mt-1 font-mono text-sm text-white">
                                  {formatAmount(curveState.accruedFees, 18)} QMS
                                </dd>
                              </div>
                            </dl>
                            <div className="mt-6">
                              <div className="flex justify-between text-xs text-slate-400">
                                <span>Sold from curve</span>
                                <span>
                                  {formatAmount(sold, tokenDecimals, 2)} {selectedToken.symbol} ·{" "}
                                  {soldPct.toFixed(2)}% of supply
                                </span>
                              </div>
                              <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-slate-800">
                                <div
                                  className="h-full rounded-full bg-lime-300"
                                  style={{ width: `${Math.max(soldPct, sold > BigInt(0) ? 1 : 0)}%` }}
                                />
                              </div>
                              <p className="mt-2 text-xs leading-5 text-slate-500">
                                The curve starts with a virtual reserve of 100 QMS against the full
                                1B token supply, so the price moves smoothly from the first trade.
                              </p>
                            </div>
                          </>
                        );
                      })()}
                    </>
                  ) : (
                    <p className="mt-5 text-sm text-slate-400">Loading curve reserves from QMS Testnet…</p>
                  )}
                </div>

                <div className="mt-7 rounded-3xl border border-white/10 bg-slate-900 p-6 sm:p-8">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-semibold">On-chain trade history</h2>
                      <p className="mt-1 text-sm text-slate-400">
                        Trades decoded from confirmed QMS Testnet events.
                      </p>
                    </div>
                    <span className="text-xs text-slate-500">
                      {loadingTrades ? "Loading…" : `${trades.length} recent trades`}
                    </span>
                  </div>
                  {tradesError ? (
                    <p className="mt-5 text-sm text-amber-200">{tradesError}</p>
                  ) : trades.length === 0 && !loadingTrades ? (
                    <p className="mt-5 rounded-xl border border-white/10 bg-slate-950/50 p-4 text-sm text-slate-400">
                      No indexed trades are available for this token yet.
                    </p>
                  ) : (
                    <div className="mt-5 overflow-x-auto">
                      <table className="w-full min-w-[640px] text-left">
                        <thead>
                          <tr className="text-[11px] uppercase tracking-wider text-slate-500">
                            <th className="pb-3 pr-4 font-medium">Side</th>
                            <th className="pb-3 pr-4 font-medium">Token amount</th>
                            <th className="pb-3 pr-4 font-medium">Net QMS</th>
                            <th className="pb-3 pr-4 font-medium">Time (UTC)</th>
                            <th className="pb-3 text-right font-medium">Transaction</th>
                          </tr>
                        </thead>
                        <tbody>{selectedTradeRows}</tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              <aside className="h-fit rounded-3xl border border-white/10 bg-slate-900 p-6">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-xl font-semibold">Trade {selectedToken.symbol}</h2>
                    <p className="mt-1 text-xs text-slate-400">1% protocol fee · QMS Testnet</p>
                  </div>
                  <span className="rounded-full bg-lime-300/10 px-2.5 py-1 text-[10px] font-semibold text-lime-200">
                    TESTNET ONLY
                  </span>
                </div>
                <div className="mt-5 rounded-xl border border-white/10 bg-slate-950 px-4 py-3 text-sm">
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-400">Wallet</span>
                    <span className="font-mono text-slate-200">
                      {walletAddress ? shortenAddress(walletAddress) : "Not connected"}
                    </span>
                  </div>
                  <div className="mt-2 flex justify-between gap-3">
                    <span className="text-slate-400">QMS balance</span>
                    <span className="font-mono text-slate-200">
                      {qmsBalance === null ? "—" : `${formatAmount(qmsBalance, 18)} QMS`}
                    </span>
                  </div>
                  <div className="mt-2 flex justify-between gap-3">
                    <span className="text-slate-400">Token balance</span>
                    <span className="font-mono text-slate-200">
                      {tokenBalance === null
                        ? "—"
                        : `${formatAmount(tokenBalance, tokenDecimals)} ${selectedToken.symbol}`}
                    </span>
                  </div>
                </div>
                <label className="mt-5 block text-xs font-medium text-slate-400" htmlFor="slippage">
                  Max slippage
                </label>
                <select
                  className="mt-2 w-full rounded-lg border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                  id="slippage"
                  onChange={(event) => setSlippageBps(Number(event.target.value))}
                  value={slippageBps}
                >
                  <option value={50}>0.5%</option>
                  <option value={100}>1%</option>
                  <option value={200}>2%</option>
                  <option value={500}>5%</option>
                </select>

                <div className="mt-6 border-t border-white/10 pt-5">
                  <h3 className="font-semibold text-white">Buy with QMS</h3>
                  <label className="sr-only" htmlFor="buy-amount">
                    QMS amount
                  </label>
                  <div className="mt-3 flex overflow-hidden rounded-xl border border-white/10 bg-slate-950 focus-within:border-lime-300/60">
                    <input
                      className="min-w-0 flex-1 bg-transparent px-4 py-3 text-white outline-none placeholder:text-slate-600"
                      inputMode="decimal"
                      onChange={(event) => {
                        setBuyAmount(event.target.value);
                        setBuyQuote(null);
                      }}
                      placeholder="0.0"
                      value={buyAmount}
                    />
                    <span className="px-4 py-3 text-sm font-semibold text-slate-400">QMS</span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      className="rounded-full border border-white/15 px-4 py-2.5 text-sm font-semibold text-white hover:border-lime-300/60 disabled:opacity-50"
                      disabled={!buyAmount || Boolean(pendingAction)}
                      onClick={() => void quoteBuy()}
                      type="button"
                    >
                      Get quote
                    </button>
                    <button
                      className="rounded-full bg-lime-300 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-lime-200 disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={!buyAmount || Boolean(pendingAction)}
                      onClick={() => void buyTokens()}
                      type="button"
                    >
                      Buy
                    </button>
                  </div>
                  {buyQuote && (
                    <p className="mt-3 rounded-lg bg-slate-950 p-3 text-xs leading-5 text-slate-300">
                      Estimated output:{" "}
                      <strong className="text-white">
                        {formatAmount(buyQuote.output, tokenDecimals)} {selectedToken.symbol}
                      </strong>
                      <br />
                      Protocol fee: {formatAmount(buyQuote.fee, 18)} QMS
                      <br />
                      Minimum received:{" "}
                      {formatAmount(minimumOutput(buyQuote.output, slippageBps), tokenDecimals)}{" "}
                      {selectedToken.symbol}
                    </p>
                  )}
                </div>

                <div className="mt-6 border-t border-white/10 pt-5">
                  <h3 className="font-semibold text-white">Sell for QMS</h3>
                  <label className="sr-only" htmlFor="sell-amount">
                    Token amount
                  </label>
                  <div className="mt-3 flex overflow-hidden rounded-xl border border-white/10 bg-slate-950 focus-within:border-lime-300/60">
                    <input
                      className="min-w-0 flex-1 bg-transparent px-4 py-3 text-white outline-none placeholder:text-slate-600"
                      inputMode="decimal"
                      onChange={(event) => {
                        setSellAmount(event.target.value);
                        setSellQuote(null);
                      }}
                      placeholder="0.0"
                      value={sellAmount}
                    />
                    <span className="px-4 py-3 text-sm font-semibold text-slate-400">
                      {selectedToken.symbol}
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      className="rounded-full border border-white/15 px-4 py-2.5 text-sm font-semibold text-white hover:border-lime-300/60 disabled:opacity-50"
                      disabled={!sellAmount || Boolean(pendingAction)}
                      onClick={() => void quoteSell()}
                      type="button"
                    >
                      Get quote
                    </button>
                    <button
                      className="rounded-full border border-lime-300/50 px-4 py-2.5 text-sm font-semibold text-lime-200 hover:bg-lime-300/10 disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={!sellAmount || Boolean(pendingAction)}
                      onClick={() => void sellTokens()}
                      type="button"
                    >
                      Sell
                    </button>
                  </div>
                  {sellQuote && (
                    <p className="mt-3 rounded-lg bg-slate-950 p-3 text-xs leading-5 text-slate-300">
                      Estimated received:{" "}
                      <strong className="text-white">
                        {formatAmount(sellQuote.output, 18)} QMS
                      </strong>
                      <br />
                      Protocol fee: {formatAmount(sellQuote.fee, 18)} QMS
                      <br />
                      Minimum received:{" "}
                      {formatAmount(minimumOutput(sellQuote.output, slippageBps), 18)} QMS
                    </p>
                  )}
                  <p className="mt-3 text-xs leading-5 text-slate-500">
                    Selling may require two wallet confirmations: an exact-amount token approval
                    followed by the sell transaction.
                  </p>
                </div>
                {actionError && (
                  <p className="mt-4 rounded-xl border border-rose-300/20 bg-rose-300/5 px-3 py-2 text-sm text-rose-200">
                    {actionError}
                  </p>
                )}
                {pendingAction && (
                  <p aria-live="polite" className="mt-4 text-sm text-lime-200">
                    {pendingAction}
                  </p>
                )}
                {!walletAddress && (
                  <button
                    className="mt-5 w-full rounded-full bg-lime-300 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-lime-200"
                    onClick={() => void connectWallet()}
                    type="button"
                  >
                    Connect wallet to trade
                  </button>
                )}
              </aside>
            </div>
          </section>
        ) : (
          <>
            <section className="grid gap-10 py-14 sm:py-20 lg:grid-cols-[1fr_0.65fr] lg:items-end">
              <div>
                <p className="text-sm font-semibold uppercase tracking-[0.2em] text-lime-300">
                  QMS Testnet launchpad
                </p>
                <h1 className="mt-5 max-w-3xl text-5xl font-semibold leading-[1.05] tracking-tight sm:text-7xl">
                  Create. Explore. Trade on QMS.
                </h1>
                <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-300">
                  Launch a fixed-supply token with an on-chain bonding curve, or explore tokens and
                  trade history indexed from verified QMS Testnet events.
                </p>
                <div className="mt-8 flex flex-wrap gap-3">
                  <button
                    className="rounded-full bg-lime-300 px-5 py-3 font-semibold text-slate-950 transition hover:bg-lime-200"
                    onClick={() => {
                      setSelectedToken(null);
                      setView("create");
                    }}
                    type="button"
                  >
                    Create a token
                  </button>
                  <button
                    className="rounded-full border border-white/15 px-5 py-3 font-semibold text-white transition hover:border-lime-300/50"
                    onClick={() => void refreshTokens()}
                    type="button"
                  >
                    Refresh market
                  </button>
                </div>
              </div>
              <aside className="rounded-3xl border border-white/10 bg-white/[0.04] p-6 sm:p-7">
                <div className="flex items-center justify-between gap-4">
                  <h2 className="font-semibold text-white">Network</h2>
                  <span className="inline-flex items-center gap-2 rounded-full bg-lime-300/10 px-3 py-1 text-xs font-semibold text-lime-200">
                    <span className="size-1.5 rounded-full bg-lime-300" />
                    TESTNET
                  </span>
                </div>
                <dl className="mt-5 divide-y divide-white/10 text-sm">
                  <div className="flex justify-between gap-4 py-3">
                    <dt className="text-slate-400">Chain ID</dt>
                    <dd className="font-mono text-white">{QMS_TESTNET.id}</dd>
                  </div>
                  <div className="flex justify-between gap-4 py-3">
                    <dt className="text-slate-400">Native asset</dt>
                    <dd className="font-mono text-white">QMS</dd>
                  </div>
                  <div className="flex justify-between gap-4 py-3">
                    <dt className="text-slate-400">Indexed data</dt>
                    <dd className={apiReady ? "text-lime-200" : "text-amber-200"}>
                      {apiReady ? "Connected" : "Unavailable"}
                    </dd>
                  </div>
                </dl>
                <p className="mt-3 text-xs leading-5 text-slate-500">
                  Testnet tokens have no mainnet value. Transactions require a wallet and QMS
                  Testnet funds.
                </p>
              </aside>
            </section>

            <section className="border-t border-white/10 py-10 sm:py-12">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-300">
                    On-chain projects
                  </p>
                  <h2 className="mt-2 text-3xl font-semibold tracking-tight">Explore tokens</h2>
                  <p className="mt-2 text-sm text-slate-400">
                    Token records are sourced from the QMS Testnet indexer.
                  </p>
                </div>
                <span className="text-sm text-slate-400">
                  {apiReady ? `${marketTokens.length} loaded` : "Indexer status unavailable"}
                </span>
              </div>
              {loadingTokens ? (
                <div aria-live="polite" className="py-16 text-center text-sm text-slate-400">
                  Loading indexed tokens…
                </div>
              ) : marketTokens.length === 0 ? (
                <div className="mt-7 rounded-2xl border border-dashed border-white/15 bg-white/[0.02] px-5 py-12 text-center">
                  <h3 className="text-lg font-semibold text-white">No indexed tokens to show</h3>
                  <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-slate-400">
                    When the API and indexer are configured, tokens created through the Factory will
                    appear here. You can still create a token directly on QMS Testnet.
                  </p>
                  <button
                    className="mt-5 rounded-full border border-lime-300/40 px-4 py-2 text-sm font-semibold text-lime-200 hover:bg-lime-300/10"
                    onClick={() => {
                      setSelectedToken(null);
                      setView("create");
                    }}
                    type="button"
                  >
                    Create a token
                  </button>
                </div>
              ) : (
                <>
                  <div className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {marketTokens.map((token) => (
                      <TokenCard
                        key={token.address}
                        onSelect={() => setSelectedToken(token)}
                        token={token}
                      />
                    ))}
                  </div>
                  {hasMoreTokens && (
                    <div className="mt-8 text-center">
                      <button
                        className="rounded-full border border-white/15 px-5 py-2.5 text-sm font-semibold text-white hover:border-lime-300/50 disabled:opacity-50"
                        disabled={loadingMore}
                        onClick={() => void loadMoreTokens()}
                        type="button"
                      >
                        {loadingMore ? "Loading…" : "Load more"}
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          </>
        )}

        <footer className="flex flex-col gap-2 border-t border-white/10 py-6 text-xs text-slate-500 sm:flex-row sm:justify-between">
          <span>Zonk.fun · QMS Testnet · Chain {QMS_TESTNET.id}</span>
          <a
            className="font-medium text-slate-400 hover:text-lime-200"
            href="https://stats.zonk.fun"
            rel="noreferrer"
            target="_blank"
          >
            Stats ↗
          </a>
          <span>On-chain actions are user-initiated. Verify every transaction in your wallet.</span>
        </footer>
      </div>
    </main>
  );
}
