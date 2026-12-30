"use client";

// Private Split Vault, post-launch Tax Info component.
// Drop into flap-vault-component-template/src/vaults/private-split-vault/.
// SDK surface (template src/sdk/types.ts): useFlapSdk(), sdk.context,
// sdk.i18n.t, sdk.readContract / simulateContract / writeContract /
// waitForTx, sdk.wallet, sdk.notify, sdk.refetchNonce.
import { useCallback, useEffect, useState } from "react";
import type { VaultComponentProps } from "@/src/sdk";
import { isActionAvailableForPhase, readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";
import { Alert, Button, Card, CardContent, CardHeader, CardTitle, Input, Metric, StatusBadge } from "@/src/ui";
import { vaultAbi } from "./VaultABI";

export { default as LaunchConfig } from "./LaunchConfig";

const SALT_RE = /^0x[0-9a-fA-F]{64}$/;

interface Stats {
  description: string;
  recipientCount: string;
  totalRevenue: string;
  commissionBps: string;
  vestedBps: string;
  claimsPaused: boolean;
}

export default function Component(_props: VaultComponentProps) {
  const sdk = useFlapSdk();
  const t = sdk.i18n.t;
  const context = sdk.context;
  const [stats, setStats] = useState<Stats | null>(null);
  const [salt, setSalt] = useState("");
  const [claimable, setClaimable] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const read = (functionName: string) =>
      sdk.readContract({ contract: "vault", address: context.vaultAddress, abi: vaultAbi, functionName });
    const [description, recipientCount, totalRevenue, commissionBps, vestedBps, claimsPaused] =
      await Promise.all([
        read("description"),
        read("recipientCount"),
        read("totalRevenue"),
        read("commissionBps"),
        read("vestedBps"),
        read("claimsPaused"),
      ]);
    setStats({
      description: String(description),
      recipientCount: String(recipientCount),
      totalRevenue: String(totalRevenue),
      commissionBps: String(commissionBps),
      vestedBps: String(vestedBps),
      claimsPaused: claimsPaused === true,
    });
  }, [sdk, context.vaultAddress]);

  useEffect(() => {
    void load().catch(() => setError(t("errors.readFailed")));
  }, [load, sdk.refetchNonce, t]);

  async function checkClaimable() {
    if (!sdk.wallet.address || !SALT_RE.test(salt)) return;
    const amount = await sdk.readContract({
      contract: "vault",
      address: context.vaultAddress,
      abi: vaultAbi,
      functionName: "claimable",
      args: [sdk.wallet.address, salt],
    });
    setClaimable(String(amount));
  }

  const host = readTaxVaultHostContext(context.host);
  const marketPhase = host.marketPhase;
  const actionsAvailable = isActionAvailableForPhase("both", marketPhase);
  const riskLevel = host.vaultInfo?.riskLevel ?? host.taxInfo?.vaultInfo?.riskLevel ?? null;
  const riskLabel =
    riskLevel === 1 ? t("states.riskLow")
    : riskLevel === 2 ? t("states.riskLowMedium")
    : riskLevel === 3 ? t("states.riskMedium")
    : riskLevel === 4 ? t("states.riskHigh")
    : riskLevel === 0 ? t("states.riskUnverified")
    : t("states.riskMissing");

  async function claim() {
    if (!SALT_RE.test(salt)) return;
    setBusy(true);
    setError(null);
    try {
      const request = {
        contract: "vault",
        address: context.vaultAddress,
        abi: vaultAbi,
        functionName: "claim",
        args: [salt],
      };
      await sdk.simulateContract(request);
      const hash = await sdk.writeContract(request);
      await sdk.waitForTx(hash);
      sdk.notify.success(t("messages.claimSuccess"));
      await load();
    } catch {
      setError(t("errors.txFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-3">
      <Card className="overflow-hidden rounded-[14px] border-white/10 bg-gradient-to-b from-[#111821] to-[#080c12]">
        <CardHeader className="p-4 pb-3 sm:p-5 sm:pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <CardTitle className="text-base sm:text-lg">{t("title")}</CardTitle>
              <p className="max-w-2xl text-sm leading-6 text-[#7c8899]">{t("subtitle")}</p>
            </div>
            {stats?.claimsPaused ? (
              <StatusBadge tone="warning">{t("paused")}</StatusBadge>
            ) : (
              <StatusBadge tone="success">{t("states.open")}</StatusBadge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-0 sm:p-5 sm:pt-0">
          {riskLevel === null ? <Alert tone="danger">{t("notices.riskMissing")}</Alert> : null}
          <Metric label={t("labels.riskStatus")} value={riskLabel} />
          {stats ? <p className="text-sm leading-6 text-white/70">{stats.description}</p> : null}
          <div className="grid grid-cols-2 gap-3">
            <Metric label={t("recipients")} value={stats?.recipientCount ?? ", "} />
            <Metric label={t("totalRevenue")} value={stats?.totalRevenue ?? ", "} />
            <Metric label={t("commission")} value={stats ? `${stats.commissionBps} bps` : ", "} />
            <Metric label={t("vested")} value={stats ? `${stats.vestedBps} bps` : ", "} />
          </div>

          <label className="block space-y-2">
            <span className="text-sm font-medium text-white/70">{t("saltLabel")}</span>
            <Input
              value={salt}
              onChange={(e) => setSalt(e.target.value.trim())}
              placeholder="0x..."
              aria-invalid={salt.length > 0 && !SALT_RE.test(salt)}
            />
            <span className="block text-xs leading-5 text-white/45">{t("saltHelp")}</span>
          </label>

          {claimable !== null ? (
            <Alert tone="info">
              {t("claimable")}: {claimable}
            </Alert>
          ) : null}
          {error ? <Alert tone="warning">{error}</Alert> : null}

          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={!SALT_RE.test(salt) || !sdk.wallet.address} onClick={() => void checkClaimable()}>
              {t("checkClaimable")}
            </Button>
            <Button
              type="button"
              disabled={busy || !actionsAvailable || stats?.claimsPaused === true || !SALT_RE.test(salt)}
              onClick={() => void claim()}
            >
              {t("claim")}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
