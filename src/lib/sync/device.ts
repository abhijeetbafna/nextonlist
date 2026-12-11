// Device credentials (spec §5/Phase C): the root identity issues a certificate
// to each device key. Sync events are signed by device keys and accepted only
// with a valid, unrevoked certificate. Legacy root-signed events (pre-device
// accounts) remain accepted for backward compatibility.
//
// Revocation limits (honest): a revocation event stops other devices from
// accepting that device's *future* sync events once they have seen the
// revocation. It cannot erase data the device already copied, and an offline
// device learns of revocation only when it next connects. See docs/SECURITY.md.

import { finalizeEvent, verifyEvent, type NostrEvent } from "nostr-tools";

export interface DeviceCertInfo {
  devicePubHex: string;
  deviceId: string;
  name: string;
  issuedAt: string;
  eventId: string;
}

export interface DeviceRegistry {
  certs: Map<string, DeviceCertInfo>;
  revoked: Set<string>;
  /** Earliest root-signed revocation time (epoch seconds) per device pubkey. */
  revokedAt: Map<string, number>;
  /** Chain enrollments by target device pubkey. */
  enrollments: Map<string, EnrollmentInfo>;
  /** Pubkeys trusted via a valid chain to the root (root cert or chained enrollment). */
  trusted: Set<string>;
}

export interface EnrollmentInfo {
  devicePubHex: string;
  issuerPubHex: string;
  deviceId: string;
  name: string;
  createdAt: number;
}

function certEvent(input: {
  rootPriv: Uint8Array;
  devicePubHex: string;
  deviceId: string;
  name: string;
  kind: "device-auth" | "device-revoke";
  createdAtSec?: number;
}): NostrEvent {
  const now = new Date().toISOString();
  const content =
    input.kind === "device-auth"
      ? JSON.stringify({
          v: 1,
          type: "device-auth",
          devicePubHex: input.devicePubHex,
          deviceId: input.deviceId,
          name: input.name,
          issuedAt: now,
        })
      : JSON.stringify({
          v: 1,
          type: "device-revoke",
          devicePubHex: input.devicePubHex,
          revokedAt: now,
          deviceId: input.deviceId,
        });
  return finalizeEvent(
    {
      kind: 30078,
      content,
      tags: [
        ["d", `${input.kind}:${input.devicePubHex}`],
        ["client", "nextonlist-device-v1"],
      ],
      created_at: input.createdAtSec ?? Math.floor(Date.now() / 1000),
    },
    input.rootPriv,
  );
}

export function buildDeviceCert(input: {
  rootPriv: Uint8Array;
  devicePubHex: string;
  deviceId: string;
  name?: string;
  createdAtSec?: number;
}): NostrEvent {
  return certEvent({ ...input, name: input.name ?? "Device", kind: "device-auth" });
}

export function buildDeviceRevocation(input: {
  rootPriv: Uint8Array;
  devicePubHex: string;
  deviceId?: string;
  createdAtSec?: number;
}): NostrEvent {
  return certEvent({ ...input, deviceId: input.deviceId ?? "", name: "", kind: "device-revoke" });
}

function parseCertContent(event: NostrEvent): Record<string, unknown> | null {
  try {
    return JSON.parse(event.content) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function verifyDeviceCert(
  event: NostrEvent,
  accountPubkeyHex: string,
): DeviceCertInfo | null {
  if (!verifyEvent(event)) return null;
  if (event.pubkey !== accountPubkeyHex || event.kind !== 30078) return null;
  const d = event.tags.find(([k]) => k === "d")?.[1] ?? "";
  const content = parseCertContent(event);
  if (!d.startsWith("device-auth:") || content?.type !== "device-auth") return null;
  const devicePubHex = d.slice("device-auth:".length);
  if (
    content.devicePubHex !== devicePubHex ||
    typeof devicePubHex !== "string" ||
    devicePubHex.length !== 64
  ) {
    return null;
  }
  return {
    devicePubHex,
    deviceId: typeof content.deviceId === "string" ? content.deviceId : "",
    name: typeof content.name === "string" ? content.name : "Device",
    issuedAt: typeof content.issuedAt === "string" ? content.issuedAt : "",
    eventId: event.id,
  };
}

export function verifyDeviceRevocation(event: NostrEvent, accountPubkeyHex: string): string | null {
  if (!verifyEvent(event)) return null;
  if (event.pubkey !== accountPubkeyHex || event.kind !== 30078) return null;
  const d = event.tags.find(([k]) => k === "d")?.[1] ?? "";
  if (!d.startsWith("device-revoke:")) return null;
  const devicePubHex = d.slice("device-revoke:".length);
  return /^[0-9a-f]{64}$/.test(devicePubHex) ? devicePubHex : null;
}

/**
 * Enrollment certificate: an existing (trusted) device enrolls a new device by
 * signing with its own device key. Paired devices hold no root seed, so this
 * chain — not root signatures — is how they authorize further devices.
 * Trust can never exceed the issuer's: enrollments issued after the issuer's
 * revocation time are rejected during registry construction.
 */
export function buildEnrollmentCert(input: {
  issuerPriv: Uint8Array;
  newDevicePubHex: string;
  newDeviceId: string;
  name?: string;
  createdAtSec?: number;
}): NostrEvent {
  return finalizeEvent(
    {
      kind: 30078,
      content: JSON.stringify({
        v: 1,
        type: "device-enroll",
        devicePubHex: input.newDevicePubHex,
        deviceId: input.newDeviceId,
        name: input.name ?? "Paired device",
        issuedAt: new Date().toISOString(),
      }),
      tags: [
        ["d", `device-enroll:${input.newDevicePubHex}`],
        ["client", "nextonlist-device-v1"],
      ],
      created_at: input.createdAtSec ?? Math.floor(Date.now() / 1000),
    },
    input.issuerPriv,
  );
}

export function verifyEnrollmentCert(event: NostrEvent): EnrollmentInfo | null {
  if (!verifyEvent(event) || event.kind !== 30078) return null;
  const d = event.tags.find(([k]) => k === "d")?.[1] ?? "";
  if (!d.startsWith("device-enroll:")) return null;
  const devicePubHex = d.slice("device-enroll:".length);
  const content = parseCertContent(event);
  if (content?.type !== "device-enroll" || content.devicePubHex !== devicePubHex) return null;
  if (!/^[0-9a-f]{64}$/.test(devicePubHex)) return null;
  return {
    devicePubHex,
    issuerPubHex: event.pubkey,
    deviceId: typeof content.deviceId === "string" ? content.deviceId : "",
    name: typeof content.name === "string" ? content.name : "Paired device",
    createdAt: event.created_at,
  };
}

/** Build the trusted-device registry from cert/revoke/enrollment events. */
export function parseDeviceRegistry(
  events: NostrEvent[],
  accountPubkeyHex: string,
): DeviceRegistry {
  const certs = new Map<string, DeviceCertInfo>();
  const revokedAt = new Map<string, number>();
  const enrollments = new Map<string, EnrollmentInfo>();
  const sorted = [...events].sort((a, b) => a.created_at - b.created_at);
  for (const ev of sorted) {
    const cert = verifyDeviceCert(ev, accountPubkeyHex);
    if (cert) certs.set(cert.devicePubHex, cert);
    const rev = verifyDeviceRevocation(ev, accountPubkeyHex);
    if (rev) {
      const prev = revokedAt.get(rev);
      if (prev === undefined || ev.created_at < prev) revokedAt.set(rev, ev.created_at);
    }
    const enroll = verifyEnrollmentCert(ev);
    if (enroll && !enrollments.has(enroll.devicePubHex))
      enrollments.set(enroll.devicePubHex, enroll);
  }

  // Trust fixpoint: root is trusted; root-signed certs trust their device;
  // a chained enrollment trusts its target only if the issuer is already
  // trusted AND issued it before any revocation of the issuer took effect.
  const trusted = new Set<string>([accountPubkeyHex, ...certs.keys()]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const enroll of enrollments.values()) {
      if (trusted.has(enroll.devicePubHex)) continue;
      if (!trusted.has(enroll.issuerPubHex)) continue;
      const issuerRevokedAt = revokedAt.get(enroll.issuerPubHex);
      if (issuerRevokedAt !== undefined && enroll.createdAt >= issuerRevokedAt) continue;
      trusted.add(enroll.devicePubHex);
      changed = true;
    }
  }
  return { certs, revoked: new Set(revokedAt.keys()), revokedAt, enrollments, trusted };
}

/**
 * Is this sync event signed by the root (legacy), or by a device that is
 * chain-trusted and was not revoked at the event's creation time?
 */
export function isAuthorizedSigner(
  event: NostrEvent,
  accountPubkeyHex: string,
  registry: DeviceRegistry,
): boolean {
  if (!verifyEvent(event)) return false;
  if (event.pubkey === accountPubkeyHex) return true;
  if (!registry.trusted.has(event.pubkey)) return false;
  const revokedAt = registry.revokedAt.get(event.pubkey);
  if (revokedAt !== undefined && event.created_at >= revokedAt) return false;
  return true;
}
