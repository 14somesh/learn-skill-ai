"use client";

// Test screen for today: one live call with the AI buyer.
// The real designed screens come on Sunday; this only proves the voice loop works.
import { useRef, useState } from "react";
import { CallClient, CallStatus, Turn } from "@/lib/callClient";

const BACKEND_WS = process.env.NEXT_PUBLIC_BACKEND_WS ?? "ws://localhost:8000/ws";

const STATUS_TEXT: Record<CallStatus, string> = {
  idle: "Ready",
  connecting: "Connecting…",
  "buyer-speaking": "Buyer is speaking",
  listening: "Your turn: speak",
  "you-speaking": "Listening to you…",
  thinking: "Buyer is thinking…",
  ended: "Call ended",
};

export default function Home() {
  const [language, setLanguage] = useState("hi-IN");
  const [difficulty, setDifficulty] = useState("busy");
  const [status, setStatus] = useState<CallStatus>("idle");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [error, setError] = useState("");
  const call = useRef<CallClient | null>(null);
  const live = status !== "idle" && status !== "ended";

  async function startCall() {
    setError("");
    setTurns([]);
    call.current = new CallClient({
      url: BACKEND_WS,
      scenario: "tabletap_cold_call",
      language,
      difficulty,
      onStatus: setStatus,
      onTranscript: (t) => setTurns([...t]),
      onError: setError,
    });
    try {
      await call.current.start();
    } catch {
      setError("Microphone blocked. Allow mic access and try again.");
      setStatus("idle");
    }
  }

  return (
    <main className="mx-auto max-w-2xl p-8 font-sans">
      <h1 className="text-2xl font-semibold">Practice call: TableTap cold call</h1>
      <p className="mt-1 text-sm text-gray-500">
        You sell TableTap restaurant software to Rajesh Patil. Goal: book a 20-minute demo.
      </p>

      <div className="mt-6 flex gap-3">
        <select className="rounded border px-3 py-2" value={language} disabled={live} onChange={(e) => setLanguage(e.target.value)}>
          <option value="hi-IN">Hindi</option>
          <option value="mr-IN">Marathi</option>
          <option value="en-IN">English</option>
        </select>
        <select className="rounded border px-3 py-2" value={difficulty} disabled={live} onChange={(e) => setDifficulty(e.target.value)}>
          <option value="friendly">Friendly</option>
          <option value="busy">Busy</option>
          <option value="tough">Tough</option>
        </select>
        {live ? (
          <button className="rounded bg-red-600 px-4 py-2 text-white" onClick={() => call.current?.stop()}>End call</button>
        ) : (
          <button className="rounded bg-black px-4 py-2 text-white" onClick={startCall}>Start call</button>
        )}
      </div>

      <p className="mt-4 font-medium">{STATUS_TEXT[status]}</p>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      <div className="mt-6 space-y-3">
        {turns.map((t, i) => (
          <div key={i} className={t.role === "user" ? "text-right" : ""}>
            <span className={`inline-block rounded-lg px-3 py-2 ${t.role === "user" ? "bg-blue-100" : "bg-gray-100"}`}>
              <b>{t.role === "user" ? "You" : "Rajesh"}:</b> {t.content}
            </span>
          </div>
        ))}
      </div>
    </main>
  );
}
