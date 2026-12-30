// Shared local compile/deploy helpers. Local EVM only (ganache in-process,
// chainId 97 so canonical Flap bases resolve BNB-testnet addresses;
// VaultPortal/Guardian are impersonated via unlocked accounts).
// No real keys, no network, no mainnet/testnet transactions.
const fs = require("fs");
const path = require("path");
const solc = require("solc");
const ganache = require("ganache");
const { ethers } = require("ethers");

const ROOT = path.join(__dirname, "..");

// Canonical Flap addresses on BNB Chain testnet (chain 97), from
// contracts/flap/VaultFactoryBaseV2.sol / VaultBase.sol (verbatim copy of
// flap-sh/FlapVaultExample @ 5949cc7eb99bcb5ac5f679cc710ae456e627f12a).
const VAULT_PORTAL_97 = "0x027e3704fC5C16522e9393d04C60A3ac5c0d775f";
const GUARDIAN_97 = "0x76Fa8C526f8Bc27ba6958B76DeEf92a0dbE46950";

function compileAll() {
  const files = [
    "contracts/PrivateSplitVault.sol",
    "contracts/PrivateSplitVaultFactory.sol",
    "contracts/MockERC20.sol",
  ];
  const sources = {};
  for (const f of files) sources[f] = { content: fs.readFileSync(path.join(ROOT, f), "utf8") };
  const input = {
    language: "Solidity",
    sources,
    settings: {
      evmVersion: "shanghai", // ganache + BNB Chain compatible target
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } },
    },
  };
  const out = JSON.parse(
    solc.compile(JSON.stringify(input), {
      import: (p) => {
        // Resolve imports: project tree, then node_modules with the
        // remappings FlapVaultExample uses (@openzeppelin/ ->
        // @openzeppelin/contracts, @openzeppelin-contracts-upgradeable/
        // -> @openzeppelin/contracts-upgradeable).
        const candidates = [
          path.join(ROOT, p),
          path.join(ROOT, "contracts", p),
          path.join(ROOT, "contracts/flap", path.basename(p)),
          path.join(ROOT, "node_modules", p),
        ];
        if (p.startsWith("@openzeppelin-contracts-upgradeable/")) {
          candidates.push(
            path.join(ROOT, "node_modules/@openzeppelin/contracts-upgradeable", p.slice("@openzeppelin-contracts-upgradeable/".length))
          );
        } else if (p.startsWith("@openzeppelin/")) {
          candidates.push(
            path.join(ROOT, "node_modules/@openzeppelin/contracts", p.slice("@openzeppelin/".length))
          );
        }
        for (const c of candidates) if (fs.existsSync(c)) return { contents: fs.readFileSync(c, "utf8") };
        return { error: "not found: " + p };
      },
    })
  );
  const errors = (out.errors || []).filter((e) => e.severity === "error");
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join("\n"));
  const warnings = (out.errors || []).filter((e) => e.severity === "warning");
  const artifacts = {};
  for (const f of Object.keys(out.contracts)) {
    for (const name of Object.keys(out.contracts[f])) {
      artifacts[name] = {
        abi: out.contracts[f][name].abi,
        bytecode: "0x" + out.contracts[f][name].evm.bytecode.object,
      };
    }
  }
  return { artifacts, warnings, solcVersion: solc.version() };
}

async function localChain() {
  const raw = ganache.provider({
    logging: { quiet: true },
    chain: { chainId: 97 }, // BNB testnet: canonical bases resolve testnet addrs
    wallet: { unlockedAccounts: [VAULT_PORTAL_97, GUARDIAN_97] },
  });
  const provider = new ethers.BrowserProvider(raw, undefined, { cacheTimeout: -1 });
  const signers = [];
  for (let i = 0; i < 8; i++) signers.push(await provider.getSigner(i));
  // Impersonated canonical actors (funded below for gas).
  const portal = await provider.getSigner(VAULT_PORTAL_97);
  const guardian = await provider.getSigner(GUARDIAN_97);
  for (const actor of [VAULT_PORTAL_97, GUARDIAN_97]) {
    await signers[0].sendTransaction({ to: actor, value: ethers.parseEther("10") });
  }
  const increaseTime = async (seconds) => {
    await raw.request({ method: "evm_increaseTime", params: [seconds] });
    await raw.request({ method: "evm_mine", params: [] });
  };
  return { provider, signers, portal, guardian, increaseTime };
}

function commitment(recipient, saltHex) {
  return ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(["address", "bytes32"], [recipient, saltHex])
  );
}

function encodeVaultData({ commissionReceiver, commissionBps, vestingDuration, commitments, shareBps }) {
  return ethers.AbiCoder.defaultAbiCoder().encode(
    ["address", "uint16", "uint64", "bytes32[]", "uint16[]"],
    [commissionReceiver, commissionBps, vestingDuration, commitments, shareBps]
  );
}

async function deployFactory(artifacts, deployer) {
  const f = new ethers.ContractFactory(
    artifacts.PrivateSplitVaultFactory.abi,
    artifacts.PrivateSplitVaultFactory.bytecode,
    deployer
  );
  const factory = await f.deploy();
  await factory.waitForDeployment();
  return factory;
}

async function createVault(artifacts, factory, portal, { taxToken, quoteToken, creator, vaultData }) {
  const tx = await factory.connect(portal).newVault(taxToken, quoteToken, creator, vaultData);
  const receipt = await tx.wait();
  const iface = new ethers.Interface(artifacts.PrivateSplitVaultFactory.abi);
  let vaultAddr = null;
  for (const log of receipt.logs) {
    try {
      const parsed = iface.parseLog(log);
      if (parsed && parsed.name === "VaultCreated") vaultAddr = parsed.args.vault;
    } catch {}
  }
  if (!vaultAddr) throw new Error("VaultCreated event not found");
  return new ethers.Contract(vaultAddr, artifacts.PrivateSplitVault.abi, portal);
}

module.exports = { compileAll, localChain, commitment, encodeVaultData, deployFactory, createVault, VAULT_PORTAL_97, GUARDIAN_97 };
