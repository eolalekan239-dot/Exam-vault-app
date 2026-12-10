/**
 * Checks for what SchoolVault AI sends to the app's tools, and the JSON the tools send back.
 * A model can send input that doesn't match the schema, so every tool checks its input with
 * these before it does anything; a BadInput goes back to the model to correct.
 */

/** Tool results stay under this size; lists are cut and say so. */
export const MAX_RESULT = 12_000;

export class BadInput extends Error {}

export type Input = Record<string, unknown>;

/* ------------------------------------------------------------ schemas */

export const obj = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object' as const,
  properties,
  required,
  additionalProperties: false,
});
export const str = (description: string) => ({ type: 'string', description });
export const oneOf = (values: readonly string[], description: string) => ({ type: 'string', enum: [...values], description });
export const bool = (description: string) => ({ type: 'boolean', description });

/* ------------------------------------------------------------ input checks */

export function text(input: Input, key: string, max: number, required: true): string;
export function text(input: Input, key: string, max: number, required?: false): string | undefined;
export function text(input: Input, key: string, max: number, required = false) {
  const value = input[key];
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    if (required) throw new BadInput(`"${key}" is required.`);
    return undefined;
  }
  if (typeof value !== 'string') throw new BadInput(`"${key}" must be text.`);
  if (value.length > max) throw new BadInput(`"${key}" is too long (at most ${max} characters).`);
  return value.trim();
}

export function choice<T extends string>(input: Input, key: string, values: readonly T[]): T {
  const value = input[key];
  if (typeof value !== 'string' || !values.includes(value as T)) throw new BadInput(`"${key}" must be one of: ${values.join(', ')}.`);
  return value as T;
}

/** An optional choice: undefined when it's left out. */
export function maybeChoice<T extends string>(input: Input, key: string, values: readonly T[]): T | undefined {
  const value = input[key];
  if (value === undefined || value === null || value === '') return undefined;
  return choice(input, key, values);
}

export function integer(input: Input, key: string, min: number, max: number, required = false): number | undefined {
  const value = input[key];
  if (value === undefined || value === null) {
    if (required) throw new BadInput(`"${key}" is required.`);
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new BadInput(`"${key}" must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

export function flag(input: Input, key: string, fallback: boolean): boolean {
  const value = input[key];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') throw new BadInput(`"${key}" must be true or false.`);
  return value;
}

/** A list of short texts, like ids. */
export function textList(input: Input, key: string, max: number): string[] | undefined {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) throw new BadInput(`"${key}" must be a list of text.`);
  if (value.length > max) throw new BadInput(`"${key}" can have at most ${max} items.`);
  return [...new Set((value as string[]).map((v) => v.trim()).filter(Boolean))];
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function time(input: Input, key: string, required: boolean) {
  const value = text(input, key, 5, required as false);
  if (value === undefined) return undefined;
  const padded = /^\d:\d\d$/.test(value) ? `0${value}` : value;
  if (!TIME.test(padded)) throw new BadInput(`"${key}" must be a 24-hour time like 09:00 or 14:30.`);
  return padded;
}

/* ------------------------------------------------------------ output */

export const clip = (value: string | undefined, max: number) => {
  const flat = (value ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** JSON for the model, cut to size: the longest list is shortened until it fits. */
export function json(value: unknown): string {
  let out = JSON.stringify(value);
  if (out.length <= MAX_RESULT) return out;
  const copy = JSON.parse(out) as Record<string, unknown>;
  for (let i = 0; i < 12 && out.length > MAX_RESULT; i++) {
    const longest = Object.entries(copy)
      .filter(([, v]) => Array.isArray(v) && v.length > 1)
      .sort((a, b) => JSON.stringify(b[1]).length - JSON.stringify(a[1]).length)[0];
    if (!longest) break;
    const list = longest[1] as unknown[];
    copy[longest[0]] = list.slice(0, Math.max(1, Math.floor(list.length / 2)));
    copy.note = 'Some lists were shortened to fit. Use search or read_item for the rest.';
    out = JSON.stringify(copy);
  }
  return out.length <= MAX_RESULT ? out : `${out.slice(0, MAX_RESULT)}…`;
}
