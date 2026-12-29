/**
 * Which language the screens speak. The choice (auto, ko, en) lives in the engine settings; "auto" follows the
 * Windows language. It is settled once, when this module is first loaded in the browser, because sentences are
 * read at import all over the app. Changing it in the settings screen reloads the page.
 */
import { ENGINE_URL } from "./engineUrl";

export type Lang = "ko" | "en";
export type LanguageChoice = "auto" | Lang;

export const LANGUAGE_CHOICES: LanguageChoice[] = ["auto", "ko", "en"];
export const LANG_KEY = "agentloom-lang";

const known = (value: unknown): value is Lang => value === "ko" || value === "en";

/**
 * Asks the engine once, synchronously. With the engine off it uses the copy from the last load, and before there
 * is one, the browser's language (WebView2 takes it from Windows).
 */
function detect(): Lang {
  let found: unknown = null;
  try {
    const request = new XMLHttpRequest();
    request.open("GET", `${ENGINE_URL}/language`, false);
    request.send();
    if (request.status === 200) {
      found = JSON.parse(request.responseText).language;
      if (known(found)) localStorage.setItem(LANG_KEY, found);
    }
  } catch {}
  if (!known(found)) {
    try {
      found = localStorage.getItem(LANG_KEY);
    } catch {}
  }
  return known(found) ? found : /^ko/i.test(navigator.language || "") ? "ko" : "en";
}

/** Korean outside a browser, so the tests and the static export read the reference copy. */
export const lang: Lang = typeof window === "undefined" || typeof XMLHttpRequest === "undefined" ? "ko" : detect();

if (typeof document !== "undefined" && document.documentElement) document.documentElement.lang = lang;
