// WebRTC DataChannel pairing transport (spec §7).
//
// Signaling is explicit and transport-agnostic: offers/answers are JSON
// payloads ({sdp, nonce, devicePubHex, accountPubHex}) carried as
// base64url codes (QR/paste) or as NIP-44-encrypted relay events. A QR code
// alone cannot complete a bidirectional WebRTC handshake — the answer must
// travel back somehow; both channels are supported and documented.
//
// DataChannel payloads are framed JSON messages chunked at 16 KiB; the
// receiver reassembles by message id. Payloads exchanged after connection
// (seed wrap, doc snapshot) are additionally data-key/ECDH encrypted — the
// DataChannel's DTLS encryption is not relied upon alone.

export interface PairingSignal {
  v: 1;
  kind: "offer" | "answer";
  nonceHex: string;
  /** Sender's device public key (hex). */
  devicePubHex: string;
  /** For offers: account pubkey being enrolled to. For answers: echo of invite pubkey. */
  accountPubHex: string;
  sdp: string;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

function fromB64url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

export function encodeSignal(signal: PairingSignal): string {
  return b64url(new TextEncoder().encode(JSON.stringify(signal)));
}

export function decodeSignal(code: string): PairingSignal {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(fromB64url(code.trim())));
  } catch {
    throw new Error("That pairing code isn't valid.");
  }
  const s = parsed as PairingSignal;
  if (
    s?.v !== 1 ||
    (s.kind !== "offer" && s.kind !== "answer") ||
    typeof s.sdp !== "string" ||
    typeof s.nonceHex !== "string" ||
    typeof s.devicePubHex !== "string"
  ) {
    throw new Error("That pairing code isn't valid.");
  }
  return s;
}

/* Chunk framing (pure, testable). */

export interface ChunkFrame {
  t: "chunk";
  id: string;
  i: number;
  n: number;
  d: string; // base64 payload slice
}
export type WireMessage =
  ChunkFrame | { t: "json"; id: string; body: string } | { t: "done"; id: string };

export function chunkBytes(id: string, bytes: Uint8Array, chunkSize = 16 * 1024): ChunkFrame[] {
  const b64 = btoa(String.fromCharCode(...bytes));
  const frames: ChunkFrame[] = [];
  const parts = Math.max(1, Math.ceil(b64.length / chunkSize));
  for (let i = 0; i < parts; i++) {
    frames.push({ t: "chunk", id, i, n: parts, d: b64.slice(i * chunkSize, (i + 1) * chunkSize) });
  }
  return frames;
}

export class Reassembler {
  private parts = new Map<string, { n: number; slices: Map<number, string> }>();

  /** Returns reassembled bytes when a message completes, else null. */
  push(frame: ChunkFrame): Uint8Array | null {
    let entry = this.parts.get(frame.id);
    if (!entry) {
      entry = { n: frame.n, slices: new Map() };
      this.parts.set(frame.id, entry);
    }
    entry.slices.set(frame.i, frame.d);
    if (entry.slices.size < entry.n) return null;
    const joined = Array.from({ length: entry.n }, (_, i) => entry.slices.get(i) ?? "").join("");
    this.parts.delete(frame.id);
    return Uint8Array.from(atob(joined), (c) => c.charCodeAt(0));
  }
}

/* RTCPeerConnection session wrapper. */

export class PairingChannel {
  pc: RTCPeerConnection;
  private channel: RTCDataChannel | null = null;
  private reassembler = new Reassembler();
  onBytes: ((bytes: Uint8Array) => void) | null = null;
  onJson: ((body: string) => void) | null = null;
  onOpen: (() => void) | null = null;
  onClose: ((reason: string) => void) | null = null;

  constructor(iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS) {
    this.pc = new RTCPeerConnection({ iceServers });
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState;
      if (s === "failed" || s === "closed" || s === "disconnected") this.onClose?.(`WebRTC ${s}`);
    };
  }

  /** Offerer side: creates the data channel and an SDP offer. */
  async createOffer(signalBase: Omit<PairingSignal, "kind" | "sdp">): Promise<string> {
    this.channel = this.pc.createDataChannel("nextonlist-pairing", { ordered: true });
    this.wireChannel();
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    await this.waitIceComplete();
    return encodeSignal({
      ...signalBase,
      kind: "offer",
      sdp: JSON.stringify(this.pc.localDescription),
    });
  }

  /** Answerer side: accepts an offer code and returns an answer code. */
  async acceptOffer(code: string): Promise<string> {
    const signal = decodeSignal(code);
    if (signal.kind !== "offer") throw new Error("Expected an offer code from the new device.");
    this.pc.ondatachannel = (ev) => {
      this.channel = ev.channel;
      this.wireChannel();
    };
    await this.pc.setRemoteDescription(JSON.parse(signal.sdp) as RTCSessionDescriptionInit);
    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    await this.waitIceComplete();
    return encodeSignal({
      v: 1,
      kind: "answer",
      nonceHex: signal.nonceHex,
      devicePubHex: signal.devicePubHex,
      accountPubHex: signal.accountPubHex,
      sdp: JSON.stringify(this.pc.localDescription),
    });
  }

  /** Offerer side: completes handshake from the answer code. */
  async acceptAnswer(code: string): Promise<void> {
    const signal = decodeSignal(code);
    if (signal.kind !== "answer")
      throw new Error("Expected an answer code from the existing device.");
    await this.pc.setRemoteDescription(JSON.parse(signal.sdp) as RTCSessionDescriptionInit);
  }

  private waitIceComplete(): Promise<void> {
    if (this.pc.iceGatheringState === "complete") return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        this.pc.removeEventListener("icegatheringstatechange", check);
        resolve();
      };
      const check = () => {
        if (this.pc.iceGatheringState === "complete") done();
      };
      this.pc.addEventListener("icegatheringstatechange", check);
      setTimeout(done, 4000); // never hang pairing on ICE gathering
    });
  }

  private wireChannel(): void {
    if (!this.channel) return;
    this.channel.onopen = () => this.onOpen?.();
    this.channel.onclose = () => this.onClose?.("DataChannel closed");
    this.channel.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as WireMessage;
        if (msg.t === "chunk") {
          const bytes = this.reassembler.push(msg);
          if (bytes) this.onBytes?.(bytes);
        } else if (msg.t === "json") {
          this.onJson?.(msg.body);
        }
      } catch {
        // Malformed frame: ignore (pairing fails closed via timeout/approval gates).
      }
    };
  }

  sendJson(body: string): void {
    this.channel?.send(
      JSON.stringify({ t: "json", id: crypto.randomUUID(), body } satisfies WireMessage),
    );
  }

  sendBytes(bytes: Uint8Array): void {
    const id = crypto.randomUUID();
    for (const frame of chunkBytes(id, bytes)) this.channel?.send(JSON.stringify(frame));
    this.channel?.send(JSON.stringify({ t: "done", id } satisfies WireMessage));
  }

  close(): void {
    try {
      this.channel?.close();
      this.pc.close();
    } catch {
      /* already closed */
    }
  }
}
