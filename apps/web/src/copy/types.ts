/**
 * What a translation must look like, checked by the type checker against ko.ts: the same keys, sentences where
 * sentences are, and functions that take the same number of values.
 */
import type { ko } from "./ko";
import type { en } from "./en";

export type Copy = Shape<typeof ko>;

type Shape<T> = T extends (...args: infer A) => unknown ? (...args: A) => string : T extends RegExp ? RegExp : T extends object ? { [K in keyof T]: Shape<T[K]> } : string;

/** The paths where a translation takes another number of values than the Korean sentence does. */
type ArityMismatch<K, E, Path extends string = ""> = K extends (...args: infer A) => unknown
  ? E extends (...args: infer B) => unknown
    ? A["length"] extends B["length"] ? (B["length"] extends A["length"] ? never : Path) : Path
    : Path
  : K extends object
    ? { [P in keyof K & string]: ArityMismatch<K[P], P extends keyof E ? E[P] : never, `${Path}.${P}`> }[keyof K & string]
    : never;

type Expect<T extends never> = T;
/** Fails to compile, naming the key, when an English function takes more or fewer values than the Korean one. */
export type CheckedArity = Expect<ArityMismatch<typeof ko, typeof en>>;
