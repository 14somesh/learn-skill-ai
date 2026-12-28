import Link from "next/link";
import BuyerPickup from "@/components/BuyerPickup";
import { Brand } from "@/components/Icons";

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
        <header className="px-gutter pt-6">
          <Brand />
        </header>
        <div className="px-gutter pt-10 pb-8 lg:flex lg:items-end lg:justify-between lg:gap-16 lg:pt-12">
          <h1 className="display max-w-4xl text-hero">Practise the call before it counts.</h1>
          <p className="mt-4 max-w-md shrink-0 text-lg text-mist lg:pb-3">
            Sell to an AI buyer out loud, in Hindi, Marathi or English. Find where you lost them and try again.
          </p>
        </div>
        <BuyerPickup />
      </div>

      <section className="on-paper rounded-t-[2.5rem] bg-paper text-deep">
        <div className="px-gutter grid gap-10 py-16 lg:grid-cols-[1fr_1.8fr] lg:grid-rows-[auto_1fr] lg:gap-x-16 lg:gap-y-8 lg:py-24">
          <h2 className="display text-title text-iris">How a practice call goes</h2>
          <ol className="grid gap-x-12 gap-y-10 sm:grid-cols-2 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            {STEPS.map(([title, detail], i) => (
              <li key={title}>
                <span className="grid size-11 place-items-center rounded-full bg-night text-lg font-semibold text-cyan" aria-hidden="true">{i + 1}</span>
                <h3 className="mt-4 text-xl font-semibold">{title}</h3>
                <p className="mt-1 text-lg text-[#544d80]">{detail}</p>
              </li>
            ))}
          </ol>
          <Link href="/practice" className="btn bg-iris text-paper hover:bg-night sm:justify-self-start lg:self-start">Choose your call</Link>
        </div>
      </section>

      <footer className="bg-paper text-[#544d80]">
        <p className="px-gutter pb-10">Built with Sarvam AI for Hindi, Marathi and English calls.</p>
      </footer>
    </main>
  );
}
