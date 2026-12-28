"use client";

// Practice flow: pick a situation, read the pre-call brief, then make the call.
import Link from "next/link";
import { useEffect, useState } from "react";
import CallScreen from "@/components/CallScreen";
import { accessCode, getScenarios, MOCK, saveAccessCode, Scenario } from "@/lib/api";

const LANGUAGES: Record<string, string> = { "hi-IN": "हिन्दी", "mr-IN": "मराठी", "en-IN": "English" };

const DIFFICULTIES = [
  { id: "friendly", label: "Friendly", detail: "Has time and hears you out." },
  { id: "busy", label: "Busy", detail: "Short on time. Get to the point." },
  { id: "tough", label: "Tough", detail: "Doubts you and pushes back." },
];

const CHOICE =
  "flex cursor-pointer items-start gap-3 rounded-2xl border-2 border-line p-4 has-checked:border-ink has-checked:bg-sign/25";

export default function Practice() {
  const [scenarios, setScenarios] = useState<Scenario[]>();
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [scenarioId, setScenarioId] = useState("");
  const [language, setLanguage] = useState("hi-IN");
  const [difficulty, setDifficulty] = useState("busy");
  const [step, setStep] = useState<"pick" | "brief" | "call">("pick");

  useEffect(() => {
    getScenarios().then(setScenarios, () => setLoadError("Could not load the situations. Check that the backend is running."));
  }, [attempt]);

  const scenario = scenarios?.find((s) => s.id === scenarioId) ?? scenarios?.[0];
  // Not every situation has to offer every language
  const spoken = scenario?.languages.includes(language) ? language : (scenario?.languages[0] ?? language);

  if (scenario && step === "call") {
    return <CallScreen scenario={scenario} language={spoken} difficulty={difficulty} onBack={() => setStep("brief")} />;
  }

  return (
    <main className="mx-auto max-w-2xl px-5 py-8 sm:px-8">
      <Link href="/" className="text-xl font-extrabold">Learn Skill AI</Link>

      {!scenario ? (
        <div className="mt-10" aria-live="polite">
          {loadError ? (
            <>
              <p className="text-lg text-stop">{loadError}</p>
              <button type="button" className="btn btn-primary mt-4" onClick={() => { setLoadError(""); setAttempt(attempt + 1); }}>
                Try again
              </button>
            </>
          ) : (
            <p className="text-lg">{scenarios ? "There are no situations to practise yet." : "Loading situations…"}</p>
          )}
        </div>
      ) : step === "pick" ? (
        <form onSubmit={(e) => { e.preventDefault(); setStep("brief"); window.scrollTo(0, 0); }}>
          <h1 className="display mt-8 text-5xl sm:text-6xl">Choose your call</h1>

          <fieldset className="mt-8">
            <legend className="text-xl font-bold">Situation</legend>
            <div className="mt-3 grid gap-3">
              {scenarios!.map((s) => (
                <label key={s.id} className={CHOICE}>
                  <input type="radio" name="scenario" className="mt-1.5 accent-ink" checked={s === scenario} onChange={() => setScenarioId(s.id)} />
                  <span>
                    <span className="block text-lg font-semibold">{s.title}</span>
                    <span className="block text-muted">{s.buyer.name}, {s.buyer.role}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="mt-8">
            <legend className="text-xl font-bold">Language</legend>
            <div className="mt-3 flex flex-wrap gap-3">
              {scenario.languages.map((code) => (
                <label key={code} lang={code} className={CHOICE}>
                  <input type="radio" name="language" className="mt-1.5 accent-ink" checked={code === spoken} onChange={() => setLanguage(code)} />
                  <span className="font-semibold">{LANGUAGES[code] ?? code}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="mt-8">
            <legend className="text-xl font-bold">Buyer’s mood</legend>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              {DIFFICULTIES.map((d) => (
                <label key={d.id} className={CHOICE}>
                  <input type="radio" name="difficulty" className="mt-1.5 accent-ink" checked={d.id === difficulty} onChange={() => setDifficulty(d.id)} />
                  <span>
                    <span className="block font-semibold">{d.label}</span>
                    <span className="block text-muted">{d.detail}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <button type="submit" className="btn btn-primary mt-10 w-full sm:w-auto">Read the brief</button>
        </form>
      ) : (
        <>
          <h1 className="display mt-8 text-5xl sm:text-6xl">Before you call</h1>
          <p className="mt-3 text-muted">
            {scenario.title} · <span lang={spoken}>{LANGUAGES[spoken] ?? spoken}</span> ·{" "}
            {DIFFICULTIES.find((d) => d.id === difficulty)?.label} buyer
          </p>

          <section className="mt-8 rounded-2xl bg-sign p-5">
            <h2 className="text-xl font-bold">Your goal</h2>
            <p className="mt-1 text-lg">{scenario.rep_goal}</p>
          </section>

          <section className="mt-6 border-t border-line pt-6">
            <h2 className="text-xl font-bold">Who you are calling</h2>
            <p className="mt-1 text-lg">{scenario.buyer.name}, {scenario.buyer.role}</p>
            <p className="mt-1 text-muted">{scenario.buyer.situation}</p>
          </section>

          <section className="mt-6 border-t border-line pt-6">
            <h2 className="text-xl font-bold">What you are selling</h2>
            <p className="mt-1 text-lg">{scenario.product.name}: {scenario.product.what_it_does}</p>
            <ul className="mt-2 list-disc pl-5">
              {scenario.product.how_it_helps?.map((line) => <li key={line}>{line}</li>)}
            </ul>
            <p className="mt-2 text-muted">Price: {scenario.product.price}</p>
          </section>

          {!MOCK && (
            <label className="mt-8 block">
              <span className="text-xl font-bold">Access code</span>
              <span className="block text-muted">Needed to make a live call. Ask the team for it.</span>
              <input
                type="password"
                autoComplete="off"
                className="mt-2 w-full rounded-2xl border-2 border-line p-3 sm:w-72"
                defaultValue={accessCode()}
                onChange={(e) => saveAccessCode(e.target.value)}
              />
            </label>
          )}

          <div className="mt-10 flex flex-wrap gap-3">
            <button type="button" className="btn btn-primary" onClick={() => setStep("call")}>Go to the call</button>
            <button type="button" className="btn border-2 border-ink" onClick={() => setStep("pick")}>Change choices</button>
          </div>
        </>
      )}
    </main>
  );
}
