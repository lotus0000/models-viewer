// Settings for this browser. The page starts again after a change, so every word and number follows.
import { el, lang, store, t, unit } from "/base.js";

const box = document.querySelector("#settings");
const PREFERENCES = new Set(["lang", "unit", "color", "colorsOpen", "viewsOpen", "infoOpen", "folders"]);
// `unsaved` tells whether starting again would lose something typed or marked.
export function openSettings(unsaved) {
  const apply = (change) => {
    if (unsaved() && !confirm(t("還沒存的標記和文字會不見，要繼續嗎？"))) return false;
    change();
    try { sessionStorage.setItem("settings", "1"); } catch { /* it stays closed after the restart */ }
    location.reload();
    return true;
  };
  const choice = (key, label, now, options) => {
    const s = el("select", { id: `set-${key}` }, ...options.map(([value, textContent]) => el("option", { value, textContent, selected: value === now })));
    s.onchange = () => { if (!apply(() => store.set(key, s.value))) s.value = now; };
    return el("label", {}, el("span", { textContent: label }), s);
  };
  const reset = (id, label, note, test) => el("div", {}, el("small", { textContent: note }), el("button", { id, type: "button", textContent: label, onclick: () => apply(() => store.drop(test)) }));
  box.replaceChildren(
    el("header", {}, el("strong", { textContent: t("設定") }), el("button", { textContent: t("關閉"), onclick: () => box.close() })),
    choice("lang", t("語言"), lang, [["zh", "繁體中文"], ["en", "English"]]),
    choice("unit", t("尺寸單位"), unit, [["mm", t("公釐 mm")], ["cm", t("公分 cm")], ["m", t("公尺 m")]]),
    el("small", { textContent: t("層高和「調整尺寸」固定用 mm，和切片軟體、設計檔一致。") }),
    el("h2", { textContent: t("重置") }),
    reset("reset", t("恢復預設"), t("語言、單位、各模型顏色和展開的選單"), (k) => PREFERENCES.has(k) || k.startsWith("color:")),
    reset("clear", t("清除暫存"), t("縮圖和上次試調的尺寸，縮圖會自動重畫"), (k) => /^(thumb|tune):/.test(k)),
    el("small", { textContent: t("設定只存在這個瀏覽器。重置不會動到模型、任務、標記和列印紀錄。") }));
  if (!box.open) box.showModal();
}
export function reopenSettings(unsaved) {
  try { if (!sessionStorage.getItem("settings")) return; sessionStorage.removeItem("settings"); } catch { return; }
  openSettings(unsaved);
}
