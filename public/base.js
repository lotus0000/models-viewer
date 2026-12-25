// What every part of the page shares: this browser's settings, words in the chosen language, sizes in the chosen unit.
export const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
export const store = { // storage may be blocked: then nothing is remembered, and everything else still works
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* not remembered */ } },
  drop(test) { try { for (const k of Object.keys(localStorage)) if (test(k)) localStorage.removeItem(k); } catch { /* nothing kept */ } },
};
const one = (key, all) => (all.includes(store.get(key)) ? store.get(key) : all[0]); // the first is the usual one
// Chinese, unless the server left the choice to the browser (started with one command).
const english = document.documentElement.dataset.lang === "auto" && !/^zh\b/i.test(navigator.language);
export const lang = one("lang", english ? ["en", "zh"] : ["zh", "en"]), unit = one("unit", ["cm", "mm", "m"]);

// Chinese is written in the code. Other languages look it up: `words` for the page, `server` for what the server sends.
const { words, server } = lang === "en" ? await import("/en.js") : { words: {}, server: {} };
const fill = (text, values) => text.replace(/\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g, (_, k, single, many) => (many === undefined ? values[k] : Number(values[k]) === 1 ? single : many));
export const t = (text, values = {}) => fill(Object.hasOwn(words, text) ? words[text] : text, values);
export const learn = (names) => { if (lang === "en") Object.assign(server, names); };
export function said(text) {
  if (lang === "zh" || !text) return text;
  if (Object.hasOwn(server, text)) return server[text];
  for (const [zh, en] of Object.entries(server)) {
    if (!zh.includes("{x}")) continue;
    const [before, after] = zh.split("{x}");
    if (text.startsWith(before) && text.endsWith(after) && text.length > before.length + after.length) return fill(en, { x: said(text.slice(before.length, text.length - after.length)) });
  }
  return text; // names and notes people wrote stay as they are
}
// The words already in index.html.
export function translate(root) {
  if (lang === "zh") return;
  document.documentElement.lang = lang;
  const put = (text) => { const key = text.match(/^快速鍵 (.)$/)?.[1]; return key ? t("快速鍵 {key}", { key }) : t(text); };
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (walk.currentNode.data.trim()) walk.currentNode.data = put(walk.currentNode.data.trim());
  for (const e of root.querySelectorAll("[title],[aria-label],[placeholder]")) for (const a of ["title", "aria-label", "placeholder"]) if (e.hasAttribute(a)) e.setAttribute(a, put(e.getAttribute(a)));
  document.title = t(document.title);
}

// Models are in mm. `digits` is for cm; the other units show the same precision.
const UNITS = { mm: [1, -1], cm: [10, 0], m: [1000, 2] };
export const len = (mm, digits = 3) => (mm / UNITS[unit][0]).toFixed(digits + UNITS[unit][1]);
export const sized = (mm, digits) => `${len(mm, digits)} ${unit}`;
export const when = (at) => new Date(at).toLocaleString(lang === "en" ? "en-GB" : "zh-TW", { month: lang === "en" ? "short" : "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
