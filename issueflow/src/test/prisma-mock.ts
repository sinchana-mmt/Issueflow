import { vi, type Mock } from "vitest";

export type PrismaMock = Record<string, Record<string, Mock>> & { $transaction: Mock };

/**
 * A stand-in for the Prisma client: every `prisma.<model>.<method>` is a
 * vi.fn() created on first use, so a test only stubs the calls it cares about.
 * `$transaction` runs the callback against the same mock.
 */
export function createPrismaMock(): PrismaMock {
  const models = new Map<string, Record<string, Mock>>();
  const transaction = vi.fn(async (arg: unknown) => (typeof arg === "function" ? arg(mock) : Promise.all(arg as Promise<unknown>[])));
  const mock = new Proxy({} as PrismaMock, {
    get(_target, name: string) {
      if (name === "$transaction") return transaction;
      let model = models.get(name);
      if (!model) {
        const methods: Record<string, Mock> = {};
        model = new Proxy(methods, {
          get(target, method: string) {
            return (target[method] ??= vi.fn());
          },
        });
        models.set(name, model);
      }
      return model;
    },
  });
  return mock;
}
