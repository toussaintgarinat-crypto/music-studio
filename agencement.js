/* Atelier modal — agencement de l'interface (chargé en dernier).
   1) Navigation en deux groupes : « Apprendre » (Modes, Harmonie, Grilles, Exercices) et « Ma musique »
      (Morceaux, Partitions, Analyse, Playlist).
   2) Barre du haut (instrument, notation, tonalités) masquée là où elle ne sert pas.
   3) Écran Morceaux : les cartes secondaires (transposer, partager, Drive…) sont repliées. */
(function () {
"use strict";
const $ = id => document.getElementById(id);

const GROUPS = [
  ["Apprendre", [["modes", "Modes"], ["harm", "Harmonie"], ["grid", "Grilles"], ["exo", "Exercices"]]],
  ["Ma musique", [["texte", "📖 Texte"], ["song", "Morceaux"], ["scores", "Partitions"], ["analyse", "Analyse"], ["playlist", "Playlist"]]]
];
const NO_TOP = ["texte", "scores", "analyse", "playlist"];          // onglets où instrument / tonalité ne servent pas
const FOLD = ["Transposer", "Envoyer / recevoir", "Google Drive", "Écrire le thème en texte"]; // cartes repliables de Morceaux
const opened = new Set();                                          // cartes que l'utilisateur a ouvertes

/* Bandeau réduit : deux boutons de groupe ; un appui déroule les onglets du groupe. */
let openGrp = -1;
function drawNav() {
  const nav = $("tabs"); if (!nav) return;
  const gi = GROUPS.findIndex(([, tabs]) => tabs.some(([k]) => k === S.tab));
  const head = GROUPS.map(([nom, tabs], i) => {
    const cur = (tabs.find(([k]) => k === S.tab) || [])[1];
    return `<button class="grp ${i === gi ? "on" : ""} ${i === openGrp ? "open" : ""}" data-grp="${i}">${nom}${cur ? ` · <b>${cur}</b>` : ""} <span>${i === openGrp ? "▴" : "▾"}</span></button>`;
  }).join("");
  const sub = openGrp >= 0
    ? `<div class="subtabs">${GROUPS[openGrp][1].map(([k, t]) => `<button class="${S.tab === k ? "on" : ""}" data-act="tab" data-v="${k}">${t}</button>`).join("")}</div>`
    : "";
  nav.innerHTML = `<div class="grps">${head}</div>${sub}`;
  alignSub();
}
/* le menu déroulé commence à la hauteur du bouton de son groupe (et non tout à gauche) */
function alignSub() {
  const nav = $("tabs"), sub = nav && nav.querySelector(".subtabs"), b = nav && nav.querySelector("button.grp.open"); if (!sub || !b) return;
  sub.style.marginLeft = Math.max(0, b.getBoundingClientRect().left - nav.querySelector(".grps").getBoundingClientRect().left) + "px";
}
window.addEventListener("resize", alignSub);
document.addEventListener("click", ev => {
  const g = ev.target.closest("[data-grp]");
  if (g) { const i = +g.dataset.grp; openGrp = openGrp === i ? -1 : i; drawNav(); return; }
  if (ev.target.closest("#tabs [data-act=tab]")) openGrp = -1;   // l'onglet choisi re-dessine le bandeau, refermé
}, true);

const _renderTop = renderTop;
renderTop = function () {
  _renderTop();
  drawNav();
  saveUi();
  const top = $("top"); if (top) top.style.display = NO_TOP.includes(S.tab) ? "none" : "";
};

/* Replie une carte : son titre devient le résumé d'un <details>. */
function fold(card, key) {
  const h = card.querySelector(":scope > h2"); if (!h) return;
  const d = document.createElement("details");
  d.className = "card fold"; d.dataset.fold = key; d.open = opened.has(key);
  const s = document.createElement("summary"); s.textContent = h.textContent;
  d.appendChild(s); h.remove();
  while (card.firstChild) d.appendChild(card.firstChild);
  card.replaceWith(d);
  d.addEventListener("toggle", () => { d.open ? opened.add(key) : opened.delete(key); });
}

/* Carte « Morceau » : on garde le titre, le nom et le bouton de lecture ; tonalité, tempo, accompagnement et sauvegarde passent dans un volet replié. */
function compactMorceau(p) {
  const c = [...p.children].find(x => x.classList.contains("card") && !x.querySelector("details.setfold") && (x.querySelector(":scope > h2") || {}).textContent === "Morceau" && x.querySelector('[data-act="sname"]'));
  if (!c) return;
  const play = c.querySelector(':scope > .tr [data-act="splay"]'), playRow = play && play.closest(".tr"); if (!playRow) return;
  const keep = new Set([c.querySelector(":scope > h2"), c.querySelector('[data-act="sname"]'), playRow]);
  const rest = [...c.children].filter(x => !keep.has(x)); if (!rest.length) return;
  const d = document.createElement("details"); d.className = "setfold"; d.dataset.fold = "Réglages du morceau"; d.open = opened.has("Réglages du morceau");
  const s = document.createElement("summary"); s.textContent = "Réglages : tonalité, tempo, accompagnement, sauvegarde"; d.appendChild(s);
  rest.forEach(x => d.appendChild(x)); c.appendChild(d);
  d.addEventListener("toggle", () => { d.open ? opened.add("Réglages du morceau") : opened.delete("Réglages du morceau"); });
}
function arrange() {
  if (S.tab !== "song") return;
  const p = $("panel"); if (!p) return;
  compactMorceau(p);
  /* le morceau d'abord : l'orchestre, « Transposer » et « Envoyer / recevoir » passent sous la dernière section */
  const secs = [...p.children].filter(c => c.classList.contains("card") && c.querySelector('[data-act="secname"]'));
  const last = secs[secs.length - 1], addCard = last && last.nextElementSibling;
  if (addCard) {
    const moved = [$("band"), ...[...p.children].filter(c => c.dataset && (c.dataset.fold === "Transposer" || c.dataset.fold === "Envoyer / recevoir"))].filter(Boolean);
    let ref = addCard; moved.forEach(m => { if (m !== ref) { ref.after(m); ref = m; } });
  }
  [...p.children].forEach(c => {
    if (!c.classList.contains("card")) return;
    const h = c.querySelector(":scope > h2"); if (!h) return;
    const key = FOLD.find(f => h.textContent.replace(/^[^A-Za-zÉé]+/, "").startsWith(f));
    if (key) fold(c, key);
  });
  /* Carte « Mesure » : les deux longues listes d'idées d'accords sont repliées (ouvertes seulement à la demande). */
  p.querySelectorAll("details:not(.fold):not([data-arr])").forEach(d => {
    const t = (d.querySelector("summary") || {}).textContent || "";
    const key = /Enchaînements classiques/.test(t) ? "Enchaînements" : /Changer de couleur/.test(t) ? "Couleur" : null;
    if (!key) return;
    d.dataset.arr = key; d.open = opened.has(key);
    d.addEventListener("toggle", () => { d.open ? opened.add(key) : opened.delete(key); });
  });
}

const _render = render, _renderSong = renderSong, _renderPicker = renderPicker;
render = function () { _render.apply(this, arguments); arrange(); };
renderSong = function () { _renderSong.apply(this, arguments); arrange(); };
renderPicker = function () { _renderPicker.apply(this, arguments); arrange(); };

/* on retrouve l'onglet (et instrument / notation / mode) choisis après un rafraîchissement */
const K_UI = "atelier-modal-ui";
function saveUi() { try { localStorage.setItem(K_UI, JSON.stringify({ tab: S.tab, inst: S.inst, nota: S.nota, keyMode: S.keyMode })); } catch (e) { } }
function loadUi() {
  try {
    const u = JSON.parse(localStorage.getItem(K_UI) || "null"); if (!u) return;
    if (GROUPS.some(([, t]) => t.some(([k]) => k === u.tab))) S.tab = u.tab;
    if (["piano", "guitar", "duo"].includes(u.inst) || typeof u.inst === "string") S.inst = u.inst;
    if (typeof u.nota === "string") S.nota = u.nota;
    if (u.keyMode === "maj" || u.keyMode === "min") S.keyMode = u.keyMode;
  } catch (e) { }
}
if (window.__lang === "es") FR.D = "Re";      // « Re » (sans accent) en espagnol
if (window.__lang === "en") S.nota = "en";   // notes C D E par défaut en anglais
loadUi();
window.addEventListener("load", () => { if (S.tab === "texte") render(); });     // texte.js (module) se charge après : on redessine son onglet
if (typeof renderTop === "function") { try { render(); } catch (e) { /* premier rendu déjà fait par app.js */ } }
})();
