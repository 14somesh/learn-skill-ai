"use client";

// Live call: the buyer, call status, timer, trust meter and transcript.
import { useEffect, useRef, useState } from "react";
import ReportScreen, { Before } from "@/components/ReportScreen";
import { BACKEND_WS, getReport, Report, Scenario } from "@/lib/api";
import { CallClient, CallStatus, Trust, Turn } from "@/lib/callClient";

type Props = { scenario: Scenario; language: string; difficulty: string; onBack: () => void };

const STATUS_TEXT: Record<CallStatus, string> = {
  idle: "Ready to call",
  connecting: "Calling…",
  "buyer-speaking": "Buyer is speaking",
  listening: "Your turn: speak",
  "you-speaking": "Listening to you…",
  thinking: "Buyer is thinking…",
  ended: "Call ended",
};

const START_TRUST: Trust = { value: 40, delta: 0, reason: "" }; // shared contract

// Why the microphone, or the call, could not start
function startError(e: unknown) {
  const reason = e instanceof Error ? e.name : "";
  if (reason === "NotAllowedError") return "Microphone blocked. Allow mic access in your browser, then try again.";
  if (reason === "NotFoundError") return "No microphone found. Plug one in, then try again.";
  if (reason === "NotReadableError") return "Another app is using your microphone. Close it, then try again.";
  return "Could not start the call. Check your connection, and use a recent browser over https.";
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default function CallScreen({ scenario, language, difficulty, onBack }: Props) {
  const [status, setStatus] = useState<CallStatus>("idle");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [trust, setTrust] = useState(START_TRUST);
  const [hungUp, setHungUp] = useState(false);
  const [lost, setLost] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [report, setReport] = useState<Report>();
  const [showReport, setShowReport] = useState(false);
  const [writing, setWriting] = useState(false);
  const [pushToTalk, setPushToTalk] = useState(false);
  const [before, setBefore] = useState<Before>(); // the attempt being retried
  const call = useRef<CallClient | null>(null);
  const trustAt = useRef<Record<number, number>>({}); // trust going into each of your turns
  const lastTurn = useRef<HTMLLIElement>(null);
  const live = status !== "idle" && status !== "ended";
  const connected = live && status !== "connecting";
  const { name, role } = scenario.buyer;

  // Leaving the screen (e.g. browser back) must hang up and release the mic
  useEffect(() => () => call.current?.stop(), []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (!connected) return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [connected]);

  useEffect(() => {
    lastTurn.current?.scrollIntoView({ block: "nearest" });
  }, [turns]);

  // `keep` turns of the last call are carried over: up to a retried moment, or all of them to resume
  async function startCall(keep = 0, from?: Before) {
    const history = turns.slice(0, keep);
    const retrying = keep < turns.length;
    const startTrust = !keep ? START_TRUST.value : retrying ? (trustAt.current[keep] ?? trust.value) : trust.value;
    if (!keep) trustAt.current = {};
    if (!keep || retrying) setSeconds(0);
    setBefore(from);
    setLost(false);
    setError("");
    setTurns(history);
    setTrust({ value: startTrust, delta: 0, reason: !keep ? "" : retrying ? "Retrying from here" : "Call resumed" });
    setHungUp(false);
    setReport(undefined);
    setShowReport(false);
    call.current = new CallClient({
      url: BACKEND_WS,
      scenario: scenario.id,
      language,
      difficulty,
      history,
      trust: startTrust,
      pushToTalk,
      onRepTurn: (index, value) => {
        trustAt.current[index] = value;
        setError(""); // an earlier turn's error no longer applies
      },
      onLost: () => setLost(true),
      onStatus: setStatus,
      onTranscript: (t) => setTurns([...t]),
      onTrust: setTrust,
      onHangup: () => setHungUp(true),
      onError: setError,
    });
    try {
      await call.current.start();
    } catch (e) {
      call.current.stop();
      setError(startError(e));
      setStatus("idle");
    }
  }

  async function openReport() {
    setError("");
    if (!report) {
      setWriting(true);
      try {
        setReport(await getReport({ scenario: scenario.id, language, difficulty, history: turns }));
      } catch (e) {
        // fetch throws TypeError when the backend can't be reached at all
        setError(e instanceof TypeError || !(e instanceof Error) ? "Could not reach the backend. Try again." : e.message);
        return;
      } finally {
        setWriting(false);
      }
    }
    setShowReport(true);
  }

  function retry(cut: number) {
    startCall(cut, { cut, score: report!.score, trust: trust.value, line: turns[cut]?.content });
  }

  if (report && showReport) {
    return (
      <ReportScreen report={report} before={before} turns={turns} trust={trust.value} language={language} buyerName={name} onRetry={retry} onCallAgain={() => startCall()} onBack={() => setShowReport(false)} />
    );
  }

  return (
    <main className="mx-auto flex h-dvh max-w-2xl flex-col px-5 pt-4 sm:px-8">
      <div className="on-ink rounded-3xl bg-ink p-6 text-paper">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="display text-4xl">{name}</h1>
            <p className="mt-1 text-paper/75">{role}</p>
          </div>
          <p className="text-2xl font-bold tabular-nums" aria-label="Call time">{clock(seconds)}</p>
        </div>

        <p className="mt-5 text-xl font-bold text-sign" aria-live="polite">
          {hungUp ? `${name} hung up` : lost ? "Connection lost" : pushToTalk && status === "listening" ? "Your turn: hold the button and speak" : STATUS_TEXT[status]}
        </p>

        <div className="mt-5 flex justify-between font-semibold">
          <span id="trust-label">Trust in you</span>
          <span>{trust.value} of 100</span>
        </div>
        <div role="meter" aria-labelledby="trust-label" aria-valuemin={0} aria-valuemax={100} aria-valuenow={trust.value} className="mt-2 h-3 overflow-hidden rounded-full bg-paper/20">
          <div className="h-full rounded-full bg-sign transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${trust.value}%` }} />
        </div>
        <p className="mt-2 min-h-7 text-paper/75" aria-live="polite">
          {trust.delta !== 0 && (
            <span className={`mr-2 rounded-full bg-paper px-2 font-bold ${trust.delta > 0 ? "text-go" : "text-stop"}`}>
              {trust.delta > 0 ? "+" : ""}{trust.delta}
            </span>
          )}
          {trust.reason}
        </p>
      </div>

      <p className="mt-4 rounded-2xl bg-sign/25 p-4"><b>Your goal:</b> {scenario.rep_goal}</p>
      {(error || lost) && (
        <p className="mt-4 font-semibold text-stop" role="alert">
          {error || (turns.length ? "The connection dropped. Your call so far is saved." : "Could not reach the buyer. Check your internet, then try again.")}
        </p>
      )}

      <ol tabIndex={0} className="mt-4 min-h-40 flex-1 space-y-3 overflow-y-auto" aria-label="Transcript" aria-live="polite">
        {turns.map((t, i) => (
          <li key={i} ref={i === turns.length - 1 ? lastTurn : undefined} className={`${t.role === "user" ? "text-right" : ""}`}>
            <p className="text-sm text-muted">{t.role === "user" ? "You" : name}</p>
            <p lang={language} className={`inline-block max-w-[85%] rounded-2xl px-4 py-2 text-left text-lg ${t.role === "user" ? "bg-sign/40" : "border border-line"}`}>
              {t.content}
            </p>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap justify-center gap-3 border-t border-line py-4">
        {live ? (
          <>
            {pushToTalk && !hungUp && (
              <button
                type="button"
                className="btn btn-primary touch-none select-none"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  call.current?.startTalking();
                }}
                onPointerUp={() => call.current?.stopTalking()}
                onPointerCancel={() => call.current?.stopTalking()}
                onKeyDown={(e) => {
                  if (!e.repeat && (e.key === " " || e.key === "Enter")) call.current?.startTalking();
                }}
                onKeyUp={(e) => {
                  if (e.key === " " || e.key === "Enter") call.current?.stopTalking();
                }}
                onBlur={() => call.current?.stopTalking()}
                onContextMenu={(e) => e.preventDefault()}
              >
                {status === "you-speaking" ? "Release to send" : "Hold to talk"}
              </button>
            )}
            <button type="button" className="btn bg-stop text-paper" onClick={() => call.current?.stop()}>End call</button>
            <label className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2">
              <input
                type="checkbox"
                className="size-5 accent-ink"
                checked={pushToTalk}
                onChange={(e) => {
                  setPushToTalk(e.target.checked);
                  call.current?.setPushToTalk(e.target.checked);
                }}
              />
              Noisy room? Use hold to talk
            </label>
          </>
        ) : (
          <>
            {lost && turns.length > 0 && (
              <button type="button" className="btn btn-primary" onClick={() => startCall(turns.length, before)} disabled={writing}>
                Resume call
              </button>
            )}
            {status === "ended" && turns.slice(before?.cut ?? 0).some((t) => t.role === "user") && (
              <button type="button" className={`btn ${lost ? "border-2 border-ink" : "btn-primary"}`} onClick={openReport} disabled={writing}>
                {writing ? "Writing your report…" : "See your report"}
              </button>
            )}
            <button type="button" className={`btn ${status === "ended" ? "border-2 border-ink" : "btn-primary"}`} onClick={() => (status === "idle" ? startCall(turns.length, before) : startCall())} disabled={writing}>
              {status === "ended" ? (lost && !turns.length ? "Try again" : "Call again") : "Start call"}
            </button>
            <button type="button" className="btn border-2 border-ink" onClick={onBack}>Back to the brief</button>
          </>
        )}
      </div>
    </main>
  );
}
