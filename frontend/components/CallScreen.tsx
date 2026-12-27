"use client";

// Plain test version of the call: it proves the voice loop works until the live call screen replaces it.
import { useEffect, useRef, useState } from "react";
import { BACKEND_WS, Scenario } from "@/lib/api";
import { CallClient, CallStatus, Turn } from "@/lib/callClient";

type Props = { scenario: Scenario; language: string; difficulty: string; onBack: () => void };

const STATUS_TEXT: Record<CallStatus, string> = {
  idle: "Ready",
  connecting: "Connecting…",
  "buyer-speaking": "Buyer is speaking",
  listening: "Your turn: speak",
  "you-speaking": "Listening to you…",
  thinking: "Buyer is thinking…",
  ended: "Call ended",
};

export default function CallScreen({ scenario, language, difficulty, onBack }: Props) {
  const [status, setStatus] = useState<CallStatus>("idle");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [error, setError] = useState("");
  const call = useRef<CallClient | null>(null);
  const live = status !== "idle" && status !== "ended";

  // Leaving the screen (e.g. browser back) must hang up and release the mic
  useEffect(() => () => call.current?.stop(), []);

  async function startCall() {
    setError("");
    setTurns([]);
    call.current = new CallClient({
      url: BACKEND_WS,
      scenario: scenario.id,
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
      <h1 className="text-2xl font-semibold">Practice call: {scenario.title}</h1>
      <p className="mt-1 text-sm text-gray-500">
        You are calling {scenario.buyer.name}. Goal: {scenario.rep_goal}
      </p>

      <div className="mt-6 flex gap-3">
        {!live && (
          <button type="button" className="rounded border px-4 py-2" onClick={onBack}>Back to the brief</button>
        )}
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
              <b>{t.role === "user" ? "You" : scenario.buyer.name}:</b> {t.content}
            </span>
          </div>
        ))}
      </div>
    </main>
  );
}
