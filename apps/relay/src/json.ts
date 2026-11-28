// SPDX-License-Identifier: MIT
/** JSON helpers: bigints are always serialised as base-10 strings (SPEC §5 wire convention). */

export function toJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
}

/** Narrow an unknown JSON body to a plain object, or throw with `what` in the message. */
export function asObject(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(`${what}: expected a JSON object`);
  }
  return value as Record<string, unknown>;
}

/** Reject keys outside `allowed` (strict bodies: a typo must not be silently ignored). */
export function onlyKeys(obj: Record<string, unknown>, allowed: readonly string[], what: string): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) throw new TypeError(`${what}: unknown field ${k}`);
  }
}
