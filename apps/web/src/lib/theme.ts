/**
 * Which colour set the page wears. The choice lives in the engine settings; the browser keeps a copy only so the next
 * page load can dress before it paints.
 */
export type ThemeChoice = "system" | "light" | "dark";

export const THEME_CHOICES: ThemeChoice[] = ["system", "light", "dark"];
export const THEME_KEY = "agentloom-theme";

declare global {
  interface Window {
    /** Defined by `themeScript`: wear this choice now and remember it for the next load. */
    __setTheme?: (choice: ThemeChoice) => void;
  }
}

/**
 * Runs in <head>, before anything is drawn. A browser with no copy yet asks the engine once, synchronously, so that
 * a saved "dark" never shows up as a white flash. With the engine off it follows the computer.
 */
export const themeScript = (engineUrl: string) => `(function () {
  var root = document.documentElement, system = window.matchMedia("(prefers-color-scheme: dark)"), choice = null;
  var key = ${JSON.stringify(THEME_KEY)};
  function keep() { try { localStorage.setItem(key, choice); } catch (e) {} }
  function wear() { root.dataset.theme = choice === "light" || choice === "dark" ? choice : system.matches ? "dark" : "light"; }
  try { choice = localStorage.getItem(key); } catch (e) {}
  if (!choice) {
    try {
      var request = new XMLHttpRequest();
      request.open("GET", ${JSON.stringify(`${engineUrl}/settings`)}, false);
      request.send();
      if (request.status === 200) { choice = JSON.parse(request.responseText).theme || "system"; keep(); }
    } catch (e) {}
  }
  wear();
  system.addEventListener("change", wear);
  window.__setTheme = function (next) { choice = next; keep(); wear(); };
})();`;
