/** The screen's sentences in the language chosen for this page load. */
import { lang } from "../lib/lang";
import { en } from "./en";
import { ko } from "./ko";
import type { Copy } from "./types";

export const tx: Copy = lang === "en" ? en : ko;
