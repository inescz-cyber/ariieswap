# AriiesSwap

Demo exchange & launchpad built with the Ammora SDK on GIWA Sepolia testnet
(chain 91342). Built for the Ammora Season 2 Builder mission
(`ammora.org/waitlist#mission`).

**Read-only demo:** no wallet connection, no signing, no transactions. Every
live number is a read (`eth_call` / `eth_getLogs`) against the public GIWA
Sepolia RPC, and every plan is unsigned calldata built by the SDK for review.

## What the demo does

- **Live deployment** — renders `giwaSepoliaAutoRouteDeployment` from
  `@ammora-protocol/sdk` (factory, config registry, fee policy, routers, ALMM,
  fee sharing, WETH) and verifies the V4 core bindings on-chain with
  `verifyAmmoraV4CoreAtBlock`.
- **Live launches** — lists recent `LaunchCreated` events from the launch
  factory (token, curve, creator, config ID, block). Pick one to load it into
  the Swap panel.
- **Swap** — live quote from a real launch curve via
  `ALCClient.quoteExactInput`, plus an unsigned swap plan built with
  `buildALCSegmentedV3ExactInput` + `minOutFromSlippage` (shows `to`, `data`,
  min-out, deadline, approval note).
- **Launchpad** — checks a config on-chain (`ALCClient.getConfigIdentity`),
  builds the exact `createLaunch` calldata with `buildCreateLaunch`, and can
  predict the token & curve addresses with
  `getAmmoraV4PredictedLaunchAtBlock`.

## Develop

```bash
npm install
npm run build   # typecheck + vite build -> dist/
npm run dev     # local dev server
```

## Deploy

Static site — the contents of `dist/` are served from GitHub Pages
(`https://inescz-cyber.github.io/ariieswap/`).

Built with `@ammora-protocol/sdk` 0.3.9 · GIWA Sepolia 91342 · testnet only.
