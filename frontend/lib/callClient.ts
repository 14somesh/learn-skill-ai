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
const SILENCE_MS = 1400;
const FINISHED_MS = 900;
const UNFINISHED_MS = 2500;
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
const RECONNECT_MS = 25_000; // the host cuts connections at random from about 35 s on, so move to a fresh one before that
const SETTLED_MS = 2500; // after a reply, the trust score may still be on its way
const NO_WORDS_MS = 5000; // sound without a single word for this long is noise
const FLOOR_CHUNKS = 30; // the quietest of the last ~3 s is the room's own noise
const RING_MS = 1300; // a phone rings before it is picked up
const RETRY_MS = 10_000; // if that fails, wait this long before trying again
const CONNECT_MS = 10_000; // a new connection that isn't ready by now has failed
const RECOVER_MS = [0, 1000, 2000, 4000, 8000]; // waits before each try at replacing a dropped connection
const SILENT_MS = 8000; // the backend pings every 3 s, so this much silence means the connection is dead

// A turn the buyer has not finished answering. If the connection drops, it is sent again on the next one.
type Unanswered = {
  audio: ArrayBuffer[];
  sent: boolean;
  words: boolean; // something was said in it, so far as anyone knows
  final: boolean; // the backend has its words, and the reply is on its way
  over: boolean; // started while the buyer was talking or thinking
  yielded: boolean; // the buyer stopped to listen to it
  heard?: number; // sentences of the buyer's reply you had heard by then; none given means all
};
type Clip = { audio: string; n: number }; // a base64 WAV and the sentence it belongs to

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
  private queue: Clip[] = [];
  private sentence = 0; // the one arriving now
  private hearing = 0; // the one being played
  private held = false; // a clip is paused part-way
  private envelope: number[] = []; // loudness of the clip being played
  private levels: number[] = []; // recent loudness, to find the room's own noise
  private ringing?: { stop: () => void; until: number };
  private mic = 0; // your loudness now, 0 to 1
  private player = new Audio();
  private playing = false;
  private speaking = false; // your sound is being recorded
  private floor = false; // and it is your turn, not just a noise under the buyer
  private peak = 0; // loudest chunk of this turn
  private partial = ""; // your words so far this turn
  private loudRun = 0; // loud chunks in a row before your turn starts
  private lastLoud = 0;
  private startedAt = 0;
  private answeredAt = 0;
  private reconnectAt = 0;
  private watchdog?: ReturnType<typeof setTimeout>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private live = false; // this.ws is ready to use
  private tries = 0; // reconnects since the backend last answered
  private pushToTalk: boolean;
  private preRoll: ArrayBuffer[] = [];
  private status: CallStatus = "idle";
  private hungUp = false;
  // Oldest first. A reply comes a sentence at a time and ends with "state" or "error".
  private unanswered: Unanswered[] = [];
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
    if (!this.history.length) {
      this.unanswered.push({ audio: [], sent: true, words: true, final: true, over: false, yielded: false }); // the buyer's hello
      this.ring();
    }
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
      if (!turn.audio.length) continue;
      ws.send(JSON.stringify({ type: "turn", over: turn.over }));
      turn.audio.forEach((chunk) => ws.send(chunk));
      if (turn.sent) ws.send(JSON.stringify({ type: "user_done", heard: turn.heard }));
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
    for (const turn of this.unanswered) turn.final = !turn.audio.length;
    this.rest();
    this.retryTimer = setTimeout(() => this.open(this.adopt, this.recover), wait);
  };

  // Any message proves the connection works. Pings make silence meaningful, so wait for the first.
  private heard(type: string) {
    if (type !== "ping" && !this.watchdog) return;
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(this.recover, SILENT_MS);
  }

  // The status when nobody is speaking. A quick reconnect is not worth mentioning: nothing you say is lost.
  private rest() {
    if (this.floor || this.playing) return;
    if (this.queue.length && !this.waiting) return; // about to speak
    if (!this.live && this.tries > 2) this.setStatus("reconnecting");
    else if (!this.history.length) this.setStatus("connecting");
    else this.setStatus(this.pending ? "thinking" : "listening");
  }

  // The buyer has stopped to listen, until your words are in
  private get waiting() {
    return this.unanswered.some((turn) => turn.yielded && !turn.final);
  }

  // The buyer has picked up and nobody has hung up
  private get pickedUp() {
    return !this.stopped && !this.hungUp && !this.ringing && (this.history.length > 0 || this.playing);
  }

  // Answers still on their way
  private get pending() {
    return this.unanswered.filter((turn) => turn.sent && turn.words).length;
  }

  setPushToTalk(on: boolean) {
    if (this.speaking) this.endTurn();
    this.pushToTalk = on;
  }

  // Loudness of whoever is talking, 0 to 1. The waveform reads this on every frame.
  level() {
    if (this.playing) return this.envelope[Math.floor((this.player.currentTime * 1000) / ENVELOPE_MS)] ?? 0;
    return this.status === "listening" || this.status === "you-speaking" ? this.mic : 0;
  }

  // The mic button, hands-free: cut in or start talking, then tap again to send without waiting for the pause
  tap() {
    if (this.pushToTalk || !this.pickedUp) return;
    if (this.floor) this.endTurn();
    else this.takeFloor();
  }

  // The talk button was pressed
  startTalking() {
    if (this.pushToTalk && this.pickedUp) this.takeFloor();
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
    this.ringing?.stop();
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
      case "buyer_text":
        this.sentence = m.n as number;
        break;
      case "buyer_audio":
        this.queue.push({ audio: m.audio as string, n: this.sentence });
        if (!this.playing) this.playNext();
        break;
      case "state":
        this.history = m.history as Turn[];
        this.o.onTranscript(this.history);
        if (!this.speaking) this.o.onPartial("");
        this.unanswered = this.unanswered.filter((turn) => !turn.final);
        this.answeredAt = performance.now();
        this.tries = 0;
        this.rest();
        break;
      case "transcript":
        this.onWords(m.text as string, m.final as boolean);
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
        this.speaking = this.floor = false;
        this.unanswered = [];
        this.resume();
        this.o.onHangup(m.type === "limit" ? "limit" : "buyer");
        setTimeout(() => { if (!this.playing) this.stop(); }, 4000);
        break;
      case "error":
        this.o.onError(m.message as string);
        if (!this.speaking) this.o.onPartial("");
        // Without history the hello failed; the next connection sends it again
        if (this.history.length) this.unanswered = this.unanswered.filter((turn) => !turn.final);
        this.rest();
        break;
    }
  }

  // Words from your oldest turn that has not been written down yet
  private onWords(text: string, final: boolean) {
    const at = this.unanswered.findIndex((turn) => !turn.final);
    const turn = this.unanswered[at];
    if (!turn) return;
    const current = this.speaking && turn === this.unanswered.at(-1);
    turn.words ||= !!text;
    if (!final) {
      if (current) {
        this.partial = text;
        this.takeFloor(); // real words, so the buyer stops to listen
      }
      this.o.onPartial(text);
      this.rest();
      return;
    }
    if (text) {
      // From here on, everything that arrives answers this turn
      turn.final = true;
      this.stopBuyer();
      this.o.onPartial(text);
      this.o.onRepTurn(this.history.length, this.trust);
    } else {
      // Only a noise: the buyer carries on as if nothing happened
      this.unanswered.splice(at, 1);
      if (!this.floor) this.o.onPartial("");
      this.resume();
    }
    this.rest();
  }

  // The buyer goes on talking from where they stopped
  private resume() {
    if (this.waiting || this.speaking) return;
    this.player.volume = 1;
    if (this.held) {
      this.held = false;
      this.playing = true;
      this.setStatus("buyer-speaking");
      this.player.play().catch(() => this.playNext());
    } else if (!this.playing) this.playNext();
  }

  private playNext() {
    this.playing = false;
    if (this.waiting || this.held) return;
    if (this.ringing) {
      // Let the phone ring at least once before the hello
      const left = this.ringing.until - performance.now();
      if (left > 0) {
        setTimeout(() => { if (!this.playing) this.playNext(); }, left);
        return;
      }
      this.ringing.stop();
      this.ringing = undefined;
    }
    const next = this.queue.shift();
    if (!next) {
      if (this.hungUp) return this.stop();
      // A gap between sentences is still the buyer's turn
      if (this.status === "buyer-speaking" && (!this.pending || !this.live)) this.rest();
      return;
    }
    this.playing = true;
    this.hearing = next.n;
    this.setStatus("buyer-speaking");
    try {
      this.envelope = envelope(next.audio);
    } catch {
      this.envelope = []; // the waveform rests; the player decides whether the clip is usable
    }
    this.player.src = `data:audio/wav;base64,${next.audio}`;
    this.player.play().catch(() => { if (this.playing) this.playNext(); });
  }

  // The Indian ringing tone: two short rings, then a pause
  private ring() {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.connect(ctx.destination);
    const tones = [400, 425].map((hz) => {
      const tone = ctx.createOscillator();
      tone.frequency.value = hz;
      tone.connect(gain);
      tone.start();
      return tone;
    });
    for (let at = ctx.currentTime, i = 0; i < 10; i++, at += 3) {
      for (const [on, off] of [[0, 0.4], [0.6, 1]]) {
        gain.gain.setTargetAtTime(0.06, at + on, 0.01);
        gain.gain.setTargetAtTime(0, at + off, 0.01);
      }
    }
    this.ringing = {
      until: performance.now() + RING_MS,
      stop: () => { tones.forEach((tone) => tone.stop()); gain.disconnect(); },
    };
  }

  private stopBuyer() {
    this.queue = [];
    this.player.pause();
    this.player.volume = 1;
    this.playing = this.held = false;
  }

  private onChunk(pcm: ArrayBuffer, rms: number) {
    this.levels.push(rms);
    if (this.levels.length > FLOOR_CHUNKS) this.levels.shift();
    // Speech has gaps in it and a fan or traffic does not, so the quietest moment is the room
    const room = Math.min(...this.levels);
    this.mic = Math.min(1, rms * 6);
    if (!this.pickedUp) return;

    const now = performance.now();
    const loud = !this.pushToTalk && rms > Math.max(SPEECH_RMS, Math.min(0.08, room * 3));

    // Between turns: time to move to a fresh connection
    if (now > Math.max(this.reconnectAt, this.answeredAt + SETTLED_MS) && this.live && this.status === "listening" && !this.speaking && !loud) {
      this.reconnectAt = now + RETRY_MS;
      this.open(this.takeOver, () => {}); // if it fails, the current connection carries on
    }

    if (!this.speaking) {
      this.preRoll.push(pcm);
      if (this.preRoll.length > PRE_ROLL_CHUNKS) this.preRoll.shift();
      this.loudRun = loud ? this.loudRun + 1 : 0;
      if (this.loudRun >= (this.playing ? INTERRUPT_CHUNKS : START_CHUNKS)) this.beginTurn();
      return;
    }

    this.sendAudio(pcm);
    if (this.pushToTalk) return;
    this.peak = Math.max(this.peak, rms);
    if (rms > Math.max(room * 1.8, Math.min(SPEECH_RMS, Math.max(STILL_SPEECH_RMS, this.peak * 0.15)))) this.lastLoud = now;
    const noise = this.live && !this.partial && now - this.startedAt > NO_WORDS_MS;
    if (noise || now - this.lastLoud > silenceFor(this.partial)) this.endTurn();
  }

  // You may have started talking. If the buyer has the floor they only get quieter until there are real words.
  private beginTurn() {
    const over = this.playing || this.pending > 0;
    this.speaking = true;
    this.floor = !over;
    this.peak = 0;
    this.partial = "";
    this.loudRun = 0;
    this.lastLoud = this.startedAt = performance.now();
    this.unanswered.push({ audio: [], sent: false, words: false, final: false, over, yielded: false });
    if (this.live) this.ws!.send(JSON.stringify({ type: "turn", over }));
    this.preRoll.forEach((chunk) => this.sendAudio(chunk));
    this.preRoll = [];
    if (over) this.player.volume = 0.4;
    else this.o.onPartial("");
  }

  // You are talking for certain, so the buyer stops
  private takeFloor() {
    if (!this.speaking) this.beginTurn();
    this.setStatus("you-speaking");
    if (this.floor) return;
    const turn = this.unanswered.at(-1)!;
    turn.heard = this.heardSoFar();
    this.floor = true;
    turn.yielded = true;
    if (this.playing) {
      this.held = true;
      this.playing = false;
      this.player.pause();
    }
  }

  private heardSoFar() {
    if (this.playing) return this.hearing;
    return this.pending ? 0 : undefined;
  }

  private sendAudio(chunk: ArrayBuffer) {
    this.unanswered.at(-1)!.audio.push(chunk);
    if (this.live) this.ws!.send(chunk);
  }

  private endTurn() {
    const turn = this.unanswered.at(-1)!;
    if (turn.over && !turn.yielded) turn.heard = this.heardSoFar();
    this.speaking = this.floor = false;
    turn.sent = true;
    if (this.live) this.ws!.send(JSON.stringify({ type: "user_done", heard: turn.heard }));
    this.rest();
  }
}
