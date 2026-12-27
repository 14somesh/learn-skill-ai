// Handles one practice call: mic, speech detection, the backend connection and buyer audio.

import { MOCK } from "./api";
import { MockSocket } from "./mock";

export type Turn = { role: "user" | "assistant"; content: string };
export type Trust = { value: number; delta: number; reason: string };
export type CallStatus = "idle" | "connecting" | "buyer-speaking" | "listening" | "you-speaking" | "thinking" | "ended";

type Options = {
  url: string;
  scenario: string;
  language: string;
  difficulty: string;
  history?: Turn[]; // set when retrying: the buyer carries on from here
  trust: number;
  onStatus: (s: CallStatus) => void;
  onTranscript: (turns: Turn[]) => void;
  onError: (msg: string) => void;
  onTrust: (trust: Trust) => void;
  onHangup: () => void;
  // Fired as you finish speaking: where your turn sits in history, and the trust going into it
  onRepTurn: (index: number, trust: number) => void;
};

const SPEECH_RMS = 0.02; // louder than this counts as speech; raise it if background noise triggers it
const SILENCE_MS = 900; // this much quiet ends your turn
const PRE_ROLL_CHUNKS = 3; // keep ~300 ms before speech starts so the first word isn't cut

export class CallClient {
  private ws?: WebSocket;
  private ctx?: AudioContext;
  private stream?: MediaStream;
  private node?: AudioWorkletNode;
  private queue: string[] = [];
  private player = new Audio();
  private playing = false;
  private speaking = false;
  private lastLoud = 0;
  private preRoll: ArrayBuffer[] = [];
  private status: CallStatus = "idle";
  private hungUp = false;
  private stopped = false;
  private trust: number;
  history: Turn[];

  constructor(private o: Options) {
    this.history = o.history ?? [];
    this.trust = o.trust;
    this.player.onended = () => this.playNext();
  }

  async start() {
    this.setStatus("connecting");
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
    });
    // The call may have been ended while the mic permission prompt was open
    if (this.stopped) return this.stream.getTracks().forEach((t) => t.stop());
    this.ctx = new AudioContext();
    await this.ctx.audioWorklet.addModule("/pcm-worklet.js");
    if (this.stopped) return;
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, "pcm-capture");
    this.node.port.onmessage = (e) => this.onChunk(e.data.pcm, e.data.rms);
    src.connect(this.node);

    this.ws = MOCK ? (new MockSocket() as unknown as WebSocket) : new WebSocket(this.o.url);
    this.ws.onopen = () =>
      this.ws!.send(JSON.stringify({
        type: "start",
        scenario: this.o.scenario,
        language: this.o.language,
        difficulty: this.o.difficulty,
        history: this.history,
        trust: this.trust,
      }));
    this.ws.onmessage = (e) => this.onMessage(JSON.parse(e.data));
    this.ws.onerror = () => this.o.onError("Could not reach the backend. Is it running?");
    // After a hang-up the goodbye is still playing, so let it finish
    this.ws.onclose = () => { if (!this.hungUp) this.stop(); };
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    try { this.ws?.send(JSON.stringify({ type: "end" })); } catch {}
    this.ws?.close();
    this.stopBuyer();
    this.releaseMic();
    this.ctx?.close();
    this.setStatus("ended");
  }

  private releaseMic() {
    if (this.node) this.node.port.onmessage = null;
    this.stream?.getTracks().forEach((t) => t.stop());
  }

  private setStatus(s: CallStatus) {
    this.status = s;
    this.o.onStatus(s);
  }

  private onMessage(m: { type: string; [k: string]: unknown }) {
    switch (m.type) {
      case "ready":
        // With history there is no opening line, so it's your turn straight away
        if (this.o.history?.length) this.setStatus("listening");
        break;
      case "buyer_audio":
        this.queue.push(`data:audio/wav;base64,${m.audio as string}`);
        if (!this.playing) this.playNext();
        break;
      case "state":
        this.history = m.history as Turn[];
        this.o.onTranscript(this.history);
        break;
      case "transcript":
        if (!(m.text as string)) this.setStatus("listening");
        break;
      case "trust":
        this.trust = m.value as number;
        this.o.onTrust({ value: m.value as number, delta: m.delta as number, reason: m.reason as string });
        break;
      case "hangup":
        // You can't talk over a goodbye. End when it finishes, or after a wait if none comes.
        this.hungUp = true;
        this.releaseMic();
        this.o.onHangup();
        setTimeout(() => { if (!this.playing) this.stop(); }, 4000);
        break;
      case "error":
        this.o.onError(m.message as string);
        this.setStatus("listening");
        break;
    }
  }

  private playNext() {
    const next = this.queue.shift();
    if (!next) {
      this.playing = false;
      if (this.hungUp) return this.stop();
      if (this.status === "buyer-speaking") this.setStatus("listening");
      return;
    }
    this.playing = true;
    this.setStatus("buyer-speaking");
    this.player.src = next;
    this.player.play().catch(() => this.playNext());
  }

  private stopBuyer() {
    this.queue = [];
    this.player.pause();
    this.playing = false;
  }

  private onChunk(pcm: ArrayBuffer, rms: number) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    if (this.status === "thinking" || this.status === "connecting") return;
    const now = performance.now();
    const loud = rms > SPEECH_RMS;

    if (!this.speaking) {
      this.preRoll.push(pcm);
      if (this.preRoll.length > PRE_ROLL_CHUNKS) this.preRoll.shift();
      if (!loud) return;
      // You started talking: interrupt the buyer, send the buffered start of your speech
      this.speaking = true;
      this.lastLoud = now;
      if (this.playing) this.stopBuyer();
      this.setStatus("you-speaking");
      this.preRoll.forEach((c) => this.ws!.send(c));
      this.preRoll = [];
      return;
    }

    this.ws.send(pcm);
    if (loud) this.lastLoud = now;
    if (now - this.lastLoud > SILENCE_MS) {
      this.speaking = false;
      this.ws.send(JSON.stringify({ type: "user_done" }));
      this.setStatus("thinking");
      this.o.onRepTurn(this.history.length, this.trust);
    }
  }
}
