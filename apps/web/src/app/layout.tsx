import type { Metadata } from "next";
import { Suspense } from "react";
import { Tutorial } from "@/components/Tutorial";
import "./globals.css";
import { ENGINE_URL } from "@/lib/api";
import { themeScript } from "@/lib/theme";
import { ko } from "../copy/ko";

export const metadata: Metadata = {
  title: "ells",
  description: ko.layout.metadataDescription,
};

// Fonts come from the local system stack (see globals.css): no network at dev/build time.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The head script sets data-theme before React takes over.
    <html lang="ko" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript(ENGINE_URL) }} />
      </head>
      <body className="h-full">{children}<Suspense><Tutorial /></Suspense></body>
    </html>
  );
}
