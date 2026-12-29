"use client";

// Practice flow: pick a situation, read the pre-call brief, then make the call.
import Link from "next/link";
import { useEffect, useState } from "react";
import CallScreen from "@/components/CallScreen";
import { Brand, PoweredBy } from "@/components/Icons";
import { getScenarios, MOCK, saveAccessCode, Scenario } from "@/lib/api";

const LANGUAGES: Record<string, { name: string; glyph: string }> = {
  "hi-IN": { name: "हिन्दी", glyph: "हि" },
  "mr-IN": { name: "मराठी", glyph: "म" },
  "en-IN": { name: "English", glyph: "En" },
};

// `voice` draws the mood as a little waveform: calm, clipped or spiky
const DIFFICULTIES = [
  { id: "friendly", label: "Friendly", detail: "Has time and hears you out.", voice: [6, 9, 12, 9, 6] },
  { id: "busy", label: "Busy", detail: "Short on time. Get to the point.", voice: [6, 18, 8, 18, 6] },
  { id: "tough", label: "Tough", detail: "Doubts you and pushes back.", voice: [14, 26, 10, 28, 18] },
];

const Mood = ({ bars }: { bars: number[] }) => (
  <svg viewBox="0 0 32 32" className="size-8" aria-hidden="true" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
    {bars.map((h, i) => <path key={i} d={`M${4 + i * 6} ${16 - h / 2}v${h}`} />)}
  </svg>
);

// Next keeps this page alive when you go elsewhere, typed code included. The ref is attached again each
// time the page is shown, so the box always starts empty.
const startEmpty = (box: HTMLInputElement | null) => {
  if (box) box.value = "";
};

export default function Practice() {
  const [scenarios, setScenarios] = useState<Scenario[]>();
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [scenarioId, setScenarioId] = useState("");
  const [language, setLanguage] = useState("hi-IN");
  const [difficulty, setDifficulty] = useState("friendly");
  const [step, setStep] = useState<"pick" | "brief" | "call">("pick");

  useEffect(() => {
    getScenarios().then(setScenarios, () => setLoadError("Could not load the situations. Check your internet, then try again."));
  }, [attempt]);

  const scenario = scenarios?.find((s) => s.id === scenarioId) ?? scenarios?.[0];
  // Not every situation has to offer every language
  const spoken = scenario?.languages.includes(language) ? language : (scenario?.languages[0] ?? language);
  const mood = DIFFICULTIES.find((d) => d.id === difficulty)!;

  if (scenario && step === "call") {
    return <CallScreen scenario={scenario} language={spoken} difficulty={difficulty} onBack={() => setStep("brief")} />;
  }

  const go = (next: "pick" | "brief" | "call") => {
    setStep(next);
    window.scrollTo(0, 0);
  };

  return (
    <main className="flex min-h-dvh flex-col">
      <header className="on-paper bg-paper text-iris">
        <div className="px-gutter pt-6">
          <Link href="/" className="-my-2 inline-flex rounded-lg py-2"><Brand /></Link>
          <div className="mt-5 lg:flex lg:items-end lg:justify-between">
            <h1 className="display text-title lg:pb-5">{step === "pick" ? "Choose your call" : "Before you call"}</h1>
            <nav aria-label="Steps" className="mt-5 flex max-w-lg gap-5 px-5 lg:mt-0 lg:w-lg">
              <button type="button" className="tab" aria-current={step === "pick" ? "step" : undefined} onClick={() => go("pick")}>Your call</button>
              <button type="button" className="tab" aria-current={step === "brief" ? "step" : undefined} disabled={!scenario} onClick={() => go("brief")}>The brief</button>
            </nav>
          </div>
        </div>
      </header>

      {!scenario ? (
        <div className="px-gutter flex-1 py-10" aria-live="polite">
          {loadError ? (
            <>
              <p className="text-lg text-warn">{loadError}</p>
              <button type="button" className="btn btn-primary mt-6" onClick={() => { setLoadError(""); setAttempt(attempt + 1); }}>Try again</button>
            </>
          ) : (
            <p className="text-lg text-mist">{scenarios ? "There are no situations to practise yet." : "Loading situations…"}</p>
          )}
        </div>
      ) : step === "pick" ? (
        <form className="flex flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); go("brief"); }}>
          <div className="px-gutter flex-1 space-y-10 py-8 lg:space-y-7 lg:py-6">
            <fieldset>
              <legend className="text-xl font-semibold">Who do you want to call?</legend>
              <div className="mt-3 grid gap-px overflow-hidden rounded-3xl border border-line sm:grid-cols-2 lg:grid-cols-4">
                {scenarios!.map((s) => (
                  <label key={s.id} className="option lg:flex-col">
                    <input type="radio" name="scenario" checked={s === scenario} onChange={() => setScenarioId(s.id)} />
                    <span className="badge" aria-hidden="true">{s.buyer.name[0]}</span>
                    <span>
                      <span className="option-title block text-lg leading-snug font-semibold text-balance lg:max-w-52">{s.title}</span>
                      <span className="mt-2 block font-medium">{s.buyer.name}</span>
                      <span className="block text-balance text-mist">{s.buyer.role}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-10 lg:grid-cols-[1fr_1.7fr]">
              <fieldset className="min-w-0">
                <legend className="text-xl font-semibold">Language</legend>
                <div className="mt-3 grid grid-cols-3 gap-px overflow-hidden rounded-3xl border border-line lg:h-36">
                  {scenario.languages.map((code) => (
                    <label key={code} lang={code} className="option flex-col items-center px-2">
                      <input type="radio" name="language" checked={code === spoken} onChange={() => setLanguage(code)} />
                      <span className="badge" aria-hidden="true">{LANGUAGES[code]?.glyph ?? code}</span>
                      <span className="option-title font-semibold">{LANGUAGES[code]?.name ?? code}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="min-w-0">
                <legend className="text-xl font-semibold">Buyer’s mood</legend>
                <div className="mt-3 grid gap-px overflow-hidden rounded-3xl border border-line sm:grid-cols-3 lg:h-36">
                  {DIFFICULTIES.map((d) => (
                    <label key={d.id} className="option items-center">
                      <input type="radio" name="difficulty" checked={d === mood} onChange={() => setDifficulty(d.id)} />
                      <span className="badge" aria-hidden="true"><Mood bars={d.voice} /></span>
                      <span>
                        <span className="option-title block font-semibold">{d.label}</span>
                        <span className="block text-balance text-mist">{d.detail}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          </div>
          <Bar>
            <button type="submit" className="btn btn-primary w-full sm:w-auto sm:min-w-56">Read the brief</button>
          </Bar>
        </form>
      ) : (
        <form className="flex flex-1 flex-col" onSubmit={(e) => { e.preventDefault(); go("call"); }}>
          <div className="px-gutter grid flex-1 content-start gap-x-16 gap-y-10 py-8 lg:grid-cols-[1.1fr_1fr] lg:py-6">
            <section>
              <h2 className="text-mist">Your goal</h2>
              <p className="display mt-1 text-statement">{scenario.rep_goal}</p>
              <div className="mt-8 flex items-center gap-4 border-t border-line pt-8">
                <span className="badge" aria-hidden="true">{scenario.buyer.name[0]}</span>
                <div>
                  <h2 className="text-xl font-semibold">{scenario.buyer.name}</h2>
                  <p className="text-mist">{scenario.buyer.role}</p>
                </div>
              </div>
              <p className="mt-4 max-w-prose text-lg">{scenario.buyer.situation}</p>
              <dl className="mt-5 grid max-w-prose grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-lg">
                <dt className="text-mist">Speaks</dt>
                <dd lang={spoken}>{LANGUAGES[spoken]?.name ?? spoken}</dd>
                <dt className="text-mist">Mood</dt>
                <dd>{mood.label}. {mood.detail}</dd>
              </dl>
            </section>

            <section className="border-t border-line pt-8 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-16">
              <h2 className="text-mist">What you are selling</h2>
              <p className="display mt-1 text-statement">{scenario.product.name}</p>
              <p className="mt-2 text-lg text-balance">{scenario.product.what_it_does}</p>
              <p className="mt-1 text-lg font-medium">{scenario.product.price}</p>
              {scenario.product.how_it_helps && (
                <ul className="mt-6 space-y-4">
                  {scenario.product.how_it_helps.map((line) => (
                    <li key={line} className="border-l-2 border-magenta pl-4 text-balance">{line}</li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          <Bar>
            {!MOCK && (
              <label className="flex w-full items-center gap-4 sm:mr-auto sm:w-auto">
                <span className="shrink-0 font-semibold">Access code</span>
                <input
                  ref={startEmpty}
                  type="password"
                  autoComplete="off"
                  placeholder="From the team"
                  required={process.env.NODE_ENV === "production"} // a local backend may run without one
                  className="h-13 w-full min-w-0 rounded-full border-[1.5px] border-line bg-deep px-5 placeholder:text-mist sm:w-52"
                  onChange={(e) => saveAccessCode(e.target.value)}
                />
              </label>
            )}
            <button type="button" className="btn btn-quiet hidden lg:inline-flex" onClick={() => go("pick")}>Change choices</button>
            <button type="submit" className="btn btn-primary w-full sm:w-auto sm:min-w-56">Go to the call</button>
          </Bar>
        </form>
      )}
      <PoweredBy className="py-3 text-mist" />
    </main>
  );
}

// The next step stays in reach of a thumb however long the page is
function Bar({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 border-t border-line bg-night">
      <div className="px-gutter flex flex-wrap justify-end gap-3 pt-4 sm:flex-nowrap pb-[max(1rem,env(safe-area-inset-bottom))]">{children}</div>
    </div>
  );
}
