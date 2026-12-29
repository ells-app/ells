/** Korean particles after a name, chosen by how the name ends when read aloud. */
import { lang } from "./lang";

export type Pair = "이/가" | "은/는" | "을/를" | "와/과" | "로/으로";

/** How the last sound ends: open, ㄹ, or another consonant. */
type End = "open" | "rieul" | "closed";

// 영 일 이 삼 사 오 육 칠 팔 구 (a trailing 0 is 영, 십, 백 or 천: all closed)
const DIGITS: End[] = ["closed", "rieul", "open", "closed", "open", "open", "closed", "rieul", "rieul", "open"];

function ending(word: string): End {
  // A remark in brackets and trailing punctuation are not read: "답 (answer)" ends like "답".
  const text = word.replace(/\([^)]*\)\s*$/, "").replace(/[^\p{L}\p{N}]+$/u, "");
  const last = text.slice(-1);
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    const final = (code - 0xac00) % 28;
    return final === 0 ? "open" : final === 8 ? "rieul" : "closed";
  }
  if (/\d/.test(last)) return DIGITS[Number(last)];
  const english = text.match(/[A-Za-z]+$/)?.[0];
  if (!english) return "open"; // unknown: the form without a final consonant
  // Capitals are spelled out (엘, 알, 엠, 엔); words are read as a whole ("Claude" 클로드, "model" 모델).
  if (english === english.toUpperCase()) return /[LR]$/.test(english) ? "rieul" : /[MN]$/.test(english) ? "closed" : "open";
  if (/l$/i.test(english)) return "rieul";
  return /(m|n|ng)$/i.test(english) ? "closed" : "open";
}

export function particle(word: string, pair: Pair): string {
  if (lang === "en") return ""; // English sentences take no particle
  const end = ending(word);
  const [a, b] = pair.split("/");
  if (pair === "로/으로") return end === "closed" ? b : a;
  if (pair === "와/과") return end === "open" ? a : b;
  return end === "open" ? b : a; // 이/가, 은/는, 을/를: the first follows a consonant
}

export const josa = (word: string, pair: Pair): string => `${word}${particle(word, pair)}`;
