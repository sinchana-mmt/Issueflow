"use client";

import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/ui";

export const THEME_KEY = "issueflow-theme";

/**
 * Light/dark switch.
 *
 * The current theme lives in one place only: the `dark` class on <html>, set
 * before first paint by the script in the root layout. This button reads that
 * class when clicked and swaps its own icon through the `dark:` variant, so it
 * holds no React state and cannot disagree with the server-rendered markup.
 */
export function ThemeToggle({ className }: { className?: string }) {
  return (
    <button
      type="button"
      aria-label="Toggle dark mode"
      title="Toggle dark mode"
      onClick={() => {
        const root = document.documentElement;
        const dark = root.classList.toggle("dark");
        try {
          window.localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
        } catch {
          // Private browsing can refuse storage; the theme still applies for this visit.
        }
      }}
      className={cn(
        "inline-grid h-9 w-9 place-items-center rounded-[10px] border border-line text-muted transition hover:bg-panel-2 hover:text-ink",
        className,
      )}
    >
      <Moon size={17} className="block dark:hidden" />
      <Sun size={17} className="hidden dark:block" />
    </button>
  );
}
