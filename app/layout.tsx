import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Web Template",
  description: "Starter template for Anthony Jimenez web builds.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
