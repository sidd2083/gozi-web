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
  title: "Gozi — Quick Commerce & Food Delivery in Hetauda, Nepal",
  description:
    "Gozi is a quick-commerce and food delivery app currently operating in Hetauda, Nepal. Order groceries, snacks, daily essentials, and fresh meals delivered fast to your doorstep.",
  icons: { icon: "/gozi-logo.png" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={plusJakarta.variable}>
      <body className="font-sans antialiased bg-white text-[#141816]">
        {children}
      </body>
    </html>
  );
}
