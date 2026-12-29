"use client";

// Live call: what is being said now, the waveform and the mic button, with the transcript alongside.
import { useCallback, useEffect, useRef, useState } from "react";
import { EndIcon, HoldIcon, MicIcon, PoweredBy, SendIcon, TranscriptIcon } from "@/components/Icons";
import ReportScreen, { Before } from "@/components/ReportScreen";
import Waveform from "@/components/Waveform";
import { BACKEND_WS, getReport, Report, Scenario } from "@/lib/api";
import { CallClient, CallStatus, Trust, Turn } from "@/lib/callClient";

type Props = { scenario: Scenario; language: string; difficulty: string; onBack: () => void };

const STATUS_TEXT: Record<CallStatus, string> = {
  idle: "Ready to call",
  connecting: "Calling…",
  reconnecting: "Reconnecting. Stay on the call…",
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
  const [partial, setPartial] = useState(""); // your words as you say them
  const [trust, setTrust] = useState(START_TRUST);
  const [trustMoved, setTrustMoved] = useState(false); // the starting trust is not earned, so it isn't shown
  const [hungUp, setHungUp] = useState<"" | "buyer" | "limit">("");
  const [showTranscript, setShowTranscript] = useState(false); // phones only; always there on wide screens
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
  const level = useCallback(() => call.current?.level() ?? 0, []);
  const live = status !== "idle" && status !== "ended";
  const connected = live && status !== "connecting" && status !== "reconnecting";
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
  }, [turns, partial, showTranscript]);

  useEffect(() => {
    if (!showTranscript) return;
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") setShowTranscript(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [showTranscript]);

  // `keep` turns of the last call are carried over: up to a retried moment, or all of them to resume
  async function startCall(keep = 0, from?: Before) {
    const history = turns.slice(0, keep);
    const retrying = keep < turns.length;
    const startTrust = !keep ? START_TRUST.value : retrying ? (trustAt.current[keep] ?? trust.value) : trust.value;
    if (!keep) trustAt.current = {};
    if (!keep || retrying) {
      setSeconds(0);
      setTrustMoved(startTrust !== START_TRUST.value);
    }
    setBefore(from);
    setLost(false);
    setError("");
    setTurns(history);
    setPartial("");
    setTrust({ value: startTrust, delta: 0, reason: !keep ? "" : retrying ? "Retrying from here" : "Call resumed" });
    setHungUp("");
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
      onPartial: setPartial,
      onTrust: (t) => {
        setTrust(t);
        if (t.delta) setTrustMoved(true);
      },
      onHangup: setHungUp,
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
        setReport(await getReport({ scenario: scenario.id, language, difficulty, history: turns, ended_by: hungUp === "buyer" ? "buyer" : "rep" }));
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

  const shownTrust = trustMoved ? trust.value : null;

  function retry(cut: number) {
    startCall(cut, { cut, score: report!.score, trust: shownTrust, line: turns[cut]?.content });
  }

  if (report && showReport) {
    return (
      <ReportScreen report={report} before={before} turns={turns} seconds={seconds} trust={shownTrust} language={language} onRetry={retry} onCallAgain={() => startCall()} onBack={() => setShowReport(false)} />
    );
  }

  const talking = status === "you-speaking";
  const last = turns.at(-1);
  const canReport = status === "ended" && turns.slice(before?.cut ?? 0).some((t) => t.role === "user");
  const heading =
    hungUp === "buyer" ? `${name} hung up`
    : hungUp === "limit" ? "This call reached its longest length"
    : lost ? "Connection lost"
    : pushToTalk && status === "listening" ? "Your turn. Hold and speak"
    : status === "buyer-speaking" ? `${name.split(" ")[0]} is speaking`
    : STATUS_TEXT[status];
  // What the big text shows: the goal before the call, then whoever spoke last
  const caption =
    status === "idle" && !last ? { who: "Your goal", text: scenario.rep_goal }
    : partial && live ? { who: "You", text: partial, lang: language }
    : last && { who: last.role === "user" ? "You" : name, text: last.content, lang: language };
  const orbLabel = talking ? "Send" : status === "buyer-speaking" ? "Cut in" : "Talk";

  return (
    <main className="grid h-dvh overflow-hidden lg:grid-cols-[1fr_25rem]">
      <div className="stage flex min-h-0 min-w-0 flex-col overflow-y-auto">
        <header className="px-gutter pt-6">
          <div className="flex items-start justify-between gap-4">
            <h1 className="min-w-0 text-xl leading-8 font-semibold sm:text-2xl">{name}</h1>
            {status === "idle" ? (
              <button type="button" className="-my-1.5 min-h-11 shrink-0 cursor-pointer font-semibold text-cyan hover:text-paper" aria-label="Back to the brief" onClick={onBack}>Back</button>
            ) : (
              <div className="flex shrink-0 items-center gap-4">
                <p className="text-xl leading-8 font-medium tabular-nums sm:text-2xl" aria-label="Call time">{clock(seconds)}</p>
                <button type="button" className="-my-1.5 grid size-11 cursor-pointer place-items-center rounded-full bg-raised hover:bg-line lg:hidden" aria-label="Open transcript" onClick={() => setShowTranscript(true)}>
                  <TranscriptIcon className="size-6" />
                </button>
              </div>
            )}
          </div>
          <p className="roomy text-mist">{role}</p>
          <div className="mt-4 flex items-center gap-3">
            <span id="trust-label" className="shrink-0 text-mist">Trust in you</span>
            <div role="meter" aria-labelledby="trust-label" aria-valuemin={0} aria-valuemax={100} aria-valuenow={shownTrust ?? 0} aria-valuetext={shownTrust === null ? "Not known yet" : undefined} className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
              <div className="trust-fill h-full rounded-full" style={{ width: `${shownTrust ?? 0}%` }} />
            </div>
            <span className="shrink-0 font-semibold tabular-nums">{shownTrust ?? "–"}</span>
          </div>
          <p className="mt-1 min-h-6 text-mist" aria-live="polite">
            {trust.delta !== 0 && <b className={trust.delta > 0 ? "text-cyan" : "text-warn"}>{trust.delta > 0 ? "+" : ""}{trust.delta} </b>}
            {trust.reason}
          </p>
        </header>

        {/* The auto margin keeps the text by the waveform, yet lets a long line scroll from its start */}
        <div className="px-gutter flex min-h-20 flex-1 flex-col overflow-y-auto pb-2 text-center">
          {caption && (
            <div className="mx-auto mt-auto max-w-4xl">
              <p className="text-mist">{caption.who}</p>
              <p
                lang={caption.lang}
                className={`display mt-1 text-balance ${caption.text.length > 110 ? "text-lg leading-relaxed sm:text-2xl sm:leading-normal" : "text-statement"} ${caption.who === "You" ? "text-cyan" : ""}`}
              >
                {caption.text}
              </p>
            </div>
          )}
        </div>

        <Waveform level={level} waiting={status === "thinking" || status === "connecting" || status === "reconnecting"} className="my-1 h-[calc(22dvh-1.125rem)] max-h-64 min-h-16 shrink-0" />

        <div className="stage-controls px-gutter pb-[max(1rem,env(safe-area-inset-bottom))] text-center">
          <p className="text-lg font-medium" aria-live="polite">{heading}</p>
          {error && <p role="alert" className="mx-auto mt-1 max-w-xl text-warn">{error}</p>}

          {status === "ended" ? (
            <div className="controls mx-auto grid max-w-xl grid-cols-2 content-start gap-3 pt-5 sm:flex sm:flex-wrap sm:content-start sm:justify-center [&>*]:max-sm:px-2">
              {lost && turns.length > 0 && (
                <button type="button" className="btn btn-primary" onClick={() => startCall(turns.length, before)} disabled={writing}>Resume call</button>
              )}
              {canReport && (
                <button type="button" className={`btn ${lost ? "btn-quiet" : "btn-primary max-sm:col-span-2"}`} onClick={openReport} disabled={writing}>
                  {writing ? "Writing your report…" : "See your report"}
                </button>
              )}
              <button type="button" className={`btn ${canReport || lost ? "btn-quiet" : "btn-primary"}`} onClick={() => startCall()} disabled={writing}>
                {lost && !turns.length ? "Try again" : "Call again"}
              </button>
              <button type="button" className="btn btn-quiet" onClick={onBack}>Back to the brief</button>
            </div>
          ) : (
            <div className="controls pt-4">
              <div className="mx-auto grid max-w-sm grid-cols-[1fr_auto_1fr] items-center justify-items-center">
                <span />

                {status === "idle" ? (
                  <button type="button" className="orb" aria-label="Start call" onClick={() => startCall(turns.length, before)}><MicIcon /></button>
                ) : pushToTalk ? (
                  <button
                    type="button"
                    className="orb touch-none select-none"
                    data-on={talking}
                    aria-label={talking ? "Release to send" : "Hold to talk"}
                    disabled={!!hungUp}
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
                    <MicIcon />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="orb"
                    data-on={talking}
                    aria-label={orbLabel}
                    disabled={!!hungUp || status === "connecting"}
                    onClick={() => call.current?.tap()}
                  >
                    {talking ? <SendIcon /> : <MicIcon />}
                  </button>
                )}

                {live && (
                  <button type="button" className="side side-stop" onClick={() => call.current?.stop()}>
                    <EndIcon />
                    <span>End call</span>
                  </button>
                )}
              </div>
              <p className="roomy mt-4 min-h-6 text-mist">
                {status === "idle" ? "Start call"
                  : pushToTalk ? (talking ? "Release to send" : "")
                  : talking ? "Tap to send now, or just pause"
                  : status === "buyer-speaking" ? "Speak or tap to cut in"
                  : status === "listening" ? "Just speak, like on a phone"
                  : ""}
              </p>
              <button
                type="button"
                className="hold"
                aria-pressed={pushToTalk}
                onClick={() => {
                  setPushToTalk(!pushToTalk);
                  call.current?.setPushToTalk(!pushToTalk);
                }}
              >
                <HoldIcon className="size-6 shrink-0" />
                <span className="text-left">
                  <span className="block font-semibold">Hold to talk: {pushToTalk ? "on" : "off"}</span>
                  <span className="block text-sm">{pushToTalk ? "Hold the mic button while you speak" : "Turn on in a noisy place"}</span>
                </span>
              </button>
            </div>
          )}
          <PoweredBy className="mt-1.5 -mb-2 text-mist" />
        </div>
      </div>

      <aside
        aria-label="Transcript"
        className={`${showTranscript ? "fixed inset-0 z-20 flex" : "hidden"} min-h-0 flex-col bg-deep lg:static lg:flex lg:border-l lg:border-line`}
      >
        <div className="flex items-center justify-between gap-4 px-6 pt-6">
          <h2 className="text-xl leading-8 font-semibold sm:text-2xl">Transcript</h2>
          <button type="button" className="-my-1.5 min-h-11 cursor-pointer font-semibold text-cyan lg:hidden" autoFocus={showTranscript} onClick={() => setShowTranscript(false)}>Close</button>
        </div>
        <p className="mx-6 mt-2 border-b border-line pb-4 text-mist">Your goal: {scenario.rep_goal}</p>
        <ol tabIndex={0} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5" aria-label="What was said" aria-live="polite">
          {!turns.length && !partial && <li className="text-mist">What you both say will appear here.</li>}
          {turns.map((t, i) => (
            <li key={i} ref={i === turns.length - 1 && !partial ? lastTurn : undefined} className={t.role === "user" ? "border-l-2 border-cyan pl-4" : "border-l-2 border-magenta pl-4"}>
              <p className="text-sm text-mist">{t.role === "user" ? "You" : name}</p>
              <p lang={language} className="text-lg leading-relaxed">{t.content}</p>
            </li>
          ))}
          {partial && live && (
            <li ref={lastTurn} className="border-l-2 border-cyan pl-4 opacity-70" aria-hidden="true">
              <p className="text-sm text-mist">You</p>
              <p lang={language} className="text-lg leading-relaxed">{partial}</p>
            </li>
          )}
        </ol>
      </aside>
    </main>
  );
}
