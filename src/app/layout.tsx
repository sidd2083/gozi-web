import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Gozi - Fast Delivery in Hetauda | Groceries, Snacks & More",
  description:
    "Gozi delivers groceries, snacks, cold drinks, beverages, and daily essentials to your doorstep in Hetauda, Nepal. Fast. Fresh. Reliable.",
  icons: { icon: "/gozi-logo.png" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={plusJakarta.variable}>
      <body className={`${plusJakarta.className} antialiased text-slate-900 bg-slate-50`}>
        {children}
      </body>
    </html>
  );
}
