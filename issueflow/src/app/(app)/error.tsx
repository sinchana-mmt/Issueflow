"use client";

export default function AppError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="rounded-md border border-line bg-panel p-4">
      <h2 className="text-sm font-medium">Something went wrong</h2>
      <p className="mt-1 text-sm text-muted">{error.message || "Try the action again."}</p>
      <button className="mt-3 h-9 rounded-md bg-accent px-3 text-sm text-on-accent" onClick={reset}>Try again</button>
    </div>
  );
}
