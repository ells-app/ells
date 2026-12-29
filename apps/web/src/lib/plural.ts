/** English number words for the English copy. Korean needs none of this. */

/** The word alone, singular for exactly one: plural(2, "run", "runs") -> "runs". */
export const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** The number and its word: count(1, "run") -> "1 run". */
export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${plural(n, one, many)}`;
