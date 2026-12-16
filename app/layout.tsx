import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Food reconciliation",
  description: "Check store worksheets against SCC data. Everything stays in your browser.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
