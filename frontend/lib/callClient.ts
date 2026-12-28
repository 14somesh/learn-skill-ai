// Handles one practice call: mic, speech detection, the backend connection and buyer audio.

import { accessCode, MOCK } from "./api";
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
  pushToTalk: boolean;
  onStatus: (s: CallStatus) => void;
  onTranscript: (turns: Turn[]) => void;
  onError: (msg: string) => void;
  onTrust: (trust: Trust) => void;
  onHangup: () => void;
  onLost: () => void; // the connection failed; the call can be resumed from its history
  // Fired once your words are transcribed: where your turn sits in history, and the trust going into it
  onRepTurn: (index: number, trust: number) => void;
};

const SPEECH_RMS = 0.02; // louder than this counts as speech; raise it if background noise triggers it
const STILL_SPEECH_RMS = 0.01; // once you are talking, softer sounds count too
const SILENCE_MS = 1200; // this much quiet ends your turn
// Speech has to last this many ~100 ms chunks, so a click or an echo doesn't start your turn
const START_CHUNKS = 2;
const INTERRUPT_CHUNKS = 3; // longer while the buyer is talking
const PRE_ROLL_CHUNKS = INTERRUPT_CHUNKS + 3; // keeps your first word, plus ~300 ms before it
const RECONNECT_MS = 4 * 60 * 1000; // the host cuts long connections, so move to a fresh one before that
const RETRY_MS = 10_000; // if that fails, wait this long before trying again
const MIN_HOLD_MS = 300; // a shorter hold is a mis-tap; the backend ignores clips that short
const REPLY_TIMEOUT_MS = 30_000; // no answer for this long means the connection is dead

export class CallClient {
  private ws?: WebSocket;
  private ctx?: AudioContext;
  private stream?: MediaStream;
  private node?: AudioWorkletNode;
  private queue: string[] = [];
  private player = new Audio();
  private playing = false;
  private speaking = false;
  private loudRun = 0; // loud chunks in a row before your turn starts
  private lastLoud = 0;
  private talkingSince = 0;
  private reconnectAt = 0;
  private watchdog?: ReturnType<typeof setTimeout>;
  private pushToTalk: boolean;
  private preRoll: ArrayBuffer[] = [];
  private status: CallStatus = "idle";
  private hungUp = false;
  // The reply arrives a sentence at a time and ends with "state" or "error"
  private pending = 0; // replies still on their way
  private skip = 0; // of those, the ones you talked over: don't play them
  private stopped = false;
  private trust: number;
  history: Turn[];

  constructor(private o: Options) {
    this.history = o.history ?? [];
    this.trust = o.trust;
    this.pushToTalk = o.pushToTalk;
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

    this.stream.getAudioTracks()[0].onended = () => {
      this.o.onError("The microphone stopped working. Check it, then call again.");
      this.stop();
    };
    window.addEventListener("offline", this.drop);
    this.ws = this.connect();
    if (!this.history.length) this.pending = 1; // the opening line
    this.expectReply();
    this.reconnectAt = performance.now() + RECONNECT_MS;
  }

  // Opens a socket that starts from the current history. It is either this.ws or its replacement.
  private connect(): WebSocket {
    const ws = MOCK ? (new MockSocket() as unknown as WebSocket) : new WebSocket(this.o.url);
    const sent = this.history.length;
    ws.onopen = () =>
      ws.send(JSON.stringify({
        type: "start",
        code: accessCode(),
        scenario: this.o.scenario,
        language: this.o.language,
        difficulty: this.o.difficulty,
        history: this.history.slice(0, sent),
        trust: this.trust,
      }));
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (ws === this.ws) this.onMessage(m);
      else if (m.type === "ready") this.takeOver(ws, sent);
    };
    // A replacement that fails is ignored: the current call carries on and we try again
    ws.onclose = () => { if (ws === this.ws) this.drop(); };
    return ws;
  }

  // Swaps in the replacement socket, unless a turn started while it was connecting
  private takeOver(next: WebSocket, sent: number) {
    const idle = !this.stopped && this.status === "listening" && !this.speaking && this.history.length === sent;
    if (!idle) return next.close();
    const old = this.ws!;
    this.ws = next;
    this.reconnectAt = performance.now() + RECONNECT_MS;
    old.send(JSON.stringify({ type: "end" }));
    old.close();
  }

  setPushToTalk(on: boolean) {
    if (this.speaking) this.endTurn();
    this.pushToTalk = on;
  }

  // The talk button was pressed
  startTalking() {
    if (!this.pushToTalk || this.speaking || this.hungUp || this.ws?.readyState !== WebSocket.OPEN) return;
    if (this.status === "thinking" || this.status === "connecting") return;
    this.beginTurn();
  }

  // The talk button was released
  stopTalking() {
    if (!this.pushToTalk || !this.speaking) return;
    if (performance.now() - this.talkingSince < MIN_HOLD_MS) {
      this.speaking = false;
      this.setStatus("listening");
      return;
    }
    this.endTurn();
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.watchdog);
    window.removeEventListener("offline", this.drop);
    try { this.ws?.send(JSON.stringify({ type: "end" })); } catch {}
    this.ws?.close();
    this.stopBuyer();
    this.releaseMic();
    this.ctx?.close();
    this.setStatus("ended");
  }

  // The connection failed. After a hang-up that is expected, and the goodbye finishes playing.
  private drop = () => {
    if (this.stopped || this.hungUp) return;
    this.o.onLost();
    this.stop();
  };

  private expectReply() {
    this.watchdog = setTimeout(this.drop, REPLY_TIMEOUT_MS);
  }

  private releaseMic() {
    if (this.node) this.node.port.onmessage = null;
    this.stream?.getTracks().forEach((t) => t.stop());
  }

  private setStatus(s: CallStatus) {
    clearTimeout(this.watchdog); // any change of status shows the call is moving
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
        if (this.skip) break;
        this.queue.push(`data:audio/wav;base64,${m.audio as string}`);
        if (!this.playing) this.playNext();
        break;
      case "state":
        this.history = m.history as Turn[];
        this.o.onTranscript(this.history);
        this.replyDone();
        if (!this.playing && this.status === "buyer-speaking") this.setStatus("listening");
        break;
      case "transcript":
        if (!m.final) break;
        if (m.text) this.o.onRepTurn(this.history.length, this.trust);
        else {
          this.replyDone(); // nothing was heard, so no reply is coming
          this.setStatus("listening");
        }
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
        this.replyDone();
        if (!this.speaking) this.setStatus("listening");
        break;
    }
  }

  private replyDone() {
    if (this.pending) this.pending--;
    if (this.skip) this.skip--;
  }

  private playNext() {
    const next = this.queue.shift();
    if (!next) {
      this.playing = false;
      if (this.hungUp) return this.stop();
      // A gap between sentences is still the buyer's turn
      if (this.status === "buyer-speaking" && !this.pending) this.setStatus("listening");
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
    const loud = !this.pushToTalk && rms > SPEECH_RMS;

    // Between turns: time to move to a fresh connection
    if (now > this.reconnectAt && this.status === "listening" && !this.speaking && !loud) {
      this.reconnectAt = now + RETRY_MS;
      this.connect();
    }

    if (!this.speaking) {
      this.preRoll.push(pcm);
      if (this.preRoll.length > PRE_ROLL_CHUNKS) this.preRoll.shift();
      this.loudRun = loud ? this.loudRun + 1 : 0;
      if (this.loudRun >= (this.status === "buyer-speaking" ? INTERRUPT_CHUNKS : START_CHUNKS)) this.beginTurn();
      return;
    }

    this.ws.send(pcm);
    if (rms > STILL_SPEECH_RMS) this.lastLoud = now;
    if (!this.pushToTalk && now - this.lastLoud > SILENCE_MS) this.endTurn();
  }

  // You started talking: interrupt the buyer, send the buffered start of your speech
  private beginTurn() {
    this.speaking = true;
    this.loudRun = 0;
    this.lastLoud = this.talkingSince = performance.now();
    this.skip = this.pending;
    if (this.playing) this.stopBuyer();
    this.setStatus("you-speaking");
    this.preRoll.forEach((c) => this.ws!.send(c));
    this.preRoll = [];
  }

  private endTurn() {
    this.speaking = false;
    this.pending++;
    this.ws!.send(JSON.stringify({ type: "user_done" }));
    this.setStatus("thinking");
    this.expectReply();
  }
}
