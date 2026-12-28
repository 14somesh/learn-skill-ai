import Link from "next/link";
import BuyerPickup from "@/components/BuyerPickup";

const STEPS = [
  ["Meet your buyer", "See who they are, what you are selling and what counts as a win."],
  ["Make the call", "Speak the way you would on a real call. They have doubts, and they can hang up."],
  ["Read your report", "A score and up to four things to work on, each with a line you could say."],
  ["Retry from where it slipped", "Go back to that moment with the same trust, then compare before and after."],
];

export default function Home() {
  return (
    <main>
      <div className="flex min-h-svh flex-col">
        <header className="mx-auto w-full max-w-7xl px-6 pt-6 sm:px-10">
          <p className="text-lg font-semibold">Learn Skill AI</p>
        </header>
        <div className="mx-auto w-full max-w-7xl px-6 pt-8 pb-8 sm:px-10 lg:flex lg:items-end lg:justify-between lg:gap-16 lg:pt-12">
          <h1 className="display max-w-3xl text-[2.6rem] sm:text-6xl xl:text-7xl">Practise the call before it counts.</h1>
          <p className="mt-4 max-w-md text-lg text-mist lg:pb-2">
            Sell to an AI buyer out loud, in Hindi, Marathi or English. Find where you lost them and try again.
          </p>
        </div>
        <BuyerPickup />
      </div>

      <section className="on-paper rounded-t-[2.5rem] bg-paper text-deep">
        <div className="mx-auto grid max-w-7xl gap-10 px-6 py-16 sm:px-10 lg:grid-cols-[1fr_1.6fr] lg:gap-16 lg:py-24">
          <div>
            <h2 className="display text-4xl text-iris sm:text-5xl">How a practice call goes</h2>
            <Link href="/practice" className="btn mt-8 bg-iris text-paper hover:bg-night">Choose your call</Link>
          </div>
          <ol className="grid gap-x-12 gap-y-10 sm:grid-cols-2">
            {STEPS.map(([title, detail], i) => (
              <li key={title}>
                <span className="grid size-11 place-items-center rounded-full bg-night text-lg font-semibold text-cyan" aria-hidden="true">{i + 1}</span>
                <h3 className="mt-4 text-xl font-semibold">{title}</h3>
                <p className="mt-1 text-lg text-[#544d80]">{detail}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <footer className="bg-paper text-[#544d80]">
        <p className="mx-auto max-w-7xl px-6 pb-10 sm:px-10">Built with Sarvam AI for Hindi, Marathi and English calls.</p>
      </footer>
    </main>
  );
}
