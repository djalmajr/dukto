declare module "bun:test" {
  interface Expectation<T = unknown> {
    toBe(expected: T): void;
    toEqual(expected: T): void;
    toBeNull(): void;
    toBeUndefined(): void;
    toBeTrue(): void;
    toBeFalse(): void;
    toContain(expected: unknown): void;
    toMatch(pattern: string | RegExp): void;
    toThrow(message?: string | RegExp | (new (...args: never[]) => Error)): void;
    toBeGreaterThan(expected: number): void;
    toBeLessThanOrEqual(expected: number): void;
    toHaveLength(expected: number): void;
    toBeInstanceOf(ctor: new (...args: never[]) => unknown): void;
    not: Expectation<T>;
  }
  export function describe(name: string, fn: () => void): void;
  export function test(name: string, fn: () => void | Promise<void>): void;
  export function expect<T>(actual: T): Expectation<T>;
}
