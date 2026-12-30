// Minimal non-standard ABI fragments for PrivateSplitVault.
// Drop into flap-vault-component-template at src/vaults/private-split-vault/
export const vaultAbi = [
  { type: "function", name: "description", stateMutability: "view", inputs: [], outputs: [{ type: "string" }] },
  { type: "function", name: "recipientCount", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalRevenue", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "totalNetAllocated", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "commissionBps", stateMutability: "view", inputs: [], outputs: [{ type: "uint16" }] },
  { type: "function", name: "commissionReceiver", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "vestingStart", stateMutability: "view", inputs: [], outputs: [{ type: "uint64" }] },
  { type: "function", name: "vestingDuration", stateMutability: "view", inputs: [], outputs: [{ type: "uint64" }] },
  { type: "function", name: "vestedBps", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "claimsPaused", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
  {
    type: "function", name: "claimable", stateMutability: "view",
    inputs: [{ name: "recipient", type: "address" }, { name: "salt", type: "bytes32" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function", name: "claim", stateMutability: "nonpayable",
    inputs: [{ name: "salt", type: "bytes32" }], outputs: [{ type: "uint256" }],
  },
  { type: "function", name: "sync", stateMutability: "nonpayable", inputs: [], outputs: [] },
  { type: "function", name: "claimCommission", stateMutability: "nonpayable", inputs: [], outputs: [{ type: "uint256" }] },
] as const;
