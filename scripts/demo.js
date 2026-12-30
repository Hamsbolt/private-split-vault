// Local demo: simulates a Flap launch + tax revenue + private claims.
// Run: npm run demo   (ganache in-process; no network, no real keys)
const { ethers } = require("ethers");
const { compileAll, localChain, commitment, encodeVaultData, deployFactory, createVault } = require("./lib");

const fmt = (wei) => `${ethers.formatEther(wei)} BNB(sim)`;

async function main() {
  const { artifacts } = compileAll();
  const { provider, signers, portal, guardian, increaseTime } = await localChain();
  const [deployer, , , creator, alice, bob, commission] = signers;
  const aliceAddr = await alice.getAddress();
  const bobAddr = await bob.getAddress();
  const saltAlice = ethers.id("alice-secret-salt");
  const saltBob = ethers.id("bob-secret-salt");

  console.log("== Private Split Vault — local demo ==");
  console.log("Roster (known only to creator + each member): Alice 60%, Bob 40%");
  console.log("On-chain at launch: only keccak256(recipient, salt) hashes + shares.\n");

  const factory = await deployFactory(artifacts, deployer);
  console.log(`Factory deployed locally. factorySpecVersion = ${await factory.factorySpecVersion()}`);

  const vault = await createVault(artifacts, factory, portal, {
    taxToken: "0x000000000000000000000000000000000000dEaD",
    quoteToken: ethers.ZeroAddress,
    creator: await creator.getAddress(),
    vaultData: encodeVaultData({
      commissionReceiver: await commission.getAddress(),
      commissionBps: 200,
      vestingDuration: 90 * 24 * 3600,
      commitments: [commitment(aliceAddr, saltAlice), commitment(bobAddr, saltBob)],
      shareBps: [6000, 4000],
    }),
  });
  const vaultAddr = await vault.getAddress();
  console.log(`Vault created by VaultPortal(sim): ${vaultAddr}`);
  console.log(`description(): ${await vault.description()}\n`);

  console.log("Tax revenue arrives: 10 BNB(sim) dispatched to the vault...");
  await deployer.sendTransaction({ to: vaultAddr, value: ethers.parseEther("10") });
  console.log(`  commission accrued (2%, public): ${fmt(await vault.commissionAccrued())}`);
  console.log(`  net for roster: ${fmt(await vault.totalNetAllocated())}`);
  console.log(`  Alice claimable now (vesting just started): ${fmt(await vault.claimable(aliceAddr, saltAlice))}\n`);

  console.log("45 days pass (50% vested). Alice claims with her salt — this");
  console.log("transaction is the moment her wallet becomes public on-chain:");
  await increaseTime(45 * 24 * 3600);
  const tx = await vault.connect(alice).claim(saltAlice);
  await tx.wait();
  console.log(`  Alice claimed. Her remaining claimable: ${fmt(await vault.claimable(aliceAddr, saltAlice))}`);
  console.log(`  Bob has not claimed; his identity is still only a hash on-chain.`);
  console.log(`  Bob claimable (view, needs his salt): ${fmt(await vault.claimable(bobAddr, saltBob))}\n`);

  console.log("90+ days: vesting complete. Bob claims his full share,");
  console.log("commission is paid out, vault drains to dust.");
  await increaseTime(50 * 24 * 3600);
  await (await vault.connect(bob).claim(saltBob)).wait();
  await (await vault.connect(alice).claim(saltAlice)).wait();
  await (await vault.claimCommission()).wait();
  console.log(`  Vault balance left: ${fmt(await provider.getBalance(vaultAddr))}`);
  console.log("\nDemo done. Everything ran on a local in-process EVM.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
