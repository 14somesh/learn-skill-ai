"use client";

// Coaching report for one finished call.
import { useEffect, useRef } from "react";
import { Brand, PoweredBy } from "@/components/Icons";
import type { Report } from "@/lib/api";
import type { Turn } from "@/lib/callClient";

// What the last attempt looked like, when this call was a retry of it
export type Before = { cut: number; score: number; trust: number | null; line?: string };

type Props = {
  report: Report;
  before?: Before;
  trust: number | null; // null when nothing you said changed it
  turns: Turn[];
  seconds: number;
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

const SKILLS: Record<string, string> = {
  opening: "Opening",
  needs: "Finding the need",
  explaining: "Explaining value",
  doubts: "Handling doubts",
  closing: "Closing",
};

// The steps of a good sales call, in the order they usually happen
const CHECKS: Record<string, string> = {
  gave_name: "Said your name",
  gave_reason: "Said why you called",
  asked_permission: "Asked for their time",
  asked_about_work: "Asked how they work",
  asked_about_problem: "Asked about a problem",
  explained_clearly: "Explained the offer",
  linked_to_need: "Linked it to their need",
  answered_doubts: "Answered their doubt",
  asked_for_goal: "Asked for a day and time",
  won_goal: "Got a yes",
};

const QUALITY = {
  clear: { mark: "✓", name: "done", tone: "border-cyan text-cyan" },
  weak: { mark: "~", name: "half done", tone: "border-mist text-mist" },
  missed: { mark: "✗", name: "missed", tone: "border-warn text-warn" },
};

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default function ReportScreen({ report, before, turns, seconds, trust, language, onRetry, onCallAgain, onBack }: Props) {
  const guide = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const openGuide = () => {
    guide.current?.showModal();
    guide.current?.scrollTo(0, 0); // focusing the button at the end scrolls it down
  };
  const scoreOf = (skill: string) => report.skills.find((s) => s.id === skill)?.score;
  const done = report.checks.filter((c) => c.quality === "clear").length;

  return (
    <main className="px-gutter min-h-dvh py-8">
      <div className="mx-auto max-w-6xl space-y-4">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="w-full"><Brand /></div>
          <h1 className="display text-statement">Your call report</h1>
          <button type="button" className="btn btn-quiet" onClick={openGuide}>How to read this report</button>
        </header>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="✓ What you did right" tone="border-cyan" head="text-cyan">
            {report.strengths.length ? report.strengths.map((s, i) => (
              <li key={i} lang={language}>{s.text}</li>
            )) : <li>Nothing stood out yet. Start with the fixes here.</li>}
          </Card>
          <Card title="✗ What went wrong" tone="border-warn" head="text-warn">
            {report.points.map((p, i) => {
              const said = p.turn_index === null ? undefined : turns[p.turn_index]?.content;
              return (
                <li key={i}>
                  <b className="font-semibold">{SKILLS[p.skill]} {scoreOf(p.skill) ?? 0}/10</b>
                  <span lang={language} className="block">{p.mistake}</span>
                  {said && <span lang={language} className="mt-1 line-clamp-2 text-mist">You said: “{said}”</span>}
                </li>
              );
            })}
          </Card>
          <Card title="→ Next call: do this" tone="border-magenta" head="text-paper">
            {report.points.map((p, i) => (
              <li key={i}>
                <b lang={language} className="font-semibold">{p.fix}</b>
                {p.try_saying && <span lang={language} className="block">Say: “{p.try_saying}”</span>}
                {p.turn_index !== null && (
                  <button type="button" className="mt-1 min-h-11 cursor-pointer font-semibold text-cyan hover:text-paper" onClick={() => onRetry(p.turn_index!)}>
                    Retry from here
                  </button>
                )}
              </li>
            ))}
          </Card>
        </div>

        <section className="rounded-3xl bg-deep p-6">
          <h2 className="text-lg font-semibold">Must-do steps: {done} of {report.checks.length}</h2>
          <ul className="mt-4 flex flex-wrap gap-2">
            {report.checks.map((c) => {
              const q = QUALITY[c.quality ?? "missed"];
              return (
                <li key={c.id} className={`rounded-full border px-3 py-1.5 text-sm font-medium ${q.tone}`}>
                  <span aria-hidden="true">{q.mark} </span>{CHECKS[c.id] ?? c.id}<span className="sr-only">: {q.name}</span>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="flex flex-col gap-6 rounded-3xl bg-deep p-6 sm:flex-row sm:items-center">
          <Ring score={report.score} />
          <div className="min-w-0 flex-1">
            <p className="text-lg">
              <b className={`font-semibold ${report.outcome === "demo_booked" ? "text-cyan" : "text-warn"}`}>{OUTCOME[report.outcome]}</b>
              <span className="text-mist"> · {clock(seconds)} call{trust !== null && ` · trust ${trust}/100`}</span>
            </p>
            <p lang={language} className="mt-1 text-lg">{report.summary}</p>
            {before && <p className="mt-2 text-mist">Last try: score {before.score}{before.trust !== null && `, trust ${before.trust}`}. This try: score {report.score}{trust !== null && `, trust ${trust}`}.</p>}
          </div>
          <div className="flex flex-wrap gap-3 sm:flex-col">
            <button type="button" className="btn btn-primary" onClick={onCallAgain}>Call again</button>
            <button type="button" className="btn btn-quiet" onClick={onBack}>Back to the call</button>
          </div>
        </section>

        <section className="grid items-center gap-6 rounded-3xl bg-deep p-6 lg:grid-cols-[1fr_1.4fr]" aria-label="Skill scores">
          <Radar skills={report.skills} />
          <ul className="space-y-4">
            {report.skills.map((s) => (
              <li key={s.id} className="grid grid-cols-[8.5rem_1fr_2rem] items-center gap-3 sm:grid-cols-[10rem_1fr_2.5rem]">
                <span>{SKILLS[s.id] ?? s.id}</span>
                <span className="h-2 overflow-hidden rounded-full bg-raised" aria-hidden="true">
                  <span className="trust-fill block h-full rounded-full" style={{ width: `${(s.score ?? 0) * 10}%` }} />
                </span>
                <span className={`text-right font-semibold tabular-nums ${s.score === null ? "text-mist" : ""}`}>{s.score ?? "n/a"}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <PoweredBy className="mt-8 text-mist" />

      <dialog
        ref={guide}
        aria-labelledby="guide-title"
        className="m-auto max-h-[85dvh] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto rounded-3xl border border-line bg-deep p-6 text-paper backdrop:bg-night/80 sm:p-8"
        onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
      >
        <h2 id="guide-title" className="display text-2xl">How to read this report</h2>
        <dl className="mt-5 space-y-4 [&_dt]:font-semibold [&_dt]:text-cyan">
          <div><dt>How it is made</dt><dd>AI reads what you and the buyer said, one line at a time, and marks which steps you did. A step counts only if your own words show it.</dd></div>
          <div><dt>Must-do steps</dt><dd>✓ done clearly: 10 marks. ~ half done or vague: 5 marks. ✗ missed: 0 marks.</dd></div>
          <div><dt>Score out of 100</dt><dd>The average of all the steps. Below 40, start with the opening. 40 to 70, a fair call with gaps. Above 70, a strong call.</dd></div>
          <div><dt>Skills out of 10</dt><dd>The same steps in five groups. A wider shape on the chart is better. “n/a” means the buyer raised no doubt, so you lose nothing.</dd></div>
          <div><dt>Goal met</dt><dd>Only when the buyer clearly agreed to what you had to get.</dd></div>
          <div><dt>Trust</dt><dd>How the buyer felt about you when the call ended. It is separate from the score.</dd></div>
          <div><dt>What to do next</dt><dd>Read “Next call: do this”, then use “Retry from here” to replay that moment.</dd></div>
        </dl>
        <button type="button" className="btn btn-primary mt-6 w-full" onClick={() => guide.current?.close()}>Got it</button>
      </dialog>
    </main>
  );
}

function Card({ title, tone, head, children }: { title: string; tone: string; head: string; children: React.ReactNode }) {
  return (
    <section className={`rounded-3xl border-t-4 bg-deep p-6 ${tone}`}>
      <h2 className={`text-lg font-semibold ${head}`}>{title}</h2>
      <ul className="mt-3 space-y-4 leading-relaxed">{children}</ul>
    </section>
  );
}

function Ring({ score }: { score: number }) {
  return (
    <div className="relative grid size-32 shrink-0 place-items-center" role="img" aria-label={`Score ${score} out of 100`}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" fill="none" strokeWidth="7" aria-hidden="true">
        <circle cx="50" cy="50" r="45" stroke="var(--color-raised)" />
        {score > 0 && <circle cx="50" cy="50" r="45" stroke="var(--color-cyan)" strokeLinecap="round" pathLength="100" strokeDasharray={`${score} 100`} />}
      </svg>
      <p className="text-center" aria-hidden="true">
        <span className="block text-4xl leading-none font-semibold tabular-nums">{score}</span>
        <span className="text-sm text-mist">out of 100</span>
      </p>
    </div>
  );
}

// The skills as a shape. The bars beside it carry the exact numbers.
function Radar({ skills }: { skills: Report["skills"] }) {
  const at = (i: number, r: number) => {
    const angle = (2 * Math.PI * i) / skills.length - Math.PI / 2;
    return [160 + r * Math.cos(angle), 125 + r * Math.sin(angle)] as const;
  };
  const shape = (r: (i: number) => number) => skills.map((_, i) => at(i, r(i)).join()).join(" ");
  return (
    <svg viewBox="0 0 320 245" className="mx-auto w-full max-w-md" aria-hidden="true">
      {[25, 50, 75, 100].map((p) => <polygon key={p} points={shape(() => p * 0.85)} fill="none" stroke="var(--color-line)" />)}
      {skills.map((s, i) => <line key={s.id} x1="160" y1="125" x2={at(i, 85)[0]} y2={at(i, 85)[1]} stroke="var(--color-line)" />)}
      <polygon points={shape((i) => (skills[i].score ?? 0) * 8.5)} fill="var(--color-magenta)" fillOpacity="0.3" stroke="var(--color-magenta)" strokeWidth="2" strokeLinejoin="round" />
      {skills.map((s, i) => {
        const [x, y] = at(i, 102);
        const [cx, cy] = at(i, (s.score ?? 0) * 8.5);
        return (
          <g key={s.id}>
            {s.score !== null && <circle cx={cx} cy={cy} r="3.5" fill="var(--color-magenta)" />}
            <text x={x} y={y + 4} fontSize="11" fill="var(--color-mist)" textAnchor={Math.abs(x - 160) < 5 ? "middle" : x > 160 ? "start" : "end"}>
              {(SKILLS[s.id] ?? s.id).split(" ").map((w, j, all) => <tspan key={j} x={x} dy={j ? 12 : all.length > 1 ? -4 : 0}>{w}</tspan>)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
