// Handles one practice call: mic, speech detection, the backend connection and buyer audio.

import { accessCode, MOCK } from "./api";
import { MockSocket } from "./mock";

export type Turn = { role: "user" | "assistant"; content: string };
export type Trust = { value: number; delta: number; reason: string };
export type CallStatus = "idle" | "connecting" | "reconnecting" | "buyer-speaking" | "listening" | "you-speaking" | "thinking" | "ended";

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
  onPartial: (text: string) => void; // your words so far this turn
  onError: (msg: string) => void;
  onTrust: (trust: Trust) => void;
  onHangup: (why: "buyer" | "limit") => void; // the buyer hung up, or the call reached its longest length
  onLost: () => void; // reconnecting failed too; the call can be resumed from its history
  // Fired once your words are transcribed: where your turn sits in history, and the trust going into it
  onRepTurn: (index: number, trust: number) => void;
};

const SPEECH_RMS = 0.02; // louder than this counts as speech; raise it if background noise triggers it
// Once you are talking, softer sounds count too: down to this, or higher if you speak loudly (to skip room noise)
const STILL_SPEECH_RMS = 0.01;
// How much quiet ends your turn depends on whether your words so far sound finished
const SILENCE_MS = 1200;
const FINISHED_MS = 800;
const UNFINISHED_MS = 2200;
// Ends on a joining or filler word: you are probably still thinking
const TRAILS_OFF = /(?:^|\s)(?:और|या|लेकिन|मगर|पर|तो|कि|क्योंकि|मतलब|जैसे|अगर|यानी|आणि|किंवा|पण|म्हणजे|कारण|जर|की|and|or|but|so|because|that|like|if|the|a|to|um+|uh+)[\s,.…-]*$|[,…-]\s*$/iu;

// Hindi and Marathi sentences end on the verb. Live words carry no punctuation, so go by that.
const COMPLETE = /(?:^|\s)(?:है|हैं|हूँ|हूं|हो|था|थी|थे|ना|नहीं|धन्यवाद|नमस्ते|नमस्कार|हैलो|हॅलो|hello|आहे|आहेत|आहोत|नाही|होता|होती|होते|बताइए|बोलिए|कीजिए|दीजिए|\S+(?:ूँगा|ूंगा|ूँगी|ूंगी|ेंगे|ेंगी|ेगा|ेगी|तात))$|[.?!।]$/iu;

export function silenceFor(words: string) {
  const text = words.trim();
  if (TRAILS_OFF.test(text)) return UNFINISHED_MS;
  return COMPLETE.test(text) ? FINISHED_MS : SILENCE_MS;
}

// Speech has to last this many ~100 ms chunks, so a click or an echo doesn't start your turn
const START_CHUNKS = 2;
const INTERRUPT_CHUNKS = 3; // longer while the buyer is talking
const PRE_ROLL_CHUNKS = INTERRUPT_CHUNKS + 3; // keeps your first word, plus ~300 ms before it
const RECONNECT_MS = 4 * 60 * 1000; // the host cuts long connections, so move to a fresh one before that
const RETRY_MS = 10_000; // if that fails, wait this long before trying again
const CONNECT_MS = 10_000; // a new connection that isn't ready by now has failed
const RECOVER_MS = [0, 1000, 2000, 4000, 8000]; // waits before each try at replacing a dropped connection
const SILENT_MS = 8000; // the backend pings every 3 s, so this much silence means the connection is dead

// A turn the buyer has not finished answering. If the connection drops, it is sent again on the next one.
type Unanswered = { audio: ArrayBuffer[]; sent: boolean };

const ENVELOPE_MS = 50;

// How loud a WAV clip is over time, so the waveform can follow the buyer's voice
// without routing the call audio through anything that could break it.
function envelope(base64: string): number[] {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  if (bytes.length < 48) return [];
  const view = new DataView(bytes.buffer);
  const step = Math.round((view.getUint32(24, true) * view.getUint16(22, true) * ENVELOPE_MS) / 1000);
  const levels: number[] = [];
  for (let at = 44; step && at + step * 2 <= bytes.length; at += step * 2) {
    let sum = 0;
    for (let i = 0; i < step; i++) sum += (view.getInt16(at + i * 2, true) / 0x8000) ** 2;
    levels.push(Math.min(1, Math.sqrt(sum / step) * 5));
  }
  return levels;
}

export class CallClient {
  private ws?: WebSocket;
  private ctx?: AudioContext;
  private stream?: MediaStream;
  private node?: AudioWorkletNode;
  private queue: string[] = []; // base64 WAV clips
  private clip: number[] = []; // loudness of the clip being played
  private mic = 0; // your loudness now, 0 to 1
  private player = new Audio();
  private playing = false;
  private speaking = false;
  private peak = 0; // loudest chunk of this turn
  private partial = ""; // your words so far this turn
  private loudRun = 0; // loud chunks in a row before your turn starts
  private lastLoud = 0;
  private reconnectAt = 0;
  private watchdog?: ReturnType<typeof setTimeout>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private live = false; // this.ws is ready to use
  private tries = 0; // reconnects since the backend last answered
  private pushToTalk: boolean;
  private preRoll: ArrayBuffer[] = [];
  private status: CallStatus = "idle";
  private hungUp = false;
  // Oldest first. Each is answered a sentence at a time, ending with "state" or "error".
  private unanswered: Unanswered[] = [];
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
    if (!this.history.length) this.unanswered.push({ audio: [], sent: true }); // the opening line
    this.open(this.adopt, this.recover);
  }

  // Opens a socket that starts from the current history, and hands it over once the backend is ready.
  // `failed` runs if it never gets that far.
  private open(ready: (ws: WebSocket, turns: number) => void, failed: () => void) {
    const ws = MOCK ? (new MockSocket() as unknown as WebSocket) : new WebSocket(this.o.url);
    const history = [...this.history];
    let waiting = true;
    const settle = () => {
      waiting = false;
      clearTimeout(timer);
    };
    const fail = () => {
      if (!waiting) return;
      settle();
      ws.close();
      failed();
    };
    const timer = setTimeout(fail, CONNECT_MS);
    ws.onopen = () =>
      ws.send(JSON.stringify({
        type: "start",
        code: accessCode(),
        scenario: this.o.scenario,
        language: this.o.language,
        difficulty: this.o.difficulty,
        history,
        trust: this.trust,
      }));
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (ws === this.ws) {
        this.heard(m.type);
        this.onMessage(m);
      } else if (waiting && m.type === "ready") {
        settle();
        ready(ws, history.length);
      } else if (waiting && m.type === "error") {
        // The backend refused the call, such as a wrong access code. Trying again won't help.
        settle();
        ws.close();
        if (this.live || this.stopped) return; // only a spare connection; the call carries on
        this.o.onError(m.message as string);
        this.stop();
      }
    };
    ws.onclose = () => {
      if (ws === this.ws) this.recover();
      else fail();
    };
  }

  // Starts using a connection that is ready, sending whatever the last one left unanswered
  private adopt = (ws: WebSocket) => {
    if (this.stopped || this.hungUp) return ws.close();
    this.ws = ws;
    this.live = true;
    this.reconnectAt = performance.now() + RECONNECT_MS;
    for (const turn of this.unanswered) {
      turn.audio.forEach((chunk) => ws.send(chunk));
      if (turn.sent && turn.audio.length) ws.send(JSON.stringify({ type: "user_done" }));
    }
    this.rest();
  };

  // Swaps in a fresh connection between turns, unless a turn started while it was connecting
  private takeOver = (next: WebSocket, turns: number) => {
    const idle = this.live && this.status === "listening" && !this.unanswered.length && this.history.length === turns;
    if (this.stopped || !idle) return next.close();
    const old = this.ws!;
    this.adopt(next);
    old.send(JSON.stringify({ type: "end" }));
    old.close();
  };

  // The connection failed. Replace it without disturbing the call: you can keep talking, and a clip
  // that is already playing carries on. After a hang-up the closing is expected.
  private recover = () => {
    if (this.stopped || this.hungUp) return;
    const old = this.ws;
    this.ws = undefined;
    this.live = false;
    clearTimeout(this.watchdog);
    old?.close();
    const wait = RECOVER_MS[this.tries++];
    if (wait === undefined) {
      this.o.onLost();
      return this.stop();
    }
    if (this.pending) this.stopBuyer(); // a half-heard answer starts again from the top
    this.rest();
    this.retryTimer = setTimeout(() => this.open(this.adopt, this.recover), wait);
  };

  // Any message proves the connection works. Pings make silence meaningful, so wait for the first.
  private heard(type: string) {
    if (type !== "ping" && !this.watchdog) return;
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(this.recover, SILENT_MS);
  }

  // The status when nobody is speaking
  private rest() {
    if (this.speaking || this.playing) return;
    if (!this.live) this.setStatus(this.tries > 1 || this.history.length ? "reconnecting" : "connecting");
    else if (!this.pending) this.setStatus("listening");
    else this.setStatus(this.history.length ? "thinking" : "connecting");
  }

  // Answers still on their way
  private get pending() {
    return this.unanswered.filter((turn) => turn.sent).length;
  }

  setPushToTalk(on: boolean) {
    if (this.speaking) this.endTurn();
    this.pushToTalk = on;
  }

  // Loudness of whoever is talking, 0 to 1. The waveform reads this on every frame.
  level() {
    if (this.playing) return this.clip[Math.floor((this.player.currentTime * 1000) / ENVELOPE_MS)] ?? 0;
    return this.status === "listening" || this.status === "you-speaking" ? this.mic : 0;
  }

  // The mic button, hands-free: cut in or start talking, then tap again to send without waiting for the pause
  tap() {
    if (this.pushToTalk || this.hungUp) return;
    if (this.speaking) this.endTurn();
    else if (this.live && (this.status === "listening" || this.status === "buyer-speaking")) this.beginTurn();
  }

  // The talk button was pressed
  startTalking() {
    if (!this.pushToTalk || this.speaking || this.hungUp || !this.live) return;
    if (this.status === "listening" || this.status === "buyer-speaking") this.beginTurn();
  }

  // The talk button was released
  stopTalking() {
    if (this.pushToTalk && this.speaking) this.endTurn();
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.watchdog);
    clearTimeout(this.retryTimer);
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
      case "buyer_audio":
        if (this.skip) break;
        this.queue.push(m.audio as string);
        if (!this.playing) this.playNext();
        break;
      case "state":
        this.history = m.history as Turn[];
        this.o.onTranscript(this.history);
        if (!this.speaking) this.o.onPartial("");
        this.replyDone();
        this.tries = 0;
        this.rest();
        break;
      case "transcript":
        if (!m.final) {
          this.partial = m.text as string;
          this.o.onPartial(this.partial);
          break;
        }
        if (!this.speaking) this.o.onPartial(m.text as string);
        if (m.text) this.o.onRepTurn(this.history.length, this.trust);
        else {
          this.replyDone(); // nothing was heard, so no reply is coming
          this.rest();
        }
        break;
      case "trust":
        this.trust = m.value as number;
        this.o.onTrust({ value: m.value as number, delta: m.delta as number, reason: m.reason as string });
        break;
      case "limit":
      case "hangup":
        // You can't talk over a goodbye. End when it finishes, or after a wait if none comes.
        this.hungUp = true;
        this.releaseMic();
        this.o.onHangup(m.type === "limit" ? "limit" : "buyer");
        setTimeout(() => { if (!this.playing) this.stop(); }, 4000);
        break;
      case "error":
        this.o.onError(m.message as string);
        if (!this.speaking) this.o.onPartial("");
        // Without history the opening line failed; the next connection sends it again
        if (this.history.length) this.replyDone();
        this.rest();
        break;
    }
  }

  private replyDone() {
    if (this.unanswered[0]?.sent) this.unanswered.shift();
    if (this.skip) this.skip--;
  }

  private playNext() {
    const next = this.queue.shift();
    if (!next) {
      this.playing = false;
      if (this.hungUp) return this.stop();
      // A gap between sentences is still the buyer's turn
      if (this.status === "buyer-speaking" && (!this.pending || !this.live)) this.rest();
      return;
    }
    this.playing = true;
    this.setStatus("buyer-speaking");
    try {
      this.clip = envelope(next);
    } catch {
      this.clip = []; // the waveform rests; the player decides whether the clip is usable
    }
    this.player.src = `data:audio/wav;base64,${next}`;
    this.player.play().catch(() => this.playNext());
  }

  private stopBuyer() {
    this.queue = [];
    this.player.pause();
    this.playing = false;
  }

  private onChunk(pcm: ArrayBuffer, rms: number) {
    // A turn that has started is recorded through a reconnect; a new one waits for the connection
    if (!this.speaking && (!this.live || (this.status !== "listening" && this.status !== "buyer-speaking"))) return;
    const now = performance.now();
    const loud = !this.pushToTalk && rms > SPEECH_RMS;
    this.mic = Math.min(1, rms * 6);

    // Between turns: time to move to a fresh connection
    if (now > this.reconnectAt && this.status === "listening" && !this.speaking && !loud) {
      this.reconnectAt = now + RETRY_MS;
      this.open(this.takeOver, () => {}); // if it fails, the current connection carries on
    }

    if (!this.speaking) {
      this.preRoll.push(pcm);
      if (this.preRoll.length > PRE_ROLL_CHUNKS) this.preRoll.shift();
      this.loudRun = loud ? this.loudRun + 1 : 0;
      if (this.loudRun >= (this.status === "buyer-speaking" ? INTERRUPT_CHUNKS : START_CHUNKS)) this.beginTurn();
      return;
    }

    this.sendAudio(pcm);
    this.peak = Math.max(this.peak, rms);
    if (rms > Math.min(SPEECH_RMS, Math.max(STILL_SPEECH_RMS, this.peak * 0.15))) this.lastLoud = now;
    if (!this.pushToTalk && now - this.lastLoud > silenceFor(this.partial)) this.endTurn();
  }

  // You started talking: interrupt the buyer, send the buffered start of your speech
  private beginTurn() {
    this.speaking = true;
    this.peak = 0;
    this.partial = "";
    this.o.onPartial("");
    this.loudRun = 0;
    this.lastLoud = performance.now();
    this.skip = this.pending;
    if (this.playing) this.stopBuyer();
    this.setStatus("you-speaking");
    this.unanswered.push({ audio: [], sent: false });
    this.preRoll.forEach((chunk) => this.sendAudio(chunk));
    this.preRoll = [];
  }

  private sendAudio(chunk: ArrayBuffer) {
    this.unanswered.at(-1)!.audio.push(chunk);
    if (this.live) this.ws!.send(chunk);
  }

  private endTurn() {
    this.speaking = false;
    this.unanswered.at(-1)!.sent = true;
    if (this.live) this.ws!.send(JSON.stringify({ type: "user_done" }));
    this.rest();
  }
}
