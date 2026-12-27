"use client";

// Coaching report for one finished call.
import { useEffect } from "react";
import type { Report } from "@/lib/api";
import type { Turn } from "@/lib/callClient";

type Props = {
  report: Report;
  turns: Turn[];
  language: string;
  buyerName: string;
  onCallAgain: () => void;
  onBack: () => void;
};

const OUTCOME: Record<Report["outcome"], string> = {
  demo_booked: "Goal met",
  not_booked: "Goal not met",
  hung_up: "The buyer hung up",
};

export default function ReportScreen({ report, turns, language, buyerName, onCallAgain, onBack }: Props) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <main className="mx-auto max-w-2xl px-5 py-6 sm:px-8">
      <div className="on-ink rounded-3xl bg-ink p-6 text-paper">
        <h1 className="display text-4xl">Your call report</h1>
        <p className="mt-4 text-xl font-bold text-sign">{OUTCOME[report.outcome]}</p>
        <p className="display mt-2 text-7xl tabular-nums">
          {report.score}
          <span className="ml-2 text-2xl text-paper/75">of 100</span>
        </p>
        <p lang={language} className="mt-4 text-lg">{report.summary}</p>
        {report.hidden_facts_total > 0 && (
          <p className="mt-3 text-paper/75">
            You uncovered {report.hidden_facts_found} of {report.hidden_facts_total} things {buyerName} did not say upfront.
          </p>
        )}
      </div>

      <h2 className="display mt-10 text-3xl">Stage by stage</h2>
      <ul className="mt-4 space-y-5">
        {report.stages.map((s) => (
          <li key={s.name}>
            <div className="flex justify-between text-lg font-bold">
              <span>{s.name}</span>
              <span className="tabular-nums">{s.score}/10</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-line" aria-hidden="true">
              <div className="h-full rounded-full bg-ink" style={{ width: `${s.score * 10}%` }} />
            </div>
            <p lang={language} className="mt-2 text-muted">{s.feedback}</p>
          </li>
        ))}
      </ul>

      {report.moments.length > 0 && (
        <>
          <h2 className="display mt-10 text-3xl">Moments to fix</h2>
          <ul className="mt-4 space-y-4">
            {report.moments.map((m, i) => {
              const turn = turns[m.turn_index];
              return (
                <li key={i} className="rounded-2xl border-2 border-line p-4">
                  {turn && (
                    <>
                      <p className="text-sm text-muted">{turn.role === "user" ? "You said" : `${buyerName} said`}</p>
                      <p lang={language} className="text-lg">{turn.content}</p>
                    </>
                  )}
                  <p lang={language} className="mt-3 font-semibold text-stop">{m.problem}</p>
                  <p className="mt-3 text-sm text-muted">Try saying</p>
                  <p lang={language} className="rounded-xl bg-sign/40 px-3 py-2 text-lg">{m.better_line}</p>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className="mt-10 flex flex-wrap justify-center gap-3">
        <button type="button" className="btn btn-primary" onClick={onCallAgain}>Call again</button>
        <button type="button" className="btn border-2 border-ink" onClick={onBack}>Back to the transcript</button>
      </div>
    </main>
  );
}
