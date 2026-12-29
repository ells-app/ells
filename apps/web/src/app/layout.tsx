import type { Metadata } from "next";
import { Suspense } from "react";
import { LangGate } from "@/components/LangGate";
import { Tutorial } from "@/components/Tutorial";
import "./globals.css";
import { ENGINE_URL } from "@/lib/engineUrl";
import { themeScript } from "@/lib/theme";

export const metadata: Metadata = {
  // No description: the exported HTML is written before the language is known.
  title: "ells",
};

// Fonts come from the local system stack (see globals.css): no network at dev/build time.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The head script sets data-theme before React takes over.
    <html lang="ko" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript(ENGINE_URL) }} />
      </head>
      <body className="h-full"><LangGate>{children}<Suspense><Tutorial /></Suspense></LangGate></body>
    </html>
  );
}
