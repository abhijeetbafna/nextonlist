import { useEffect, useRef, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NextOnListLogo } from "@/components/bits";
import {
  createIdentity,
  currentUser,
  hasVault,
  IdentityError,
  lock,
  restoreFromDataKey,
  restoreFromPhrase,
  restoreFromSeedBytes,
  unlock,
  type LocalUser,
} from "@/lib/identity/identity";
import { Loader2 } from "lucide-react";
import { prefetchDocEngine } from "@/lib/sync/doc";
import { ensureSeeded, replaceDoc, unloadDoc } from "@/lib/sync/store";
import { initSync, syncNow } from "@/lib/sync/sync";
import {
  assertInviteUsable,
  createDeviceKeypair,
  parsePairingInvite,
  unwrapSeedWithPrivkey,
  type WrappedSeed,
} from "@/lib/sync/pairing";
import { PairingChannel } from "@/lib/sync/webrtc";
import { DEFAULT_RELAYS, fetchSyncEventsByTag, publishSyncEvent } from "@/lib/sync/nostr";
import { decodeDoc } from "@/lib/sync/doc";
import { finalizeEvent, nip44 } from "nostr-tools";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in — NextOnList" },
      {
        name: "description",
        content: "Sign in to NextOnList to plan tasks, sub-tasks and habits in one calm workspace.",
      },
      { property: "og:title", content: "Sign in — NextOnList" },
      {
        property: "og:description",
        content: "Sign in to NextOnList to plan tasks, sub-tasks and habits in one calm workspace.",
      },
    ],
  }),
  component: AuthPage,
});

type AuthMode = "signin" | "signup" | "phrase" | "restore" | "pair";

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [name, setName] = useState("");
  const [phrase, setPhrase] = useState("");
  const [savedPhrase, setSavedPhrase] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  // Pairing (new-device enrollment) state
  const [inviteText, setInviteText] = useState("");
  const [pairStatus, setPairStatus] = useState("");
  const [pairStep, setPairStep] = useState<"invite" | "waiting" | "password">("invite");
  const [pairPassword, setPairPassword] = useState("");
  const [pairConfirm, setPairConfirm] = useState("");
  const [answerText, setAnswerText] = useState("");
  const [scanning, setScanning] = useState(false);
  const pairChannelRef = useRef<PairingChannel | null>(null);
  const pairPrivRef = useRef<Uint8Array | null>(null);
  const pairSeedRef = useRef<Uint8Array | null>(null);
  const pairDataKeyRef = useRef<Uint8Array | null>(null);
  const pairEpochRef = useRef(0);
  const pairAccountPubRef = useRef<string>("");
  const pairSnapshotRef = useRef<Uint8Array | null>(null);
  const pairNonceRef = useRef<string>("");
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (currentUser()) navigate({ to: "/dashboard", replace: true });
  }, [navigate]);

  // Warm the Automerge engine while the user is still typing their password,
  // so post-unlock navigation doesn't pay the full WASM init inline.
  useEffect(() => {
    const id = setTimeout(() => {
      void prefetchDocEngine().catch(() => {});
    }, 1500);
    return () => clearTimeout(id);
  }, []);

  async function enterApp(user: LocalUser) {
    initSync();
    // Navigate immediately — dashboard hooks load the doc themselves.
    // Seeding + first sync run in the background instead of blocking the
    // transition on engine init and relay round-trips.
    navigate({ to: "/dashboard", replace: true });
    void (async () => {
      try {
        await ensureSeeded(user.id, user.email, name || undefined);
        await syncNow();
        // Optional cloud auto-backup (no-op unless enabled + connected).
        const cloud = await import("@/lib/cloud/engine").catch(() => null);
        cloud?.initCloudAutoBackup();
      } catch {
        // Dashboard surfaces doc-load errors itself; sync retries on change.
      }
    })();
  }

  /* ---------------- device pairing (new device) ---------------- */

  function hexToBytes(hexStr: string): Uint8Array {
    const out = new Uint8Array(hexStr.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hexStr.slice(i * 2, i * 2 + 2), 16);
    return out;
  }

  function maybeReadyForPassword() {
    if ((pairSeedRef.current || pairDataKeyRef.current) && pairSnapshotRef.current)
      setPairStep("password");
  }

  async function startPairing(codeText: string) {
    try {
      const invite = parsePairingInvite(codeText);
      await assertInviteUsable(invite);
      pairNonceRef.current = invite.nonceHex;
      const device = createDeviceKeypair();
      const devicePriv = hexToBytes(device.privHex);
      pairPrivRef.current = devicePriv;
      const channel = new PairingChannel();
      pairChannelRef.current = channel;
      channel.onOpen = () =>
        setPairStatus("Connected securely — waiting for approval on your other device…");
      channel.onClose = (r) =>
        setPairStatus(
          `Connection closed (${r}). You can retry or restore with your recovery phrase.`,
        );
      channel.onJson = async (body) => {
        try {
          const msg = JSON.parse(body) as {
            type?: string;
            wrapped?: WrappedSeed;
            wrappedDataKey?: WrappedSeed;
            accountPubHex?: string;
            epoch?: number;
          };
          if (msg.type === "enroll" && msg.wrappedDataKey && msg.accountPubHex) {
            // New handoff: current-epoch data key only — never the root seed.
            pairDataKeyRef.current = await unwrapSeedWithPrivkey(msg.wrappedDataKey, devicePriv);
            pairEpochRef.current = typeof msg.epoch === "number" && msg.epoch >= 0 ? msg.epoch : 0;
            pairAccountPubRef.current = msg.accountPubHex;
            maybeReadyForPassword();
          } else if (msg.type === "seed-wrap" && msg.wrapped) {
            // Legacy handoff from older builds (root seed) — still accepted.
            pairSeedRef.current = await unwrapSeedWithPrivkey(msg.wrapped, devicePriv);
            maybeReadyForPassword();
          }
        } catch {
          setPairStatus("Received invalid pairing data — ignoring.");
        }
      };
      channel.onBytes = (bytes) => {
        pairSnapshotRef.current = bytes;
        maybeReadyForPassword();
      };
      const offerCode = await channel.createOffer({
        v: 1,
        nonceHex: invite.nonceHex,
        devicePubHex: device.pubHex,
        accountPubHex: invite.pubkeyHex,
      });
      const offerEvent = finalizeEvent(
        {
          kind: 30078,
          content: nip44.encrypt(
            JSON.stringify({
              nonceHex: invite.nonceHex,
              devicePubHex: device.pubHex,
              deviceId: device.deviceId,
              offerCode,
            }),
            nip44.getConversationKey(devicePriv, invite.enrollerPubHex ?? invite.pubkeyHex),
          ),
          tags: [
            ["d", "pairing-offer"],
            ["nonce", invite.nonceHex],
          ],
          created_at: Math.floor(Date.now() / 1000),
        },
        devicePriv,
      );
      await publishSyncEvent(offerEvent, DEFAULT_RELAYS);
      setPairStep("waiting");
      setPairStatus(
        "Offer sent. Approve on your existing device (Settings → Add device), then this device connects automatically. Relay delivery can take a few seconds.",
      );
      // Poll for the answer (encrypted to this device key).
      const poll = async () => {
        if (!pairPrivRef.current) return;
        const { events } = await fetchSyncEventsByTag("d", "pairing-answer", DEFAULT_RELAYS);
        for (const ev of events) {
          if (ev.tags.find(([k]) => k === "nonce")?.[1] !== invite.nonceHex) continue;
          try {
            const answer = nip44.decrypt(
              ev.content,
              nip44.getConversationKey(devicePriv, ev.pubkey),
            );
            await channel.acceptAnswer(answer);
            setPairStatus("Answer received — connecting…");
            return;
          } catch {
            // Not ours / corrupt — keep polling.
          }
        }
      };
      await poll();
      const timer = setInterval(() => void poll(), 5000);
      setTimeout(() => clearInterval(timer), 3 * 60 * 1000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Pairing failed to start");
    }
  }

  async function scanQr() {
    const Detector = (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector as
      | (new (opts?: unknown) => {
          detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
        })
      | undefined;
    if (!Detector)
      return toast.error(
        "QR scanning isn't supported in this browser — paste the invite code instead.",
      );
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();
      setScanning(true);
      const detector = new Detector({ formats: ["qr_code"] });
      const tick = async () => {
        if (!videoRef.current) return;
        try {
          const codes = await detector.detect(video);
          if (codes[0]?.rawValue) {
            stream.getTracks().forEach((t) => t.stop());
            setScanning(false);
            setInviteText(codes[0].rawValue);
            void startPairing(codes[0].rawValue);
            return;
          }
        } catch {
          /* keep scanning */
        }
        setTimeout(tick, 300);
      };
      void tick();
    } catch {
      toast.error("Camera unavailable — paste the invite code instead.");
    }
  }

  async function finishPairing() {
    const seed = pairSeedRef.current;
    const dataKey = pairDataKeyRef.current;
    if (!seed && !dataKey) return;
    if (pairPassword.length < 12) return toast.error("Password must be at least 12 characters");
    if (pairPassword !== pairConfirm) return toast.error("Passwords don't match");
    try {
      const user = dataKey
        ? await restoreFromDataKey({
            dataKey,
            accountPubHex: pairAccountPubRef.current,
            email,
            password: pairPassword,
            epoch: pairEpochRef.current,
          })
        : await restoreFromSeedBytes({ seed: seed!, email, password: pairPassword });
      if (pairSnapshotRef.current) {
        await replaceDoc(await decodeDoc(pairSnapshotRef.current));
      }
      pairChannelRef.current?.close();
      toast.success("Device paired — welcome to your account");
      await enterApp(user);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not finish pairing");
    }
  }

  function validEmail(v: string) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim().toLowerCase());
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!validEmail(cleanEmail)) return toast.error("Please enter a valid email address");

    if (mode === "signin" && !password) return toast.error("Please enter your password");

    if (mode === "signup" || mode === "restore") {
      if (!password || password.length < 12) {
        return toast.error("Password must be at least 12 characters long");
      }
      if (password !== confirmPassword) return toast.error("Passwords don't match");
      if (mode === "signup" && !agreeTerms) {
        return toast.error("Please agree to the Terms of Service and Privacy Policy");
      }
    }

    setBusy(true);
    try {
      if (mode === "signup") {
        if (await hasVault()) {
          return toast.error(
            "This device already has a local account. Sign in instead, or restore a different account below.",
          );
        }
        const created = await createIdentity({ email: cleanEmail, password });
        setPhrase(created.mnemonic);
        setMode("phrase");
        return;
      }
      if (mode === "restore") {
        if (!phrase.trim()) return toast.error("Paste your 24-word recovery phrase");
        const user = await restoreFromPhrase({ phrase, email: cleanEmail, password });
        toast.success("Account restored on this device");
        await enterApp(user);
        return;
      }
      // signin: unlock the local vault. Email+password alone can only unlock a
      // device that already holds the account — a new device needs the phrase.
      try {
        const user = await unlock({ email: cleanEmail, password });
        toast.success("Unlocked — welcome back");
        await enterApp(user);
      } catch (err) {
        if (err instanceof IdentityError && err.code === "NO_VAULT") {
          unloadDoc();
          lock();
          toast.error(
            "No account on this device yet. Create one, or choose “Restore account” and enter your recovery phrase.",
          );
          setMode("restore");
          return;
        }
        throw err;
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  const heading =
    mode === "signin"
      ? "Welcome back"
      : mode === "signup"
        ? "Create your local account"
        : mode === "phrase"
          ? "Save your recovery phrase"
          : mode === "pair"
            ? "Pair this device"
            : "Restore your account";
  const subheading =
    mode === "signin"
      ? "Unlock your account stored on this device."
      : mode === "signup"
        ? "Your data lives on your devices — no account server."
        : mode === "phrase"
          ? "This phrase is the only way back in on a new device."
          : mode === "pair"
            ? "Scan the QR from your existing device to enroll this device securely."
            : "Enter the 24-word phrase from when you created the account. Email alone can't locate it on a new device.";

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden flex-col justify-between gradient-primary p-12 text-primary-foreground lg:flex">
        <div className="flex items-center gap-2.5">
          <NextOnListLogo className="size-6 text-primary-foreground" />
          <span className="font-display text-xl font-extrabold">NextOnList</span>
        </div>
        <div>
          <h1 className="font-display text-4xl font-extrabold leading-tight">
            Plan the big thing.
            <br />
            Track every small step.
          </h1>
          <p className="mt-4 max-w-sm text-primary-foreground/80">
            Nested tasks with real timelines, a calm board, habits and a dashboard that tells you
            where the week actually went.
          </p>
        </div>
        <p className="text-sm text-primary-foreground/70">
          Buckets · Sub-tasks · Habits · Insights
        </p>
      </div>

      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <h2 className="font-display text-2xl font-extrabold">{heading}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{subheading}</p>

          {mode === "pair" ? (
            <div className="mt-6 grid gap-4">
              {pairStep === "invite" && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    className="cursor-pointer w-fit"
                    onClick={scanQr}
                  >
                    Scan QR code
                  </Button>
                  {scanning && (
                    <video ref={videoRef} className="w-full rounded-xl border" playsInline muted />
                  )}
                  <div className="grid gap-2">
                    <Label htmlFor="invite-code">…or paste the invite code</Label>
                    <textarea
                      id="invite-code"
                      value={inviteText}
                      onChange={(e) => setInviteText(e.target.value)}
                      className="min-h-20 rounded-md border border-input bg-background px-3 py-2 font-mono text-xs break-all"
                      placeholder="Invite code from your existing device"
                    />
                  </div>
                  <Button
                    type="button"
                    className="cursor-pointer"
                    disabled={!inviteText.trim()}
                    onClick={() => void startPairing(inviteText)}
                  >
                    Continue pairing
                  </Button>
                </>
              )}
              {pairStep === "waiting" && (
                <>
                  <p className="text-sm text-muted-foreground">{pairStatus || "Waiting…"}</p>
                  <div className="grid gap-2">
                    <Label htmlFor="answer-code">
                      If relay delivery stalls, paste the answer code from your other device
                    </Label>
                    <textarea
                      id="answer-code"
                      value={answerText}
                      onChange={(e) => setAnswerText(e.target.value)}
                      className="min-h-16 rounded-md border border-input bg-background px-3 py-2 font-mono text-xs break-all"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      className="cursor-pointer w-fit"
                      onClick={async () => {
                        try {
                          await pairChannelRef.current?.acceptAnswer(answerText.trim());
                          setPairStatus("Answer accepted — connecting…");
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : "Invalid answer code");
                        }
                      }}
                    >
                      Use answer code
                    </Button>
                  </div>
                </>
              )}
              {pairStep === "password" && (
                <>
                  <p className="text-sm text-muted-foreground">
                    Your other device approved this device and sent your account securely. Set a
                    password for this device and your email label.
                  </p>
                  <div className="grid gap-2">
                    <Label htmlFor="pair-email">Email</Label>
                    <Input
                      id="pair-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="pair-pass">Password for this device (12+ characters)</Label>
                    <Input
                      id="pair-pass"
                      type="password"
                      value={pairPassword}
                      onChange={(e) => setPairPassword(e.target.value)}
                      autoComplete="new-password"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="pair-confirm">Confirm password</Label>
                    <Input
                      id="pair-confirm"
                      type="password"
                      value={pairConfirm}
                      onChange={(e) => setPairConfirm(e.target.value)}
                      autoComplete="new-password"
                    />
                  </div>
                  <Button
                    type="button"
                    className="cursor-pointer"
                    onClick={() => void finishPairing()}
                  >
                    Finish pairing
                  </Button>
                </>
              )}
              <p className="text-xs text-muted-foreground">
                No QR? Restore with your recovery phrase instead — choose “Restore account” on the
                sign-in screen. The phrase is never sent during pairing; only an encrypted copy of
                your account key for this device is transferred after you approve on the existing
                device.
              </p>
            </div>
          ) : mode === "phrase" ? (
            <div className="mt-6 grid gap-4">
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
                Write these 24 words down somewhere safe and offline. Anyone with them can restore
                your account — we have no copy and can't recover it for you.
              </div>
              <p className="rounded-xl bg-muted p-4 font-mono text-sm leading-relaxed break-words select-all">
                {phrase}
              </p>
              <Button
                type="button"
                variant="outline"
                className="cursor-pointer"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(phrase);
                    toast.success("Recovery phrase copied");
                  } catch {
                    toast.error("Copy failed — select the words and copy them manually");
                  }
                }}
              >
                Copy phrase
              </Button>
              <label className="flex items-start gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={savedPhrase}
                  onChange={(e) => setSavedPhrase(e.target.checked)}
                />
                I've saved my recovery phrase somewhere safe
              </label>
              <Button
                type="button"
                disabled={!savedPhrase || busy}
                className="cursor-pointer"
                onClick={async () => {
                  setBusy(true);
                  try {
                    const user = currentUser();
                    if (user) await enterApp(user);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Continue to NextOnList
              </Button>
              <p className="text-xs text-muted-foreground">
                Forgot your password later? You can restore with this phrase on any device and set a
                new password. Without the phrase and without an unlocked device, the account can't
                be recovered.
              </p>
            </div>
          ) : (
            <form className="mt-6 grid gap-4" onSubmit={submit}>
              {mode === "signup" && (
                <div className="grid gap-2">
                  <Label htmlFor="name">Name</Label>
                  <Input
                    id="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex"
                  />
                </div>
              )}

              <div className="grid gap-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />
                <p className="text-xs text-muted-foreground">
                  A label for your account on this device. It isn't published anywhere.
                </p>
              </div>

              {mode === "restore" && (
                <div className="grid gap-2">
                  <Label htmlFor="phrase">Recovery phrase (24 words)</Label>
                  <textarea
                    id="phrase"
                    required
                    value={phrase}
                    onChange={(e) => setPhrase(e.target.value)}
                    placeholder="word1 word2 … word24"
                    className="min-h-24 rounded-md border border-input bg-background px-3 py-2 font-mono text-sm"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
              )}

              <div className="grid gap-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">
                    {mode === "restore" ? "New password for this device" : "Password"}
                  </Label>
                  {mode === "signin" && (
                    <button
                      type="button"
                      className="text-xs font-semibold text-primary cursor-pointer hover:underline"
                      onClick={() => setMode("restore")}
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <Input
                  id="password"
                  type="password"
                  required
                  minLength={mode === "signin" ? 1 : 12}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete={mode === "signin" ? "current-password" : "new-password"}
                />
                {mode !== "signin" && (
                  <p className="text-xs text-muted-foreground">Use at least 12 characters.</p>
                )}
              </div>

              {mode !== "signin" && (
                <div className="grid gap-2">
                  <Label htmlFor="confirm">Confirm password</Label>
                  <Input
                    id="confirm"
                    type="password"
                    required
                    minLength={12}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    autoComplete="new-password"
                  />
                </div>
              )}

              {mode === "signup" && (
                <label
                  className="flex items-start gap-2 text-sm text-muted-foreground"
                  htmlFor="agree-terms"
                >
                  <input
                    id="agree-terms"
                    type="checkbox"
                    className="mt-0.5"
                    checked={agreeTerms}
                    onChange={(e) => setAgreeTerms(e.target.checked)}
                  />
                  <span>
                    I agree to the{" "}
                    <a
                      className="text-primary underline"
                      href="/terms"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Terms of Service
                    </a>{" "}
                    and{" "}
                    <a
                      className="text-primary underline"
                      href="/privacy"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Privacy Policy
                    </a>
                    .
                  </span>
                </label>
              )}

              <Button
                type="submit"
                disabled={busy || (mode === "signup" && !agreeTerms)}
                className="cursor-pointer"
              >
                {busy && <Loader2 className="mr-2 size-4 animate-spin" />}
                {busy
                  ? mode === "signin"
                    ? "Unlocking…"
                    : mode === "signup"
                      ? "Creating…"
                      : "Restoring…"
                  : mode === "signin"
                    ? "Unlock"
                    : mode === "signup"
                      ? "Create account"
                      : "Restore account"}
              </Button>
            </form>
          )}

          {mode !== "phrase" && (
            <div className="mt-4 text-center text-sm text-muted-foreground">
              {mode === "signin" && (
                <p>
                  New here?{" "}
                  <button
                    type="button"
                    className="font-semibold text-primary cursor-pointer hover:underline"
                    onClick={() => setMode("signup")}
                  >
                    Create an account
                  </button>
                  {" · "}
                  <button
                    type="button"
                    className="font-semibold text-primary cursor-pointer hover:underline"
                    onClick={() => setMode("restore")}
                  >
                    Restore account
                  </button>
                  {" · "}
                  <button
                    type="button"
                    className="font-semibold text-primary cursor-pointer hover:underline"
                    onClick={() => setMode("pair")}
                  >
                    Pair this device
                  </button>
                </p>
              )}
              {mode === "pair" && (
                <p>
                  <button
                    type="button"
                    className="font-semibold text-primary cursor-pointer hover:underline"
                    onClick={() => {
                      pairChannelRef.current?.close();
                      setMode("signin");
                    }}
                  >
                    Back to sign in
                  </button>
                </p>
              )}
              {mode === "signup" && (
                <p>
                  Already have an account?{" "}
                  <button
                    type="button"
                    className="font-semibold text-primary cursor-pointer hover:underline"
                    onClick={() => setMode("signin")}
                  >
                    Sign in
                  </button>
                </p>
              )}
              {mode === "restore" && (
                <p>
                  Remembered your password?{" "}
                  <button
                    type="button"
                    className="font-semibold text-primary cursor-pointer hover:underline"
                    onClick={() => setMode("signin")}
                  >
                    Back to sign in
                  </button>
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
