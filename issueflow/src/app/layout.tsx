import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: { default: "IssueFlow", template: "%s · IssueFlow" },
  description: "Your work. Your issues. Your control.",
};

// Runs before first paint so a dark-mode visitor never sees a light flash.
// Must stay in step with THEME_KEY in components/theme-toggle.tsx.
const themeScript = `(function(){try{var t=localStorage.getItem("issueflow-theme");if(!t){t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"}if(t==="dark"){document.documentElement.classList.add("dark")}}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} h-full`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full bg-canvas text-ink antialiased">{children}</body>
    </html>
  );
}
