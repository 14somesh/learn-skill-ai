// Fake backend for NEXT_PUBLIC_MOCK=1: no server, no Sarvam calls, no credits.
// Follows the shared contract in docs/FRONTEND.md.
import type { Report, ReportRequest, Scenario } from "./api";
import type { Turn } from "./callClient";

export const MOCK_SCENARIOS: Scenario[] = [
  {
    id: "tabletap_cold_call",
    title: "Cold call: restaurant software",
    product: {
      name: "TableTap",
      what_it_does: "Billing, online orders and stock tracking for restaurants, in one app",
      price: "Rs 1,499 a month per outlet",
    },
    rep_goal: "Book a 20-minute demo on a specific day and time",
    buyer: {
      name: "Rajesh Patil",
      role: "Owner of 2 restaurants in Pune",
      situation: "Someone he does not know is calling around lunch time.",
    },
    languages: ["hi-IN", "mr-IN", "en-IN"],
  },
];

type Script = {
  opening: string;
  rep: string[]; // what the fake transcript says you said
  buyer: string[]; // buyer's answers; the last one agrees to the demo
  goodbye: string; // said if you keep talking after that, then he hangs up
  better: string[];
};

const SCRIPTS: Record<string, Script> = {
  "hi-IN": {
    opening: "हाँ, बोलिए? कौन बोल रहा है?",
    rep: [
      "नमस्ते सर, मैं TableTap से बोल रहा हूँ। दो मिनट हैं?",
      "आपके रेस्टोरेंट में स्टॉक का हिसाब कैसे रखते हैं?",
      "हमारा ऐप सिर्फ़ 1,499 रुपये महीना है।",
      "वेस्टेज कम होगा तो यह खर्च पहले महीने में निकल जाएगा।",
      "क्या गुरुवार शाम 4 बजे 20 मिनट का डेमो रखें?",
    ],
    buyer: [
      "अभी लंच का टाइम है। जल्दी बोलिए।",
      "कागज़ पर। काफ़ी खाना बर्बाद हो जाता है।",
      "महीने का इतना? मेरे पास बिलिंग मशीन है।",
      "हम्म, अगर सच में बचत हो तो देख सकता हूँ।",
      "ठीक है, गुरुवार 4 बजे। समीर को भी बुलाऊँगा।",
    ],
    goodbye: "अब मुझे जाना है। नमस्ते।",
    better: [
      "सर, लंच का टाइम है, मैं 30 सेकंड लूँगा। ठीक है?",
      "वेस्टेज से हर महीने लगभग कितना नुकसान होता है?",
    ],
  },
  "mr-IN": {
    opening: "हां, बोला? कोण बोलतंय?",
    rep: [
      "नमस्कार सर, मी TableTap मधून बोलतोय. दोन मिनिटं आहेत का?",
      "तुमच्या रेस्टॉरंटमध्ये स्टॉकचा हिशोब कसा ठेवता?",
      "आमचं ॲप महिन्याला फक्त 1,499 रुपये आहे.",
      "नासाडी कमी झाली तर हा खर्च पहिल्याच महिन्यात निघेल.",
      "गुरुवारी संध्याकाळी 4 वाजता 20 मिनिटांचा डेमो ठेवू का?",
    ],
    buyer: [
      "आता जेवणाची गर्दी आहे. लवकर बोला.",
      "कागदावर. बरंच अन्न वाया जातं.",
      "महिन्याला एवढे? माझ्याकडे बिलिंग मशीन आहे.",
      "हं, खरंच बचत होत असेल तर बघू.",
      "ठीक आहे, गुरुवारी 4 वाजता. समीरलाही बोलावतो.",
    ],
    goodbye: "आता मला जायचंय. नमस्कार.",
    better: [
      "सर, गर्दीची वेळ आहे, मी फक्त 30 सेकंद घेतो. चालेल?",
      "नासाडीमुळे महिन्याला साधारण किती नुकसान होतं?",
    ],
  },
  "en-IN": {
    opening: "Yes, hello? Who is this?",
    rep: [
      "Hello sir, I'm calling from TableTap. Do you have two minutes?",
      "How do you keep track of stock in your restaurants?",
      "Our app is only 1,499 rupees a month.",
      "If you waste less food, it pays for itself in the first month.",
      "Shall we do a 20-minute demo on Thursday at 4 pm?",
    ],
    buyer: [
      "It's lunch time. Say it quickly.",
      "On paper. A lot of food gets wasted.",
      "That much every month? I already have a billing machine.",
      "Hmm. If it really saves money, I can look at it.",
      "Fine, Thursday at 4. I'll ask Sameer to join.",
    ],
    goodbye: "I have to go now. Bye.",
    better: [
      "Sir, I know it's lunch rush. Can I take just 30 seconds?",
      "Roughly how much does that wastage cost you each month?",
    ],
  },
};

const TRUST_STEPS: [delta: number, reason: string][] = [
  [5, "You asked for permission"],
  [15, "Good question about his problem"],
  [-8, "Quoted the price too early"],
  [16, "Tied the value to food waste"],
  [12, "Asked for a specific day and time"],
];
const START_TRUST = 40;

const scriptFor = (language: string) => SCRIPTS[language] ?? SCRIPTS["hi-IN"];

// A short beep as a base64 WAV, so buyer audio plays like the real thing.
function beep(): string {
  const rate = 8000;
  const samples = rate * 0.8;
  const view = new DataView(new ArrayBuffer(44 + samples * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) {
    view.setInt16(44 + i * 2, Math.sin((2 * Math.PI * 330 * i) / rate) * 3000, true);
  }
  return btoa(String.fromCharCode(...new Uint8Array(view.buffer)));
}

// Stands in for the browser's WebSocket to /ws.
export class MockSocket {
  readyState = 0; // connecting
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  private timers: ReturnType<typeof setTimeout>[] = [];
  private history: Turn[] = [];
  private script = scriptFor("hi-IN");
  private trust = START_TRUST;

  constructor() {
    this.later(100, () => {
      this.readyState = 1; // open
      this.onopen?.();
    });
  }

  send(data: string | ArrayBuffer) {
    if (typeof data !== "string") return; // mic audio is ignored
    const m = JSON.parse(data);
    if (m.type === "start") this.begin(m);
    if (m.type === "user_done") this.answer();
    if (m.type === "end") this.close();
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3; // closed
    this.timers.forEach(clearTimeout);
    this.onclose?.();
  }

  private begin(m: { language: string; history?: Turn[]; trust?: number }) {
    this.script = scriptFor(m.language);
    this.history = [...(m.history ?? [])];
    this.trust = m.trust ?? START_TRUST;
    this.later(200, () => {
      this.emit({ type: "ready" });
      if (this.history.length) return; // reconnect or retry: no opening line
      this.say(this.script.opening);
      this.emit({ type: "trust", value: this.trust, delta: 0, reason: "Call started" });
    });
  }

  private answer() {
    const turn = this.history.filter((t) => t.role === "user").length;
    const over = turn >= this.script.buyer.length;
    const said = this.script.rep[Math.min(turn, this.script.rep.length - 1)];
    this.later(400, () => {
      this.history.push({ role: "user", content: said });
      this.emit({ type: "transcript", final: true, text: said });
    });
    this.later(1200, () => {
      this.say(over ? this.script.goodbye : this.script.buyer[turn]);
      const [delta, reason] = over ? [-10, "You kept talking after he agreed"] : TRUST_STEPS[turn];
      this.trust = Math.max(0, Math.min(100, this.trust + delta));
      this.emit({ type: "trust", value: this.trust, delta, reason });
      if (over) this.emit({ type: "hangup" });
    });
  }

  private say(text: string) {
    this.history.push({ role: "assistant", content: text });
    this.emit({ type: "buyer_text", text, n: 1 });
    this.emit({ type: "buyer_audio", format: "wav", audio: beep() });
    this.emit({ type: "state", history: this.history });
  }

  private emit(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  private later(ms: number, run: () => void) {
    this.timers.push(setTimeout(run, ms));
  }
}

export function mockReport({ language, history, ended_by }: ReportRequest): Report {
  const script = scriptFor(language);
  const userTurns = history.flatMap((t, i) => (t.role === "user" ? [i] : []));
  const said = (line: string) => history.some((t) => t.role === "assistant" && t.content === line);
  const booked = said(script.buyer[script.buyer.length - 1]);

  // The script's five lines, in order, do these
  const doneAt: Record<string, number | undefined> = {
    asked_permission: userTurns[0],
    asked_about_work: userTurns[1],
    asked_about_problem: userTurns[1],
    explained_clearly: userTurns[2],
    linked_to_need: userTurns[3],
    answered_doubts: userTurns[3],
    asked_for_goal: userTurns[4],
    won_goal: booked ? history.length - 1 : undefined,
  };
  const checks = [
    "gave_name", "gave_reason", "asked_permission", "asked_about_work", "asked_about_problem",
    "explained_clearly", "linked_to_need", "answered_doubts", "asked_for_goal", "won_goal",
  ].map((id) => ({ id, turn_index: doneAt[id] ?? null, quality: doneAt[id] === undefined ? null : id === "explained_clearly" ? "weak" as const : "clear" as const }));
  const marks = checks.map((c): number => (c.quality === "clear" ? 10 : c.quality === "weak" ? 5 : 0));
  const mean = (from: number, to: number) => Math.round(marks.slice(from, to).reduce((a, b) => a + b, 0) / (to - from));

  return {
    score: marks.reduce((a, b) => a + b, 0),
    outcome: booked ? "demo_booked" : ended_by === "buyer" ? "hung_up" : "not_booked",
    summary: booked
      ? "You booked the demo. Next time, find the problem's cost before talking about price."
      : "The demo is not booked yet. Dig into his problem, then ask for a day and time.",
    skills: [
      { id: "opening", score: mean(0, 3) },
      { id: "needs", score: mean(3, 5) },
      { id: "explaining", score: mean(5, 7) },
      { id: "doubts", score: mean(7, 8) },
      { id: "closing", score: mean(8, 10) },
    ],
    checks,
    strengths: userTurns[1] === undefined ? [] : [{ turn_index: userTurns[1], text: "You asked how he works before you pitched." }],
    points: [
      { skill: "opening", turn_index: userTurns[0] ?? null, mistake: "You never said your name or company.", fix: "Introduce yourself first", try_saying: script.better[0] },
      { skill: "explaining", turn_index: userTurns[2] ?? null, mistake: "You gave the price before the value.", fix: "Value before price", try_saying: script.better[1] },
    ],
  };
}
