export const BUILD_ONLY_SECRET = "build-only-secret-override-at-runtime-32ch";

type Env = Record<string, string | undefined>;

export function secretProblem(secret: string | undefined): string | null {
  if (!secret) return "BETTER_AUTH_SECRET is not set";
  if (secret.length < 32) return "BETTER_AUTH_SECRET must be at least 32 characters";
  if (secret.toLowerCase().includes("replace-with")) return "BETTER_AUTH_SECRET is still the placeholder from .env.example";
  if (secret === BUILD_ONLY_SECRET || secret.startsWith("build-only-secret")) return "BETTER_AUTH_SECRET is the public build-time value";
  return null;
}

export function adminPasswordProblem(password: string | undefined): string | null {
  if (password && password.toLowerCase().includes("replace-with")) return "ADMIN_PASSWORD is still the placeholder from .env.example";
  return null;
}

/** Refuses to run a production server or worker with a weak or placeholder signing secret. */
export function assertProductionSecrets(env: Env = process.env) {
  if (env.NODE_ENV !== "production" || env.NEXT_PHASE === "phase-production-build") return;
  const problem = secretProblem(env.BETTER_AUTH_SECRET);
  if (problem) throw new Error(`Refusing to start: ${problem}. Set a random value of 32+ characters in .env.`);
}
