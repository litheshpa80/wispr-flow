import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Awaaz Dukaan — Voice-First Digital Storefront",
  description:
    "Voice-first digital storefront for small Indian businesses in Kannada, Hindi, and Tamil.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
