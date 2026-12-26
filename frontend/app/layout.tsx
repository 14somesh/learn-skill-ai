import type { Metadata } from "next";
import { Anek_Devanagari } from "next/font/google";
import "./globals.css";

// One family for Hindi, Marathi and English. "wdth" gives the narrow headline cut.
const anek = Anek_Devanagari({
  variable: "--font-anek",
  subsets: ["latin", "devanagari"],
  axes: ["wdth"],
});

export const metadata: Metadata = {
  title: "Learn Skill AI: practise sales calls out loud",
  description: "Practise sales calls with an AI buyer in Hindi, Marathi and English. Built with Sarvam AI.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${anek.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
