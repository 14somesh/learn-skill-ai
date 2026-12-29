import Link from "next/link";
import { Brand, PoweredBy } from "@/components/Icons";

export default function NotFound() {
  return (
    <main className="px-gutter flex min-h-dvh flex-col py-6">
      <Link href="/" className="-my-2 inline-flex self-start rounded-lg py-2"><Brand /></Link>
      <div className="my-auto py-12">
        <h1 className="display text-title">There is no page here</h1>
        <p className="mt-3 max-w-md text-lg text-mist">The link may be old or mistyped. You can still start a practice call.</p>
        <Link href="/practice" className="btn btn-primary mt-8">Choose your call</Link>
      </div>
      <PoweredBy className="text-mist" />
    </main>
  );
}
