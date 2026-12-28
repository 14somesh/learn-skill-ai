"use client";

// Landing page hero: the buyer picks up, in the language you choose, and the waveform speaks the line.
import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { MicIcon } from "@/components/Icons";
import Waveform from "@/components/Waveform";

const LINES = [
  { lang: "hi", label: "हिन्दी", text: "हाँ, बोलिए? कौन बोल रहा है?" },
  { lang: "mr", label: "मराठी", text: "हां, बोला? कोण बोलतंय?" },
  { lang: "en", label: "English", text: "Yes, hello? Who is this?" },
];

export default function BuyerPickup() {
  const [picked, setPicked] = useState(LINES[0]);
  const spokeAt = useRef(0);

  // A burst the length of the line, then a quiet room
  const level = useCallback(() => {
    const now = performance.now();
    if (!spokeAt.current) spokeAt.current = now;
    const t = (now - spokeAt.current) / 1000;
    const word = 0.55 + 0.45 * Math.sin(t * 9) * Math.sin(t * 2.3 + 1);
    return t < 2.6 ? word : 0.32 + 0.14 * Math.sin(t * 1.4);
  }, []);

  return (
    <div className="flex flex-1 flex-col">
      <div className="mx-auto w-full max-w-7xl px-6 sm:px-10">
        <p className="text-mist">Rajesh picks up the phone</p>
        <p lang={picked.lang} aria-live="polite" className="display mt-1 text-2xl text-cyan sm:text-3xl">{picked.text}</p>
      </div>

      <Waveform level={level} className="my-4 min-h-32 flex-1 basis-40 sm:min-h-40" />

      <div className="mx-auto grid w-full max-w-7xl items-center gap-x-6 gap-y-7 px-6 pb-8 sm:px-10 md:grid-cols-[1fr_auto_1fr]">
        <div className="order-2 flex justify-center gap-2 md:order-1 md:justify-start" role="group" aria-label="Hear him in">
          {LINES.map((line) => (
            <button
              key={line.lang}
              type="button"
              lang={line.lang}
              aria-pressed={line === picked}
              onClick={() => {
                setPicked(line);
                spokeAt.current = 0;
              }}
              className="min-h-11 cursor-pointer rounded-full px-4 font-medium text-mist hover:text-paper aria-pressed:bg-raised aria-pressed:text-cyan"
            >
              {line.label}
            </button>
          ))}
        </div>
        <Link href="/practice" className="group order-1 flex flex-col items-center gap-3 rounded-3xl md:order-2">
          <span className="orb"><MicIcon /></span>
          <span className="text-lg font-semibold">Start a practice call</span>
        </Link>
        <p className="order-3 hidden text-right text-mist md:block">You will need a microphone.</p>
      </div>
    </div>
  );
}
