import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://zonk.fun"),
  title: "Zonk.fun | QMS Testnet",
  description:
    "An informational preview of Zonk.fun, an experimental on-chain project on QMS Testnet.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "Zonk.fun | QMS Testnet",
    description:
      "An informational preview of Zonk.fun, an experimental on-chain project on QMS Testnet.",
    url: "https://zonk.fun",
    siteName: "Zonk.fun",
    type: "website",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
