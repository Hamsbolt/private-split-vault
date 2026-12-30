"use client";

// Private Split Vault, launch-time factory config.
// Contract (template docs/launch-config.md): receives
// VaultLaunchConfigComponentProps; returns structured values keyed by the
// on-chain vaultDataSchema() field names via onChange. It does NOT
// ABI-encode and does NOT send/simulate the launch transaction, the Flap
// host validates, encodes vaultData, and owns Confirm.
//
// Privacy-critical: recipient wallets are hashed LOCALLY into
// commitments = keccak256(abi.encode(recipient, salt)) with a fresh
// random 32-byte salt per recipient (viem encodeAbiParameters +
// keccak256, matching PrivateSplitVault.commitmentFor). Only commitments
// + shares leave this component. Salts are shown once for the creator to
// deliver privately, behind an explicit "I saved the salts" gate; a lost
// salt means that share can never be claimed.
import { useEffect, useMemo, useRef, useState } from "react";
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
  // Schema fields commitments/shareBps get real controls (template e2e
  // fills every schema field). They normally just mirror the recipient
  // rows above; editing them directly switches to manual values.
  const [commitmentsText, setCommitmentsText] = useState("[]");
  const [shareBpsText, setShareBpsText] = useState("[10000]");
  const manualCommitments = useRef(false);
  const manualShareBps = useRef(false);

  useEffect(() => {
    if (!manualCommitments.current) {
      setCommitmentsText(
        rows.every((r) => ADDRESS_RE.test(r.recipient))
          ? JSON.stringify(rows.map((r) => commitmentFor(r.recipient, r.salt)))
          : "[]",
      );
    }
    if (!manualShareBps.current) {
      setShareBpsText(JSON.stringify(rows.map((r) => r.shareBps)));
    }
  }, [rows]);

  const parsedCommitments = useMemo(() => {
    try {
      const value = JSON.parse(commitmentsText);
      return Array.isArray(value) ? value : null;
    } catch {
      return null;
    }
  }, [commitmentsText]);
  const parsedShareBps = useMemo(() => {
    try {
      const value = JSON.parse(shareBpsText);
      return Array.isArray(value) ? value.map(String) : null;
    } catch {
      return null;
    }
  }, [shareBpsText]);

  const totalBps = useMemo(
    () => (parsedShareBps ?? []).reduce((sum, v) => sum + (Number(v) || 0), 0),
    [parsedShareBps],
  );

  const isValid =
    ADDRESS_RE.test(commissionReceiver) &&
    /^\d+$/.test(commissionBps) &&
    Number(commissionBps) <= 1000 &&
    /^\d+$/.test(vestingDays) &&
    Number(vestingDays) > 0 &&
    parsedCommitments !== null &&
    parsedCommitments.length >= 1 &&
    parsedCommitments.length <= 10 &&
    parsedCommitments.every((c) => typeof c === "string" && /^0x[0-9a-fA-F]{64}$/.test(c)) &&
    new Set(parsedCommitments.map((c) => String(c).toLowerCase())).size === parsedCommitments.length &&
    parsedShareBps !== null &&
    parsedShareBps.length === parsedCommitments.length &&
    parsedShareBps.every((v) => /^\d+$/.test(v) && Number(v) > 0 && Number(v) <= 10000) &&
    totalBps === 10000;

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
        commitments: parsedCommitments,
        shareBps: parsedShareBps,
      },
      summary: [
        { label: m("launchConfig.summary.recipients"), value: String(parsedCommitments?.length ?? 0) },
        { label: m("launchConfig.summary.commission"), value: `${commissionBps} bps` },
        { label: m("launchConfig.summary.vesting"), value: `${vestingDays} ${m("launchConfig.labels.days")}` },
      ],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commissionReceiver, commissionBps, vestingDays, parsedCommitments, parsedShareBps, totalBps, isValid, onChange]);

  const updateRow = (i: number, patch: Partial<Row>) => {
    const next = [...rows];
    next[i] = { ...next[i], ...patch };
    manualCommitments.current = false;
    manualShareBps.current = false;
    setRows(next);
    setSaltsSaved(false);
  };

  return (
    <div className="w-full space-y-3" data-flap-launch-config="true">
      <Card className="overflow-hidden rounded-2xl border-white/10 bg-[#0b0f14]">
        <div className="h-1 bg-gradient-to-r from-emerald-400 via-teal-400 to-sky-500" />
        <CardHeader className="p-6 pb-2">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <CardTitle className="text-base sm:text-lg">{m("launchConfig.title")}</CardTitle>
            </div>
            <StatusBadge tone={isValid ? "success" : "warning"}>
              {m(isValid ? "launchConfig.states.ready" : "launchConfig.states.invalid")}
            </StatusBadge>
          </div>
        </CardHeader>
        <CardContent className="space-y-5 p-6 pt-2">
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
                name="vestingDuration"
                value={vestingDays}
                inputMode="numeric"
                onChange={(e) => setVestingDays(e.target.value.trim())}
              />
            </label>
          </div>

          {rows.map((row, i) => (
            <div key={i} className="space-y-3 border-t border-white/5 pt-4">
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
                    manualCommitments.current = false;
                    manualShareBps.current = false;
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
                manualCommitments.current = false;
                manualShareBps.current = false;
                setRows([...rows, { recipient: "", shareBps: "0", salt: randomSalt() }]);
                setSaltsSaved(false);
              }}
            >
              {m("launchConfig.labels.addRecipient")}
            </Button>
          ) : null}

          <label className="block space-y-2">
            <span className="text-sm font-medium text-white/70">
              {m("launchConfig.labels.commitments")}
            </span>
            <textarea
              name="commitments"
              value={commitmentsText}
              rows={2}
              spellCheck={false}
              onChange={(e) => {
                manualCommitments.current = true;
                setCommitmentsText(e.target.value);
              }}
              className="w-full break-all rounded-lg border border-white/10 bg-black/40 px-3 py-2 font-mono text-xs text-white/70 outline-none focus:border-emerald-400/60"
            />
          </label>
          <label className="block space-y-2">
            <span className="text-sm font-medium text-white/70">
              {m("launchConfig.labels.shareBps")}
            </span>
            <Input
              name="shareBps"
              value={shareBpsText}
              spellCheck={false}
              onChange={(e) => {
                manualShareBps.current = true;
                setShareBpsText(e.target.value);
              }}
            />
          </label>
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
