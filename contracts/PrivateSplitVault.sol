// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {VaultBaseV3} from "./flap/VaultBaseV3.sol";
import {VaultUISchema, VaultMethodSchema, FieldDescriptor, ApproveAction} from "./flap/IVaultSchemasV1.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @title PrivateSplitVault
/// @notice Flap Tax Vault: splits tax-token revenue between a
///         team/KOL roster whose wallet addresses are NOT published at
///         launch, with linear vesting, plus a public commission.
///
///         How the privacy works (and its honest limits):
///         - At launch the creator registers commitments
///           keccak256(abi.encode(recipient, salt)) with a bps share each.
///           Only hashes, share sizes, recipient count, vesting terms and
///           the commission are public. Wallet identities are not in the
///           launch data, events, description() or UI schema.
///         - A recipient claims by calling claim(salt) from their own
///           wallet. The contract recomputes the commitment from
///           msg.sender + salt, so a leaked salt cannot redirect funds to
///           anyone else. The claim transaction itself is public: from
///           that moment the recipient is revealed on-chain. This delays
///           doxxing until the recipient chooses to claim; it does NOT
///           hide amounts, timing, share sizes, or post-claim identity,
///           and it is not a mixer or anonymity system.
///         - Total insider share (100% of net revenue) and the commission
///           are stated openly in description(), per Flap's rules.
///
///         Revenue accounting follows Flap's VaultBaseV3 balance-delta
///         model: recognize `balance - accountedQuote` as new revenue and
///         decrement the baseline on every outflow. Works for native
///         (quoteToken == address(0)) and ERC-20 quote revenue.
///
///         Vesting is linear over `vestingDuration` from initialize().
///         Revenue arriving after vesting ends is claimable immediately
///         (per-tranche vesting is a v2 idea, noted in the README).
contract PrivateSplitVault is Initializable, VaultBaseV3 {
    uint16 public constant MAX_COMMISSION_BPS = 1000; // 10% of revenue, hard cap
    uint256 public constant MAX_RECIPIENTS = 10; // mirrors Flap Split Vault

    bool private _locked; // reentrancy guard

    address public taxToken;
    address public creator;
    address private _quoteToken;

    address public commissionReceiver;
    uint16 public commissionBps; // of gross revenue, public
    uint256 public commissionAccrued;
    uint256 public commissionClaimed;

    uint64 public vestingStart;
    uint64 public vestingDuration;

    bytes32[] public commitments;
    uint16[] public shareBps; // of net revenue, sums to 10_000
    mapping(bytes32 => uint256) public commitmentIndexPlusOne;
    mapping(bytes32 => uint256) public claimedByCommitment;

    uint256 public accountedQuote; // Flap balance-delta baseline
    uint256 public totalRevenue; // gross, cumulative
    uint256 public totalNetAllocated; // after commission, cumulative
    bool public claimsPaused; // Guardian emergency pause

    event RevenueReceived(uint256 gross, uint256 commission, uint256 net);
    event ClaimRevealed(address indexed recipient, uint256 amount);
    event CommissionClaimed(address indexed receiver, uint256 amount);
    event ClaimsPaused(bool paused);

    /// @dev Lock the implementation contract itself; proxies initialize.
    constructor() {
        _disableInitializers();
    }

    function initialize(
        address taxToken_,
        address quoteToken_,
        address creator_,
        address commissionReceiver_,
        uint16 commissionBps_,
        uint64 vestingDuration_,
        bytes32[] calldata commitments_,
        uint16[] calldata shareBps_
    ) external initializer {

        require(commissionReceiver_ != address(0), unicode"Commission receiver is zero / 佣金接收地址为零");
        require(commissionBps_ <= MAX_COMMISSION_BPS, unicode"Commission above cap / 佣金超过上限");
        require(
            commitments_.length >= 1 && commitments_.length <= MAX_RECIPIENTS,
            unicode"Recipient count must be 1-10 / 接收者数量须为1-10"
        );
        require(commitments_.length == shareBps_.length, unicode"Length mismatch / 长度不匹配");

        uint256 totalBps;
        for (uint256 i = 0; i < commitments_.length; i++) {
            require(commitments_[i] != bytes32(0), unicode"Zero commitment / 承诺为零");
            require(shareBps_[i] != 0, unicode"Zero share / 份额为零");
            require(
                commitmentIndexPlusOne[commitments_[i]] == 0,
                unicode"Duplicate commitment / 承诺重复"
            );
            commitmentIndexPlusOne[commitments_[i]] = i + 1;
            commitments.push(commitments_[i]);
            shareBps.push(shareBps_[i]);
            totalBps += shareBps_[i];
        }
        require(totalBps == 10_000, unicode"Shares must sum to 10000 bps / 份额总和须为10000 bps");

        taxToken = taxToken_;
        _quoteToken = quoteToken_;
        creator = creator_;
        commissionReceiver = commissionReceiver_;
        commissionBps = commissionBps_;
        vestingStart = uint64(block.timestamp);
        vestingDuration = vestingDuration_;
    }

    // ---- Flap VaultBase surface ----

    // Portal/Guardian resolve per chainId in canonical VaultBase
    // (BNB testnet 97: Guardian 0x76Fa8C526f8Bc27ba6958B76DeEf92a0dbE46950).

    function vaultQuoteToken() public view override returns (address) {
        return _quoteToken;
    }

    function description() public view override returns (string memory) {
        return string(
            abi.encodePacked(
                "Private Split Vault: tax revenue is split between ",
                _u2s(commitments.length),
                " committed recipients (identities hidden until they claim; ",
                "shares and totals are public). Commission: ",
                _u2s(commissionBps),
                " bps of revenue to the commission receiver. Vesting: linear over ",
                _u2s(vestingDuration),
                " seconds from launch. Total revenue received: ",
                _u2s(totalRevenue),
                " (quote-token smallest unit). Claims ",
                claimsPaused ? "PAUSED by Guardian." : "open."
            )
        );
    }

    function vaultUISchema() public pure override returns (VaultUISchema memory schema) {
        schema.vaultType = "PrivateSplitVault";
        schema.description =
            "Tax revenue split between committed recipients (identities hidden until claim) with linear vesting and a public commission.";
        schema.methods = new VaultMethodSchema[](4);

        schema.methods[0].name = "claim";
        schema.methods[0].description =
            "Claim your vested share with your salt. Your wallet is revealed on-chain when you claim.";
        schema.methods[0].inputs = new FieldDescriptor[](1);
        schema.methods[0].inputs[0] = FieldDescriptor("salt", "bytes32", "Your secret recipient salt", 0);
        schema.methods[0].outputs = new FieldDescriptor[](0);
        schema.methods[0].approvals = new ApproveAction[](0);
        schema.methods[0].isWriteMethod = true;

        schema.methods[1].name = "claimable";
        schema.methods[1].description = "Amount a recipient could claim right now with their salt.";
        schema.methods[1].inputs = new FieldDescriptor[](2);
        schema.methods[1].inputs[0] = FieldDescriptor("recipient", "address", "Recipient wallet", 0);
        schema.methods[1].inputs[1] = FieldDescriptor("salt", "bytes32", "Recipient salt", 0);
        schema.methods[1].outputs = new FieldDescriptor[](1);
        schema.methods[1].outputs[0] = FieldDescriptor("amount", "uint256", "Claimable amount", 18);
        schema.methods[1].approvals = new ApproveAction[](0);
        schema.methods[1].isWriteMethod = false;

        schema.methods[2].name = "sync";
        schema.methods[2].description = "Recognize revenue that arrived without a wake call.";
        schema.methods[2].inputs = new FieldDescriptor[](0);
        schema.methods[2].outputs = new FieldDescriptor[](0);
        schema.methods[2].approvals = new ApproveAction[](0);
        schema.methods[2].isWriteMethod = true;

        schema.methods[3].name = "claimCommission";
        schema.methods[3].description = "Pay accrued commission to the public commission receiver.";
        schema.methods[3].inputs = new FieldDescriptor[](0);
        schema.methods[3].outputs = new FieldDescriptor[](0);
        schema.methods[3].approvals = new ApproveAction[](0);
        schema.methods[3].isWriteMethod = true;
    }

    // ---- Revenue intake (Flap balance-delta model) ----

    receive() external payable {
        _sync();
    }

    /// @notice Permissionless: recover revenue that arrived without a wake.
    function sync() external {
        _sync();
    }

    function _sync() internal {
        uint256 bal = _quoteBalance();
        if (bal <= accountedQuote) return; // nothing new: silent no-op
        uint256 revenue = bal - accountedQuote;
        accountedQuote = bal;

        uint256 commission = (revenue * commissionBps) / 10_000;
        uint256 net = revenue - commission;
        commissionAccrued += commission;
        totalRevenue += revenue;
        totalNetAllocated += net;
        emit RevenueReceived(revenue, commission, net);
    }

    function _quoteBalance() internal view returns (uint256) {
        return _quoteToken == address(0)
            ? address(this).balance
            : IERC20(_quoteToken).balanceOf(address(this));
    }

    // ---- Claims ----

    function commitmentFor(address recipient, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode(recipient, salt));
    }

    function vestedBps() public view returns (uint256) {
        if (vestingDuration == 0) return 10_000;
        uint256 elapsed = block.timestamp - vestingStart;
        if (elapsed >= vestingDuration) return 10_000;
        return (elapsed * 10_000) / vestingDuration;
    }

    /// @notice Amount `recipient` could claim right now with `salt`.
    /// @dev View only; does not sync new revenue first.
    function claimable(address recipient, bytes32 salt) public view returns (uint256) {
        bytes32 c = commitmentFor(recipient, salt);
        uint256 idxPlusOne = commitmentIndexPlusOne[c];
        if (idxPlusOne == 0) return 0;
        uint256 entitlement = (totalNetAllocated * shareBps[idxPlusOne - 1]) / 10_000;
        uint256 vested = (entitlement * vestedBps()) / 10_000;
        uint256 already = claimedByCommitment[c];
        return vested > already ? vested - already : 0;
    }

    /// @notice Claim your vested share. Reveals msg.sender as a recipient.
    function claim(bytes32 salt) external returns (uint256 amount) {
        require(!claimsPaused, unicode"Claims are paused / 领取已暂停");
        require(!_locked, unicode"Reentrant call / 重入调用");
        _locked = true;

        _sync();
        bytes32 c = commitmentFor(msg.sender, salt);
        if (commitmentIndexPlusOne[c] == 0) {
            _locked = false;
            revert(unicode"Unknown commitment / 未知承诺");
        }
        amount = claimable(msg.sender, salt);
        if (amount == 0) {
            _locked = false;
            revert(unicode"Nothing to claim / 无可领取金额");
        }
        claimedByCommitment[c] += amount;
        accountedQuote -= amount; // Flap rule: decrement baseline on outflow
        emit ClaimRevealed(msg.sender, amount);
        _payout(msg.sender, amount);
        _locked = false;
    }

    /// @notice Pay accrued commission to the public commission receiver.
    ///         Anyone may trigger; funds only ever go to the receiver.
    function claimCommission() external returns (uint256 amount) {
        require(!_locked, unicode"Reentrant call / 重入调用");
        _locked = true;
        _sync();
        amount = commissionAccrued - commissionClaimed;
        if (amount == 0) {
            _locked = false;
            revert(unicode"Nothing to claim / 无可领取金额");
        }
        commissionClaimed += amount;
        accountedQuote -= amount;
        emit CommissionClaimed(commissionReceiver, amount);
        _payout(commissionReceiver, amount);
        _locked = false;
    }

    function _payout(address to, uint256 amount) internal {
        if (_quoteToken == address(0)) {
            (bool ok,) = payable(to).call{value: amount}("");
            require(ok, unicode"Transfer failed / 转账失败");
        } else {
            require(IERC20(_quoteToken).transfer(to, amount), unicode"Transfer failed / 转账失败");
        }
    }

    // ---- Guardian ----

    /// @notice Emergency pause. Guardian-only, per Flap's mandate that the
    ///         Guardian holds every permissioned function.
    function setClaimsPaused(bool paused) external {
        require(msg.sender == _getGuardian(), unicode"Only Guardian / 仅限 Guardian");
        claimsPaused = paused;
        emit ClaimsPaused(paused);
    }

    function recipientCount() external view returns (uint256) {
        return commitments.length;
    }

    function _u2s(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 digits;
        uint256 t = v;
        while (t != 0) {
            digits++;
            t /= 10;
        }
        bytes memory buf = new bytes(digits);
        while (v != 0) {
            digits--;
            buf[digits] = bytes1(uint8(48 + (v % 10)));
            v /= 10;
        }
        return string(buf);
    }
}
