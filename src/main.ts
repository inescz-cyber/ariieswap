import {
  ALCClient,
  buildALCSegmentedV3ExactInput,
  buildCreateLaunch,
  getAmmoraV4PredictedLaunchAtBlock,
  giwaSepoliaAutoRouteDeployment,
  giwaSepoliaTokenLockDeployment,
  minOutFromSlippage,
  verifyAmmoraV4CoreAtBlock,
} from '@ammora-protocol/sdk';
import {
  createPublicClient,
  defineChain,
  formatEther,
  http,
  isAddress,
  parseAbiItem,
  parseEther,
  type Address,
  type PublicClient,
} from 'viem';

// ---------------------------------------------------------------------------
// AriiesSwap — read-only demo exchange & launchpad on the Ammora SDK.
// No wallet connection, no signing, no transactions. Everything below is a
// read (eth_call / eth_getLogs) or an unsigned calldata plan built by the SDK.
// ---------------------------------------------------------------------------

const RPC_URL = 'https://sepolia-rpc.giwa.io';
const EXPLORER_URL = 'https://sepolia-explorer.giwa.io';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as Address;

const giwaSepolia = defineChain({
  id: 91342,
  name: 'GIWA Sepolia',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: { default: { name: 'GIWA Explorer', url: EXPLORER_URL } },
});

const publicClient: PublicClient = createPublicClient({
  chain: giwaSepolia,
  transport: http(RPC_URL),
});

const deployment = giwaSepoliaAutoRouteDeployment;
const launch = deployment.contracts.launch;
const FACTORY = launch.factory;
const REGISTRY = launch.configRegistry;

// --- tiny DOM helpers -------------------------------------------------------

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function shortAddr(a: string): string {
  return a.length > 13 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

function addrLink(a: string, label?: string): string {
  return `<a href="${EXPLORER_URL}/address/${a}" target="_blank" rel="noopener">${esc(label ?? shortAddr(a))}</a>`;
}

function kvRow(k: string, v: string): string {
  return `<div class="kv-row"><span class="k">${esc(k)}</span><span class="v">${v}</span></div>`;
}

function big(v: bigint): string {
  return v.toString();
}

function setStatus(el: HTMLElement, msg: string, ok = true): void {
  el.textContent = msg;
  el.classList.toggle('err', !ok);
}

// --- 1. Live deployment panel (offline SDK catalog) -------------------------

function renderDeployment(): void {
  const d = deployment;
  const rows: string[] = [
    kvRow('Chain', `${esc(d.chain.name)} — id ${d.chain.id}`),
    kvRow('Environment', esc(d.environment)),
    kvRow('Deployment slot', esc(d.slot)),
    kvRow('Source commit', esc(d.sourceCommit)),
    kvRow('Start block', big(d.startBlock)),
    kvRow('RPC', esc(d.chain.rpcUrls[0])),
    kvRow('Explorer', `<a href="${EXPLORER_URL}" target="_blank" rel="noopener">${esc(d.chain.blockExplorerUrl)}</a>`),
    kvRow('Launch factory', addrLink(FACTORY, FACTORY)),
    kvRow('Config registry', addrLink(REGISTRY, REGISTRY)),
    kvRow('Launch fee policy', addrLink(launch.feePolicy, launch.feePolicy)),
    kvRow('First-buy executor', addrLink(launch.firstBuyExecutor, launch.firstBuyExecutor)),
    kvRow('Graduation adapter', addrLink(launch.graduationAdapter, launch.graduationAdapter)),
    kvRow('Concentrated factory', addrLink(launch.concentratedFactory, launch.concentratedFactory)),
    kvRow('Compounding factory', addrLink(launch.compoundingFactory, launch.compoundingFactory)),
    kvRow('Protocol version', String(launch.protocolVersion)),
    kvRow('Native router', addrLink(d.contracts.routers.native, d.contracts.routers.native)),
    kvRow('Execution registry', addrLink(d.contracts.routers.executionRegistry, d.contracts.routers.executionRegistry)),
    kvRow('Zap router', addrLink(d.contracts.routers.zap, d.contracts.routers.zap)),
    kvRow('ALMM factory', addrLink(d.contracts.liquidityMarketMaker.factory, d.contracts.liquidityMarketMaker.factory)),
    kvRow('ALMM position manager', addrLink(d.contracts.liquidityMarketMaker.positionManager, d.contracts.liquidityMarketMaker.positionManager)),
    kvRow('Fee-sharing factory', addrLink(d.contracts.feeSharing.factory, d.contracts.feeSharing.factory)),
    kvRow('Wrapped native (WETH)', addrLink(d.contracts.tokens.wrappedNative, d.contracts.tokens.wrappedNative)),
    kvRow('Token-lock deployment', `chain ${giwaSepoliaTokenLockDeployment.chainId} — factory ${addrLink(giwaSepoliaTokenLockDeployment.factory, giwaSepoliaTokenLockDeployment.factory)}`),
  ];
  $<HTMLDivElement>('deployment-data').innerHTML = rows.join('');
  $<HTMLDivElement>('deployment-data').classList.remove('loading');
}

async function verifyDeployment(): Promise<void> {
  const status = $<HTMLSpanElement>('verify-status');
  const out = $<HTMLDivElement>('verify-result');
  setStatus(status, 'Verifying on-chain…');
  out.innerHTML = '';
  try {
    const block = await publicClient.getBlockNumber();
    const res = await verifyAmmoraV4CoreAtBlock(
      publicClient,
      {
        configRegistry: REGISTRY,
        launchFactory: FACTORY,
        graduationAdapter: launch.graduationAdapter,
        feePolicy: launch.feePolicy,
      },
      block - 10n,
    );
    setStatus(status, `Verified at block ${big(res.asOfBlock)}`);
    out.innerHTML = [
      kvRow('Result', '<strong>Bindings match the SDK catalog</strong> — the on-chain V4 core (registry, factory, graduation adapter, fee policy) is exactly what the SDK ships.'),
      kvRow('Verified at block', big(res.asOfBlock)),
      kvRow('Latest block', big(block)),
    ].join('');
  } catch (e) {
    setStatus(status, `Verification failed: ${e instanceof Error ? e.message : String(e)}`, false);
  }
}

// --- 2. Live launches (LaunchCreated events) --------------------------------

const LAUNCH_CREATED_EVENT = parseAbiItem(
  'event LaunchCreated(address indexed token, address indexed curve, address indexed creator, uint256 configId, bytes32 configHash, uint16 protocolVersion, string metadataURI)',
);

interface DiscoveredLaunch {
  token: Address;
  curve: Address;
  creator: Address;
  configId: bigint;
  blockNumber: bigint;
  txHash: string;
}

let discoveredLaunches: DiscoveredLaunch[] = [];
let selectedCurve: string = '';

async function loadLaunches(): Promise<void> {
  const status = $<HTMLSpanElement>('launches-status');
  const list = $<HTMLDivElement>('launches-list');
  setStatus(status, 'Reading LaunchCreated events…');
  try {
    const latest = await publicClient.getBlockNumber();
    const span = 10_000n; // public RPC rejects very wide eth_getLogs ranges
    const chunks: Array<Promise<readonly unknown[]>> = [];
    for (let i = 0n; i < 2n; i++) {
      const to = latest - i * span;
      const from = to - span + 1n;
      chunks.push(
        publicClient.getLogs({
          address: FACTORY,
          event: LAUNCH_CREATED_EVENT,
          fromBlock: from,
          toBlock: to,
        }) as Promise<readonly unknown[]>,
      );
    }
    const pages = await Promise.all(chunks);
    const logs = pages.flat() as Array<{
      args: { token: Address; curve: Address; creator: Address; configId: bigint };
      blockNumber: bigint;
      transactionHash: string;
    }>;
    discoveredLaunches = logs
      .map((l) => ({
        token: l.args.token,
        curve: l.args.curve,
        creator: l.args.creator,
        configId: l.args.configId,
        blockNumber: l.blockNumber,
        txHash: l.transactionHash,
      }))
      .sort((a, b) => (a.blockNumber > b.blockNumber ? -1 : 1))
      .slice(0, 10);
    setStatus(status, `${discoveredLaunches.length} launches found (last 20,000 blocks, head #${big(latest)})`);
    if (discoveredLaunches.length === 0) {
      list.innerHTML = '<p>No launches in the scanned window. The factory may be quiet — try again later.</p>';
      return;
    }
    list.innerHTML = discoveredLaunches
      .map(
        (l, i) => `<div class="launch-row" data-i="${i}">
          <div><strong>Token</strong> ${addrLink(l.token)} &nbsp; <strong>Curve</strong> ${addrLink(l.curve)}</div>
          <div>Creator ${addrLink(l.creator)} &middot; Config #${big(l.configId)} &middot; Block ${big(l.blockNumber)} &middot; <a href="${EXPLORER_URL}/tx/${l.txHash}" target="_blank" rel="noopener">tx</a></div>
          <button type="button" data-pick="${i}">Use in Swap</button>
        </div>`,
      )
      .join('');
    list.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const l = discoveredLaunches[Number(btn.dataset.pick)];
        selectedCurve = l.curve;
        $<HTMLInputElement>('swap-curve').value = l.curve;
        setStatus($<HTMLSpanElement>('swap-status'), `Loaded curve ${shortAddr(l.curve)} (token ${shortAddr(l.token)}, config #${big(l.configId)})`);
        document.getElementById('swap')?.scrollIntoView({ behavior: 'smooth' });
      });
    });
    const configIds = [...new Set(discoveredLaunches.map((l) => big(l.configId)))];
    const cfg = $<HTMLInputElement>('launch-config');
    cfg.setAttribute('placeholder', `e.g. ${configIds.join(', ')}`);
  } catch (e) {
    setStatus(status, `Failed to read launches: ${e instanceof Error ? e.message : String(e)}`, false);
    list.innerHTML = '<p>Could not read launches from the RPC. The deployment panel above still works offline.</p>';
  }
  list.classList.remove('loading');
}

// --- 3. Swap: live quote + unsigned plan ------------------------------------

interface LastQuote {
  amountIn: bigint;
  amountOut: bigint;
  fee: bigint;
  amountLeft: bigint;
  nextSqrtPrice: bigint;
  baseForQuote: boolean;
}

let lastQuote: LastQuote | null = null;

function parseAmountInput(raw: string): bigint {
  const v = raw.trim();
  if (!v || Number.isNaN(Number(v)) || Number(v) <= 0) throw new Error('Enter an amount greater than 0.');
  return parseEther(v);
}

async function getQuote(): Promise<void> {
  const status = $<HTMLSpanElement>('swap-status');
  const out = $<HTMLDivElement>('quote-result');
  const planOut = $<HTMLDivElement>('plan-swap-result');
  planOut.innerHTML = '';
  $<HTMLButtonElement>('plan-swap-btn').disabled = true;
  lastQuote = null;
  const curveRaw = $<HTMLInputElement>('swap-curve').value.trim();
  if (!isAddress(curveRaw)) {
    setStatus(status, 'Paste a valid launch curve address (pick a launch above).', false);
    return;
  }
  const curve = curveRaw as Address;
  const direction = $<HTMLSelectElement>('swap-direction').value;
  const baseForQuote = direction === 'buy';
  setStatus(status, 'Quoting live from the curve…');
  try {
    const amountIn = parseAmountInput($<HTMLInputElement>('swap-amount').value);
    const alc = new ALCClient(publicClient, curve, REGISTRY);
    const q = await alc.quoteExactInput(amountIn, baseForQuote);
    lastQuote = { ...q, amountIn, baseForQuote };
    $<HTMLButtonElement>('plan-swap-btn').disabled = false;
    setStatus(status, 'Quote live from the curve contract.');
    out.innerHTML = [
      kvRow('Curve', addrLink(curve, curve)),
      kvRow('Direction', baseForQuote ? 'Buy — pay ETH, receive token' : 'Sell — pay token, receive ETH'),
      kvRow('Amount in', `${formatEther(amountIn)} ${baseForQuote ? 'ETH' : 'token (18 decimals assumed)'}`),
      kvRow('Amount out (quoted)', `${formatEther(q.amountOut)} ${baseForQuote ? 'token' : 'ETH'}`),
      kvRow('Fee', `${formatEther(q.fee)} ${baseForQuote ? 'ETH' : 'token'}`),
      kvRow('Amount left unfilled', formatEther(q.amountLeft)),
      kvRow('Next sqrt price (Q64)', big(q.nextSqrtPrice)),
      kvRow('Quoted by', '<code>ALCClient.quoteExactInput</code> via the public GIWA RPC — read-only.'),
    ].join('');
  } catch (e) {
    setStatus(status, `Quote failed: ${e instanceof Error ? e.message : String(e)}`, false);
    out.innerHTML = '';
  }
}

function planSwap(): void {
  const status = $<HTMLSpanElement>('swap-status');
  const out = $<HTMLDivElement>('plan-swap-result');
  if (!lastQuote) {
    setStatus(status, 'Get a quote first.', false);
    return;
  }
  const curveRaw = $<HTMLInputElement>('swap-curve').value.trim();
  if (!isAddress(curveRaw)) {
    setStatus(status, 'Invalid curve address.', false);
    return;
  }
  const curve = curveRaw as Address;
  try {
    const slippageBps = BigInt($<HTMLInputElement>('swap-slippage').value || '100');
    const recipientRaw = $<HTMLInputElement>('swap-recipient').value.trim();
    const recipient: Address = recipientRaw && isAddress(recipientRaw) ? (recipientRaw as Address) : ZERO_ADDRESS;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800);
    const minOut = minOutFromSlippage(lastQuote.amountOut, slippageBps);
    const { data } = buildALCSegmentedV3ExactInput(
      lastQuote.amountIn,
      minOut,
      lastQuote.baseForQuote,
      true,
      recipient,
      deadline,
    );
    setStatus(status, 'Unsigned plan ready — review only, nothing is sent.');
    out.innerHTML = [
      kvRow('To (curve contract)', addrLink(curve, curve)),
      kvRow('Function', '<code>swapExactInput</code> — calldata built by <code>buildALCSegmentedV3ExactInput</code>'),
      kvRow('Minimum out', `${formatEther(minOut)} (slippage ${slippageBps.toString()} bps)`),
      kvRow('Recipient', recipient === ZERO_ADDRESS ? `${recipient} (zero address — replace with your wallet before signing)` : addrLink(recipient, recipient)),
      kvRow('Deadline', `${big(deadline)} (unix, +30 min)`),
      kvRow('Calldata', `<code class="wrap">${esc(data)}</code>`),
      kvRow('Approval', lastQuote.baseForQuote ? 'None needed — paying with native ETH.' : 'Selling needs a prior ERC20 approval for the curve — not planned here.'),
      kvRow('Status', '<strong>UNSIGNED PLAN.</strong> To execute, connect a wallet and sign this exact transaction yourself. This demo never does that.'),
    ].join('');
  } catch (e) {
    setStatus(status, `Plan failed: ${e instanceof Error ? e.message : String(e)}`, false);
  }
}

// --- 4. Launchpad: config identity + plan launch + predict ------------------

async function checkConfigIdentity(): Promise<void> {
  const status = $<HTMLSpanElement>('config-status');
  const out = $<HTMLDivElement>('config-identity-result');
  const configId = BigInt($<HTMLInputElement>('launch-config').value || '0');
  if (configId <= 0n) {
    setStatus(status, 'Enter a config ID greater than 0.', false);
    return;
  }
  setStatus(status, `Reading config #${big(configId)} from the registry…`);
  try {
    const alc = new ALCClient(publicClient, REGISTRY, REGISTRY);
    const id = await alc.getConfigIdentity(configId);
    setStatus(status, `Config #${big(configId)} exists on-chain.`);
    out.innerHTML = [
      kvRow('Config ID', big(configId)),
      kvRow('Owner', addrLink(id.owner, id.owner)),
      kvRow('Fee claimer', addrLink(id.feeClaimer, id.feeClaimer)),
      kvRow('Created at block', big(id.createdAtBlock)),
      kvRow('Registry', addrLink(REGISTRY, REGISTRY)),
    ].join('');
  } catch (e) {
    setStatus(status, `Config read failed: ${e instanceof Error ? e.message : String(e)}`, false);
    out.innerHTML = '';
  }
}

function planLaunch(): void {
  const status = $<HTMLSpanElement>('launch-status');
  const out = $<HTMLDivElement>('plan-launch-result');
  const name = $<HTMLInputElement>('launch-name').value.trim();
  const symbol = $<HTMLInputElement>('launch-symbol').value.trim();
  const metadataURI = $<HTMLInputElement>('launch-metadata').value.trim();
  const configIdRaw = $<HTMLInputElement>('launch-config').value.trim();
  if (!name || !symbol) {
    setStatus(status, 'Enter a token name and symbol.', false);
    return;
  }
  if (!metadataURI) {
    setStatus(status, 'Enter a metadata URI (https://… or ipfs://…).', false);
    return;
  }
  const configId = BigInt(configIdRaw || '0');
  if (configId <= 0n) {
    setStatus(status, 'Enter a config ID greater than 0.', false);
    return;
  }
  try {
    const { data } = buildCreateLaunch(name, symbol, metadataURI, configId);
    setStatus(status, 'Unsigned plan ready — review only, nothing is sent.');
    out.innerHTML = [
      kvRow('To (launch factory)', addrLink(FACTORY, FACTORY)),
      kvRow('Function', '<code>createLaunch</code> — calldata built by <code>buildCreateLaunch</code>'),
      kvRow('Token name', esc(name)),
      kvRow('Token symbol', esc(symbol)),
      kvRow('Metadata URI', esc(metadataURI)),
      kvRow('Config ID', big(configId)),
      kvRow('Calldata', `<code class="wrap">${esc(data)}</code>`),
      kvRow('Status', '<strong>UNSIGNED PLAN.</strong> To execute, sign this exact transaction from the creator wallet yourself. This demo never does that.'),
    ].join('');
  } catch (e) {
    setStatus(status, `Plan failed: ${e instanceof Error ? e.message : String(e)}`, false);
  }
}

async function predictLaunch(): Promise<void> {
  const status = $<HTMLSpanElement>('predict-status');
  const out = $<HTMLDivElement>('predict-result');
  const creatorRaw = $<HTMLInputElement>('launch-creator').value.trim();
  if (!isAddress(creatorRaw)) {
    setStatus(status, 'Enter a valid creator wallet address.', false);
    return;
  }
  const creator = creatorRaw as Address;
  const metadataURI = $<HTMLInputElement>('launch-metadata').value.trim();
  if (!metadataURI) {
    setStatus(status, 'Enter a metadata URI first.', false);
    return;
  }
  const configId = BigInt($<HTMLInputElement>('launch-config').value.trim() || '0');
  if (configId <= 0n) {
    setStatus(status, 'Enter a config ID greater than 0.', false);
    return;
  }
  setStatus(status, 'Predicting token & curve addresses…');
  try {
    const block = await publicClient.getBlockNumber();
    const pred = await getAmmoraV4PredictedLaunchAtBlock(
      publicClient,
      FACTORY,
      creator,
      configId,
      metadataURI,
      block,
    );
    setStatus(status, `Predicted at block ${big(pred.asOfBlock)} (nonce-sensitive — rebuild right before signing).`);
    out.innerHTML = [
      kvRow('Predicted token', addrLink(pred.token, pred.token)),
      kvRow('Predicted curve', addrLink(pred.curve, pred.curve)),
      kvRow('Predicted at block', big(pred.asOfBlock)),
      kvRow('Note', 'Prediction is nonce-sensitive: if another launch is created first, rebuild it. The confirmed LaunchCreated receipt is the final identity.'),
    ].join('');
  } catch (e) {
    setStatus(status, `Prediction failed: ${e instanceof Error ? e.message : String(e)}`, false);
    out.innerHTML = '';
  }
}

// --- wire up -----------------------------------------------------------------

renderDeployment();
void loadLaunches();
$('verify-btn').addEventListener('click', () => void verifyDeployment());
$('refresh-launches-btn').addEventListener('click', () => void loadLaunches());
$('quote-btn').addEventListener('click', () => void getQuote());
$('plan-swap-btn').addEventListener('click', () => planSwap());
$('config-identity-btn').addEventListener('click', () => void checkConfigIdentity());
$('plan-launch-btn').addEventListener('click', () => planLaunch());
$('predict-btn').addEventListener('click', () => void predictLaunch());
