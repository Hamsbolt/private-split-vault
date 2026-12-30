"use client";

// Private Split Vault — launch-time factory config.
// Contract (template docs/launch-config.md): receives
// VaultLaunchConfigComponentProps; returns structured values keyed by the
// on-chain vaultDataSchema() field names via onChange. It does NOT
// ABI-encode and does NOT send/simulate the launch transaction — the Flap
// host validates, encodes vaultData, and owns Confirm.
//
// Privacy-critical: recipient wallets are hashed LOCALLY into
// commitments = keccak256(abi.encode(recipient, salt)) with a fresh
// random 32-byte salt per recipient (viem encodeAbiParameters +
// keccak256, matching PrivateSplitVault.commitmentFor). Only commitments
// + shares leave this component. Salts are shown once for the creator to
// deliver privately, behind an explicit "I saved the salts" gate; a lost
// salt means that share can never be claimed.
import { useEffect, useMemo, useState } from "react";
import { encodeAbiParameters, keccak256 } from "viem";
import type { VaultLaunchConfigComponentProps } from "@/src/sdk";
import { Alert, Button, Card, CardContent, CardHeader, CardTitle, Input, StatusBadge } from "@/src/ui";

type Row = { recipient: string; shareBps: string; salt: string };

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function randomSalt(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return "0x" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function commitmentFor(recipient: string, salt: string): string {
  return keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "bytes32" }],
      [recipient as `0x${string}`, salt as `0x${string}`],
    ),
  );
}

export default function LaunchConfig({ messages, onChange }: VaultLaunchConfigComponentProps) {
  const m = (key: string) => messages[key] ?? key;
  const [commissionReceiver, setCommissionReceiver] = useState("");
  const [commissionBps, setCommissionBps] = useState("200");
  const [vestingDays, setVestingDays] = useState("90");
  const [rows, setRows] = useState<Row[]>([
    { recipient: "", shareBps: "10000", salt: randomSalt() },
  ]);
  const [saltsSaved, setSaltsSaved] = useState(false);

  const totalBps = useMemo(
    () => rows.reduce((sum, r) => sum + (Number(r.shareBps) || 0), 0),
    [rows],
  );
  const recipients = rows.map((r) => r.recipient.toLowerCase());
  const hasDuplicateRecipient = new Set(recipients).size !== recipients.length;

  const isValid =
    ADDRESS_RE.test(commissionReceiver) &&
    /^\d+$/.test(commissionBps) &&
    Number(commissionBps) <= 1000 &&
    /^\d+$/.test(vestingDays) &&
    rows.length >= 1 &&
    rows.length <= 10 &&
    rows.every((r) => ADDRESS_RE.test(r.recipient) && /^\d+$/.test(r.shareBps) && Number(r.shareBps) > 0) &&
    !hasDuplicateRecipient &&
    totalBps === 10000 &&
    saltsSaved;

  useEffect(() => {
    if (!isValid) {
      onChange({ status: "invalid", errors: [m("launchConfig.errors.invalid")] });
      return;
    }
    onChange({
      status: "valid",
      values: {
        commissionReceiver,
        commissionBps,
        vestingDuration: String(Number(vestingDays) * 24 * 3600),
        commitments: rows.map((r) => commitmentFor(r.recipient, r.salt)),
        shareBps: rows.map((r) => r.shareBps),
      },
      summary: [
        { label: m("launchConfig.summary.recipients"), value: String(rows.length) },
        { label: m("launchConfig.summary.commission"), value: `${commissionBps} bps` },
        { label: m("launchConfig.summary.vesting"), value: `${vestingDays} ${m("launchConfig.labels.days")}` },
      ],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commissionReceiver, commissionBps, vestingDays, rows, totalBps, saltsSaved, isValid, onChange]);

  const updateRow = (i: number, patch: Partial<Row>) => {
    const next = [...rows];
    next[i] = { ...next[i], ...patch };
    setRows(next);
    setSaltsSaved(false);
  };

  return (
    <div className="w-full space-y-3" data-flap-launch-config="true">
      <Card className="overflow-hidden rounded-[14px] border-white/10 bg-gradient-to-b from-[#111821] to-[#080c12]">
        <CardHeader className="p-4 pb-3 sm:p-5 sm:pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <CardTitle className="text-base sm:text-lg">{m("launchConfig.title")}</CardTitle>
              <p className="max-w-2xl text-sm leading-6 text-[#7c8899]">
                {m("launchConfig.description")}
              </p>
            </div>
            <StatusBadge tone={isValid ? "success" : "warning"}>
              {m(isValid ? "launchConfig.states.ready" : "launchConfig.states.invalid")}
            </StatusBadge>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-0 sm:p-5 sm:pt-0">
          <label className="block space-y-2">
            <span className="text-sm font-medium text-white/70">
              {m("launchConfig.labels.commissionReceiver")}
            </span>
            <Input
              name="commissionReceiver"
              value={commissionReceiver}
              onChange={(e) => setCommissionReceiver(e.target.value.trim())}
              placeholder="0x..."
              aria-invalid={!ADDRESS_RE.test(commissionReceiver)}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-2">
              <span className="text-sm font-medium text-white/70">
                {m("launchConfig.labels.commissionBps")}
              </span>
              <Input
                name="commissionBps"
                value={commissionBps}
                inputMode="numeric"
                onChange={(e) => setCommissionBps(e.target.value.trim())}
              />
            </label>
            <label className="block space-y-2">
              <span className="text-sm font-medium text-white/70">
                {m("launchConfig.labels.vestingDays")}
              </span>
              <Input
                name="vestingDays"
                value={vestingDays}
                inputMode="numeric"
                onChange={(e) => setVestingDays(e.target.value.trim())}
              />
            </label>
          </div>

          {rows.map((row, i) => (
            <div key={i} className="space-y-2 rounded-[10px] border border-white/10 p-3">
              <label className="block space-y-2">
                <span className="text-sm font-medium text-white/70">
                  {m("launchConfig.labels.recipient")} #{i + 1}
                </span>
                <Input
                  value={row.recipient}
                  onChange={(e) => updateRow(i, { recipient: e.target.value.trim() })}
                  placeholder="0x..."
                  aria-invalid={!ADDRESS_RE.test(row.recipient)}
                />
              </label>
              <label className="block space-y-2">
                <span className="text-sm font-medium text-white/70">
                  {m("launchConfig.labels.shareBps")}
                </span>
                <Input
                  value={row.shareBps}
                  inputMode="numeric"
                  onChange={(e) => updateRow(i, { shareBps: e.target.value.trim() })}
                />
              </label>
              <p className="break-all text-xs leading-5 text-white/45">
                {m("launchConfig.labels.salt")} #{i + 1}: {row.salt}
              </p>
              {rows.length > 1 ? (
                <Button
                  type="button"
                  onClick={() => {
                    setRows(rows.filter((_, j) => j !== i));
                    setSaltsSaved(false);
                  }}
                >
                  {m("launchConfig.labels.removeRecipient")}
                </Button>
              ) : null}
            </div>
          ))}

          {rows.length < 10 ? (
            <Button
              type="button"
              onClick={() => {
                setRows([...rows, { recipient: "", shareBps: "0", salt: randomSalt() }]);
                setSaltsSaved(false);
              }}
            >
              {m("launchConfig.labels.addRecipient")}
            </Button>
          ) : null}

          <p className="text-sm text-white/70">
            {m("launchConfig.labels.totalShare")}: {totalBps} / 10000 bps
          </p>
          <Alert tone="warning">{m("launchConfig.notices.saltWarning")}</Alert>
          <label className="flex items-start gap-2 text-sm text-white/70">
            <input
              type="checkbox"
              checked={saltsSaved}
              onChange={(e) => setSaltsSaved(e.target.checked)}
            />
            <span>{m("launchConfig.labels.saltsSaved")}</span>
          </label>
        </CardContent>
      </Card>
    </div>
  );
}
