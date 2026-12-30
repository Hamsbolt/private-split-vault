# UI package (phase 3: wired)

`private-split-vault/` holds the 5 files for the official template
(https://github.com/flap-sh/flap-vault-component-template @
1665d136efe89c63c761bf6f531c8da693db17f6), to be dropped into
`src/vaults/private-split-vault/` there:

- `Component.tsx`, post-launch Tax Info surface (stats + salt claim),
  template SDK (`useFlapSdk`, read/simulate/write/waitForTx, i18n.t,
  notify) + template UI primitives (Card/Metric/Alert/Input/Button)
- `LaunchConfig.tsx`, launch-time factory config; recipient wallets
  hashed LOCALLY via viem `keccak256(encodeAbiParameters(address,bytes32))`
  (matches `PrivateSplitVault.commitmentFor`), fresh random 32-byte salt
  per recipient, explicit "salts saved" gate before valid status;
  returns structured values keyed by vaultDataSchema field names
  (typed arrays `commitments`/`shareBps` supported by the host per
  template docs/launch-config.md)
- `manifest.json`, surfaces vault-ui + launch-config, chain 97 binding;
  factoryAddress is the deployed testnet factory (below); artifactId is still a placeholder until scaffold
- `VaultABI.ts`, minimal non-standard ABI fragments
- `i18n.json`, en + zh (zh translated phase 3)

Factory deployed on BNB testnet: 0x10921bE9CbB47a6C45B0C44CdFB65B29835ECDd8
(https://testnet.bscscan.com/address/0x10921bE9CbB47a6C45B0C44CdFB65B29835ECDd8).
Next: scaffold/register with that factory address +
test token 0xf8ac72e7adefbce6ff22d9a9238512933e247777, then
`vault:check`, `vault:e2e` (multi-row form may need a launch-config
test fixture), `vault:package`, `vault:verify-package`; deliverable zip
goes to Flap Artifact Workbench / dev group for the preview link
(public action, owner approval).
