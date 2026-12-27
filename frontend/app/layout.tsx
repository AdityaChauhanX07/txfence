import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";

// The files Google serves for Latin text. They are kept here because the build failed
// whenever Google answered with an address that Next.js cannot read.
const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  weight: "100 900",
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-latin.woff2",
  weight: "100 800",
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "txfence",
  description:
    "txfence checks what a transaction really does before an autonomous agent sends it. Beta, not audited, for Ethereum-type chains.",
  keywords: [
    "AI agents",
    "policy enforcement",
    "agent safety",
    "autonomous agents",
    "LLM guardrails",
    "agent governance",
    "txfence",
  ],
  openGraph: {
    title: "txfence: checks transactions before an agent sends them",
    description:
      "txfence checks what a transaction really does before an autonomous agent sends it. Beta, not audited, for Ethereum-type chains.",
    url: "https://txfence.vercel.app",
    siteName: "txfence",
    type: "website",
    images: [{ url: "https://txfence.vercel.app/og-image.png", width: 1200, height: 630 }],
  },
  twitter: {
    card: "summary_large_image",
    title: "txfence: checks transactions before an agent sends them",
    description:
      "txfence checks what a transaction really does before an autonomous agent sends it. Beta, not audited, for Ethereum-type chains.",
    creator: "@txfence",
    images: ["https://txfence.vercel.app/og-image.png"],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`dark ${inter.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body>{children}</body>
    </html>
  );
}
