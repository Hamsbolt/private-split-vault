# Private Split Vault

Vault buat Flap Track di BNB Chain Privacy Hackathon (deadline submit
15 Jan 2027 23:59 UTC). Idenya sederhana: split revenue ke tim/KOL tanpa
publish alamat wallet mereka di awal. Detail mekaniknya di bawah, batas
privasinya juga, yang terakhir itu penting, jangan di-skip. Status (2026-12-30): kontrak + UI sudah di-wire ke file kanonik Flap,
test hijau, factory sudah terdeploy di BNB Chain testnet (alamat di
bawah). Preview UI + test launch belum jalan.

## Deployed (BNB Chain testnet, chain 97)

Factory: `0x10921bE9CbB47a6C45B0C44CdFB65B29835ECDd8`
https://testnet.bscscan.com/address/0x10921bE9CbB47a6C45B0C44CdFB65B29835ECDd8

Deploy tx: https://testnet.bscscan.com/tx/0x9f304bc3c91091989de07cd8a1c0758d1a572e4af8279512190c17e3fbc7ea4a
(status sukses, gas used 4,384,202, persis estimasi lokalnya, kebetulan
yang menyenangkan). Dicek ulang read-only setelah deploy:
`factorySpecVersion()` = "v2.4", `vaultDataSchema()` ngembaliin 5 field
(commissionReceiver, commissionBps, vestingDuration, commitments,
shareBps), `isQuoteTokenSupported(address(0))` = true,
`tokenCreationPolicies()` = vaultBps harus > 0.

Test launch (belum dijalankan, ini langkah demo berikutnya):
https://flap.sh/launch?vaultfactory=0x10921bE9CbB47a6C45B0C44CdFB65B29835ECDd8&chain=bnb-testnet&lang=en

---

## What it is

A Flap Tax Vault that splits tax-token revenue between a team/KOL roster
**without publishing the roster's wallet addresses at launch**, with
linear vesting and a public, capped commission.

Flap's built-in Split Vault publishes every recipient and pays out
instantly. This vault instead registers **commitments**:
`keccak256(abi.encode(recipient, salt))` plus a bps share per recipient
(max 10 recipients, shares sum to 10,000 bps of net revenue). A recipient
claims by calling `claim(salt)` from their own wallet; the contract
recomputes the commitment from `msg.sender + salt`, so a leaked salt
cannot redirect funds to anyone else. Vesting (e.g. 30–90 days, linear)
stops team members taking fees and leaving, the retention problem the
built-in Split Vault does not solve.

This targets the Flap track's explicit bonus category: **private Vault
claims**. Judging fit: originality (commitment roster + vesting on top of
the split mechanic), use of Flap building blocks (VaultBaseV3,
VaultFactoryBaseV2, beacon proxy with Guardian-only upgrades,
balance-delta accounting, UI/data schemas), product completeness
(factory, vault, commission, pause, native + ERC-20 quote revenue).

## Privacy: honest limits

What is private:
- Recipient wallet identities before they claim. They never appear in
  `vaultData`, events, `description()`, or the UI schema, only hashes.

What is **not** private (by design, and stated in `description()`):
- Recipient count, each share size, vesting terms, commission rate and
  receiver, total revenue, claim amounts and timing.
- **The claim transaction itself.** Claiming reveals the recipient
  on-chain from that moment. This delays doxxing until the recipient
  chooses to claim; it is not anonymity, not a mixer, and does not hide
  fund flows. Total insider share is 100% of net revenue and is public,
  so buyers can price that in, the vault hides *who*, never *how much*.

Residual risks: a weak/guessable salt lets anyone brute-force which
address a commitment belongs to (use a random 32-byte salt per
recipient); share sizes plus timing can fingerprint a roster; revenue
arriving after vesting ends is claimable immediately (per-tranche
vesting is a v2 improvement).

## Flap interface compliance (verified vs docs, 2026-12-30)

Source: https://docs.flap.sh/en/flap/v2/developers/bonding-curve/build-on-bonding-curve

- Vault inherits `VaultBaseV3`: `description()` (dynamic, states the
  commission), `vaultUISchema()`, `vaultQuoteToken()` (set once at
  initialize, never changes), `vaultSpecVersion()` returns `"v3"`.
- Factory inherits `VaultFactoryBaseV2`: `newVault(taxToken, quoteToken,
  creator, vaultData)` callable only by VaultPortal, never calls the
  predicted `taxToken`; `isQuoteTokenSupported()`; `vaultDataSchema()`;
  `onBeforeLaunch`/`_validateBeforeLaunch`; `tokenCreationPolicies()`;
  `factorySpecVersion()` returns **`"v2.4"`**.
- Revenue accounting is Flap's balance-delta model: recognize
  `balance - accountedQuote`, decrement the baseline on **every**
  outflow, silent no-op wake-ups, light `receive()`. Works for native
  and ERC-20 quote revenue (ERC-20: transfer first, then zero-value
  wake).
- Vaults sit behind a beacon proxy; `upgradeVaultImplementation()` and
  `lockVaultUpgrades()` are Guardian-only. Guardian also holds the
  emergency claim pause. Factory itself is immutable.
- Commission is capped at 1,000 bps of revenue in code and disclosed in
  `description()`. Denominator matters here, penyebutnya fee yang masuk
  vault, bukan volume trading. Contoh kecil: token tax 2%, vault dapat
  separuh tax, volume 10.000, fee masuk vault 100, komisi cap 10% dari
  100 itu, jadi 10, alias 0,1% dari volume. Bukan 10% dari volume. (Flap's recommended formula ≈0.06% of traded volume
  should be adopted at integration time once the token tax rate is read
  on-chain; the prototype takes an explicit bps config instead.)

### Phase 2 verification (2026-12-30, official public sources)

- Canonical interfaces are public: https://github.com/flap-sh/FlapVaultExample
  `src/flap/` (VaultBase, VaultBaseV2, VaultBaseV3, VaultFactoryBaseV2,
  IVaultFactory, IVaultSchemasV1, IVaultPortal, IPortal, + service
  interfaces). Docs: https://docs.flap.sh/en/flap/v2/developers/bonding-curve/build-on-bonding-curve
  ("Copy both, with the files they import, from FlapVaultExample/src/flap").
- Verified BNB testnet (chain 97) addresses from canonical bases:
  Portal `0x5bEacaF7ABCbB3aB280e80D007FD31fcE26510e9`,
  VaultPortal `0x027e3704fC5C16522e9393d04C60A3ac5c0d775f`,
  Guardian `0x76Fa8C526f8Bc27ba6958B76DeEf92a0dbE46950`.
  (BNB mainnet 56: Portal `0xe2cE6ab80874Fa9Fa2aAE65D277Dd6B8e65C9De0`,
  VaultPortal `0x90497450f2a706f1951b5bdda52B4E5d16f34C06`,
  Guardian `0x9e27098dcD8844bcc6287a557E0b4D09C86B8a4b`.)
- Canonical `_getPortal/_getVaultPortal/_getGuardian` are non-virtual and
  chainId-resolved: after the verbatim swap, local tests need fork/
  impersonation (example repo uses Foundry fork tests, FlapBSCFixture).
- `factorySpecVersion()`: base default `"v2.2"`, docs require override to
  `"v2.4"`, our factory already returns `"v2.4"`.
- Schema structs now match canonical shapes (VaultUISchema.vaultType +
  VaultMethodSchema[], FactoryPolicy target/operator/value/description,
  LaunchValidationDataV1 with enum tokenVersion); base `onBeforeLaunch`
  decodes and forwards, as canonical does.
- UI template is public: https://github.com/flap-sh/flap-vault-component-template
  Two surfaces in one package: post-launch Tax Info (`Component.tsx`) and
  launch-time factory config (`LaunchConfig.tsx`, named export, manifest
  surfaces ["vault-ui","launch-config"]). Skeleton in `ui/` (see ui/README.md).
- Boss approved external code intake 2026-12-30 (twice, incl. after the
  automated risk-check flag); phase 3 completed the swap.

### Phase 3 integration (done 2026-12-30, approved)

| Part | Status |
|---|---|
| `contracts/flap/` | Verbatim copy of FlapVaultExample `src/flap/` @ 5949cc7 (diff-clean) |
| Portal/VaultPortal/Guardian | Canonical per-chainId resolution; tests impersonate testnet addresses on ganache chainId 97 |
| Beacon proxy | OpenZeppelin 4.9.6 `UpgradeableBeacon` + `BeaconProxy` + `Initializable` (`_disableInitializers` on impl) |
| Errors | Literal bilingual `require()` strings (spec rule 004) |
| Spec checker | `audit_muse_spark.md`, no Critical/High; warnings: commission-formula justification, JS vs Foundry test format |
| UI | `ui/private-split-vault/` wired: viem commitment hashing, salt generation + save gate, template SDK/UI primitives, en/zh i18n. Manifest factoryAddress = deployed testnet factory; artifactId still placeholder until scaffold |
| Deploy package | `deploy/deploy.html` (MetaMask, owner signs) + `deploy/PrivateSplitVaultFactory.json` (ABI/bytecode). Measured deploy gas 4,384,202; newVault 369,109; receive() wake 126,281 |
| Preview | Publish in Flap dev group for preview link (public action, owner approval) |
| `vault:check` template | Lolos 2026-12-30 (`ok: true`, issues kosong) + `tsc --noEmit` bersih, di salinan template lokal dengan binding factory placeholder. Binding factory asli sudah masuk manifest; `vault:e2e`/package menyusul. |

## Run it (local only, no keys, no network chain)

```sh
npm install   # solc, ethers, ganache, OpenZeppelin 4.9.6
npm test      # compile + 44 local-EVM assertions (chainId 97)
npm run demo  # narrated simulation: launch -> revenue -> vesting -> claims
```

Verified 2026-12-30 on this machine: solc 0.8.26 (evmVersion shanghai),
ganache 7 in-process at chainId 97, ethers 6, canonical Flap bases,
OpenZeppelin 4.9.6. **Result: 44 passed, 0 failed, 0 warnings**
(phase 3 added chainId, locked-implementation, and receive()-gas
assertions; receive wake measured 126,281 gas). Covered: spec
versions, portal-only vault creation, description privacy, native
revenue split (10 -> 0.2 commission / 9.8 net), wrong-salt and
leaked-salt claim rejection, 50% vesting claim (2.94 of 5.88),
double-claim rejection, commission payout, Guardian pause, full-vesting
claims (Bob 3.92, Alice total 5.88, vault drains to 0), post-claim
revenue recognition, invalid-config reverts (share sum, commission cap,
duplicate commitment), ERC-20 quote revenue via balance delta, and
Guardian-only upgrade + lock.

## Files

- `contracts/PrivateSplitVault.sol`, vault logic (commitments, vesting, claims, commission)
- `contracts/PrivateSplitVaultFactory.sol`, factory, beacon, schemas, validation
- `contracts/flap/`, canonical Flap interfaces/bases, verbatim @ 5949cc7
- `ui/private-split-vault/`, UI template package (5 files) + `ui/README.md`
- `deploy/`, MetaMask deploy page + factory ABI/bytecode JSON
- `audit_muse_spark.md`, flap-vault-spec-checker report
- `PERTANYAAN-GRUP-DEV-FLAP.md`, draft dev-group questions (not sent)
- `contracts/MockERC20.sol`, test token
- `test/run-tests.js`, local EVM test suite
- `scripts/demo.js`, narrated local demo
- `scripts/lib.js`, compile/deploy helpers

## Remaining work to a submittable entry (each step gated on owner approval)

1. ~~External code intake + canonical swap + spec-checker~~, done
   phase 3 (approved 2026-12-30).
2. Ask dev-group questions (`PERTANYAAN-GRUP-DEV-FLAP.md`, draft ready,
   not sent), esp. array field types in vaultDataSchema/LaunchConfig.
3. ~~Deploy factory to BNB Chain testnet~~, done 2026-12-30, see
   Deployed section above. Original steps kept for the record:
   a. Deployer wallet (public): `0x579FADFaB1309412Fc03bd3684840d6DdF3D692C`.
      Never share seed/private key; owner signs every transaction.
   b. Add network: RPC `https://bsc-testnet-dataseed.bnbchain.org`,
      chainId 97, symbol tBNB, explorer https://testnet.bscscan.com
   c. Faucet only if needed: deployer wallet already holds ~0.199 tBNB
      (verified 2026-12-30); measured deploy gas 4,384,202 ≈ 0.00044
      tBNB at the observed 0.1 gwei testnet gas price (0.044 tBNB even
      at 10 gwei). No BNB purchase needed.
   d. Deploy `PrivateSplitVaultFactory`: open `deploy/deploy.html` in
      your Chrome, connect MetaMask, one signature. Record the
      factory address it prints.
   e. Verify on testnet.bscscan.com; call factorySpecVersion() = "v2.4",
      vaultDataSchema(), isQuoteTokenSupported(address(0)).
   f. Test launch via Flap launch page with
      `?vaultfactory=<factory>&chain=bnb-testnet`, small tBNB first buy,
      then a buy/sell + dispatch to prove revenue reaches the vault,
      and a salt claim from a recipient wallet.
4. UI package is wired; after deploy, scaffold/register it in
   flap-vault-component-template with the real testnet factory + test
   token 0xf8ac72e7adefbce6ff22d9a9238512933e247777, then
   vault:check/e2e/package (e2e may need a launch-config fixture for
   the multi-row form).
5. Publish preview in the Flap dev group; get the preview link.
6. HackQuest submission (already registered): codebase, app/preview
   link, X post, video pitch, write-up; select Flap track. Prizes:
   1st US$3,000 + free audit & mainnet support, 2nd US$1,500,
   3rd US$500. No profit is promised; worst case the entry does not
   place and the cost was time.

## TODO jujur-jujuran

- Komisi masih bps eksplisit pilihan creator (cap 10%), belum formula
  rekomendasi Flap yang berbasis tax rate. Sudah ditanya di draf grup dev,
  belum dikirim. Kalau Flap maksa formula, ubahnya gampang tapi ekonomi
  creator berubah, keputusan itu belum diambil.
- Test masih JS (ethers+ganache), bukan Foundry. Coverage-nya lengkap,
  formatnya saja yang beda dari rule 006.
- Vesting per-tranche belum ada. Revenue yang masuk setelah vesting
  selesai bisa langsung di-claim. Buat v1 oke, buat produk beneran
  ini yang pertama harus dibenerin.
- UI lolos vault:check + typecheck, factory testnet sudah terdeploy,
  tapi preview host beneran belum jalan (e2e/package menyusul). Hashing-nya standar ABI, tetap saja belum
  dibuktikan end-to-end lawan kontrak terdeploy.
