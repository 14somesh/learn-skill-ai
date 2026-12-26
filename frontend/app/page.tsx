import Link from "next/link";
import BuyerPickup from "@/components/BuyerPickup";

const STEPS = [
  ["Meet your buyer", "See who they are, what you are selling and what counts as a win."],
  ["Make the call", "Speak the way you would on a real call. They object, and they can hang up."],
  ["Read your report", "Scores for opening, discovery, pitch, objections and close, with better lines to say."],
  ["Retry from where it slipped", "Go back to that moment with the same trust, then compare before and after."],
];

export default function Home() {
  return (
    <main>
      <div className="bg-sign">
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          <p className="py-5 text-xl font-extrabold">Learn Skill AI</p>

          <div className="grid items-center gap-10 pt-6 pb-14 lg:grid-cols-2 lg:gap-14 lg:pt-10 lg:pb-24">
            <div>
              <h1 className="display text-6xl sm:text-7xl lg:text-8xl">Practise the call before it counts.</h1>
              <p className="mt-6 max-w-md text-xl">
                Sell to an AI buyer out loud, in Hindi, Marathi or English. Find where you lost the buyer and try again.
              </p>
              <Link href="/practice" className="btn btn-primary mt-8">
                Start a practice call
              </Link>
              <p className="mt-3">You will need a microphone.</p>
            </div>
            <BuyerPickup />
          </div>
        </div>
      </div>

      <section className="mx-auto max-w-6xl px-5 py-16 sm:px-8 lg:py-24">
        <h2 className="display text-4xl sm:text-5xl">How a practice call goes</h2>
        <ol className="mt-8 max-w-3xl">
          {STEPS.map(([title, detail], i) => (
            <li key={title} className="flex gap-5 border-t border-line py-6">
              <span className="display w-8 shrink-0 text-4xl" aria-hidden="true">
                {i + 1}
              </span>
              <div>
                <h3 className="text-2xl font-bold">{title}</h3>
                <p className="mt-1 text-lg text-muted">{detail}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <footer className="bg-ink py-8 text-paper">
        <p className="mx-auto max-w-6xl px-5 sm:px-8">Built with Sarvam AI for Hindi, Marathi and English calls.</p>
      </footer>
    </main>
  );
}
