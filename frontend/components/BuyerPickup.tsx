"use client";

// Landing page preview: the buyer picks up, in the language you choose.
import { useState } from "react";

const LINES = [
  { lang: "hi", label: "हिन्दी", text: "हाँ, बोलिए? कौन बोल रहा है?" },
  { lang: "mr", label: "मराठी", text: "हां, बोला? कोण बोलतंय?" },
  { lang: "en", label: "English", text: "Yes, hello? Who is this?" },
];

export default function BuyerPickup() {
  const [picked, setPicked] = useState(LINES[0]);

  return (
    <div className="on-ink rounded-3xl bg-ink p-6 text-paper sm:p-8">
      <p className="text-lg font-semibold">Rajesh Patil</p>
      <p className="text-paper/75">Owns 2 restaurants in Pune. It is lunch rush.</p>

      <p lang={picked.lang} aria-live="polite" className="display mt-8 min-h-[2.1em] text-5xl sm:text-6xl">
        {picked.text}
      </p>

      <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="Hear him in">
        {LINES.map((line) => (
          <button
            key={line.lang}
            type="button"
            lang={line.lang}
            aria-pressed={line === picked}
            onClick={() => setPicked(line)}
            className="min-h-11 cursor-pointer rounded-full border border-paper/40 px-5 font-semibold aria-pressed:border-sign aria-pressed:bg-sign aria-pressed:text-ink"
          >
            {line.label}
          </button>
        ))}
      </div>

      <div className="mt-8">
        <div className="flex justify-between font-semibold">
          <span>His trust in you</span>
          <span>40 of 100</span>
        </div>
        <div className="mt-2 h-3 overflow-hidden rounded-full bg-paper/20" aria-hidden="true">
          <div className="trust-fill h-full w-2/5 rounded-full bg-sign" />
        </div>
        <p className="mt-2 text-paper/75">Good questions raise it. Pushing him drops it.</p>
      </div>
    </div>
  );
}
