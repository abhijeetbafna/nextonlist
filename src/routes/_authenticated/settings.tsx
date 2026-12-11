import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  Check,
  ChevronsUpDown,
  Clock,
  Globe,
  LogOut,
  Palette,
  Plus,
  Settings as SettingsIcon,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  advanceEpoch,
  changePassword,
  deriveEpochKey,
  getCurrentEpoch,
  getDataKeyBytes,
  getDevicePubkeyHex,
  getDeviceSigningSecret,
  getSigningSecret,
  hasRootKey,
  lock,
  npubFromPubkeyHex,
} from "@/lib/identity/identity";

import { getRelays, getSyncStatus, setRelays, syncNow, type SyncStatus } from "@/lib/sync/sync";
import {
  consumeInviteNonce,
  createPairingInvite,
  hasConsumedNonce,
  wrapSeedForPubkey,
} from "@/lib/sync/pairing";
import { PairingChannel, decodeSignal } from "@/lib/sync/webrtc";
import {
  buildDeviceRevocation,
  buildEnrollmentCert,
  parseDeviceRegistry,
  type DeviceCertInfo,
} from "@/lib/sync/device";
import {
  fetchAllSyncEvents,
  fetchSyncEventsByTag,
  publishSyncEvent,
  publishSyncEvents,
} from "@/lib/sync/nostr";
import { buildKeyEpochAnnouncement, buildKeyWrap } from "@/lib/sync/keys";
import { finalizeEvent, nip44 } from "nostr-tools";
import QRCode from "qrcode";
import { deleteDatabaseAll, isDurableStorage, kvGet, kvSet } from "@/lib/local-db";
import { createBackup, importBackup } from "@/lib/backup";
import { importLegacyExport } from "@/lib/migrate-supabase";
import { mutateDoc, exportDocBytes, unloadDoc } from "@/lib/sync/store";
import {
  useBucketMutations,
  useBuckets,
  useLabelMutations,
  useLabels,
  useProfile,
  useSession,
  useUpdateProfile,
} from "@/lib/api";
import { LABEL_COLORS, type Bucket } from "@/lib/types";
import { BucketDialog } from "@/components/bucket-dialog";

export const Route = createFileRoute("/_authenticated/settings")({
  validateSearch: (search: Record<string, unknown>): { tab?: string } => ({
    ...(typeof search.tab === "string" ? { tab: search.tab } : {}),
  }),
  head: () => ({
    meta: [
      { title: "Settings — NextOnList" },
      {
        name: "description",
        content:
          "Customise your profile, appearance, time format, buckets and labels in NextOnList.",
      },
      { property: "og:title", content: "Settings — NextOnList" },
      {
        property: "og:description",
        content:
          "Customise your profile, appearance, time format, buckets and labels in NextOnList.",
      },
    ],
  }),
  component: SettingsPage,
});

import { useQuery } from "@tanstack/react-query";

// Dynamic Avatar Generators (Female, Male, and Abstract categories with verified 200 OK SVG endpoints)
function getDynamicFemaleAvatars(seedOffset = 0): { name: string; url: string }[] {
  const styles = ["lorelei", "micah", "personas", "big-smile"];
  const names = ["Sophia", "Emma", "Luna", "Maya", "Chloe", "Olivia", "Ava", "Isabella"];
  return names.map((name, i) => {
    const style = styles[i % styles.length];
    const seed = seedOffset ? `female_${name}_${seedOffset}` : `female_${name}`;
    return {
      name,
      url: `https://api.dicebear.com/7.x/${style}/svg?seed=${seed}`,
    };
  });
}

function getDynamicMaleAvatars(seedOffset = 0): { name: string; url: string }[] {
  const styles = ["adventurer", "micah", "personas", "big-smile"];
  const names = ["Alex", "Marcus", "Felix", "Leo", "Ryan", "David", "Ethan", "Noah"];
  return names.map((name, i) => {
    const style = styles[i % styles.length];
    const seed = seedOffset ? `male_${name}_${seedOffset}` : `male_${name}`;
    return {
      name,
      url: `https://api.dicebear.com/7.x/${style}/svg?seed=${seed}`,
    };
  });
}

function getDynamicAbstractAvatars(seedOffset = 0): { name: string; url: string }[] {
  const styles = ["bottts", "shapes", "identicon", "pixel-art"];
  const names = [
    "Bot-Alpha",
    "Bot-Beta",
    "Pixel-1",
    "Shape-A",
    "Abstract-X",
    "Plant-Green",
    "Cyber-Neo",
    "Matrix-01",
  ];
  return names.map((name, i) => {
    const style = styles[i % styles.length];
    const seed = seedOffset ? `abstract_${name}_${seedOffset}` : `abstract_${name}`;
    return {
      name,
      url: `https://api.dicebear.com/7.x/${style}/svg?seed=${seed}`,
    };
  });
}

function SettingsPage() {
  const { tab = "profile" } = Route.useSearch();
  const [activeTab, setActiveTab] = useState<"profile" | "buckets" | "preferences">(
    tab === "buckets" ? "buckets" : tab === "preferences" ? "preferences" : "profile",
  );

  const { data: profile } = useProfile();
  const { data: user } = useSession();
  const updateProfile = useUpdateProfile();
  const navigate = useNavigate();

  const { data: buckets = [] } = useBuckets();
  const { data: labels = [] } = useLabels();
  const bucketM = useBucketMutations();
  const labelM = useLabelMutations();

  // Profile tab states
  const [displayName, setDisplayName] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [avatarCategory, setAvatarCategory] = useState<"female" | "male" | "abstract">("female");
  const [avatarSeed, setAvatarSeed] = useState(0);
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [tzOpen, setTzOpen] = useState(false);
  const [timeFormat, setTimeFormat] = useState<"12h" | "24h">("12h");
  const [deleteText, setDeleteText] = useState("");
  const [curPass, setCurPass] = useState("");
  const [newPass, setNewPass] = useState("");
  const [changingPass, setChangingPass] = useState(false);

  const femaleAvatars = useMemo(() => getDynamicFemaleAvatars(avatarSeed), [avatarSeed]);
  const maleAvatars = useMemo(() => getDynamicMaleAvatars(avatarSeed), [avatarSeed]);
  const abstractAvatars = useMemo(() => getDynamicAbstractAvatars(avatarSeed), [avatarSeed]);

  // Local timezone list via Intl — no external request (privacy: the previous
  // timeapi.io call leaked IP/usage to a third party for data the browser has).
  const { data: rawTimezones = [] } = useQuery<string[]>({
    queryKey: ["available-timezones"],
    queryFn: async () => {
      const supported = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] })
        .supportedValuesOf;
      if (supported) {
        try {
          return supported("timeZone");
        } catch {
          return [];
        }
      }
      return [];
    },
    staleTime: Infinity,
  });

  const timezones = useMemo(() => {
    const fallback = [
      "Asia/Kolkata",
      "UTC",
      "America/New_York",
      "Europe/London",
      "Asia/Tokyo",
      "Australia/Sydney",
      "Africa/Cairo",
    ];
    const list = [...new Set([...(rawTimezones as string[]), ...fallback])];
    const now = new Date();
    return list.map((tz) => {
      try {
        const formatter = new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          timeZoneName: "shortOffset",
        });
        const parts = formatter.formatToParts(now);
        const offset = parts.find((p) => p.type === "timeZoneName")?.value || "";
        return { value: tz, label: offset ? `${tz} (${offset})` : tz };
      } catch {
        return { value: tz, label: tz };
      }
    });
  }, [rawTimezones]);

  // Preferences tab states
  const [weekStart, setWeekStart] = useState("0");
  const [urgencyHours, setUrgencyHours] = useState("24");

  // Buckets & Labels tab states
  const [createBucketOpen, setCreateBucketOpen] = useState(false);
  const [editingBucket, setEditingBucket] = useState<Bucket | null>(null);
  const [newLabelName, setNewLabelName] = useState("");
  const [newLabelColor, setNewLabelColor] = useState(LABEL_COLORS[0]);

  useEffect(() => {
    if (!profile) return;
    setDisplayName(profile.display_name ?? "");
    setAvatarUrl(profile.avatar_url ?? "");
    setTimezone(profile.timezone || "Asia/Kolkata");
    setWeekStart(String(profile.week_start ?? 0));
    setUrgencyHours(String(profile.urgency_hours ?? 24));

    if (typeof window !== "undefined") {
      const savedFmt = (localStorage.getItem("nextonlist.time_format") ||
        localStorage.getItem("tasknest.time_format")) as "12h" | "24h";
      if (savedFmt) setTimeFormat(savedFmt);
    }
  }, [profile]);

  function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml") {
      return toast.error("Please choose a raster image (PNG, JPEG, GIF or WebP)");
    }
    if (file.size > 2 * 1024 * 1024) {
      return toast.error("Image file size should be less than 2MB");
    }
    const reader = new FileReader();
    reader.onload = (evt) => {
      const result = evt.target?.result as string;
      setAvatarUrl(result);
      toast.success("Avatar image loaded");
    };
    reader.readAsDataURL(file);
  }

  async function handleSaveProfile() {
    try {
      if (typeof window !== "undefined") {
        localStorage.setItem("nextonlist.time_format", timeFormat);
        localStorage.setItem("nextonlist.timezone", timezone);
      }
      await updateProfile.mutateAsync({
        display_name: displayName.trim() || null,
        avatar_url: avatarUrl || null,
        timezone,
      });
      toast.success("Profile & appearance settings saved!");
    } catch {
      toast.error("Failed to save profile settings");
    }
  }

  async function handleSavePreferences() {
    try {
      await updateProfile.mutateAsync({
        week_start: Number(weekStart),
        urgency_hours: Number(urgencyHours),
      });
      toast.success("Preferences saved!");
    } catch {
      toast.error("Failed to save preferences");
    }
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-2xl font-extrabold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Manage your profile, time preferences, buckets and labels.
        </p>
      </header>

      {/* Tabs navigation */}
      <div className="flex border-b space-x-2">
        <button
          onClick={() => setActiveTab("profile")}
          className={cn(
            "flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-bold transition-all cursor-pointer",
            activeTab === "profile"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          <User className="size-4" /> Profile & Appearance
        </button>

        <button
          onClick={() => setActiveTab("buckets")}
          className={cn(
            "flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-bold transition-all cursor-pointer",
            activeTab === "buckets"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          <Tag className="size-4" /> Buckets & Labels
        </button>

        <button
          onClick={() => setActiveTab("preferences")}
          className={cn(
            "flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-bold transition-all cursor-pointer",
            activeTab === "preferences"
              ? "border-primary text-primary"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          <SettingsIcon className="size-4" /> Preferences
        </button>
      </div>

      {/* TAB 1: PROFILE & APPEARANCE */}
      {activeTab === "profile" && (
        <div className="max-w-2xl space-y-6">
          <section className="surface-card space-y-5 p-6">
            <h2 className="text-base font-bold flex items-center gap-2 border-b pb-3">
              <User className="size-4 text-primary" /> Avatar & Display Info
            </h2>

            {/* Avatar section */}
            <div className="space-y-4">
              <Label>Profile Avatar</Label>
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                <Avatar className="size-20 border-2 border-primary/20 shrink-0">
                  {avatarUrl ? <AvatarImage src={avatarUrl} alt="Avatar" /> : null}
                  <AvatarFallback className="bg-primary/15 text-xl font-bold text-primary">
                    {(displayName || user?.email || "?").slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>

                <div className="space-y-3 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-1 text-xs">
                      <button
                        type="button"
                        onClick={() => setAvatarCategory("female")}
                        className={cn(
                          "rounded-md px-2.5 py-1 font-bold transition-all cursor-pointer",
                          avatarCategory === "female"
                            ? "bg-card text-primary shadow-xs"
                            : "text-muted-foreground",
                        )}
                      >
                        Female
                      </button>
                      <button
                        type="button"
                        onClick={() => setAvatarCategory("male")}
                        className={cn(
                          "rounded-md px-2.5 py-1 font-bold transition-all cursor-pointer",
                          avatarCategory === "male"
                            ? "bg-card text-primary shadow-xs"
                            : "text-muted-foreground",
                        )}
                      >
                        Male
                      </button>
                      <button
                        type="button"
                        onClick={() => setAvatarCategory("abstract")}
                        className={cn(
                          "rounded-md px-2.5 py-1 font-bold transition-all cursor-pointer flex items-center gap-1",
                          avatarCategory === "abstract"
                            ? "bg-card text-primary shadow-xs"
                            : "text-muted-foreground",
                        )}
                      >
                        <Sparkles className="size-3 text-amber-500" /> Abstract
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setAvatarSeed((s) => s + 1)}
                        className="inline-flex items-center gap-1 rounded-lg border bg-muted/40 px-2.5 py-1 text-xs font-semibold hover:bg-muted cursor-pointer transition-colors"
                        title="Generate new avatar styles"
                      >
                        🎲 Randomize
                      </button>

                      <label className="inline-flex items-center gap-1.5 rounded-lg border bg-muted/40 px-2.5 py-1 text-xs font-semibold hover:bg-muted cursor-pointer transition-colors shrink-0">
                        <Upload className="size-3.5 text-primary" /> Custom
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={handleAvatarUpload}
                        />
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2.5 pt-1">
                    {(avatarCategory === "female"
                      ? femaleAvatars
                      : avatarCategory === "male"
                        ? maleAvatars
                        : abstractAvatars
                    ).map((item: { name: string; url: string }) => (
                      <button
                        key={item.url}
                        type="button"
                        onClick={() => setAvatarUrl(item.url)}
                        title={item.name}
                        className={cn(
                          "size-10 rounded-full overflow-hidden border-2 cursor-pointer transition-transform hover:scale-110 relative bg-muted/30",
                          avatarUrl === item.url
                            ? "border-primary ring-2 ring-primary/40 scale-105"
                            : "border-transparent opacity-80 hover:opacity-100",
                        )}
                      >
                        <img
                          src={item.url}
                          alt={item.name}
                          loading="lazy"
                          decoding="async"
                          className="size-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="dn">Display Name</Label>
              <Input
                id="dn"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name"
              />
            </div>
          </section>

          <section className="surface-card space-y-5 p-6">
            <h2 className="text-base font-bold flex items-center gap-2 border-b pb-3">
              <Globe className="size-4 text-primary" /> Timezone & Time Format
            </h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label>Timezone</Label>
                <Popover open={tzOpen} onOpenChange={setTzOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      role="combobox"
                      aria-expanded={tzOpen}
                      className="w-full justify-between font-normal text-xs h-9 bg-background cursor-pointer"
                    >
                      <span className="truncate">
                        {timezone
                          ? timezones.find((tz) => tz.value === timezone)?.label || timezone
                          : "Search timezone..."}
                      </span>
                      <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[320px] sm:w-[380px] p-0" align="start">
                    <Command>
                      <CommandInput
                        placeholder="Search city or timezone (e.g. Kolkata, London, New York)..."
                        className="h-9 text-xs"
                      />
                      <CommandList className="max-h-64 overflow-y-auto">
                        <CommandEmpty className="py-6 text-center text-xs text-muted-foreground">
                          No timezone found.
                        </CommandEmpty>
                        <CommandGroup>
                          {timezones.map((tz: { value: string; label: string }) => (
                            <CommandItem
                              key={tz.value}
                              value={`${tz.value} ${tz.label}`}
                              onSelect={() => {
                                setTimezone(tz.value);
                                setTzOpen(false);
                              }}
                              className="text-xs flex items-center justify-between cursor-pointer"
                            >
                              <span className="truncate">{tz.label}</span>
                              <Check
                                className={cn(
                                  "size-3.5 shrink-0 ml-2",
                                  timezone === tz.value ? "opacity-100 text-primary" : "opacity-0",
                                )}
                              />
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>

              <div className="grid gap-2">
                <Label>Time Format</Label>
                <div className="flex gap-2 rounded-xl bg-muted p-1">
                  <button
                    type="button"
                    onClick={() => setTimeFormat("12h")}
                    className={cn(
                      "flex-1 rounded-lg py-1.5 text-xs font-bold transition-all cursor-pointer",
                      timeFormat === "12h"
                        ? "bg-card shadow-sm text-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    12-hour (10:06 PM)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimeFormat("24h")}
                    className={cn(
                      "flex-1 rounded-lg py-1.5 text-xs font-bold transition-all cursor-pointer",
                      timeFormat === "24h"
                        ? "bg-card shadow-sm text-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    24-hour (22:06)
                  </button>
                </div>
              </div>
            </div>

            <Button
              onClick={handleSaveProfile}
              disabled={updateProfile.isPending}
              className="cursor-pointer"
            >
              Save Profile & Appearance
            </Button>
          </section>
        </div>
      )}

      {/* TAB 2: BUCKETS & LABELS */}
      {activeTab === "buckets" && (
        <div className="max-w-3xl space-y-6">
          <section className="surface-card p-6 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Palette className="size-4 text-primary" /> Project Buckets
                </h2>
                <p className="text-xs text-muted-foreground">
                  Categorise tasks with custom icons & colors
                </p>
              </div>
              <Button
                size="sm"
                onClick={() => setCreateBucketOpen(true)}
                className="gap-1.5 cursor-pointer"
              >
                <Plus className="size-4" /> New Bucket
              </Button>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {buckets.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-3 rounded-xl border bg-muted/20 p-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-xl leading-none">{b.icon || "📁"}</span>
                    <div className="min-w-0">
                      <p className="font-bold text-sm truncate">{b.name}</p>
                      <span
                        className="inline-block size-2 rounded-full"
                        style={{ backgroundColor: b.color }}
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 cursor-pointer"
                      onClick={() => setEditingBucket(b)}
                    >
                      ✏️
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8 text-muted-foreground hover:text-destructive cursor-pointer"
                      onClick={() => {
                        if (confirm(`Delete bucket “${b.name}”?`)) bucketM.remove.mutate(b.id);
                      }}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
              ))}
              {buckets.length === 0 && (
                <p className="text-sm text-muted-foreground italic py-4 col-span-2 text-center">
                  No buckets created yet. Click "New Bucket" to add one!
                </p>
              )}
            </div>
          </section>

          <section className="surface-card p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold flex items-center gap-2">
                <Tag className="size-4 text-primary" /> Color Labels
              </h2>
              <p className="text-xs text-muted-foreground">
                Add tags to highlight priority or categories
              </p>
            </div>

            <form
              className="flex flex-wrap items-center gap-2 pt-1"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newLabelName.trim()) return toast.error("Label name required");
                await labelM.create.mutateAsync({
                  name: newLabelName.trim(),
                  color: newLabelColor,
                });
                setNewLabelName("");
                toast.success("Label created!");
              }}
            >
              <Input
                value={newLabelName}
                onChange={(e) => setNewLabelName(e.target.value)}
                placeholder="e.g. urgent, deep-work"
                aria-label="New label name"
                className="w-full sm:w-64"
              />
              <div className="flex items-center gap-1.5">
                {LABEL_COLORS.map((c) => (
                  <button
                    type="button"
                    key={c}
                    onClick={() => setNewLabelColor(c)}
                    className={cn(
                      "size-6 rounded-full cursor-pointer transition-transform",
                      newLabelColor === c
                        ? "ring-2 ring-primary scale-110"
                        : "opacity-70 hover:opacity-100",
                    )}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
              <Button type="submit" size="sm" className="gap-1 cursor-pointer">
                <Plus className="size-4" /> Add Label
              </Button>
            </form>

            <div className="flex flex-wrap gap-2 pt-2">
              {labels.map((l) => (
                <span
                  key={l.id}
                  className="inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold"
                  style={{ backgroundColor: `${l.color}1f`, color: l.color }}
                >
                  {l.name}
                  <button
                    type="button"
                    onClick={() => labelM.remove.mutate(l.id)}
                    className="hover:opacity-80 cursor-pointer"
                    aria-label={`Delete ${l.name}`}
                  >
                    <Trash2 className="size-3" />
                  </button>
                </span>
              ))}
              {labels.length === 0 && (
                <p className="text-xs text-muted-foreground italic">No labels created yet.</p>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: PREFERENCES & ACCOUNT */}
      {activeTab === "preferences" && (
        <div className="max-w-xl space-y-6">
          <section className="surface-card space-y-5 p-6">
            <h2 className="text-base font-bold flex items-center gap-2 border-b pb-3">
              <Clock className="size-4 text-primary" /> Task & Calendar Preferences
            </h2>

            <div className="grid gap-4">
              <div className="grid gap-2">
                <Label>Week starts on</Label>
                <Select value={weekStart} onValueChange={setWeekStart}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">Sunday</SelectItem>
                    <SelectItem value="1">Monday</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-2">
                <Label>Flag tasks as urgent within</Label>
                <Select value={urgencyHours} onValueChange={setUrgencyHours}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="6">6 hours</SelectItem>
                    <SelectItem value="12">12 hours</SelectItem>
                    <SelectItem value="24">24 hours</SelectItem>
                    <SelectItem value="48">48 hours</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <Button
              onClick={handleSavePreferences}
              disabled={updateProfile.isPending}
              className="cursor-pointer"
            >
              Save Preferences
            </Button>
          </section>

          <section className="surface-card space-y-4 p-6">
            <h2 className="text-base font-bold text-destructive flex items-center gap-2">
              <LogOut className="size-4" /> Account Session
            </h2>
            <p className="text-xs text-muted-foreground">
              Signed in as: <span className="font-semibold text-foreground">{user?.email}</span>
            </p>
            {user?.id && (
              <p className="text-xs text-muted-foreground break-all">
                Account ID (public key):{" "}
                <span className="font-mono">{npubFromPubkeyHex(user.id)}</span>
              </p>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="cur-pass">Current password</Label>
                <Input
                  id="cur-pass"
                  type="password"
                  autoComplete="current-password"
                  value={curPass}
                  onChange={(e) => setCurPass(e.target.value)}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="new-pass">New password (12+ characters)</Label>
                <Input
                  id="new-pass"
                  type="password"
                  autoComplete="new-password"
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                className="cursor-pointer"
                disabled={changingPass}
                onClick={async () => {
                  if (newPass.length < 12)
                    return toast.error("New password must be at least 12 characters");
                  setChangingPass(true);
                  try {
                    await changePassword(curPass, newPass);
                    setCurPass("");
                    setNewPass("");
                    toast.success("Password changed — your identity and data stay the same");
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Could not change password");
                  } finally {
                    setChangingPass(false);
                  }
                }}
              >
                Change password
              </Button>
              <Button
                variant="outline"
                className="cursor-pointer text-destructive hover:bg-destructive/10"
                onClick={() => {
                  lock();
                  unloadDoc();
                  navigate({ to: "/auth", replace: true });
                }}
              >
                Lock & sign out
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Locking clears the unlocked key from memory; your local data stays on this device.
              Changing the password only re-wraps the key — your account ID and recovery phrase are
              unchanged.
            </p>
          </section>

          <section className="surface-card space-y-3 border-destructive/40 p-6">
            <h2 className="text-base font-bold text-destructive">
              Delete local account &amp; data
            </h2>
            <p className="text-sm text-muted-foreground">
              Permanently erases the vault, tasks, profile, and attachments stored in this browser,
              and locks your identity. Encrypted copies already published to relays become
              unreadable without your keys (relays may retain the ciphertext until they prune it).
              Export a backup first if you might want this data back. This cannot be undone.
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="grid gap-2">
                <Label htmlFor="delete-confirm">Type DELETE to confirm</Label>
                <Input
                  id="delete-confirm"
                  value={deleteText}
                  onChange={(e) => setDeleteText(e.target.value)}
                  placeholder="DELETE"
                  autoComplete="off"
                />
              </div>
              <Button
                variant="outline"
                className="cursor-pointer text-destructive hover:bg-destructive/10"
                disabled={deleteText !== "DELETE"}
                onClick={async () => {
                  lock();
                  await deleteDatabaseAll();
                  window.location.href = "/auth";
                }}
              >
                Delete everything on this device
              </Button>
            </div>
          </section>

          <SyncDevicesSection userId={user?.id} />
        </div>
      )}

      <BucketDialog
        open={createBucketOpen || !!editingBucket}
        onOpenChange={(open) => {
          setCreateBucketOpen(open);
          if (!open) setEditingBucket(null);
        }}
        bucket={editingBucket}
      />
    </div>
  );
}

interface PendingOffer {
  nonceHex: string;
  devicePubHex: string;
  deviceId?: string;
  offerCode: string;
}

function SyncDevicesSection({ userId }: { userId?: string }) {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [inviteCode, setInviteCode] = useState("");
  const [qrUrl, setQrUrl] = useState("");
  const [relaysText, setRelaysText] = useState("");
  const [devices, setDevices] = useState<DeviceCertInfo[]>([]);
  const [revokedPubs, setRevokedPubs] = useState<string[]>([]);
  const [pendingOffers, setPendingOffers] = useState<PendingOffer[]>([]);
  const [pasteOffer, setPasteOffer] = useState("");
  const [answerCode, setAnswerCode] = useState("");
  const [durable, setDurable] = useState(true);
  const channelRef = useRef<PairingChannel | null>(null);

  const loadDevices = useCallback(async () => {
    if (!userId) return;
    const relays = await getRelays();
    const { events } = await fetchAllSyncEvents({ authors: [userId], relays });
    const registry = parseDeviceRegistry(events, userId);
    // Show root-certified *and* chain-enrolled devices (paired devices have
    // no root cert — hiding them would make them unrevocable from the UI).
    const byPub = new Map<string, DeviceCertInfo>();
    for (const cert of registry.certs.values()) byPub.set(cert.devicePubHex, cert);
    for (const enr of registry.enrollments.values()) {
      if (!byPub.has(enr.devicePubHex)) {
        byPub.set(enr.devicePubHex, {
          devicePubHex: enr.devicePubHex,
          deviceId: enr.deviceId,
          name: enr.name,
          issuedAt: new Date(enr.createdAt * 1000).toISOString(),
          eventId: "",
        });
      }
    }
    setDevices([...byPub.values()]);
    setRevokedPubs([...registry.revoked]);
  }, [userId]);

  useEffect(() => {
    let alive = true;
    getSyncStatus().then((s) => alive && setStatus(s));
    getRelays().then((r) => alive && setRelaysText(r.join("\n")));
    setDurable(isDurableStorage());
    void loadDevices();
    return () => {
      alive = false;
    };
  }, [loadDevices]);

  useEffect(() => () => channelRef.current?.close(), []);

  const stateLabel: Record<SyncStatus["state"], string> = {
    "local-only": "Local only (not synced yet)",
    "sync-pending": "Sync pending",
    synchronizing: "Synchronizing…",
    synchronized: "Published to all relays",
    "published-partial": "Published to some relays",
    offline: "Offline — changes queued locally",
    "sync-error": "Sync error",
  };

  async function createInvite() {
    if (!userId) return;
    const { invite, code } = createPairingInvite(userId, getDevicePubkeyHex() ?? undefined);
    const pending =
      (await kvGet<{ nonceHex: string; exp: number }[]>("pairing-pending-invites")) ?? [];
    await kvSet("pairing-pending-invites", [
      ...pending,
      { nonceHex: invite.nonceHex, exp: invite.exp },
    ]);
    setInviteCode(code);
    setQrUrl(await QRCode.toDataURL(code, { width: 240, margin: 1 }));
  }

  async function checkPairingRequests() {
    const devicePriv = getDeviceSigningSecret();
    const rootPriv = getSigningSecret();
    if (!devicePriv && !rootPriv) return toast.error("Unlock your account first");
    const relays = await getRelays();
    const pendingInvites =
      (await kvGet<{ nonceHex: string; exp: number }[]>("pairing-pending-invites")) ?? [];
    const { events } = await fetchSyncEventsByTag("d", "pairing-offer", relays);
    const offers: PendingOffer[] = [];
    for (const ev of events) {
      // Offers are encrypted to this device's key (new invites) or the root
      // key (legacy invites) — try both.
      let plain: string | null = null;
      for (const priv of [devicePriv, rootPriv]) {
        if (!priv) continue;
        try {
          plain = nip44.decrypt(ev.content, nip44.getConversationKey(priv, ev.pubkey));
          break;
        } catch {
          plain = null;
        }
      }
      if (!plain) continue;
      try {
        const parsed = JSON.parse(plain) as PendingOffer;
        if (!pendingInvites.some((p) => p.nonceHex === parsed.nonceHex)) continue;
        if (await hasConsumedNonce(parsed.nonceHex)) continue;
        offers.push(parsed);
      } catch {
        // Not for us / corrupt — ignore.
      }
    }
    setPendingOffers(offers);
    toast.success(
      offers.length ? `${offers.length} pairing request(s) found` : "No pairing requests yet",
    );
  }

  async function approveOffer(offer: PendingOffer) {
    const devicePriv = getDeviceSigningSecret();
    const dataKey = getDataKeyBytes();
    const ownDevicePub = getDevicePubkeyHex();
    if (!devicePriv || !dataKey || !ownDevicePub) return toast.error("Unlock your account first");
    await consumeInviteNonce(offer.nonceHex);
    const channel = new PairingChannel();
    channelRef.current = channel;
    channel.onOpen = async () => {
      // Hand off ONLY the data key (never the root seed) plus a chained
      // enrollment certificate signed by this device's key.
      const wrapped = await wrapSeedForPubkey(dataKey, offer.devicePubHex);
      const enrollCert = buildEnrollmentCert({
        issuerPriv: devicePriv,
        newDevicePubHex: offer.devicePubHex,
        newDeviceId: offer.deviceId ?? "",
        name: "Paired device",
      });
      await publishSyncEvent(enrollCert, await getRelays());
      channel.sendJson(
        JSON.stringify({
          type: "enroll",
          accountPubHex: userId,
          wrappedDataKey: wrapped,
          epoch: getCurrentEpoch(),
          enrollCert,
        }),
      );
      channel.sendBytes(await exportDocBytes());
      toast.success(
        "New device connected — data key sent over the secure channel (root key stayed here)",
      );
    };
    channel.onClose = (reason) => toast.error(`Pairing connection closed: ${reason}`);
    const answer = await channel.acceptOffer(offer.offerCode);
    setAnswerCode(answer);
    const relays = await getRelays();
    const answerEvent = finalizeEvent(
      {
        kind: 30078,
        content: nip44.encrypt(answer, nip44.getConversationKey(devicePriv, offer.devicePubHex)),
        tags: [
          ["d", "pairing-answer"],
          ["nonce", offer.nonceHex],
        ],
        created_at: Math.floor(Date.now() / 1000),
      },
      devicePriv,
    );
    const res = await publishSyncEvent(answerEvent, relays);
    toast.success(
      res.ok.length
        ? "Answer sent — waiting for the new device to connect"
        : "Answer created; copy it manually below",
    );
  }

  async function revokeDevice(devicePubHex: string) {
    const rootPriv = getSigningSecret();
    if (!rootPriv)
      return toast.error(
        "Revocation requires a device restored with the recovery phrase (root key). This paired device cannot revoke others.",
      );
    const ev = buildDeviceRevocation({ rootPriv, devicePubHex });
    const relays = await getRelays();
    const res = await publishSyncEvent(ev, relays);
    if (res.ok.length === 0)
      return toast.error("Could not publish revocation (all relays unreachable)");
    // Rotate the encryption key epoch so the revoked device — which still
    // holds the old data key — cannot decrypt data encrypted from now on.
    // The new key is wrapped to each remaining authorized device; devices
    // that are offline learn it on their next sync (publishing pauses until
    // then, so nothing new is encrypted under the old key).
    try {
      const nextEpoch = getCurrentEpoch() + 1;
      const announcement = buildKeyEpochAnnouncement({
        rootPriv,
        epoch: nextEpoch,
        revokedPubHex: devicePubHex,
        revokedAtSec: ev.created_at,
      });
      await publishSyncEvent(announcement, relays);
      const { events } = await fetchAllSyncEvents({ authors: [userId!], relays });
      const registry = parseDeviceRegistry(events, userId!);
      const epochKey = deriveEpochKey(nextEpoch);
      if (epochKey) {
        const targets = [...registry.trusted].filter(
          (p) => p !== userId && p !== devicePubHex && !registry.revoked.has(p),
        );
        const wraps = targets.map((t) =>
          buildKeyWrap({ rootPriv, epoch: nextEpoch, targetPubHex: t, keyBytes: epochKey }),
        );
        if (wraps.length > 0) await publishSyncEvents(wraps, relays);
      }
      await advanceEpoch(nextEpoch);
      toast.success(
        "Device revoked and encryption keys rotated — it cannot read data encrypted from now on. Data it already copied remains readable to it.",
      );
    } catch {
      toast.success(
        "Device revoked. Encryption-key rotation will complete on the next sync — keep this device online.",
      );
    }
    void loadDevices();
  }

  return (
    <section className="surface-card space-y-3 p-6">
      <h2 className="text-base font-bold">Devices & Synchronization</h2>
      <div className="grid gap-1 text-sm text-muted-foreground">
        <p>
          This device: <span className="font-semibold text-foreground">authorized (current)</span>
          {userId ? <span className="font-mono text-xs"> · {userId.slice(0, 12)}…</span> : null}
        </p>
        <p>
          Status:{" "}
          <span className="font-semibold text-foreground">
            {status ? stateLabel[status.state] : "…"}
          </span>
          {status?.lastOkAt && <> · last published {new Date(status.lastOkAt).toLocaleString()}</>}
          {status?.lastCheckedAt && (
            <> · relays last checked {new Date(status.lastCheckedAt).toLocaleString()}</>
          )}
        </p>
        <p className="text-xs">
          Relay acknowledgement means relays accepted your encrypted changes — it does not prove
          another device has downloaded or merged them. Open the app on your other device to confirm
          it caught up.
          {hasRootKey()
            ? ""
            : " This is a paired device: it holds no root key, so it cannot issue root certificates or revoke devices."}
        </p>
        <p>
          Relays: <span className="font-mono text-xs">{status?.relays.join(", ") ?? "…"}</span>
        </p>
        {status?.lastError && <p className="text-xs text-destructive">{status.lastError}</p>}
      </div>
      <Button
        variant="outline"
        className="cursor-pointer"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const s = await syncNow();
            setStatus(s);
            toast.success(
              s.state === "synchronized"
                ? "Published to all relays"
                : s.state === "published-partial"
                  ? "Published to some relays — see status above"
                  : "Sync attempted — see status above",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        Sync now
      </Button>
      {!durable && (
        <p className="text-xs text-destructive">
          Warning: browser storage is unavailable or blocked on this device, so data below is kept
          only in memory for this tab and will be lost on reload. Use a normal browser window (not
          private browsing) for durable local storage.
        </p>
      )}

      <div className="grid gap-3 rounded-xl border p-4">
        <p className="font-semibold text-sm">Add a device</p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="cursor-pointer w-fit"
            disabled={!userId}
            onClick={createInvite}
          >
            Show pairing invite (QR, 10 min)
          </Button>
          <Button variant="outline" className="cursor-pointer w-fit" onClick={checkPairingRequests}>
            Check for pairing requests
          </Button>
        </div>
        {inviteCode && (
          <>
            {qrUrl && (
              <img
                src={qrUrl}
                alt="Pairing QR code"
                className="w-56 rounded-lg border bg-white p-2"
              />
            )}
            <textarea
              readOnly
              value={inviteCode}
              className="min-h-16 rounded-md border border-input bg-muted/40 px-3 py-2 font-mono text-xs break-all"
            />
            <p className="text-xs text-muted-foreground">
              On the new device, open the app and choose “Pair this device”, then scan this QR (or
              paste the code). The invite expires in 10 minutes, works once, and contains no
              secrets.
            </p>
          </>
        )}
        {pendingOffers.map((offer) => (
          <div
            key={offer.nonceHex}
            className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 px-3 py-2"
          >
            <span className="text-xs font-mono break-all">
              device {offer.devicePubHex.slice(0, 16)}…
            </span>
            <Button size="sm" className="cursor-pointer" onClick={() => approveOffer(offer)}>
              Approve &amp; enroll
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="cursor-pointer"
              onClick={async () => {
                await consumeInviteNonce(offer.nonceHex);
                setPendingOffers((l) => l.filter((o) => o.nonceHex !== offer.nonceHex));
                toast.success("Pairing request rejected (invite consumed)");
              }}
            >
              Reject
            </Button>
          </div>
        ))}
        <div className="grid gap-2">
          <Label htmlFor="paste-offer">Or paste an offer code from the new device</Label>
          <textarea
            id="paste-offer"
            value={pasteOffer}
            onChange={(e) => setPasteOffer(e.target.value)}
            className="min-h-16 rounded-md border border-input bg-background px-3 py-2 font-mono text-xs break-all"
            placeholder="Offer code from the new device"
          />
          <Button
            variant="outline"
            className="cursor-pointer w-fit"
            onClick={async () => {
              try {
                const signal = decodeSignal(pasteOffer);
                await approveOffer({
                  nonceHex: signal.nonceHex,
                  devicePubHex: signal.devicePubHex,
                  offerCode: pasteOffer.trim(),
                });
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Invalid offer code");
              }
            }}
          >
            Approve pasted offer
          </Button>
          {answerCode && (
            <>
              <Label>Answer code — give this to the new device if relay delivery fails</Label>
              <textarea
                readOnly
                value={answerCode}
                className="min-h-16 rounded-md border border-input bg-muted/40 px-3 py-2 font-mono text-xs break-all"
              />
            </>
          )}
        </div>
      </div>

      <div className="grid gap-2">
        <p className="font-semibold text-sm">Connected devices</p>
        {devices.length === 0 && (
          <p className="text-xs text-muted-foreground">
            No device certificates published yet — this device will publish one on next sync.
            Devices enrolled by recovery phrase each get their own certificate.
          </p>
        )}
        {devices.map((d) => {
          const isCurrent = d.devicePubHex === getDevicePubkeyHex();
          const isRevoked = revokedPubs.includes(d.devicePubHex);
          return (
            <div
              key={d.devicePubHex}
              data-device-pub={d.devicePubHex}
              className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 px-3 py-2"
            >
              <span className="text-sm font-medium">{d.name || "Device"}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {d.devicePubHex.slice(0, 16)}…
              </span>
              {isCurrent && <span className="text-xs font-semibold">this device</span>}
              {isRevoked && <span className="text-xs font-semibold text-destructive">revoked</span>}
              {!isCurrent && !isRevoked && (
                <Button
                  size="sm"
                  variant="outline"
                  className="cursor-pointer text-destructive"
                  aria-label={`Revoke ${d.name || "device"} ${d.devicePubHex.slice(0, 8)}`}
                  onClick={() => revokeDevice(d.devicePubHex)}
                >
                  Revoke
                </Button>
              )}
            </div>
          );
        })}
        <p className="text-xs text-muted-foreground">
          Revoking stops a device from syncing in the future once other devices see the revocation,
          and rotates the encryption keys so it cannot read data encrypted after the revocation. It
          cannot erase — or re-encrypt — data that device already downloaded. Paired devices learn
          the new key on their next sync; until then their publishing pauses so nothing new is
          encrypted under the old key. A device restored from the recovery phrase holds the root
          key: revoking it is not enforceable (it can re-authorize itself) — rotate the account with
          a new recovery phrase to cut off root-holding devices.
        </p>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="relays">Sync relays (one per line)</Label>
        <textarea
          id="relays"
          value={relaysText}
          onChange={(e) => setRelaysText(e.target.value)}
          className="min-h-20 rounded-md border border-input bg-background px-3 py-2 font-mono text-xs"
        />
        <Button
          variant="outline"
          className="cursor-pointer w-fit"
          onClick={async () => {
            await setRelays(
              relaysText
                .split(/\s+/)
                .map((s) => s.trim())
                .filter(Boolean),
            );
            toast.success("Relays saved");
          }}
        >
          Save relays
        </Button>
      </div>

      <div className="grid gap-2">
        <p className="font-semibold text-sm">Backup &amp; legacy import</p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            className="cursor-pointer"
            onClick={async () => {
              const backup = await createBackup();
              const blob = new Blob([JSON.stringify(backup, null, 2)], {
                type: "application/json",
              });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = "nextonlist-backup.json";
              a.click();
              URL.revokeObjectURL(url);
              toast.success("Encrypted backup downloaded — store it somewhere safe");
            }}
          >
            Export encrypted backup
          </Button>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium hover:bg-accent">
            Import backup
            <input
              type="file"
              accept="application/json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                try {
                  const parsed = JSON.parse(await f.text());
                  const res = await importBackup(parsed);
                  toast.success(`Backup merged (${res.blobsRestored} attachment(s) restored)`);
                  window.location.reload();
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Import failed");
                }
              }}
            />
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-2 text-sm font-medium hover:bg-accent">
            Import legacy Supabase export
            <input
              type="file"
              accept="application/json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f || !userId) return;
                try {
                  const data = JSON.parse(await f.text());
                  let summary = "";
                  await mutateDoc("import legacy export", (d) => {
                    const c = importLegacyExport(d, data, userId);
                    summary = `${c.tasks} task(s), ${c.buckets} bucket(s), ${c.labels} label(s), ${c.habits} habit(s); ${c.attachmentsMetaOnly} attachment record(s) (bytes not included); ${c.skippedExisting} already present`;
                  });
                  toast.success(`Legacy import merged: ${summary}`);
                  window.location.reload();
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : "Legacy import failed");
                }
              }}
            />
          </label>
        </div>
        <p className="text-xs text-muted-foreground">
          Backup files are encrypted with your account key — anyone with the file still needs your
          unlocked account to read them. Legacy Supabase exports merge by id and never overwrite
          existing records (see docs/MIGRATION.md for how to export).
        </p>
      </div>

      <p className="text-xs text-muted-foreground">
        Data syncs encrypted through public Nostr relays — relays see timestamps and sizes, never
        your tasks. If every relay is unreachable the app keeps working locally. Add another device
        by QR pairing above, or by restoring your account there with your recovery phrase. If you
        lose both the phrase and every enrolled device, the account cannot be recovered.
      </p>
    </section>
  );
}
