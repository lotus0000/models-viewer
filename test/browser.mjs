// The hidden Chrome of the tests, and one limit for everything they wait for in it.
import puppeteer from "puppeteer-core";
import { CHROME_ARGS, findChrome } from "../shot.mjs";

// Only for a Chrome or a page that hangs: a wait ends as soon as the thing is there. A fresh, busy Windows machine on GitHub once needed
// more than 30 seconds to start Chrome, where 5 are usual.
export const LIMIT = 120000;
// Once a wait has taken all of that, something is broken and not slow. The rest of the test file then waits no longer than this each time,
// or a broken page would take half an hour to say so.
const BROKEN = 8000;
let broken = false;
const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(1)} s`;

export async function startChrome() {
  const began = Date.now();
  try {
    return await puppeteer.launch({ executablePath: findChrome(), headless: true, timeout: LIMIT, args: ["--use-angle=swiftshader", ...CHROME_ARGS] });
  } catch (e) { throw new Error(`Chrome did not start, after ${seconds(began)}: ${e.message}`, { cause: e }); }
}
/** A page with a profile of its own. When a wait in it fails, the message says what the page shows and which errors it had. */
export async function openPage(browser) {
  const page = await (await browser.createBrowserContext()).newPage(), errors = [];
  page.setDefaultTimeout(LIMIT);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  const state = () => page.evaluate(() => `${location.href}, ${document.readyState}, title "${document.title}", ${document.querySelectorAll("#list button").length} models in the list, info "${document.querySelector("#info")?.textContent.slice(0, 200)}"`);
  const explained = (name, real) => async (...given) => {
    const began = Date.now();
    if (broken) page.setDefaultTimeout(BROKEN);
    try { return await real(...given); } catch (e) {
      if (e.explained) throw e;
      broken ||= Date.now() - began >= LIMIT;
      const shows = await Promise.race([state(), new Promise((r) => setTimeout(r, 5000, "no answer"))]).catch((x) => x.message);
      throw Object.assign(new Error(`${name} failed after ${seconds(began)}: ${e.message}\nIt waited for: ${given.map(String).join(", ").slice(0, 400)}\nThe page: ${shows}\nIts errors: ${errors.join(" | ") || "none"}`, { cause: e }), { explained: true });
    }
  };
  for (const name of ["goto", "reload", "waitForNavigation", "waitForSelector"]) page[name] = explained(name, page[name].bind(page));
  const wait = page.waitForFunction.bind(page);
  // Looks by the clock: a page that draws nothing for a while has no frames to look at.
  page.waitForFunction = explained("waitForFunction", (f, options, ...args) => wait(f, { polling: 50, ...options }, ...args));
  return page;
}
