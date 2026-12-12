import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { kvGet } from "@/lib/local-db";
import { getProvider, PROVIDERS } from "@/lib/cloud/engine";
import { parseImplicitFragment } from "@/lib/cloud/oauth";
import type { CloudProviderId } from "@/lib/cloud/types";

export const Route = createFileRoute("/cloud-callback")({
  head: () => ({
    meta: [
      { title: "Connecting cloud backup — NextOnList" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CloudCallbackPage,
});

const PENDING_KEY = "cloud-oauth-pending-v1";

interface PendingOAuth {
  providerId: CloudProviderId;
  state: string;
  verifier: string;
  createdAt: number;
}

type Phase = "working" | "done" | "error";

function CloudCallbackPage() {
  const [phase, setPhase] = useState<Phase>("working");
  const [message, setMessage] = useState("Connecting your cloud provider…");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const fail = (text: string) => {
        if (cancelled) return;
        setPhase("error");
        setMessage(text);
        window.opener?.postMessage(
          { type: "nextonlist-cloud-token", providerId: "", error: text },
          window.location.origin,
        );
      };
      try {
        const raw = localStorage.getItem(PENDING_KEY);
        if (!raw)
          return fail("No sign-in was started. Return to NextOnList Settings and try again.");
        const pending = JSON.parse(raw) as PendingOAuth;
        if (Date.now() - pending.createdAt > 10 * 60 * 1000) {
          return fail("This sign-in expired. Return to Settings and connect again.");
        }
        const provider = PROVIDERS[pending.providerId] ?? getProvider(pending.providerId);
        const postDone = (tokenSet: {
          accessToken: string;
          refreshToken?: string;
          expiresAt: number;
        }) => {
          window.opener?.postMessage(
            { type: "nextonlist-cloud-token", providerId: pending.providerId, tokenSet },
            window.location.origin,
          );
          if (cancelled) return;
          setPhase("done");
          setMessage("Connected. You can close this window.");
          window.setTimeout(() => window.close(), 900);
        };

        if (provider.implicitTokenFlow) {
          const params = new URLSearchParams(window.location.hash.slice(1));
          if (params.get("state") !== pending.state)
            return fail("State mismatch — sign-in rejected.");
          if (params.get("error")) return fail(`Provider error: ${params.get("error")}`);
          const tokenSet = parseImplicitFragment(window.location.hash);
          if (!tokenSet) return fail("No access token returned by the provider.");
          return postDone(tokenSet);
        }

        const query = new URLSearchParams(window.location.search);
        if (query.get("state") !== pending.state) return fail("State mismatch — sign-in rejected.");
        const code = query.get("code");
        if (!code) return fail(query.get("error") || "No authorization code returned.");
        const clientId =
          (await kvGet<{ clientId: string }>(`cloud-client-${pending.providerId}`))?.clientId ?? "";
        if (!clientId) return fail("Client ID not found. Reconnect from Settings.");
        const tokenSet = await provider.exchangeCode?.({
          clientId,
          redirectUri: `${window.location.origin}/cloud-callback`,
          code,
          codeVerifier: pending.verifier,
        });
        if (!tokenSet) return fail("Token exchange unsupported for this provider.");
        return postDone(tokenSet);
      } catch (err) {
        fail(err instanceof Error ? err.message : "Cloud sign-in failed.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="font-display text-xl font-bold">Connecting cloud backup</h1>
      <p className="text-sm text-muted-foreground" role="status">
        {message}
      </p>
      {phase === "working" && <p className="text-xs text-muted-foreground">Completing sign-in…</p>}
    </main>
  );
}
