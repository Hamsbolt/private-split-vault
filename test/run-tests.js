// Local EVM tests: solc compile + ganache in-process + ethers.
// Run: npm test   (no network, no real keys, no chain transactions)
const { ethers } = require("ethers");
const { compileAll, localChain, commitment, encodeVaultData, deployFactory, createVault } =
  require("../scripts/lib");

let passed = 0;
let failed = 0;
function check(name, cond, extra = "") {
  if (cond) {
    passed++;
    console.log(`  PASS ${name}${extra ? " — " + extra : ""}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${extra ? " — " + extra : ""}`);
  }
}
async function expectRevert(name, promise) {
  try {
    const tx = await promise;
    if (tx && tx.wait) await tx.wait();
    check(name, false, "did not revert");
  } catch (e) {
    check(name, true, "reverted");
  }
}
const ETH = (n) => ethers.parseEther(String(n));

async function main() {
  const { artifacts, warnings, solcVersion } = compileAll();
  console.log(`Compiled with solc ${solcVersion}; warnings: ${warnings.length}`);
  for (const w of warnings) console.log("  warn:", w.message);
  check("contracts compile", !!artifacts.PrivateSplitVault && !!artifacts.PrivateSplitVaultFactory);

  const { provider, signers, portal, guardian, increaseTime } = await localChain();
  const [deployer, , , creator, alice, bob, commission, stranger] = signers;
  const aliceAddr = await alice.getAddress();
  const bobAddr = await bob.getAddress();
  const commissionAddr = await commission.getAddress();
  const saltAlice = ethers.id("alice-secret-salt");
  const saltBob = ethers.id("bob-secret-salt");

  check("local chainId == 97 (BNB testnet)", (await provider.getNetwork()).chainId === 97n);
  const factory = await deployFactory(artifacts, deployer);
  check("factorySpecVersion() == v2.4", (await factory.factorySpecVersion()) === "v2.4");
  check("isQuoteTokenSupported(native)", await factory.isQuoteTokenSupported(ethers.ZeroAddress));
  const dataSchema = await factory.vaultDataSchema();
  check("vaultDataSchema has 5 fields, not array", dataSchema.fields.length === 5 && dataSchema.isArray === false);
  check("vaultDataSchema field order", dataSchema.fields.map((f) => f.name).join(",") === "commissionReceiver,commissionBps,vestingDuration,commitments,shareBps");
  const policies = await factory.tokenCreationPolicies();
  check("tokenCreationPolicies vaultBps gt 0", policies.length === 1 && policies[0].target === "vaultBps" && policies[0].operator === "gt");
  const validation = (vaultBps) => ethers.AbiCoder.defaultAbiCoder().encode(
    ["tuple(uint8,address,uint16,uint16,uint16,uint16,uint16,uint16,address,uint256)"],
    [[1, ethers.ZeroAddress, 300, 300, vaultBps, 0, 0, 0, ethers.ZeroAddress, 0]]);
  check("onBeforeLaunch accepts vaultBps>0", (await factory.onBeforeLaunch(validation(5000)))[0] === true);
  check("onBeforeLaunch rejects vaultBps=0", (await factory.onBeforeLaunch(validation(0)))[0] === false);

  const vesting = 100 * 24 * 3600; // 100 days
  const vaultData = encodeVaultData({
    commissionReceiver: commissionAddr,
    commissionBps: 200, // 2% of revenue, public
    vestingDuration: vesting,
    commitments: [commitment(aliceAddr, saltAlice), commitment(bobAddr, saltBob)],
    shareBps: [6000, 4000],
  });

  // Only VaultPortal may create vaults.
  await expectRevert(
    "newVault rejects non-portal caller",
    factory.connect(stranger).newVault(ethers.ZeroAddress, ethers.ZeroAddress, await creator.getAddress(), vaultData)
  );

  const vault = await createVault(artifacts, factory, portal, {
    taxToken: "0x000000000000000000000000000000000000dEaD", // predicted, never called
    quoteToken: ethers.ZeroAddress,
    creator: await creator.getAddress(),
    vaultData,
  });
  const vaultAddr = await vault.getAddress();
  console.log(`  vault (beacon proxy) at ${vaultAddr}`);

  check("vaultSpecVersion() == v3", (await vault.vaultSpecVersion()) === "v3");
  check("vaultQuoteToken() == native", (await vault.vaultQuoteToken()) === ethers.ZeroAddress);
  check("recipientCount == 2", (await vault.recipientCount()) === 2n);
  const uiSchema = await vault.vaultUISchema();
  check("vaultUISchema vaultType", uiSchema.vaultType === "PrivateSplitVault");
  check("vaultUISchema methods", uiSchema.methods.map((m) => m.name).join(",") === "claim,claimable,sync,claimCommission");
  check("vaultUISchema claim is write w/ bytes32 salt", uiSchema.methods[0].isWriteMethod === true && uiSchema.methods[0].inputs[0].fieldType === "bytes32");

  const desc = await vault.description();
  console.log(`  description(): ${desc}`);
  check("description states commission 200 bps", desc.includes("200 bps"));
  check(
    "description does NOT contain recipient addresses",
    !desc.toLowerCase().includes(aliceAddr.toLowerCase()) &&
      !desc.toLowerCase().includes(bobAddr.toLowerCase())
  );

  // Implementation contract itself is locked (OZ _disableInitializers).
  const beaconAddr = await factory.beacon();
  const beacon = new ethers.Contract(beaconAddr, ["function implementation() view returns (address)"], deployer);
  const impl = new ethers.Contract(await beacon.implementation(), artifacts.PrivateSplitVault.abi, deployer);
  await expectRevert(
    "implementation initialize reverts (locked)",
    impl.initialize(ethers.ZeroAddress, ethers.ZeroAddress, await creator.getAddress(), commissionAddr, 0, 0, [commitment(aliceAddr, saltAlice)], [10000])
  );

  // Revenue: 10 ETH native arrives (as tax dispatch would send it).
  const revenueTx = await deployer.sendTransaction({ to: vaultAddr, value: ETH(10) });
  const revenueReceipt = await revenueTx.wait();
  check("receive() gas <= 1,000,000 (spec rule 005)", revenueReceipt.gasUsed <= 1000000n, revenueReceipt.gasUsed.toString());
  check("totalRevenue == 10 ETH", (await vault.totalRevenue()) === ETH(10));
  check("commissionAccrued == 0.2 ETH (2%)", (await vault.commissionAccrued()) === ETH("0.2"));
  check("totalNetAllocated == 9.8 ETH", (await vault.totalNetAllocated()) === ETH("9.8"));

  // Wrong salt / stranger with leaked salt cannot claim.
  await expectRevert("claim with wrong salt reverts", vault.connect(alice).claim(ethers.id("wrong")));
  await expectRevert(
    "stranger with Alice's leaked salt cannot claim to self",
    vault.connect(stranger).claim(saltAlice)
  );

  // ~0% vested at start: claimable ~0 (a few seconds may have passed).
  const claimable0 = await vault.claimable(aliceAddr, saltAlice);
  check("claimable at vesting start is dust (<0.001 ETH)", claimable0 < ETH("0.001"), ethers.formatEther(claimable0));

  // Advance 50 days: 50% vested. Alice entitlement = 60% of 9.8 = 5.88; half = 2.94.
  await increaseTime(50 * 24 * 3600);
  const aliceBefore = await provider.getBalance(aliceAddr);
  const claimTx = await vault.connect(alice).claim(saltAlice);
  const claimReceipt = await claimTx.wait();
  const gasCost = claimReceipt.gasUsed * claimReceipt.gasPrice;
  const aliceAfter = await provider.getBalance(aliceAddr);
  const aliceGot = aliceAfter - aliceBefore + gasCost;
  check(
    "Alice claims ~2.94 ETH at 50% vesting",
    aliceGot > ETH("2.93") && aliceGot < ETH("2.95"),
    ethers.formatEther(aliceGot)
  );
  await expectRevert("immediate second claim reverts (nothing new vested)", vault.connect(alice).claim(saltAlice));

  // Commission can be triggered by anyone, pays only the receiver.
  const commBefore = await provider.getBalance(commissionAddr);
  await vault.connect(stranger).claimCommission();
  const commAfter = await provider.getBalance(commissionAddr);
  check("commission paid 0.2 ETH to receiver", commAfter - commBefore === ETH("0.2"));

  // Guardian pause blocks claims; non-guardian cannot pause.
  await expectRevert("non-guardian cannot pause", vault.connect(stranger).setClaimsPaused(true));
  await vault.connect(guardian).setClaimsPaused(true);
  await expectRevert("claim while paused reverts", vault.connect(bob).claim(saltBob));
  await vault.connect(guardian).setClaimsPaused(false);

  // Advance past vesting end; Bob claims full 40% of 9.8 = 3.92, Alice remainder.
  await increaseTime(60 * 24 * 3600);
  const bobBefore = await provider.getBalance(bobAddr);
  const bobTx = await vault.connect(bob).claim(saltBob);
  const bobReceipt = await bobTx.wait();
  const bobGot = (await provider.getBalance(bobAddr)) - bobBefore + bobReceipt.gasUsed * bobReceipt.gasPrice;
  check("Bob claims 3.92 ETH after full vesting", bobGot === ETH("3.92"), ethers.formatEther(bobGot));

  const alice2Before = await provider.getBalance(aliceAddr);
  const alice2Tx = await vault.connect(alice).claim(saltAlice);
  const alice2Receipt = await alice2Tx.wait();
  const alice2Got =
    (await provider.getBalance(aliceAddr)) - alice2Before + alice2Receipt.gasUsed * alice2Receipt.gasPrice;
  const aliceTotal = aliceGot + alice2Got;
  check(
    "Alice total == 5.88 ETH (60% of net)",
    aliceTotal > ETH("5.87") && aliceTotal <= ETH("5.88"),
    ethers.formatEther(aliceTotal)
  );
  const vaultBal = await provider.getBalance(vaultAddr);
  check("vault balance drained to dust (<0.001 ETH)", vaultBal < ETH("0.001"), ethers.formatEther(vaultBal));

  // New revenue after vesting: balance-delta still recognized after outflows.
  await deployer.sendTransaction({ to: vaultAddr, value: ETH(1) });
  check("post-claim revenue recognized (total 11 ETH)", (await vault.totalRevenue()) === ETH(11));

  // Invalid configs revert at creation.
  const badShares = encodeVaultData({
    commissionReceiver: commissionAddr,
    commissionBps: 200,
    vestingDuration: vesting,
    commitments: [commitment(aliceAddr, saltAlice)],
    shareBps: [9000],
  });
  await expectRevert(
    "shares not summing to 10000 reverts",
    factory.connect(portal).newVault(ethers.ZeroAddress, ethers.ZeroAddress, await creator.getAddress(), badShares)
  );
  const badCommission = encodeVaultData({
    commissionReceiver: commissionAddr,
    commissionBps: 1001,
    vestingDuration: vesting,
    commitments: [commitment(aliceAddr, saltAlice)],
    shareBps: [10000],
  });
  await expectRevert(
    "commission above 1000 bps cap reverts",
    factory.connect(portal).newVault(ethers.ZeroAddress, ethers.ZeroAddress, await creator.getAddress(), badCommission)
  );
  const dup = encodeVaultData({
    commissionReceiver: commissionAddr,
    commissionBps: 200,
    vestingDuration: vesting,
    commitments: [commitment(aliceAddr, saltAlice), commitment(aliceAddr, saltAlice)],
    shareBps: [5000, 5000],
  });
  await expectRevert(
    "duplicate commitment reverts",
    factory.connect(portal).newVault(ethers.ZeroAddress, ethers.ZeroAddress, await creator.getAddress(), dup)
  );

  // ERC-20 quote vault: transfer first, then zero-value wake.
  const tokenFactory = new ethers.ContractFactory(artifacts.MockERC20.abi, artifacts.MockERC20.bytecode, deployer);
  const token = await tokenFactory.deploy();
  await token.waitForDeployment();
  const tokenAddr = await token.getAddress();
  const ercVault = await createVault(artifacts, factory, portal, {
    taxToken: "0x000000000000000000000000000000000000dEaD",
    quoteToken: tokenAddr,
    creator: await creator.getAddress(),
    vaultData: encodeVaultData({
      commissionReceiver: commissionAddr,
      commissionBps: 0,
      vestingDuration: 0, // instant vesting
      commitments: [commitment(aliceAddr, saltAlice)],
      shareBps: [10000],
    }),
  });
  const ercVaultAddr = await ercVault.getAddress();
  check("ERC20 vaultQuoteToken set", (await ercVault.vaultQuoteToken()) === tokenAddr);
  await token.mint(ercVaultAddr, ETH(100));
  await deployer.sendTransaction({ to: ercVaultAddr, value: 0 }); // wake
  check("ERC20 revenue recognized via balance delta", (await ercVault.totalRevenue()) === ETH(100));
  await ercVault.connect(alice).claim(saltAlice);
  check("Alice received 100 MQUOTE", (await token.balanceOf(aliceAddr)) === ETH(100));

  // Beacon upgrade surface: Guardian only, lock is final.
  const implFactory = new ethers.ContractFactory(
    artifacts.PrivateSplitVault.abi,
    artifacts.PrivateSplitVault.bytecode,
    deployer
  );
  const newImpl = await implFactory.deploy();
  await newImpl.waitForDeployment();
  await expectRevert(
    "non-guardian cannot upgrade implementation",
    factory.connect(stranger).upgradeVaultImplementation(await newImpl.getAddress())
  );
  await factory.connect(guardian).upgradeVaultImplementation(await newImpl.getAddress());
  check("guardian upgrade succeeds; vault still readable", (await vault.vaultSpecVersion()) === "v3");
  await factory.connect(guardian).lockVaultUpgrades();
  await expectRevert(
    "upgrade after lock reverts",
    factory.connect(guardian).upgradeVaultImplementation(await newImpl.getAddress())
  );

  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
