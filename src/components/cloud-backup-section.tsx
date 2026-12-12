import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, CloudUpload, History, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  connectProvider,
  createCloudBackup,
  disconnectProvider,
  downloadAndPreview,
  applyCloudRestore,
  getClientId,
  getCloudSettings,
  getProvider,
  getProviderStatus,
  listCloudBackups,
  PROVIDER_IDS,
  setClientId,
  setCloudSettings,
  type CloudRestorePreview,
  type ProviderStatus,
} from "@/lib/cloud/engine";
import type { AnyBackupFile } from "@/lib/backup";
import type { CloudBackupInfo, CloudProvider, CloudProviderId } from "@/lib/cloud/types";

interface RestoreState {
  providerId: CloudProviderId;
  info: CloudBackupInfo;
  file: AnyBackupFile;
  preview: CloudRestorePreview;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function CloudBackupSection() {
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [includeAttachments, setIncludeAttachments] = useState(true);
  const [statuses, setStatuses] = useState<Record<string, ProviderStatus>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [versionsFor, setVersionsFor] = useState<CloudProviderId | null>(null);
  const [versions, setVersions] = useState<CloudBackupInfo[]>([]);
  const [restore, setRestore] = useState<RestoreState | null>(null);
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);

  const refresh = useCallback(async () => {
    const settings = await getCloudSettings();
    setAutoEnabled(settings.autoEnabled);
    setIncludeAttachments(settings.includeAttachments);
    const entries = await Promise.all(
      PROVIDER_IDS.map(async (id) => [id, await getProviderStatus(id)] as const),
    );
    setStatuses(Object.fromEntries(entries));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function act(key: string, fn: () => Promise<void>, success?: string) {
    setBusy(key);
    try {
      await fn();
      if (success) toast.success(success);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong.");
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function toggleVersions(provider: CloudProvider) {
    if (versionsFor === provider.id) {
      setVersionsFor(null);
      return;
    }
    setVersionsFor(provider.id);
    await act(`versions-${provider.id}`, async () => {
      setVersions(await listCloudBackups(provider.id));
    });
  }

  async function refreshVersions(providerId: CloudProviderId) {
    await act(`versions-${providerId}`, async () => {
      setVersions(await listCloudBackups(providerId));
    });
  }

  async function openRestore(providerId: CloudProviderId, info: CloudBackupInfo) {
    setRestore(null);
    setReplaceConfirmed(false);
    await act(`restore-${providerId}-${info.id}`, async () => {
      const { file, preview } = await downloadAndPreview(providerId, info);
      setRestore({ providerId, info, file, preview });
    });
  }

  async function applyRestore(mode: "merge" | "replace") {
    if (!restore) return;
    await act("apply-restore", async () => {
      const result = await applyCloudRestore(restore.providerId, restore.file, mode);
      toast.success(
        mode === "replace"
          ? "Backup restored (replaced local data)"
          : `Backup merged (${result.blobsRestored} attachment(s) restored)`,
      );
      window.location.reload();
    });
  }

  return (
    <div className="space-y-6">
      <section className="surface-card space-y-4 p-6" aria-label="Cloud backup settings">
        <div>
          <h2 className="text-base font-bold">Cloud backup</h2>
          <p className="mt-0.5 text-sm leading-6 text-muted-foreground">
            Optional extra copies in your own cloud storage — encrypted with your account key before
            upload, so providers only ever see ciphertext. Relay sync above stays separate and
            unchanged.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex items-start justify-between gap-3 rounded-xl bg-muted/50 px-4 py-3">
            <div>
              <p className="text-sm font-semibold">Automatic backups</p>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                After changes (debounced), on startup, and when you return to the app. Browsers
                can’t back up while closed.
              </p>
            </div>
            <Switch
              checked={autoEnabled}
              onCheckedChange={async (v) => {
                setAutoEnabled(v);
                await setCloudSettings({ autoEnabled: v });
              }}
              aria-label="Automatic backups"
            />
          </div>
          <div className="flex items-start justify-between gap-3 rounded-xl bg-muted/50 px-4 py-3">
            <div>
              <p className="text-sm font-semibold">Include attachments</p>
              <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                Off = smaller, faster backups (documents only). Restores then lack attachment files.
              </p>
            </div>
            <Switch
              checked={includeAttachments}
              onCheckedChange={async (v) => {
                setIncludeAttachments(v);
                await setCloudSettings({ includeAttachments: v });
              }}
              aria-label="Include attachments in backups"
            />
          </div>
        </div>
      </section>

      {PROVIDER_IDS.map((id) => (
        <ProviderCard
          key={id}
          provider={getProvider(id)}
          status={statuses[id]}
          busy={busy}
          versionsFor={versionsFor}
          versions={versions}
          onRefresh={refresh}
          onRefreshVersions={() => void refreshVersions(id)}
          onToggleVersions={() => void toggleVersions(getProvider(id))}
          onOpenRestore={(info) => void openRestore(id, info)}
        />
      ))}

      {restore && (
        <section
          className="surface-card space-y-4 border-primary/40 p-6"
          aria-label="Restore preview"
        >
          <h2 className="text-base font-bold">Restore this backup?</h2>
          <dl className="grid gap-2 text-sm sm:grid-cols-3">
            <div className="rounded-xl bg-muted/50 px-3 py-2.5">
              <dt className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                Backup date
              </dt>
              <dd className="mt-1 font-medium">
                {new Date(restore.preview.preview.exportedAt).toLocaleString()}
              </dd>
            </div>
            <div className="rounded-xl bg-muted/50 px-3 py-2.5">
              <dt className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                Contents
              </dt>
              <dd className="mt-1 font-medium">
                {restore.preview.preview.taskCount} task(s) · {restore.preview.preview.blobCount}{" "}
                attachment file(s)
              </dd>
            </div>
            <div className="rounded-xl bg-muted/50 px-3 py-2.5">
              <dt className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                Version
              </dt>
              <dd className="mt-1 font-medium">
                Generation {restore.preview.preview.generation ?? "—"} ·{" "}
                {restore.preview.preview.includesAttachments ? "with attachments" : "document only"}
              </dd>
            </div>
          </dl>
          {restore.preview.conflict && (
            <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 font-medium text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              Both this device and the backup changed since the last backup. Merging is recommended
              — replace discards everything not in the backup (you have{" "}
              {restore.preview.localTaskCount} local task(s) now).
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              className="cursor-pointer"
              disabled={busy === "apply-restore"}
              onClick={() => void applyRestore("merge")}
            >
              {busy === "apply-restore" && <Loader2 className="mr-2 size-4 animate-spin" />}
              Merge restore
            </Button>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={replaceConfirmed}
                onChange={(e) => setReplaceConfirmed(e.target.checked)}
              />
              Replace local data instead
            </label>
            <Button
              variant="outline"
              className="cursor-pointer text-destructive hover:bg-destructive/10"
              disabled={!replaceConfirmed || busy === "apply-restore"}
              onClick={() => void applyRestore("replace")}
            >
              Replace &amp; restore
            </Button>
            <Button
              variant="ghost"
              className="cursor-pointer"
              onClick={() => {
                setRestore(null);
                setReplaceConfirmed(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </section>
      )}

      <p className="px-1 text-xs leading-5 text-muted-foreground">
        File export/import (Sync &amp; devices → Backup) keeps working independently of any cloud
        provider.
      </p>
    </div>
  );
}

function ProviderCard(props: {
  provider: CloudProvider;
  status?: ProviderStatus;
  busy: string | null;
  versionsFor: CloudProviderId | null;
  versions: CloudBackupInfo[];
  onRefresh: () => Promise<void>;
  onRefreshVersions: () => void;
  onToggleVersions: () => void;
  onOpenRestore: (info: CloudBackupInfo) => void;
}) {
  const {
    provider,
    status,
    busy,
    versionsFor,
    versions,
    onRefresh,
    onRefreshVersions,
    onToggleVersions,
    onOpenRestore,
  } = props;
  const [clientIdInput, setClientIdInput] = useState("");
  const [showSetup, setShowSetup] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const isBusy = busy !== null;
  const connected = !!status?.connected;
  const needsSetup = !status?.configured;

  useEffect(() => {
    if (status && !status.configured) setShowSetup(true);
    void getClientId(provider.id).then(setClientIdInput);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider.id, status?.configured]);

  async function saveClientId() {
    await setClientId(provider.id, clientIdInput);
    toast.success("Client ID saved — now connect your account.");
    setShowSetup(false);
    await onRefresh();
  }

  async function connect() {
    try {
      const label = await connectProvider(provider.id);
      toast.success(`Connected to ${provider.name} as ${label}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Connection failed.");
    }
    await onRefresh();
  }

  async function backupNow() {
    try {
      const info = await createCloudBackup(provider.id);
      toast.success(`Backup saved (generation ${info.generation}).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Backup failed.");
    }
    await onRefresh();
  }

  async function disconnect() {
    await disconnectProvider(provider.id);
    toast.success(`${provider.name} disconnected on this device.`);
    await onRefresh();
  }

  const pill = connected
    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
    : status?.needsReconnect
      ? "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
      : "bg-muted text-muted-foreground";
  const pillLabel = connected
    ? `Connected${status?.accountLabel ? ` · ${status.accountLabel}` : ""}`
    : status?.needsReconnect
      ? "Reconnect needed"
      : "Not connected";

  return (
    <section className="surface-card space-y-4 p-6" aria-label={provider.name}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold">{provider.name}</h3>
          <p className="mt-0.5 max-w-md text-sm text-muted-foreground">{provider.description}</p>
        </div>
        <span
          className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${pill}`}
        >
          {pillLabel}
        </span>
      </div>

      {status?.lastBackupAt && (
        <p className="text-xs text-muted-foreground">
          Last successful backup: {new Date(status.lastBackupAt).toLocaleString()}
          {status.lastStatus === "error" && status.lastError
            ? ` · last attempt failed: ${status.lastError}`
            : ""}
        </p>
      )}

      {needsSetup && showSetup && (
        <div className="space-y-3 rounded-xl bg-muted/50 p-4">
          <p className="text-xs leading-5 text-muted-foreground">
            {provider.setupHint.replace("<origin>", origin)}
          </p>
          <div className="grid gap-2">
            <Label htmlFor={`client-${provider.id}`}>{provider.clientIdLabel}</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id={`client-${provider.id}`}
                value={clientIdInput}
                onChange={(e) => setClientIdInput(e.target.value)}
                placeholder="Paste your client ID"
                className="max-w-sm font-mono text-xs"
                autoComplete="off"
              />
              <Button
                variant="outline"
                className="cursor-pointer"
                onClick={() => void saveClientId()}
              >
                Save client ID
              </Button>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {!connected && !needsSetup && (
          <Button className="cursor-pointer" disabled={isBusy} onClick={() => void connect()}>
            {busy === `connect-${provider.id}` ? (
              <Loader2 className="mr-2 size-4 animate-spin" />
            ) : null}
            {status?.needsReconnect ? "Reconnect" : "Connect"}
          </Button>
        )}
        {needsSetup && (
          <Button
            variant="outline"
            className="cursor-pointer"
            onClick={() => setShowSetup((v) => !v)}
          >
            {showSetup ? "Hide setup" : "Set up connection"}
          </Button>
        )}
        {connected && (
          <>
            <Button className="cursor-pointer" disabled={isBusy} onClick={() => void backupNow()}>
              <CloudUpload className="mr-2 size-4" /> Back up now
            </Button>
            <Button
              variant="outline"
              className="cursor-pointer"
              disabled={isBusy}
              onClick={onToggleVersions}
            >
              <History className="mr-2 size-4" />{" "}
              {versionsFor === provider.id ? "Hide backups" : "View backups"}
            </Button>
            <Button
              variant="ghost"
              className="cursor-pointer text-destructive hover:bg-destructive/10"
              disabled={isBusy}
              onClick={() => void disconnect()}
            >
              Disconnect
            </Button>
          </>
        )}
      </div>

      {connected && versionsFor === provider.id && (
        <div className="space-y-2 rounded-xl border p-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">Backup versions (latest {10})</p>
            <Button
              variant="ghost"
              size="sm"
              className="cursor-pointer"
              disabled={busy !== null}
              onClick={onRefreshVersions}
              aria-label="Refresh backup list"
            >
              <RefreshCw className="size-4" />
            </Button>
          </div>
          {busy === `versions-${provider.id}` ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading versions…
            </p>
          ) : versions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No backups yet. Use “Back up now” to create one.
            </p>
          ) : (
            <ul className="divide-y">
              {versions.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-2 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      {v.createdAt ? new Date(v.createdAt).toLocaleString() : v.name}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Generation {v.generation} · {formatBytes(v.sizeBytes)} ·{" "}
                      {v.includesAttachments ? "with attachments" : "document only"}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="cursor-pointer"
                    disabled={busy !== null}
                    onClick={() => onOpenRestore(v)}
                  >
                    Restore…
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
