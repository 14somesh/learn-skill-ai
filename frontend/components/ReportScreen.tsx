"use client";

// Coaching report for one finished call.
import { useEffect } from "react";
import type { Report } from "@/lib/api";
import type { Turn } from "@/lib/callClient";

// What the last attempt looked like, when this call was a retry of it
export type Before = { cut: number; score: number; trust: number; line?: string };

type Props = {
  report: Report;
  before?: Before;
  trust: number;
  turns: Turn[];
  language: string;
  onRetry: (cut: number) => void;
  onCallAgain: () => void;
  onBack: () => void;
};

const OUTCOME: Record<Report["outcome"], string> = {
  demo_booked: "Goal met",
  not_booked: "Goal not met",
  hung_up: "The buyer hung up",
};

// The steps of a good sales call, in the order they usually happen
const CHECKS: Record<string, string> = {
  gave_name: "Said your name",
  gave_reason: "Said why you were calling",
  asked_permission: "Respected their time",
  asked_about_work: "Asked how they work today",
  asked_about_problem: "Asked about a problem",
  explained_clearly: "Explained the offer clearly",
  linked_to_need: "Linked it to what they said",
  answered_doubts: "Answered their doubt",
  asked_for_goal: "Asked for a specific next step",
  won_goal: "Got their agreement",
};

export default function ReportScreen({ report, before, turns, trust, language, onRetry, onCallAgain, onBack }: Props) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <main className="min-h-dvh lg:grid lg:grid-cols-[minmax(24rem,0.8fr)_1.2fr]">
      <section className="px-gutter bg-deep py-8 lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:overflow-y-auto lg:pr-12 lg:py-10">
        <h1 className="display text-statement">Your call report</h1>
        <p className={`mt-8 text-lg font-semibold ${report.outcome === "demo_booked" ? "text-cyan" : "text-warn"}`}>{OUTCOME[report.outcome]}</p>
        <p className="mt-1 flex items-baseline gap-3 tabular-nums">
          <span className="-ml-1 text-8xl font-medium tracking-tight">{report.score}</span>
          <span className="text-xl text-mist">out of 100</span>
        </p>
        <ScoreWave score={report.score} />
        <p lang={language} className="mt-6 max-w-prose text-lg leading-relaxed">{report.summary}</p>

        {before && (
          <div className="mt-8 border-t border-line pt-6">
            <h2 className="text-xl font-semibold">Before and after</h2>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-lg">
              <dt className="text-mist">Score</dt>
              <dd className="font-semibold tabular-nums">{before.score} to {report.score}</dd>
              <dt className="text-mist">Trust at the end</dt>
              <dd className="font-semibold tabular-nums">{before.trust} to {trust}</dd>
            </dl>
            {before.line && (
              <>
                <p className="mt-4 text-mist">Last time you said</p>
                <p lang={language} className="text-lg">{before.line}</p>
              </>
            )}
            {turns[before.cut]?.role === "user" && (
              <>
                <p className="mt-4 text-mist">This time you said</p>
                <p lang={language} className="text-lg text-cyan">{turns[before.cut].content}</p>
              </>
            )}
          </div>
        )}

        <div className="mt-8 grid grid-cols-2 gap-3 sm:flex lg:mt-auto lg:pt-8 [&>*]:max-sm:px-2">
          <button type="button" className="btn btn-primary" onClick={onCallAgain}>Call again</button>
          <button type="button" className="btn btn-quiet" onClick={onBack}>Back to the call</button>
        </div>
      </section>

      <section className="px-gutter py-10 lg:pl-16">
        {report.strengths.length > 0 && (
          <div className="mb-12 max-w-3xl">
            <h2 className="display text-statement">What worked</h2>
            <ul className="mt-4 divide-y divide-line">
              {report.strengths.map((s, i) => (
                <li key={i} className="py-5">
                  <p lang={language} className="text-xl leading-snug font-semibold">{s.text}</p>
                  <YouSaid language={language} line={turns[s.turn_index]?.content} />
                </li>
              ))}
            </ul>
          </div>
        )}

        <h2 className="display text-statement">Focus on these next</h2>
        <ol className="mt-4 max-w-3xl divide-y divide-line">
          {report.points.map((p, i) => {
            const turn = p.turn_index === null ? undefined : turns[p.turn_index];
            return (
              <li key={i} className="grid grid-cols-[2.5rem_1fr] items-baseline py-7">
                <span className="text-xl font-semibold text-cyan tabular-nums" aria-hidden="true">{i + 1}</span>
                <div>
                  <p lang={language} className="text-xl leading-snug font-semibold">{p.focus}</p>
                  {p.why !== p.focus && <p lang={language} className="mt-2 text-lg leading-relaxed">{p.why}</p>}
                  <YouSaid language={language} line={turn?.content} />
                  <p className="mt-4 text-mist">Try saying</p>
                  <p lang={language} className="mt-1 border-l-2 border-magenta pl-4 text-lg leading-relaxed text-balance">{p.try_saying}</p>
                  {turn && (
                    // Replay your own line; after a buyer's line, replay your answer to it
                    <button type="button" className="btn btn-quiet mt-5" onClick={() => onRetry(turn.role === "user" ? p.turn_index! : p.turn_index! + 1)}>
                      Retry from here
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ol>

        <div className="mt-12 max-w-3xl">
          <h2 className="display text-statement">How you were scored</h2>
          <p className="mt-2 text-mist">Every step counts the same towards your score.</p>
          <ul className="mt-4 divide-y divide-line">
            {report.checks.map((c) => {
              const done = c.turn_index !== null;
              return (
                <li key={c.id} className="flex items-baseline justify-between gap-4 py-3 text-lg">
                  <span>{CHECKS[c.id] ?? c.id}</span>
                  <span className={`shrink-0 font-semibold ${done ? "text-cyan" : "text-warn"}`}>{done ? "Done" : "Missed"}</span>
                </li>
              );
            })}
          </ul>
        </div>
      </section>
    </main>
  );
}

function YouSaid({ language, line }: { language: string; line?: string }) {
  if (!line) return null;
  return (
    <>
      <p className="mt-4 text-mist">You said</p>
      <p lang={language} className="mt-1 text-lg leading-relaxed">{line}</p>
    </>
  );
}

// The score as a waveform: one bar for every 2.5 points, lit up to where you got
function ScoreWave({ score }: { score: number }) {
  return (
    <svg viewBox="0 0 320 56" className="mt-4 w-full max-w-md" aria-hidden="true">
      <defs>
        <linearGradient id="score" x1="0" y1="0" x2="0" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0.1" stopColor="#22d3ee" />
          <stop offset="0.9" stopColor="#d6249f" />
        </linearGradient>
      </defs>
      {Array.from({ length: 40 }, (_, i) => {
        const h = 10 + 42 * Math.abs(Math.sin(i * 12.9898) * Math.cos(i * 0.31));
        return <rect key={i} x={i * 8 + 2} y={28 - h / 2} width="3" height={h} rx="1.5" fill={i * 2.5 < score ? "url(#score)" : "#453b85"} />;
      })}
    </svg>
  );
}
