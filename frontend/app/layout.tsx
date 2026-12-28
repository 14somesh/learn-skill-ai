import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";
import "./globals.css";

// One family for Latin and Devanagari, so mixed Hindi and English lines match
const poppins = Poppins({ variable: "--font-poppins", subsets: ["latin", "devanagari"], weight: ["400", "500", "600"] });

export const viewport: Viewport = { themeColor: "#231c4a", viewportFit: "cover" };

export const metadata: Metadata = {
  title: "Learn Skill AI: practise sales calls out loud",
  description: "Practise sales calls with an AI buyer in Hindi, Marathi and English. Built with Sarvam AI.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${poppins.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
