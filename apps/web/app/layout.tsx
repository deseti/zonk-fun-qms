import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://zonk.fun"),
  title: "Zonk.fun | Create and Trade on QMS Testnet",
  description:
    "Create fixed-supply tokens and trade through on-chain bonding curves on QMS Testnet.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "Zonk.fun | Create and Trade on QMS Testnet",
    description:
      "Create fixed-supply tokens and trade through on-chain bonding curves on QMS Testnet.",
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
