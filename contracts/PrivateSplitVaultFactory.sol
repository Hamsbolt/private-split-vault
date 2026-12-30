// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {VaultFactoryBaseV2} from "./flap/VaultFactoryBaseV2.sol";
import {VaultDataSchema, FieldDescriptor, FactoryPolicy} from "./flap/IVaultSchemasV1.sol";
import {IVaultFactoryValidationV2} from "./flap/IVaultFactory.sol";
import {PrivateSplitVault} from "./PrivateSplitVault.sol";
import {UpgradeableBeacon} from "@openzeppelin/contracts/proxy/beacon/UpgradeableBeacon.sol";
import {BeaconProxy} from "@openzeppelin/contracts/proxy/beacon/BeaconProxy.sol";

/// @title PrivateSplitVaultFactory
/// @notice Flap vault factory. Vaults sit behind an OpenZeppelin beacon proxy;
///         the Flap Guardian is the only upgrade authority (required for
///         the low-risk badge). The factory itself is immutable.
///
///         vaultData layout (ABI-encoded):
///           (address commissionReceiver, uint16 commissionBps,
///            uint64 vestingDurationSeconds,
///            bytes32[] commitments, uint16[] shareBps)
///         commitments[i] = keccak256(abi.encode(recipient_i, salt_i)).
///         Recipient addresses never appear in vaultData.
///
///         Canonical VaultFactoryBaseV2 resolves VaultPortal/Guardian per
///         chainId (BNB testnet 97: VaultPortal
///         0x027e3704fC5C16522e9393d04C60A3ac5c0d775f, Guardian
///         0x76Fa8C526f8Bc27ba6958B76DeEf92a0dbE46950). Local tests
///         impersonate those addresses on a chainId-97 ganache.
contract PrivateSplitVaultFactory is VaultFactoryBaseV2 {
    address public immutable beacon;

    event VaultCreated(address indexed vault, address indexed taxToken, address indexed creator);


    constructor() {
        beacon = address(new UpgradeableBeacon(address(new PrivateSplitVault())));
    }

    function factorySpecVersion() public pure override returns (string memory) {
        return "v2.4";
    }

    /// @notice Native and ERC-20 quote revenue are both handled via
    ///         balance-delta accounting.
    function isQuoteTokenSupported(address) external pure override returns (bool) {
        return true;
    }

    function newVault(address taxToken, address quoteToken, address creator, bytes calldata vaultData)
        external
        override
        returns (address vault)
    {
        require(msg.sender == _getVaultPortal(), unicode"Only VaultPortal / 仅限 VaultPortal 调用");
        (
            address commissionReceiver,
            uint16 commissionBps,
            uint64 vestingDuration,
            bytes32[] memory commitments,
            uint16[] memory shareBps
        ) = abi.decode(vaultData, (address, uint16, uint64, bytes32[], uint16[]));

        vault = address(
            new BeaconProxy(
                beacon,
                abi.encodeCall(
                    PrivateSplitVault.initialize,
                    (
                        taxToken,
                        quoteToken,
                        creator,
                        commissionReceiver,
                        commissionBps,
                        vestingDuration,
                        commitments,
                        shareBps
                    )
                )
            )
        );
        emit VaultCreated(vault, taxToken, creator);
    }

    // ---- Guardian-only upgrade surface ----

    function upgradeVaultImplementation(address impl) external {
        require(msg.sender == _getGuardian(), unicode"Only Guardian / 仅限 Guardian");
        UpgradeableBeacon(beacon).upgradeTo(impl);
    }

    function lockVaultUpgrades() external {
        require(msg.sender == _getGuardian(), unicode"Only Guardian / 仅限 Guardian");
        UpgradeableBeacon(beacon).renounceOwnership();
    }

    // ---- Schemas & validation ----

    function vaultDataSchema() public pure override returns (VaultDataSchema memory s) {
        s.description =
            "Private Split Vault: revenue split between committed recipients (hashes only, identities hidden until claim) with linear vesting and a public commission.";
        s.fields = new FieldDescriptor[](5);
        s.fields[0] = FieldDescriptor("commissionReceiver", "address", "Public commission receiver", 0);
        s.fields[1] = FieldDescriptor("commissionBps", "uint16", "Commission in bps of revenue (max 1000)", 0);
        s.fields[2] = FieldDescriptor("vestingDuration", "uint64", "Linear vesting duration in seconds", 0);
        s.fields[3] =
            FieldDescriptor("commitments", "bytes32[]", "keccak256(abi.encode(recipient, salt)) per recipient", 0);
        s.fields[4] = FieldDescriptor("shareBps", "uint16[]", "Share of net revenue in bps; must sum to 10000", 0);
        s.isArray = false;
    }

    function tokenCreationPolicies() public pure override returns (FactoryPolicy[] memory policies) {
        policies = new FactoryPolicy[](1);
        policies[0] = FactoryPolicy(
            "vaultBps", "gt", abi.encode(uint16(0)), "Vault share of tax revenue must be non-zero."
        );
    }

    function _validateBeforeLaunch(IVaultFactoryValidationV2.LaunchValidationDataV1 memory data)
        internal
        pure
        override
        returns (bool success, string memory reason)
    {
        if (data.vaultBps == 0) return (false, "vault share must be non-zero");
        return (true, "");
    }
}
