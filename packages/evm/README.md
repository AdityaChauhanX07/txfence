# @txfence/evm

Builds, simulates, signs and sends transactions for [txfence](https://github.com/AdityaChauhanX07/txfence) on Ethereum, Arbitrum, Optimism, Base and their test networks Sepolia and Base Sepolia.

> **Beta. Not audited.** txfence works on Ethereum-type chains only: Ethereum, Arbitrum, Optimism and Base, and the test networks Sepolia and Base Sepolia. Use a wallet that holds only what you can afford to lose.

```bash
npm install @txfence/core @txfence/evm
```

```ts
import { createEvmAdapter, createEvmMetadataVerifier, privateKeySigner } from '@txfence/evm'

const rpcUrls = { ethereum: 'http://127.0.0.1:8545', base: 'http://127.0.0.1:8546' }
const evm = createEvmAdapter()

const forTheAgent = {
  rpcUrls,
  adapters: { ethereum: evm, base: evm },
  metadataVerifier: createEvmMetadataVerifier(rpcUrls),
  signer: privateKeySigner(process.env['AGENT_PRIVATE_KEY'] as `0x${string}`),
}
```

| Export | What it does |
|---|---|
| `createEvmAdapter(options?)` | The adapter for all supported chains. The endpoint has to support `eth_simulateV1`. Options: a Tenderly trace as extra information, and other addresses for private relays |
| `privateKeySigner(key)` | A signer from a private key. Read the key from the environment |
| `createEvmMetadataVerifier(rpcUrls)` | Checks the pinned code and owner of contracts |
| `getTransactionReceipt(chain, rpcUrl, hash)` | Looks up a transaction |

`Signer` in `@txfence/core` is the type to implement if your key lives somewhere else. What it returns is compared with the checked transaction before anything is sent.

[Quick start](https://github.com/AdityaChauhanX07/txfence#quick-start) · [Guide](https://github.com/AdityaChauhanX07/txfence/blob/main/docs/guide.md) · [What it cannot protect against](https://github.com/AdityaChauhanX07/txfence/blob/main/docs/security-model.md#what-it-cannot-protect-against)
