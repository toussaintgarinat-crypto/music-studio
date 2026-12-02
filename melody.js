/* Atelier modal — voix « Thème » : une mélodie par section, jouée par-dessus les accords.
   Une note = [mesure, pulsation de départ, durée en pulsations, d, s, o] (1 pulsation = 1 croche).
   Comme les accords, la hauteur est stockée RELATIVE à la tonique (d = degré, s = demi-tons, o = octave) :
   la transposition et la modulation par section s'appliquent donc toutes seules. Chargé après modul.js. */
(function () {
"use strict";
const $ = id => document.getElementById(id);
const { shiftTon } = window.__tr;
const FR_N = { do: 0, re: 1, "ré": 1, mi: 2, fa: 3, sol: 4, la: 5, si: 6 }, EN_N = { c: 0, d: 1, e: 2, f: 3, g: 4, a: 5, b: 6 };
const shiftOf = sec => (sec && sec.shift | 0);
const refOf = t => 60 + (t.pc > 6 ? t.pc - 12 : t.pc);          // do central de la tonalité courante
const midiOf = (t, n) => refOf(t) + n[4] + 12 * n[5];
const perBar = () => SE[S.song.sig] || 8;
const secTon = sec => shiftOf(sec) ? shiftTon(S.tonic, shiftOf(sec)) : S.tonic;   // tonique réellement jouée dans la section

/* ---------- texte <-> notes ---------- */
function noteName(t, n) {
  const sp = spell(t, n[3], n[4]), m = midiOf(t, n);
  const L0 = "fr" === S.nota ? FR[L[sp.l]] : L[sp.l];
  return L0 + (sp.a > 0 ? "#".repeat(sp.a) : sp.a < 0 ? "b".repeat(-sp.a) : "") + (Math.floor(m / 12) - 1);
}
function toText(sec) {
  const nb = sec.bars.length, ppb = perBar(), mel = sec.mel || [];
  const lines = [];
  for (let b = 0; b < nb; b++) {
    const ns = mel.filter(n => n[0] === b).sort((x, y) => x[1] - y[1]);
    const out = []; let at = 0;
    ns.forEach(n => {
      if (n[1] > at) out.push("r:" + (n[1] - at));
      out.push(noteName(secTon(sec), n) + ":" + n[2]); at = n[1] + n[2];
    });
    if (at < ppb) out.push("r:" + (ppb - at));
    lines.push(out.join(" "));
  }
  return lines.join(" | ");
}
function parseNote(tok, tonic) {
  const m = /^([A-Ga-g]|Do|do|Ré|ré|Re|re|Mi|mi|Fa|fa|Sol|sol|La|la|Si|si)([#♯b♭]*)(-?\d)?$/.exec(tok);
  if (!m) return null;
  const key = m[1].toLowerCase(), l = key in FR_N ? FR_N[key] : EN_N[key];
  let a = 0; for (const c of m[2]) a += (c === "#" || c === "♯") ? 1 : -1;
  const oct = m[3] === undefined ? 4 : +m[3], pc = mod(NAT[l] + a, 12);
  const abs = 12 * (oct + 1) + NAT[l] + a, s = mod(pc - tonic.pc, 12);
  const o = Math.round((abs - refOf(tonic) - s) / 12);
  if (Math.abs(o) > 3) return null;
  return { d: mod(l - tonic.l, 7), s, o };
}
function fromText(text, nbars, tonic) {
  const ppb = perBar(), bars = text.split("|").map(x => x.trim()), notes = [], errs = [];
  bars.forEach((txt, b) => {
    let at = 0;
    txt.split(/\s+/).filter(Boolean).forEach(tok => {
      const [p, ln] = tok.split(":"), len = ln === undefined ? 2 : parseInt(ln, 10);
      if (!(len >= 1 && len <= 32)) { errs.push(`mesure ${b + 1} : durée illisible « ${tok} »`); return; }
      if (/^[rRzZ-]$/.test(p) || /^(silence|s)$/i.test(p)) { at += len; return; }
      const nt = parseNote(p, tonic);
      if (!nt) { errs.push(`mesure ${b + 1} : note illisible « ${tok} »`); at += len; return; }
      if (b >= nbars) { errs.push(`mesure ${b + 1} : la section n’a que ${nbars} mesure(s)`); return; }
      notes.push([b, at, len, nt.d, nt.s, nt.o]); at += len;
    });
    if (at > ppb && b < nbars) errs.push(`mesure ${b + 1} : ${at} croches au lieu de ${ppb}`);
  });
  return { notes, errs };
}

/* ---------- zoom de l'onglet Morceaux (grille d'accords + portée) ---------- */
const ZOOMS = [{ z: .5, c: 8, r: 4 }, { z: .75, c: 6, r: 3 }, { z: 1, c: 4, r: 2 }, { z: 1.5, c: 3, r: 2 }, { z: 2, c: 2, r: 2 }];
const K_ZOOM = "atelier-modal-zoom";
let zi = 2;
try { const raw = localStorage.getItem(K_ZOOM), v = raw === null ? NaN : +raw; if (Number.isInteger(v) && v >= 0 && v < ZOOMS.length) zi = v; } catch (x) { }
const zoomObj = () => ZOOMS[zi], perRow = () => ZOOMS[zi].r;
function setZoom(n) { zi = Math.max(0, Math.min(ZOOMS.length - 1, n)); try { localStorage.setItem(K_ZOOM, String(zi)); } catch (x) { } render(); }

/* ---------- éditeur : portée + clavier à l'écran ---------- */
/* Position = pulsation absolue dans la section (mesure × pulsations par mesure + pulsation). Saisie en « écrasement » :
   une note posée remplace ce qui occupait sa durée, puis le curseur avance. */
const ED = { si: -1, v: 0, grew: false, stack: false, pos: 0, dur: 2, acc: "auto", base: 60, click: "note", stAcc: "", collapsed: false, fp: null,
  mode: "both", stOpen: false, keysOpen: false, capture: null, addIns: "Basse", addFill: true, fillRole: 0, fillLen: "beat", fillAll: false, msg: "" };
const K_KB = "atelier-modal-kbpos", K_VIEW = "atelier-modal-view";
let GRIDONLY = false; try { GRIDONLY = localStorage.getItem(K_VIEW) === "grid"; } catch (x) { }       // « grille seule » : on masque les portées, il reste la grille d'accords
try { const v = JSON.parse(localStorage.getItem(K_KB)); if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) ED.fp = v; } catch (x) { }
const DURS = [[1, "Croche"], [2, "Noire"], [3, "Noire ·"], [4, "Blanche"], [6, "Blanche ·"], [8, "Ronde"]], GLY = [8, 6, 4, 3, 2, 1];
const SHARP_POS = [8, 5, 9, 6, 3, 7, 4], FLAT_POS = [4, 7, 3, 6, 2, 5, 1];       // position des altérations à la clé (0 = ligne du bas)
const SHARP_L = [3, 0, 4, 1, 5, 2, 6], FLAT_L = [6, 2, 5, 1, 4, 0, 3];
const BW = 132, ROWH = 108, CHH = 64;
/* accolade reliant les portées d'un même système (partition d'orchestre / grande portée) */
const bracePath = (x, y, w, h) => { const X = a => x + w * a / 10, Y = b => y + h * b / 100;
  return `M${X(10)} ${Y(0)}C${X(4)} ${Y(0)} ${X(5)} ${Y(18)} ${X(5)} ${Y(30)}C${X(5)} ${Y(42)} ${X(3)} ${Y(46)} ${X(0)} ${Y(50)}C${X(3)} ${Y(54)} ${X(5)} ${Y(58)} ${X(5)} ${Y(70)}C${X(5)} ${Y(82)} ${X(4)} ${Y(100)} ${X(10)} ${Y(100)}`; };
/* les accords s'écrivent au-dessus d'UNE seule portée (au choix : S.song.ck, 0 = la première, -1 = aucune) ; les autres sont rognées en haut pour gagner de la place */
const CROP = 18;
const ckOf = sec => { const c = S.song.ck === undefined ? 0 : S.song.ck; return c < 0 ? -1 : Math.min(c, nStaves(sec) - 1); };
const namesOn = (si, k, top) => S.song.cs !== true && (top !== undefined ? top : ckOf(S.song.sections[si]) === (k || 0));
const cropOf = (si, k, top) => namesOn(si, k, top) ? 0 : CROP;
function braced(inner, crops) {
  const n = crops.length; if (n < 2) return inner;
  const hs = crops.map(c => ROWH - c), H = hs.reduce((a, b) => a + b, 0), t = (40 - crops[0]) / H * 100, b = (H - hs[n - 1] + 72 - crops[n - 1]) / H * 100;
  return `<div style="position:relative;padding-left:15px"><svg viewBox="0 0 10 100" preserveAspectRatio="none" aria-hidden="true" style="position:absolute;left:0;top:${t}%;height:${b - t}%;width:13px;overflow:visible"><path d="${bracePath(0, 0, 10, 100)}" fill="none" stroke="${INK}" stroke-width="1.8" vector-effect="non-scaling-stroke"/><path d="M9.6 0V100" stroke="${INK}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>${inner}</div>`;
}
let LINE = "#8b98a5", INK = "#e8eef4", GOLD = "#f5b13d", CHORD = "#cdd8ff";          // couleurs de la portée (clair sur fond sombre ; inversées à l'impression)
/* clés : bot = rang diatonique (octave×7 + lettre) de la ligne du bas ; base = première touche proposée au clavier ;
   sw / fw = position la plus basse des dièses / bémols à la clé */
const CLEFS = { sol: { n: "Sol", bot: 30, base: 60, sw: 3, fw: 1 }, fa: { n: "Fa", bot: 18, base: 36, sw: 1, fw: 0 },
  ut3: { n: "Ut 3 (alto)", bot: 24, base: 48, sw: 2, fw: 0 }, ut4: { n: "Ut 4 (ténor)", bot: 22, base: 48, sw: 0, fw: 0 } };
const MAXST = 12;                                                                  // façon partition d'orchestre
const clefForIns = n => /basse|bass|violoncelle|cello|trombone|tuba|contrebasse/i.test(n) ? "fa" : /^alto$|viola/i.test(n) ? "ut3" : "sol";
const shortIns = n => { n = (n || "").trim(); return n.length > 10 ? n.slice(0, 9) + "…" : n; };
const vOf = (sec, k) => k > 0 && sec.st && sec.st[k - 1] ? sec.st[k - 1] : sec;          // portée k : 0 = principale (la section), puis sec.st[k-1]
const clefOf = v => (v && CLEFS[v.clef] ? v.clef : "sol");
const nStaves = sec => 1 + (sec.st ? sec.st.length : 0);
const allMel = sec => [sec.mel || []].concat((sec.st || []).map(x => x.mel || []));
const hasMel = sec => allMel(sec).some(m => m.length);
/* instrument d'une portée : v.ins (nom libre) ; une même ligne d'instrument peut occuper plusieurs portées (piano : clé de sol + clé de fa) */
const INS_PRESETS = ["Thème", "Basse", "Violon", "Alto", "Violoncelle", "Flûte", "Clarinette", "Saxophone", "Trompette", "Piano", "Guitare", "Accompagnement"];
const insName = (sec, k) => ((vOf(sec, k).ins || "").trim()) || (k === 0 ? "Thème" : "Portée " + (k + 1));
const songInstruments = () => { const out = []; S.song.sections.forEach(sec => { for (let k = 0; k < nStaves(sec); k++) { const n = insName(sec, k); if (!out.includes(n)) out.push(n); } }); return out; };
const partStaves = (sec, part) => Array.from({ length: nStaves(sec) }, (_, k) => k).filter(k => insName(sec, k) === part);
const timbreOf = name => /basse|bass|violoncelle|cello|piano|guitare|harpe/i.test(name) ? "triangle" : /fl[uû]te|clarinette|hautbois/i.test(name) ? "sine" : "sawtooth";
let PART = "";                                    // partie exportée : "" = morceau entier, "*" = toutes les parties, sinon le nom d'un instrument
const cv = sec => vOf(sec, ED.si >= 0 && sec === S.song.sections[ED.si] ? Math.min(ED.v, nStaves(sec) - 1) : 0);
const keyFifths = t => fifths(t) - (S.song.mode === "min" ? 3 : 0);
const keyAcc = t => {                      // altération de chaque lettre (0 = do … 6 = si) selon l'armure
  const f = keyFifths(t), nk = Math.abs(f) <= 7 ? Math.abs(f) : 0, k = new Array(7).fill(0);
  for (let i = 0; i < nk; i++) k[(f > 0 ? SHARP_L : FLAT_L)[i]] = f > 0 ? 1 : -1;
  return k;
};
const yOf = (y0, pos) => y0 + 72 - 4 * pos;
const sigPos = (clef, i, sharp) => {         // position de la i-ème altération à la clé, ramenée dans la fenêtre de la clé
  const w0 = sharp ? CLEFS[clef].sw : CLEFS[clef].fw, p = (sharp ? SHARP_POS : FLAT_POS)[i] + 30 - CLEFS[clef].bot;
  return mod(p - w0, 7) + w0;
};
const posOf = (t, x, bot) => {                // position sur la portée (0 = ligne du bas) d'une note {d,s,o}
  const sp = spell(t, x.d, x.s), m = midiOf(t, [0, 0, 0, x.d, x.s, x.o]);
  return 7 * (Math.round((m - sp.a - NAT[sp.l]) / 12) - 1) + sp.l - bot;
};
const posFromY = (ev, el) => {
  const svg = el.ownerSVGElement, r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
  const yy = (ev.clientY - r.top) * vb.height / r.height, row = Math.floor(yy / ROWH);
  return Math.max(-6, Math.min(14, Math.round((72 - (yy - row * ROWH)) / 4)));
};

const toAbs = v => { const ppb = perBar(); return (v.mel || []).map(n => ({ a: n[0] * ppb + n[1], n: n[2], d: n[3], s: n[4], o: n[5] })); };
function fromAbs(sec, v, list) {
  const ppb = perBar(), total = sec.bars.length * ppb;
  list = list.filter(x => x.a < total && x.n >= 1).sort((x, y) => x.a - y.a);
  v.mel = list.map(x => [Math.floor(x.a / ppb), x.a % ppb, Math.min(x.n, 32), x.d, x.s, x.o]);
  if (!v.mel.length) delete v.mel;
}
function clearRange(list, pos, end) {
  const out = [];
  list.forEach(x => {
    const e = x.a + x.n;
    if (e <= pos || x.a >= end) { out.push(x); return; }
    if (x.a < pos) out.push(Object.assign({}, x, { n: pos - x.a }));
    if (e > end) out.push(Object.assign({}, x, { a: end, n: e - end }));
  });
  return out;
}
function putNote(sec, v, rel, len) {
  let total = sec.bars.length * perBar(); const pos = ED.pos;
  if (pos >= total) {                      // curseur au bout de la section : on ajoute une mesure pour continuer à écrire
    if (sec.bars.length >= 96) return;
    sec.bars.push(null); total += perBar(); ED.grew = true;
  }
  len = Math.min(len, total - pos);
  if (ED.stack) {                       // « Empiler » : on ajoute une note sur la même position (accord), sans rien effacer ni avancer
    if (!rel) return;
    const list = toAbs(v);
    if (!list.some(x => x.a === pos && x.d === rel.d && x.s === rel.s && x.o === rel.o)) list.push({ a: pos, n: len, d: rel.d, s: rel.s, o: rel.o });
    fromAbs(sec, v, list); return;
  }
  const list = clearRange(toAbs(v), pos, pos + len);
  if (rel) list.push({ a: pos, n: len, d: rel.d, s: rel.s, o: rel.o });
  fromAbs(sec, v, list); ED.pos = pos + len;
}
function backspace(sec, v) {
  const list = toAbs(v), pos = ED.pos; let prev = null;
  list.forEach(x => { if (x.a < pos && (!prev || x.a > prev.a)) prev = x; });
  if (!prev) { ED.pos = 0; return; }
  const e = prev.a + prev.n;
  if (e >= pos) { fromAbs(sec, v, list.filter(x => x !== prev)); ED.pos = prev.a; } else ED.pos = e;
}
const relSpelled = (t, l, m) => { const s = mod(m - t.pc, 12); return { d: mod(l - t.l, 7), s, o: (m - refOf(t) - s) / 12 }; };
function relOf(t, m) {
  const pc = m % 12, WH = { 0: [0, 0], 2: [1, 0], 4: [2, 0], 5: [3, 0], 7: [4, 0], 9: [5, 0], 11: [6, 0] };
  let l;
  if (pc in WH) l = WH[pc][0];
  else {
    const sharp = ED.acc === "#" || (ED.acc === "auto" && keyFifths(t) > 0);
    l = (sharp ? { 1: 0, 3: 1, 6: 3, 8: 4, 10: 5 } : { 1: 1, 3: 2, 6: 4, 8: 5, 10: 6 })[pc];
  }
  return relSpelled(t, l, m);
}
/* clic sur la portée : la hauteur vient de la hauteur du clic, l'altération de l'armure (ou du choix « ♯ ♭ ♮ ») */
function noteFromClick(ev, el, sec, clef) {
  const pos = posFromY(ev, el);
  const t = secTon(sec), step = pos + CLEFS[clef || "sol"].bot, l = mod(step, 7), oct = Math.floor(step / 7);
  const a = ED.stAcc === "#" ? 1 : ED.stAcc === "b" ? -1 : ED.stAcc === "n" ? 0 : keyAcc(t)[l];
  const m = 12 * (oct + 1) + NAT[l] + a;
  return { m, rel: relSpelled(t, l, m) };
}
const split = (a, n, ppb) => {          // coupe une durée aux barres de mesure puis en valeurs écrites
  const out = [];
  while (n > 0) {
    let seg = Math.min(n, ppb - a % ppb);
    while (seg > 0) { const g = GLY.find(x => x <= seg); out.push({ a, g }); a += g; n -= g; seg -= g; }
  }
  return out;
};
function drawRest(x, y0, g) {
  const o = `stroke="${INK}" opacity=".55" fill="${INK}"`;
  let r = "";
  if (g === 8) r = `<rect x="${x - 6}" y="${y0 + 48}" width="12" height="4" ${o}/>`;
  else if (g === 4 || g === 6) r = `<rect x="${x - 6}" y="${y0 + 52}" width="12" height="4" ${o}/>`;
  else if (g === 2 || g === 3) r = `<path d="M${x - 2} ${y0 + 46}L${x + 3} ${y0 + 52}L${x - 3} ${y0 + 58}L${x + 2} ${y0 + 64}" fill="none" stroke="${INK}" opacity=".55" stroke-width="2"/>`;
  else r = `<circle cx="${x - 2}" cy="${y0 + 52}" r="2.2" ${o}/><path d="M${x + 2} ${y0 + 50}L${x - 2} ${y0 + 64}" stroke="${INK}" opacity=".55" stroke-width="1.8" fill="none"/>`;
  if (g === 3 || g === 6) r += `<circle cx="${x + 9}" cy="${y0 + 54}" r="1.6" fill="${INK}" opacity=".55"/>`;
  return r;
}
function drawNote(x, y0, pos, g, acc) {
  const y = yOf(y0, pos);
  let r = "";
  if (pos <= -2) for (let lp = -2; lp >= pos; lp -= 2) r += `<line x1="${x - 9}" x2="${x + 9}" y1="${yOf(y0, lp)}" y2="${yOf(y0, lp)}" stroke="${LINE}"/>`;
  if (pos >= 10) for (let lp = 10; lp <= pos; lp += 2) r += `<line x1="${x - 9}" x2="${x + 9}" y1="${yOf(y0, lp)}" y2="${yOf(y0, lp)}" stroke="${LINE}"/>`;
  const fill = g <= 3 ? INK : "none";
  r += `<ellipse cx="${x}" cy="${y}" rx="5.6" ry="4" transform="rotate(-20 ${x} ${y})" fill="${fill}" stroke="${INK}" stroke-width="1.6"/>`;
  if (g !== 8) {
    const up = pos < 4, sx = up ? x + 5 : x - 5, ey = up ? y - 26 : y + 26;
    r += `<line x1="${sx}" x2="${sx}" y1="${y}" y2="${ey}" stroke="${INK}" stroke-width="1.5"/>`;
    if (g === 1) r += `<path d="M${sx} ${ey}c0 ${up ? 8 : -8} 8 ${up ? 10 : -10} 6 ${up ? 18 : -18}" fill="none" stroke="${INK}" stroke-width="1.6"/>`;
  }
  if (g === 3 || g === 6) r += `<circle cx="${x + 10}" cy="${y - (pos % 2 === 0 ? 4 : 0)}" r="1.7" fill="${INK}"/>`;
  if (acc) r += `<text x="${x - 14}" y="${y + 5}" font-size="15" fill="${GOLD}" text-anchor="middle">${acc}</text>`;
  return r;
}
function clefSvg(clef, y0) {
  if (clef === "sol") return `<text x="9" y="${y0 + 67}" font-size="36" fill="${INK}" font-family="'Noto Music','Segoe UI Symbol',serif">𝄞</text>`;
  const st = `stroke="${INK}" fill="none" stroke-linecap="round"`;
  if (clef === "fa") return `<path d="M8 ${y0 + 48}C8 ${y0 + 40} 25 ${y0 + 40} 25 ${y0 + 51}C25 ${y0 + 61} 15 ${y0 + 68} 7 ${y0 + 75}" ${st} stroke-width="3.2"/>
    <circle cx="9" cy="${y0 + 48}" r="3.6" fill="${INK}"/><circle cx="31" cy="${y0 + 45}" r="1.9" fill="${INK}"/><circle cx="31" cy="${y0 + 51}" r="1.9" fill="${INK}"/>`;
  const yc = y0 + (clef === "ut3" ? 56 : 48);                                      // la clé d'ut est centrée sur sa ligne
  return `<rect x="6" y="${yc - 16}" width="4" height="32" fill="${INK}"/><rect x="12" y="${yc - 16}" width="1.4" height="32" fill="${INK}"/>
    <path d="M15 ${yc - 16}C28 ${yc - 16} 28 ${yc - 3} 16 ${yc - 1.5}M15 ${yc + 16}C28 ${yc + 16} 28 ${yc + 3} 16 ${yc + 1.5}" ${st} stroke-width="2.4"/>`;
}
function staffSvg(si, k, print, rowSel, top) {
  const PER = print ? 4 : perRow();
  const sec = S.song.sections[si], v = vOf(sec, k || 0), clef = clefOf(v), bot = CLEFS[clef].bot, t = secTon(sec), nb = sec.bars.length, ppb = perBar(), total = nb * ppb;
  const f = keyFifths(t), nk = Math.abs(f) <= 7 ? Math.abs(f) : 0, X0 = 40 + nk * 7, W = X0 + PER * BW + 6, rows = Math.ceil(nb / PER);
  const kacc = keyAcc(t);
  const xAt = (a, y0only) => { const b = Math.floor(a / ppb); return X0 + (b % PER) * BW + (a % ppb) * BW / ppb; };
  const rowOf = a => Math.floor(Math.floor(a / ppb) / PER);
  const notes = toAbs(v).filter(x => x.a < total).sort((x, y) => x.a - y.a);
  const cov = new Array(total).fill(false);
  notes.forEach(x => { for (let i = x.a; i < Math.min(total, x.a + x.n); i++) cov[i] = true; });
  const showNames = namesOn(si, k, top);                  // (k est masqué plus bas par l'indice de mesure)
  let g = "";
  const R0 = rowSel === undefined ? 0 : rowSel, RN = rowSel === undefined ? rows : 1, inSel = a => rowSel === undefined || rowOf(a) === rowSel, ry = a => (rowOf(a) - R0) * ROWH;
  for (let r = R0; r < R0 + RN; r++) {
    const y0 = (r - R0) * ROWH;
    for (let i = 0; i < 5; i++) g += `<line x1="4" x2="${X0 + PER * BW}" y1="${y0 + 40 + 8 * i}" y2="${y0 + 40 + 8 * i}" stroke="${LINE}"/>`;
    g += `<line x1="4" x2="4" y1="${y0 + 40}" y2="${y0 + 72}" stroke="${LINE}" stroke-width="1.5"/>`;
    g += clefSvg(clef, y0);
    if (nStaves(sec) > 1 || (v.ins || "").trim()) g += `<text x="4" y="${y0 + 33}" font-size="9" font-weight="700" fill="${GOLD}">${esc(shortIns(insName(sec, k || 0)))}</text>`;
    for (let i = 0; i < nk; i++) g += `<text x="${34 + i * 7}" y="${yOf(y0, sigPos(clef, i, f > 0)) + 5}" font-size="15" fill="${INK}" text-anchor="middle">${f > 0 ? "♯" : "♭"}</text>`;
    for (let k = 0; k < PER; k++) {
      const b = r * PER + k; if (b >= nb) break;
      const x0 = X0 + k * BW, c = sec.bars[b];
      g += `<line x1="${x0 + BW}" x2="${x0 + BW}" y1="${y0 + 40}" y2="${y0 + 72}" stroke="${LINE}" stroke-width="${b === nb - 1 ? 2.5 : 1.2}"/>`;
      if (c && showNames) g += `<text x="${x0 + 4}" y="${y0 + 15}" font-size="12" font-weight="700" fill="${CHORD}">${esc(cName(spell(t, c.d, c.s), c.q))}</text>`;
      g += `<text x="${x0 + 3}" y="${y0 + 30}" font-size="8" fill="${LINE}">${b + 1}</text>`;
    }
  }
  /* silences : les trous entre les notes */
  for (let a = 0; a < total;) {
    if (cov[a]) { a++; continue; }
    let e = a; while (e < total && !cov[e]) e++;
    split(a, e - a, ppb).forEach(p => { if (inSel(p.a)) g += drawRest(xAt(p.a) + 8, ry(p.a), p.g); });
    a = e;
  }
  /* notes (coupées aux barres de mesure, reliées par une liaison) */
  notes.forEach(x => {
    const sp = spell(t, x.d, x.s), pos = posOf(t, x, bot);
    const acc = sp.a !== kacc[sp.l] ? (sp.a > 0 ? "♯".repeat(sp.a) : sp.a < 0 ? "♭".repeat(-sp.a) : "♮") : "";
    let prev = null;
    split(x.a, Math.min(x.n, total - x.a), ppb).forEach((p, i) => {
      const px = xAt(p.a) + 8, row = rowOf(p.a);
      if (!inSel(p.a)) { prev = null; return; }
      g += drawNote(px, ry(p.a), pos, p.g, i === 0 ? acc : "");
      if (prev && prev.row === row) { const y = yOf(ry(p.a), pos) + (pos < 4 ? 9 : -9); g += `<path d="M${prev.x + 4} ${y}Q${(prev.x + px) / 2} ${y + (pos < 4 ? 7 : -7)} ${px - 4} ${y}" fill="none" stroke="${INK}" stroke-width="1.3"/>`; }
      prev = { x: px, row };
    });
  });
  /* curseur */
  if (!print && ED.si === si && ED.v === (k || 0)) {
    const cp = Math.min(ED.pos, total), cb = Math.min(Math.floor(cp / ppb), nb - 1), cx = cp >= total ? X0 + (cb % PER + 1) * BW : xAt(cp), crow = Math.floor(cb / PER), y0 = (crow - R0) * ROWH;
    if (crow >= R0 && crow < R0 + RN) g += `<line x1="${cx}" x2="${cx}" y1="${y0 + 28}" y2="${y0 + 84}" stroke="${GOLD}" stroke-width="2"/><path d="M${cx - 4} ${y0 + 24}h8l-4 6z" fill="${GOLD}"/>`;
  }
  /* zones cliquables : une par pulsation */
  for (let a = 0; a < (print ? 0 : total); a++) {
    const row = rowOf(a); if (!inSel(a)) continue;
    g += `<rect x="${xAt(a)}" y="${(row - R0) * ROWH}" width="${BW / ppb}" height="${ROWH}" fill="transparent" data-act="mel-pos" data-si="${si}" data-v="${k || 0}" data-pos="${a}" style="cursor:pointer"/>`;
  }
  const crop = cropOf(si, k, top);
  return `<svg viewBox="0 ${crop} ${W} ${RN * ROWH - crop}" style="width:${!print && zoomObj().z > 1 ? zoomObj().z * 100 : 100}%;height:auto;display:block" role="img" aria-label="Portée ${(k || 0) + 1} du thème, clé de ${CLEFS[clef].n}">${g}</svg>`;
}
/* portée d'accords façon recueil de jazz : symbole, une barre oblique par temps, « % » quand l'accord se répète */
function chordStaffSvg(si, print, rowSel) {
  const PER = print ? 4 : perRow(), sec = S.song.sections[si], t = secTon(sec), nb = sec.bars.length, ppb = perBar();
  const f = keyFifths(t), nk = Math.abs(f) <= 7 ? Math.abs(f) : 0, X0 = 40 + nk * 7, W = X0 + PER * BW + 6, rows = Math.ceil(nb / PER);
  const beats = S.song.sig === "6/8" ? 2 : ppb / 2;
  let g = "";
  const R0 = rowSel === undefined ? 0 : rowSel, RN = rowSel === undefined ? rows : 1;
  for (let r = R0; r < R0 + RN; r++) {
    const y0 = (r - R0) * CHH, Y0 = y0 - 24;                       // Y0 : repère de clefSvg / yOf, dont les lignes sont à Y0+40…Y0+72
    for (let i = 0; i < 5; i++) g += `<line x1="4" x2="${X0 + PER * BW}" y1="${y0 + 16 + 8 * i}" y2="${y0 + 16 + 8 * i}" stroke="${LINE}"/>`;
    g += `<line x1="4" x2="4" y1="${y0 + 16}" y2="${y0 + 48}" stroke="${LINE}" stroke-width="1.5"/>`;
    g += clefSvg("fa", Y0);
    for (let i = 0; i < nk; i++) g += `<text x="${34 + i * 7}" y="${yOf(Y0, sigPos("fa", i, f > 0)) + 5}" font-size="15" fill="${INK}" text-anchor="middle">${f > 0 ? "♯" : "♭"}</text>`;
    for (let k = 0; k < PER; k++) {
      const b = r * PER + k; if (b >= nb) break;
      const x0 = X0 + k * BW, c = sec.bars[b], pv = b > 0 ? sec.bars[b - 1] : null;
      g += `<line x1="${x0 + BW}" x2="${x0 + BW}" y1="${y0 + 16}" y2="${y0 + 48}" stroke="${LINE}" stroke-width="${b === nb - 1 ? 2.5 : 1.2}"/>`;
      if (!c) continue;
      if (pv && pv.s === c.s && pv.q === c.q) {
        const cx = x0 + BW / 2, y = y0 + 32;
        g += `<path d="M${cx - 7} ${y + 6}L${cx + 7} ${y - 6}" stroke="${INK}" stroke-width="3"/><circle cx="${cx - 7}" cy="${y - 4}" r="2" fill="${INK}"/><circle cx="${cx + 7}" cy="${y + 4}" r="2" fill="${INK}"/>`;
        continue;
      }
      g += `<text x="${x0 + 4}" y="${y0 + 11}" font-size="14" font-weight="700" fill="${CHORD}">${esc(cName(spell(t, c.d, c.s), c.q))}</text>`;
      for (let i = 0; i < beats; i++) { const cx = x0 + (i + .5) * BW / beats; g += `<path d="M${cx - 4} ${y0 + 37}L${cx + 4} ${y0 + 27}" stroke="${INK}" stroke-width="3"/>`; }
    }
  }
  return `<svg viewBox="0 0 ${W} ${RN * CHH - 12}" style="width:${!print && zoomObj().z > 1 ? zoomObj().z * 100 : 100}%;height:auto;display:block" role="img" aria-label="Portée d’accords">${g}</svg>`;
}

/* ---------- partition imprimable / PDF ---------- */
/* On prépare une page blanche (#mel-print) que le CSS d'impression affiche seule ; le navigateur propose « Enregistrer en PDF ». */
function chordRow(sec) {
  const t = secTon(sec);
  return `<div class="pgrid">${sec.bars.map((c, b) => `<div class="pcell"><small>${b + 1}</small><b>${c ? esc(cName(spell(t, c.d, c.s), c.q)) : "&nbsp;"}</b></div>`).join("")}</div>`;
}
function printHtml(part) {
  if (part === "*") return songInstruments().map(p => `<div class="ppart">${printHtml(p)}</div>`).join("");
  const so = S.song, mode = so.mode === "min" ? "mineur" : "majeur";
  const old = [LINE, INK, GOLD, CHORD], hadCs = so.cs; LINE = "#555"; INK = "#000"; GOLD = "#000"; CHORD = "#000";
  try {
    const secs = so.sections.map((sec, si) => {
      const sh = shiftOf(sec);
      const rows = Math.ceil(sec.bars.length / 4), ks = part ? partStaves(sec, part) : null;
      const tacet = part && !ks.some(k => (vOf(sec, k).mel || []).length);
      const body = part
        ? (ks.length ? Array.from({ length: rows }, (_, r) => `<div class="psys">${so.cs === true ? chordStaffSvg(si, true, r) : ""}${braced(ks.map((k, i) => staffSvg(si, k, true, r, i === 0)).join(""), ks.map((k, i) => cropOf(si, k, i === 0)))}</div>`).join("") : chordRow(sec))
        : hasMel(sec)
        ? Array.from({ length: rows }, (_, r) => `<div class="psys">${so.cs === true ? chordStaffSvg(si, true, r) : ""}${braced(Array.from({ length: nStaves(sec) }, (_, k) => staffSvg(si, k, true, r)).join(""), Array.from({ length: nStaves(sec) }, (_, k) => cropOf(si, k)))}</div>`).join("")
        : so.cs !== true ? chordRow(sec) : Array.from({ length: rows }, (_, r) => `<div class="psys">${chordStaffSvg(si, true, r)}</div>`).join("");
      return `<section class="psec"><h2>${esc(sec.name)}${(sec.rep || 1) > 1 ? ` <span>×${sec.rep}</span>` : ""}${sh ? ` <span>— en ${esc(nmN(secTon(sec)))} ${mode}</span>` : ""}${tacet ? " <span>— silence (accords seuls)</span>" : ""}</h2>${body}</section>`;
    }).join("");
    return `<h1>${esc(so.name || "Morceau")}${part ? ` — ${esc(part)}` : ""}</h1><p class="psub">${part ? `Partie : ${esc(part)} · ` : ""}Tonalité : ${esc(nmN(S.tonic))} ${mode} · ${esc(so.sig)} · ♩ = ${so.bpm}</p>${secs}<p class="pfoot">Atelier modal</p>`;
  } finally { [LINE, INK, GOLD, CHORD] = old; if (hadCs === undefined) delete so.cs; else so.cs = hadCs; }
}
function printScore() {
  let el = $("mel-print"); if (el) el.remove();
  el = document.createElement("div"); el.id = "mel-print"; el.innerHTML = printHtml(PART); document.body.appendChild(el);
  document.body.classList.add("printing");
  const done = () => { document.body.classList.remove("printing"); const e = $("mel-print"); if (e) e.remove(); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  try { window.print(); } catch (x) { done(); alert("L’impression n’est pas disponible ici : ouvre l’application dans ton navigateur."); }
}

function keyboardSvg(si) {
  const t = secTon(S.song.sections[si]);
  let w = "", b = "", wi = 0;
  for (let i = 0; i < 24; i++) {
    const m = ED.base + i, pc = m % 12, black = [1, 3, 6, 8, 10].includes(pc);
    if (!black) {
      w += `<rect x="${wi * 22}" y="0" width="22" height="92" rx="2" fill="${pc === t.pc ? "#3a3320" : "#f2f5f8"}" stroke="#222" data-act="mel-key" data-m="${m}" style="cursor:pointer"/>`;
      if (pc === 0) w += `<text x="${wi * 22 + 11}" y="86" font-size="9" fill="${pc === t.pc ? "#e8eef4" : "#333"}" text-anchor="middle" pointer-events="none">${"fr" === S.nota ? "Do" : "C"}${Math.floor(m / 12) - 1}</text>`;
      if (pc === t.pc) w += `<circle cx="${wi * 22 + 11}" cy="72" r="3" fill="${GOLD}" pointer-events="none"/>`;
      wi++;
    } else b += `<rect x="${wi * 22 - 7}" y="0" width="14" height="56" rx="2" fill="${pc === t.pc ? "#8a6a1f" : "#10161d"}" stroke="#000" data-act="mel-key" data-m="${m}" style="cursor:pointer"/>`;
  }
  return `<svg viewBox="0 0 ${wi * 22} 92" style="width:100%;height:auto;display:block;touch-action:manipulation" role="group" aria-label="Clavier">${w}${b}</svg>`;
}
/* ---------- raccourcis clavier personnalisables ---------- */
const K_KEYS = "atelier-modal-keys";
const KEYDEF = { croche: "c", noire: "n", noireP: "N", blanche: "b", blancheP: "B", ronde: "r", silence: "s", back: "Backspace", left: "ArrowLeft", right: "ArrowRight", octUp: "ArrowUp", octDown: "ArrowDown", sharp: "d", flat: "f" };
const KEYLAB = { croche: "Croche", noire: "Noire", noireP: "Noire pointée", blanche: "Blanche", blancheP: "Blanche pointée", ronde: "Ronde", silence: "Silence", back: "Effacer la note avant", left: "Curseur ←", right: "Curseur →", octUp: "Octave +", octDown: "Octave −", sharp: "♯ sur la prochaine note", flat: "♭ sur la prochaine note" };
const DURKEY = { croche: 1, noire: 2, noireP: 3, blanche: 4, blancheP: 6, ronde: 8 }, KDUR = { 1: "croche", 2: "noire", 3: "noireP", 4: "blanche", 6: "blancheP", 8: "ronde" };
const KEYS = Object.assign({}, KEYDEF);
try { Object.assign(KEYS, JSON.parse(localStorage.getItem(K_KEYS) || "{}")); } catch (x) { }
const saveKeys = () => { try { localStorage.setItem(K_KEYS, JSON.stringify(KEYS)); } catch (x) { } };
const keyName = k => ({ " ": "Espace", Backspace: "⌫", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Enter: "Entrée", Tab: "Tab" }[k] || k);

/* ---------- saisie en deux temps : 1) les hauteurs (chaque note = une croche), 2) le rythme (une durée par note) ---------- */
const lenFor = () => ED.mode === "pitch" ? 1 : ED.dur;
function degreeRel(sec, n) {                          // touche 1…7 : degré de la gamme de la tonalité, dans l'octave du clavier
  const t = secTon(sec), SC = S.song.mode === "min" ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  let A = SC[n] + (ED.stAcc === "#" ? 1 : ED.stAcc === "b" ? -1 : 0);
  const s2 = mod(A, 12);
  return { d: n, s: s2, o: Math.round((ED.base - refOf(t)) / 12) + (A - s2) / 12 };
}
function snapPos(v) {                                  // le curseur se pose sur le début de la note qu'il touche (ou de la suivante)
  const list = toAbs(v).sort((x, y) => x.a - y.a); let best = null;
  list.forEach(x => { if (best === null && (x.a >= ED.pos || x.a + x.n > ED.pos)) best = x.a; });
  if (best !== null) ED.pos = best;
}
function applyRhythm(sec, v, d, rest) {                // donne la durée d à la note sous le curseur, décale la suite, avance
  const list = toAbs(v), ppb = perBar();
  const starts = list.map(x => x.a).filter(a => a >= ED.pos).sort((x, y) => x - y);
  if (!starts.length) return;
  const a0 = starts[0], grp = list.filter(x => x.a === a0), oldEnd = a0 + Math.max(...grp.map(x => x.n));
  let delta;
  if (rest) { delta = d; list.forEach(x => { if (x.a >= a0) x.a += delta; }); ED.pos = a0 + d; }
  else {
    delta = (a0 + d) - oldEnd; grp.forEach(x => { x.n = d; }); list.forEach(x => { if (x.a >= oldEnd && x.a !== a0) x.a += delta; });
  }
  let total = sec.bars.length * ppb; const need = Math.max(...list.map(x => x.a + x.n));
  while (total < need && sec.bars.length < 96) { sec.bars.push(null); total += ppb; ED.grew = true; }
  fromAbs(sec, v, list);
  if (!rest) { const nx = list.map(x => x.a).filter(a => a > a0).sort((x, y) => x - y)[0]; ED.pos = nx === undefined ? a0 + d : nx; }
}
function doDur(sec, v, d) {
  if (ED.mode === "rhythm") applyRhythm(sec, v, d, false); else ED.dur = d;
}
function doNote(sec, v, rel, m) {
  if (ED.mode === "rhythm") return;
  tone(m, undefined, .5, .12, "sawtooth"); putNote(sec, v, rel, lenFor()); ED.stAcc = "";
}
function doRest(sec, v) { if (ED.mode === "rhythm") applyRhythm(sec, v, ED.dur, true); else putNote(sec, v, null, lenFor()); }

/* ---------- notes liées aux accords : une note de l'accord (fondamentale, tierce, quinte, septième) à chaque mesure ---------- */
const ROLE_N = ["Fondamentale (1er degré)", "Tierce (3e)", "Quinte (5e)", "Septième (7e)"];
function fillRole(si, k, role, len, all) {
  const ppb = perBar(), ref = S.song.sections[si], L = len === "bar" ? ppb : ppb / (S.song.sig === "6/8" ? 2 : ppb / 2);
  let wrote = 0, skip = 0;
  (all ? S.song.sections : [ref]).forEach(sec => {
    if (sec !== ref) ensureStaves(sec, k, ref);
    if (k >= nStaves(sec)) return;
    const t = secTon(sec), v = vOf(sec, k), clef = clefOf(v); let list = toAbs(v);
    sec.bars.forEach((ch, b) => {
      if (!ch || !CH[ch.q]) return;
      const iv = CH[ch.q][role]; if (iv === undefined) { skip++; return; }
      list = clearRange(list, b * ppb, (b + 1) * ppb);
      const rel = chordNote(t, clef, role, ch, iv); list.push({ a: b * ppb, n: L, d: rel.d, s: rel.s, o: rel.o }); wrote++;
    });
    fromAbs(sec, v, list);
  });
  return wrote ? `✓ ${wrote} note${wrote > 1 ? "s" : ""} écrite${wrote > 1 ? "s" : ""} (${ROLE_N[role].split(" ")[0].toLowerCase()} de l’accord).${skip ? ` ${skip} mesure${skip > 1 ? "s" : ""} sans ${ROLE_N[role].split(" ")[0].toLowerCase()} dans l’accord.` : ""}` : "Aucune note écrite : place d’abord des accords dans les mesures" + (skip ? " (ou cet accord n’a pas de " + ROLE_N[role].split(" ")[0].toLowerCase() + ")." : ".");
}
/* choix d'instrument + notes liées aux accords : le même bloc sert sous les portées et dans le panneau de saisie */
function addStaffHtml(si) {
  const o = (arr, cur) => arr.map(([v, n]) => `<option value="${v}" ${String(cur) === String(v) ? "selected" : ""}>${esc(n)}</option>`).join("");
  return `<div class="tr addst" style="flex-wrap:wrap;gap:6px;margin-top:8px">
    <select data-act="mel-opt" data-f="addIns" aria-label="Instrument de la nouvelle portée">${INS_PRESETS.filter(n => n !== "Thème").map(n => `<option ${ED.addIns === n ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>
    <button class="btn sm" data-act="mel-addst" data-si="${si}">+ Ajouter une portée</button>
    <label class="muted"><input type="checkbox" data-act="mel-opt" data-f="addFill" ${ED.addFill ? "checked" : ""}> avec une note de l’accord à chaque mesure :</label>
    <select data-act="mel-opt" data-f="fillRole" aria-label="Degré de l’accord">${o(ROLE_N.map((n, i) => [i, n]), ED.fillRole)}</select>
    <select data-act="mel-opt" data-f="fillLen" aria-label="Durée">${o([["beat", "au 1er temps"], ["bar", "tenue toute la mesure"]], ED.fillLen)}</select></div>
   ${ED.msg ? `<div class="muted" style="margin-top:4px">${esc(ED.msg)}</div>` : ""}`;
}
function floatStaves(si) {
  const sec0 = S.song.sections[si], kact = Math.min(ED.v, nStaves(sec0) - 1), v = vOf(sec0, kact), nst = nStaves(sec0);
  const chips = Array.from({ length: nst }, (_, k) => `<button class="chip sm ${k === kact ? "on2" : ""}" data-act="mel-st" data-si="${si}" data-v="${k}" title="Écrire sur la portée ${k + 1}">${k + 1} · ${esc(shortIns(insName(sec0, k)))}</button>`).join("");
  const o = (arr, cur) => arr.map(([x, n]) => `<option value="${x}" ${String(cur) === String(x) ? "selected" : ""}>${esc(n)}</option>`).join("");
  const panel = !ED.stOpen ? "" : `<div style="border:1px solid var(--bd);border-radius:10px;padding:6px;margin-top:6px">
    <div class="muted">Portée ${kact + 1}</div>
    <div class="tr" style="flex-wrap:wrap;gap:6px;margin-top:4px">
     <select data-act="mel-clef" data-si="${si}" data-v="${kact}" aria-label="Clé">${Object.keys(CLEFS).map(c => `<option value="${c}" ${clefOf(v) === c ? "selected" : ""}>Clé de ${CLEFS[c].n}</option>`).join("")}</select>
     <input type="text" class="ins" list="ins-list" data-act="ins-name" data-si="${si}" data-v="${kact}" value="${esc(v.ins || "")}" placeholder="Instrument" maxlength="24" size="12" aria-label="Instrument de la portée ${kact + 1}">
     ${nst > 1 ? `<button class="chip sm" data-act="mel-delst" data-si="${si}" data-v="${kact}">Supprimer cette portée</button>` : ""}</div>
    <div class="tr" style="flex-wrap:wrap;gap:6px;margin-top:6px"><span class="muted">Écrire dans cette portée :</span>
     <select data-act="mel-opt" data-f="fillRole" aria-label="Degré de l’accord">${o(ROLE_N.map((n, i) => [i, n]), ED.fillRole)}</select>
     <select data-act="mel-opt" data-f="fillLen">${o([["beat", "au 1er temps"], ["bar", "tenue toute la mesure"]], ED.fillLen)}</select>
     <label class="muted"><input type="checkbox" data-act="mel-opt" data-f="fillAll" ${ED.fillAll ? "checked" : ""}> toutes les sections</label>
     <button class="btn sm sec" data-act="mel-fill" data-si="${si}" data-v="${kact}" title="Remplace le contenu de la portée sur les mesures qui ont un accord">Remplir de notes d’accord</button></div>
    ${nst < MAXST ? addStaffHtml(si) : (ED.msg ? `<div class="muted">${esc(ED.msg)}</div>` : "")}</div>`;
  return `<div class="tr" style="flex-wrap:wrap;gap:4px;margin-bottom:4px">${chips}<button class="chip sm ${ED.stOpen ? "on2" : ""}" data-act="mel-stpanel" title="Ajouter, supprimer ou régler les portées sans quitter la saisie">⚙ Portées</button></div>${panel}`;
}
function keysHtml() {
  return `<div style="border:1px solid var(--bd);border-radius:10px;padding:6px;margin-top:6px"><div class="muted">Appuie sur une case puis sur la touche voulue. Les touches <b>1</b> à <b>7</b> posent les notes de la gamme (do…si).</div>
   <div style="display:grid;grid-template-columns:1fr auto;gap:4px 8px;margin-top:6px;align-items:center">${Object.keys(KEYDEF).map(a => `<span>${KEYLAB[a]}</span><button class="chip sm ${ED.capture === a ? "on2" : ""}" data-act="mel-keyset" data-v="${a}">${ED.capture === a ? "appuie…" : esc(keyName(KEYS[a]))}</button>`).join("")}</div>
   <div class="tr" style="margin-top:6px"><button class="btn sm sec" data-act="mel-keyreset">Rétablir les touches d’origine</button></div></div>`;
}

function floatBody(si) {
  const sec0 = S.song.sections[si], kact = Math.min(ED.v, nStaves(sec0) - 1);
  const chips = (act, cur, arr) => arr.map(([v, n, tip]) => `<button class="chip sm ${cur === v ? "on2" : ""}" data-act="${act}" data-v="${v}" ${tip ? `title="${tip}"` : ""}>${n}</button>`).join("");
  const modes = [["both", "Notes + durée", "Chaque note est posée avec la durée choisie"], ["pitch", "1 · Hauteurs d’abord", "Tape les notes à la suite (chacune vaut une croche), sans penser au rythme"], ["rhythm", "2 · Rythme ensuite", "Reprends depuis le début : une durée par note (touches n, c, b…), la suite se décale"]];
  return `${floatStaves(si)}
   <div class="muted" style="margin-bottom:4px">Portée ${kact + 1} · clé de ${CLEFS[clefOf(vOf(sec0, kact))].n}</div>
   <div class="tr" style="flex-wrap:wrap;gap:4px;margin-bottom:6px"><span class="muted">Saisie :</span>${modes.map(([v, n, tip]) => `<button class="chip sm ${ED.mode === v ? "on2" : ""}" data-act="mel-mode" data-v="${v}" title="${tip}">${n}</button>`).join("")}
    <button class="chip sm ${ED.keysOpen ? "on2" : ""}" data-act="mel-keys" title="Voir et changer les raccourcis clavier">⌨ Raccourcis</button></div>
   ${ED.keysOpen ? keysHtml() : ""}
   <div class="muted" style="margin-bottom:4px">${ED.mode === "pitch" ? "Tape les notes (touches 1 à 7 ou clavier ci-dessous) : chacune vaut une croche." : ED.mode === "rhythm" ? "Le curseur doré est sur une note : appuie sur une durée pour la fixer et passer à la suivante." : "Choisis une durée, puis pose les notes (touches 1 à 7 ou clavier)."}</div>
   <div class="tr" style="flex-wrap:wrap;gap:4px">${DURS.map(([v, n]) => `<button class="chip sm ${ED.dur === v ? "on2" : ""}" data-act="mel-dur" data-v="${v}">${n} <small style="opacity:.65">[${esc(keyName(KEYS[KDUR[v]]))}]</small></button>`).join("")}</div>
   <div class="tr" style="flex-wrap:wrap;gap:4px;margin-top:6px">
    <button class="btn sm sec" data-act="mel-mv" data-v="home" title="Début de la section">⏮</button>
    <button class="btn sm sec" data-act="mel-mv" data-v="-1" title="Reculer d’une croche">◀</button>
    <button class="btn sm sec" data-act="mel-mv" data-v="1" title="Avancer d’une croche">▶</button>
    <button class="btn sm sec" data-act="mel-rest">Silence</button>
    <button class="btn sm sec" data-act="mel-back" title="Effacer la note avant le curseur">⌫</button>
    <span class="muted">Toucher la portée :</span>${chips("mel-click", ED.click, [["note", "pose une note"], ["cursor", "déplace le curseur"]])}
    <button class="chip sm ${ED.stack ? "on2" : ""}" data-act="mel-stack" title="Poser plusieurs notes sur la même position pour écrire un accord">Empiler (accord)</button></div>
   <div class="tr" style="flex-wrap:wrap;gap:4px;margin-top:6px"><span class="muted">Prochaine note :</span>${chips("mel-sa", ED.stAcc, [["", "selon l’armure"], ["#", "♯"], ["b", "♭"], ["n", "♮"]])}
    <button class="chip sm" data-act="mel-acc" title="Écriture des touches noires du clavier">touches noires : ${ED.acc === "auto" ? "auto" : ED.acc === "#" ? "♯" : "♭"}</button></div>
   <div style="margin-top:8px">${keyboardSvg(si)}</div>
   <div class="tr" style="margin-top:6px"><button class="btn sm sec" data-act="mel-oct" data-v="-1">Octave −</button><button class="btn sm sec" data-act="mel-oct" data-v="1">Octave +</button>
    <span style="flex:1"></span><button class="btn sm sec" data-act="mel-dock" title="Remettre le clavier en bas de l’écran">⤓ En bas</button></div>`;
}

/* ---------- clavier flottant : se déplace en le glissant par sa barre ---------- */
function floatEl() {
  let el = $("mel-float"); if (el) return el;
  el = document.createElement("div"); el.id = "mel-float"; el.className = "melfloat";
  el.innerHTML = `<div class="hd" id="mel-hd"><span class="grip">⠿</span><b style="flex:1">Saisie du thème</b>
    <button class="btn sm sec" data-act="mel-fold" id="mel-fold"></button><button class="btn sm sec" data-act="mel-close" title="Fermer la saisie">✕</button></div><div id="mel-fb"></div>`;
  document.body.appendChild(el);
  const hd = el.querySelector("#mel-hd"); let off = null;
  hd.addEventListener("pointerdown", e => {
    if (e.target.closest("button")) return;
    const r = el.getBoundingClientRect(); off = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    try { hd.setPointerCapture(e.pointerId); } catch (x) { } e.preventDefault();
  });
  hd.addEventListener("pointermove", e => {
    if (!off) return;
    ED.fp = clampFp(e.clientX - off.dx, e.clientY - off.dy, el); placeFloat(el);
  });
  const end = () => { if (!off) return; off = null; try { localStorage.setItem(K_KB, JSON.stringify(ED.fp)); } catch (x) { } };
  hd.addEventListener("pointerup", end); hd.addEventListener("pointercancel", end);
  window.addEventListener("resize", () => { const f = $("mel-float"); if (f && ED.fp) { ED.fp = clampFp(ED.fp.x, ED.fp.y, f); placeFloat(f); } });
  return el;
}
function clampFp(x, y, el) {
  const w = el.offsetWidth || 340;
  return { x: Math.max(0, Math.min(innerWidth - w, x)), y: Math.max(0, Math.min(innerHeight - 44, y)) };
}
function placeFloat(el) {
  if (ED.fp) { const p = clampFp(ED.fp.x, ED.fp.y, el); el.style.left = p.x + "px"; el.style.top = p.y + "px"; el.style.bottom = "auto"; }
  else { el.style.left = Math.max(0, (innerWidth - el.offsetWidth) / 2) + "px"; el.style.top = "auto"; el.style.bottom = "8px"; }
}
function syncFloat() {
  const show = ED.si >= 0 && S.tab === "song" && S.song.sections[ED.si] && !GRIDONLY;
  const el = $("mel-float");
  document.body.classList.toggle("mel-ed-open", !!show && !ED.collapsed && !ED.fp);
  if (!show) { if (el) el.remove(); return; }
  const f = floatEl();
  f.querySelector("#mel-fold").textContent = ED.collapsed ? "▴ Ouvrir" : "▾ Réduire";
  f.querySelector("#mel-fb").innerHTML = ED.collapsed ? "" : floatBody(ED.si);
  placeFloat(f);
}

/* accords qui contiennent les notes de la mesure b (toutes portées confondues), pondérées par leur durée et leur place dans la mesure */
function chordProps(sec, b) {
  const ppb = perBar(), t = secTon(sec), w = new Array(12).fill(0), names = [], bs = b * ppb, be = bs + ppb;
  let tot = 0, low = 999;
  allMel(sec).forEach(mel => mel.forEach(n => {
    const a = n[0] * ppb + n[1], len = Math.min(a + n[2], be) - Math.max(a, bs);
    if (len <= 0) return;
    const m = midiOf(t, n), pc = mod(m, 12), wt = len + (a >= bs && (a - bs) % (ppb / 2) === 0 ? 2 : 0);
    w[pc] += wt; tot += wt; low = Math.min(low, m);
    const nm = noteName(t, n).replace(/-?\d+$/, ""); if (!names.includes(nm)) names.push(nm);
  }));
  if (!tot) return null;
  const keep = S.tri; S.tri = false; const d7 = diaChords().map(c => c.s + ":" + c.q); S.tri = true; const d3 = diaChords().map(c => c.s + ":" + c.q); S.tri = keep;
  const dia = new Set(d7.concat(d3)), out = [];
  for (let r = 0; r < 12; r++) Object.keys(CH).forEach(q => {
    const C = CH[q].map(iv => mod(r + iv, 12)), cov = C.reduce((x, pc) => x + w[pc], 0) / tot;
    if (cov < .6) return;
    const s = mod(r - t.pc, 12), di = dia.has(s + ":" + q), used = C.filter(pc => w[pc] > 0).length;
    out.push({ s, q, cov, di, sc: cov * 100 + (di ? 12 : 0) + (w[r] > 0 ? 4 : 0) + (mod(low, 12) === r ? 4 : 0) - (C.length - used) * 2 + (q === "maj" || q === "m" || q === "7" ? 1 : 0) });
  });
  out.sort((x, y) => y.sc - x.sc);
  return { names, list: out.slice(0, 8) };
}
function propsHtml(si) {
  const sec = S.song.sections[si], nb = sec.bars.length, total = nb * perBar();
  const b = Math.min(Math.floor(Math.min(ED.pos, total - 1) / perBar()), nb - 1), pr = chordProps(sec, b), t = secTon(sec), cur = sec.bars[b];
  if (!pr) return `<div class="muted" style="margin-top:8px">Pose des notes dans la mesure ${b + 1} (le curseur doré) pour voir les accords qui les contiennent.</div>`;
  if (!pr.list.length) return `<div class="muted" style="margin-top:8px">Mesure ${b + 1} : <b>${esc(pr.names.join(" "))}</b> — aucun accord simple ne les contient toutes ensemble.</div>`;
  return `<div style="margin-top:8px"><div class="muted">Accords pour la mesure ${b + 1} — notes : <b>${esc(pr.names.join(" "))}</b>. Touche un accord pour le placer.</div>
    <div class="chips wrap" style="margin-top:6px">${pr.list.map(c => {
      const root = spell(t, D_OF_S[c.s], c.s), on = cur && cur.s === c.s && cur.q === c.q;
      return `<button class="chip ${on ? "on2" : ""}" data-act="mel-chord" data-si="${si}" data-b="${b}" data-s="${c.s}" data-q="${c.q}">${esc(cName(root, c.q))}<small>${esc(mkChord(c.s, c.q).r)} · ${c.di ? "dans la tonalité" : "emprunt"}${c.cov < .999 ? " · " + Math.round(c.cov * 100) + " %" : ""}</small></button>`;
    }).join("")}</div></div>`;
}

/* ---------- extrait : couper quelques mesures d'une section et en faire un morceau placé dans une playlist ---------- */
const CUT = {};                                   // par section : { a, b, pl, msg }
function cutHtml(si, sec) {
  const nb = sec.bars.length, cu = CUT[si] || (CUT[si] = {}), a = Math.min(Math.max(cu.a || 1, 1), nb), b = Math.min(Math.max(cu.b || nb, a), nb);
  const pl = window.__pl, names = pl ? pl.names() : [], plc = cu.pl >= 0 && cu.pl < names.length ? cu.pl : (pl ? pl.cur() : 0);
  const opts = (from, to, sel) => Array.from({ length: to - from + 1 }, (_, i) => `<option value="${from + i}" ${from + i === sel ? "selected" : ""}>${from + i}</option>`).join("");
  return `<div class="tr" style="margin-top:6px;flex-wrap:wrap;gap:6px"><span class="muted">✂ Extrait : mesures</span>
      <select data-act="cut-a" data-si="${si}" aria-label="Première mesure">${opts(1, nb, a)}</select><span class="muted">à</span>
      <select data-act="cut-b" data-si="${si}" aria-label="Dernière mesure">${opts(a, nb, b)}</select>
      ${names.length ? `<select data-act="cut-pl" data-si="${si}" aria-label="Playlist">${names.map((n, i) => `<option value="${i}" ${i === plc ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>` : ""}
      <button class="btn sm sec" data-act="cut-go" data-si="${si}" ${pl ? "" : "disabled"} title="Crée un morceau avec ces mesures (thème et accords) et l'ajoute à la playlist">✂ Couper vers la playlist</button></div>
     ${cu.msg ? `<div class="muted" style="margin-top:4px">${esc(cu.msg)}</div>` : ""}`;
}
function cutSong(si) {
  const sec = S.song.sections[si], cu = CUT[si] || (CUT[si] = {}), nb = sec.bars.length;
  const a = Math.min(Math.max(cu.a || 1, 1), nb), b = Math.min(Math.max(cu.b || nb, a), nb), plx = window.__pl;
  const cut = v => { const o = JSON.parse(JSON.stringify(v)); if (v.mel) o.mel = v.mel.filter(n => n[0] >= a - 1 && n[0] <= b - 1).map(n => [n[0] - (a - 1)].concat(n.slice(1))); if (!(o.mel && o.mel.length)) delete o.mel; return o; };
  const ns = cut(sec); ns.bars = JSON.parse(JSON.stringify(sec.bars.slice(a - 1, b))); ns.rep = 1;
  if (sec.st) ns.st = sec.st.map(cut);
  const name = `${S.song.name || "Morceau"} — ${sec.name || "Section"} m.${a}${b > a ? "-" + b : ""}`.slice(0, 80);
  const ex = JSON.parse(JSON.stringify(S.song)); ex.name = name; ex.sections = [ns];
  const all = lsGet("atelier-modal-songs") || {}; all[name] = { song: ex, tonic: [S.tonic.l, S.tonic.a] };
  if (!lsSet("atelier-modal-songs", all)) { cu.msg = "Enregistrement impossible ici."; return; }
  const pn = plx.add(name, cu.pl >= 0 ? cu.pl : plx.cur());
  cu.msg = `✓ « ${name} » est enregistré et ajouté à la playlist « ${pn} ».`;
}
document.addEventListener("click", ev => {
  const t = ev.target.closest('[data-act="cut-go"]'); if (!t) return;
  const si = +t.dataset.si; if (!S.song.sections[si]) return;
  cutSong(si); refresh(); renderPicker && renderPicker();
});
document.addEventListener("change", ev => {
  const t = ev.target, k = t.dataset && t.dataset.act; if (k !== "cut-a" && k !== "cut-b" && k !== "cut-pl") return;
  const si = +t.dataset.si, cu = CUT[si] || (CUT[si] = {});
  if (k === "cut-a") { cu.a = +t.value; if ((cu.b || 0) < cu.a) cu.b = cu.a; } else if (k === "cut-b") cu.b = +t.value; else cu.pl = +t.value;
  cu.msg = ""; refresh();
});

function themeInner(si, was) {
  const sec = S.song.sections[si], has = hasMel(sec), ed = ED.si === si, nn = allMel(sec).reduce((x, m) => x + m.length, 0), nst = nStaves(sec);
  const ctl = Array.from({ length: nst }, (_, k) => {
    const v = vOf(sec, k), act = ed && Math.min(ED.v, nst - 1) === k;
    return `<div class="tr" style="margin-top:6px"><button class="chip sm ${act ? "on2" : ""}" data-act="mel-st" data-si="${si}" data-v="${k}" title="Écrire sur cette portée">Portée ${k + 1}${act ? " ✎" : ""}</button>
      <select data-act="mel-clef" data-si="${si}" data-v="${k}" title="Changer la clé de cette portée">${Object.keys(CLEFS).map(c => `<option value="${c}" ${clefOf(v) === c ? "selected" : ""}>Clé de ${CLEFS[c].n}</option>`).join("")}</select>
      <input type="text" class="ins" list="ins-list" data-act="ins-name" data-si="${si}" data-v="${k}" value="${esc(v.ins || "")}" placeholder="Instrument (${k === 0 ? "Thème" : "Portée " + (k + 1)})" maxlength="24" size="16" aria-label="Instrument de la portée ${k + 1}" title="Nom de l'instrument qui joue cette portée (sert à exporter sa partie seule)">
      ${nst > 1 ? `<button class="chip sm" data-act="mel-delst" data-si="${si}" data-v="${k}">Supprimer</button>` : ""}</div>`;
  }).join("");
  const nrows = Math.ceil(sec.bars.length / perRow());                 // système par système : toutes les portées de la ligne r, puis ses accords
  const staves = ctl + `<div style="overflow-x:auto">${Array.from({ length: nrows }, (_, r) => `<div style="margin-top:${r ? 10 : 6}px">${S.song.cs === true ? `<div style="margin-bottom:2px">${chordStaffSvg(si, false, r)}</div>` : ""}${braced(Array.from({ length: nst }, (_, k) => staffSvg(si, k, false, r)).join(""), Array.from({ length: nst }, (_, k) => cropOf(si, k)))}</div>`).join("")}</div>${nst < MAXST ? addStaffHtml(si) : ""}`;
  const open = was === null || was === undefined ? (!has && !ed) : was;
  return `<div class="tr"><b>Thème</b>
      <span class="muted" style="flex:1">${has ? nn + " note" + (nn > 1 ? "s" : "") : "mélodie à ajouter"}</span>
      <button class="btn sm" data-act="mel-edit" data-si="${si}">${ed ? "Fermer la saisie" : "✎ Écrire le thème sur la portée"}</button>
      ${has ? `<button class="btn sm sec" data-act="mel-clear" data-si="${si}">Effacer</button>` : ""}</div>
     ${staves}
     <div class="tr" style="margin-top:6px"><button class="btn sm sec" data-act="mel-addrow" data-si="${si}">+ 2 mesures</button>
      <button class="btn sm sec" data-act="delbar" data-si="${si}" title="Retire la dernière mesure">− mesure</button><span class="muted">${sec.bars.length} mesures</span></div>
     ${cutHtml(si, sec)}
     <div class="tr" style="margin-top:6px">
      <span class="muted">Clic droit (ou appui long) sur une note : la retirer.</span></div>
     ${ed ? propsHtml(si) : ""}
     <details ${open ? "open" : ""}><summary>Écrire le thème en texte (portée 1)</summary>
      <div class="muted" style="margin:6px 0">Une mesure entre « | ». Chaque note : nom + octave + « : » + durée en croches (<code>Eb5:2</code>, noire = 2, blanche = 4). Silence : <code>r:2</code>. Écris Do/Ré/Mi ou C/D/E, avec # ou b.</div>
      <textarea id="mel-t${si}" rows="4" style="width:100%" spellcheck="false" placeholder="r:1 G4:3 G4:2 Bb4:1 C5:1 | …">${esc(toText(sec))}</textarea>
      <div class="tr" style="margin-top:6px"><button class="btn sm" data-act="mel-apply" data-si="${si}">Appliquer</button>
       <span class="muted" id="mel-m${si}"></span></div></details>
     ${arrHtml(si, sec)}`;
}
function refresh() {
  syncFloat(); syncLabels();
  document.querySelectorAll("#panel .themecard").forEach(d => {
    const si = +d.dataset.si, dt = d.querySelector("details");
    d.innerHTML = themeInner(si, dt ? dt.open : null);
  });
}

function ckHtml() {
  const n = Math.max(...S.song.sections.map(nStaves)), cur = S.song.ck === undefined ? 0 : S.song.ck, sec = S.song.sections[0];
  if (S.song.cs === true || GRIDONLY) return "";
  return `<label class="muted">Accords écrits sur : <select data-act="mel-ck" aria-label="Portée qui porte les accords">${Array.from({ length: n }, (_, k) => `<option value="${k}" ${cur === k ? "selected" : ""}>Portée ${k + 1}${sec && k < nStaves(sec) ? " · " + esc(insName(sec, k)) : ""}</option>`).join("")}<option value="-1" ${cur < 0 ? "selected" : ""}>Aucune</option></select></label>`;
}
document.addEventListener("change", ev => {
  const t = ev.target; if (!t.dataset || t.dataset.act !== "mel-ck") return;
  const v = +t.value; if (v === 0) delete S.song.ck; else S.song.ck = v; persist(); render();
});
const _renderSong = renderSong;
renderSong = function () {
  _renderSong();
  document.querySelectorAll('#panel input[data-act="secname"]').forEach(inp => {
    const card = inp.closest(".card"); if (card.querySelector(".themecard")) return;
    const si = +inp.dataset.si; if (!S.song.sections[si]) return;
    const d = document.createElement("div"); d.className = "themecard"; d.dataset.si = si; d.style.marginTop = "10px";
    d.innerHTML = themeInner(si, null);
    const bars = card.querySelector(".bars");
    if (bars) bars.after(d); else card.appendChild(d);
  });
  const first = document.querySelector('#panel input[data-act="secname"]');
  if (first && !$("zoomcard")) {
    const z = document.createElement("div"); z.className = "card"; z.id = "zoomcard";
    z.innerHTML = `<div class="tr"><span class="muted">Zoom des sections</span><button class="btn sm sec" data-act="mel-zoom" data-v="-1" ${zi === 0 ? "disabled" : ""}>− Dézoomer</button><b>${Math.round(zoomObj().z * 100)} %</b><button class="btn sm sec" data-act="mel-zoom" data-v="1" ${zi === ZOOMS.length - 1 ? "disabled" : ""}>Zoomer +</button></div>
     <div class="tr" style="margin-top:8px"><button class="btn sm" data-act="mel-pdf">📄 Enregistrer en PDF / Imprimer</button><button class="chip sm ${GRIDONLY ? "on2" : ""}" data-act="mel-gridonly" title="N’afficher que la grille d’accords du morceau, sans les portées">▦ Grille seule</button><button class="chip sm ${S.song.cs === true ? "on2" : ""}" data-act="mel-cs">Portée d’accords</button>${ckHtml()}</div>
     <div class="tr" id="partbox" style="margin-top:8px">${partHtml()}</div>
     <datalist id="ins-list">${INS_PRESETS.map(n => `<option value="${esc(n)}"></option>`).join("")}</datalist>`;
    first.closest(".card").before(z);
  }
  const pn = $("panel"); if (pn) pn.classList.toggle("gridonly", GRIDONLY);
  if (pn) { pn.style.setProperty("--cols", zoomObj().c); pn.style.setProperty("--z", zoomObj().z); }
  const hdr = document.querySelector('#panel [data-act="splay"]');
  if (hdr && !$("mel-voice") && S.song.sections.some(hasMel)) {
    const b = document.createElement("button");
    b.id = "mel-voice"; b.className = "chip sm " + (S.song.melOff ? "" : "on2"); b.dataset.act = "mel-voice"; b.textContent = "Thème";
    hdr.parentNode.appendChild(b);
  }
  syncFloat();
};

let lastTouchRm = 0, lpTimer = null, lpStart = null;       // dernier retrait par appui long : évite le doublon avec « contextmenu » et le clic qui suit
document.addEventListener("click", ev => {
  const t = ev.target.closest("[data-act]"); if (!t || !/^mel-/.test(t.dataset.act)) return;
  if (Date.now() - lastTouchRm < 800) return;
  const act = t.dataset.act, sec = S.song.sections[ED.si >= 0 ? ED.si : +t.dataset.si], si = +t.dataset.si;
  if (act === "mel-opt" || act === "mel-clef") return;                 // simples réglages : traités à l'événement « change » (sans reconstruire la page sous le menu ouvert)
  if (act === "mel-pdf") { printScore(); return; }
  if (act === "mel-gridonly") { GRIDONLY = !GRIDONLY; try { localStorage.setItem(K_VIEW, GRIDONLY ? "grid" : "all"); } catch (x) { } if (GRIDONLY) ED.si = -1; render(); return; }
  if (act === "mel-cs") { if (S.song.cs === true) delete S.song.cs; else S.song.cs = true; persist(); render(); return; }
  if (act === "mel-addrow") {
    const s2 = S.song.sections[si]; if (!s2) return;
    for (let i = 0; i < perRow() && s2.bars.length < 96; i++) s2.bars.push(null);
    persist(); render(); return;
  }
  if (act === "mel-zoom") { setZoom(zi + +t.dataset.v); return; }
  if (act === "mel-voice") { S.song.melOff = !S.song.melOff; if (!S.song.melOff) delete S.song.melOff; persist(); render(); return; }
  if (act === "mel-edit") {
    ED.si = ED.si === si ? -1 : si; ED.pos = 0; ED.collapsed = false; refresh();
    if (ED.si >= 0) { const c = document.querySelector(`.themecard[data-si="${si}"]`); if (c) c.scrollIntoView({ block: "start", behavior: "smooth" }); }
    return;
  }
  if (act === "mel-pos" && (ED.si !== si || ED.v !== (+t.dataset.v || 0))) {    // toucher une autre section / une autre portée : on y ouvre la saisie
    const s0 = S.song.sections[si];
    if (s0) { ED.si = si; ED.v = +t.dataset.v || 0; ED.pos = +t.dataset.pos; ED.collapsed = false; ED.base = CLEFS[clefOf(vOf(s0, ED.v))].base; refresh(); }
    return;
  }
  if (act === "mel-st") { if (S.song.sections[si]) { ED.si = si; ED.v = +t.dataset.v; ED.collapsed = false; ED.base = CLEFS[clefOf(vOf(S.song.sections[si], ED.v))].base; refresh(); } return; }
  if (act === "mel-addst") {
    const s0 = S.song.sections[si]; if (!s0 || nStaves(s0) >= MAXST) return;
    const ins = ED.addIns, c = clefForIns(ins), o = { ins };
    if (c !== "sol") o.clef = c;
    const piano = /^piano$/i.test(ins), blank = !(s0.mel && s0.mel.length) && !(s0.ins || "").trim() && clefOf(s0) === "sol";
    if (piano && blank) { s0.ins = ins; (s0.st = s0.st || []).push({ ins, clef: "fa" }); }   // le piano = deux portées : la portée de départ (vide) devient la clé de Sol, on ajoute la clé de Fa
    else {
      (s0.st = s0.st || []).push(o);
      if (piano && nStaves(s0) < MAXST) s0.st.push({ ins, clef: "fa" });                   // sinon : Sol puis Fa à la suite
    }
    ED.si = si; ED.v = piano && blank ? 0 : nStaves(s0) - 1; ED.msg = "";
    if (ED.addFill && !piano) ED.msg = fillRole(si, nStaves(s0) - 1, ED.fillRole, ED.fillLen, false); ED.pos = 0; ED.collapsed = false; ED.base = CLEFS[c].base; persist(); refresh();
    const nb = document.querySelector(`.themecard[data-si="${si}"] [data-act="mel-st"][data-v="${ED.v}"]`); if (nb && nb.scrollIntoView) nb.scrollIntoView({ block: "nearest" });
    return;
  }
  if (act === "mel-delst") {
    const s0 = S.song.sections[si], k = +t.dataset.v; if (!s0 || !s0.st || k < 0) return;
    if (k === 0) {                                                    // supprimer la portée principale : la suivante prend sa place
      const nx = s0.st.shift();
      delete s0.mel; delete s0.clef; delete s0.ins;
      if (nx.mel) s0.mel = nx.mel; if (nx.clef) s0.clef = nx.clef; if (nx.ins) s0.ins = nx.ins;
    } else s0.st.splice(k - 1, 1);
    if (!s0.st.length) delete s0.st;
    if (ED.si === si && ED.v >= nStaves(s0)) ED.v = 0; persist(); refresh(); return;
  }
  if (act === "mel-stack") { ED.stack = !ED.stack; refresh(); return; }
  if (act === "mel-chord") {
    const s0 = S.song.sections[si], b = +t.dataset.b; if (!s0 || !(b >= 0 && b < s0.bars.length)) return;
    s0.bars[b] = mkChord(+t.dataset.s, t.dataset.q); persist(); render(); return;
  }
  if (act === "mel-close") { ED.si = -1; refresh(); return; }
  if (act === "mel-fold") { ED.collapsed = !ED.collapsed; refresh(); return; }
  if (act === "mel-stpanel") { ED.stOpen = !ED.stOpen; refresh(); return; }
  if (act === "mel-keys") { ED.keysOpen = !ED.keysOpen; ED.capture = null; refresh(); return; }
  if (act === "mel-keyset") { ED.capture = ED.capture === t.dataset.v ? null : t.dataset.v; refresh(); return; }
  if (act === "mel-keyreset") { Object.assign(KEYS, KEYDEF); saveKeys(); ED.capture = null; refresh(); return; }
  if (act === "mel-mode") {
    ED.mode = t.dataset.v; const s1 = S.song.sections[ED.si];
    if (s1) { if (ED.mode === "rhythm") { ED.pos = 0; snapPos(cv(s1)); } }
    refresh(); return;
  }
  if (act === "mel-fill") {
    const s1 = S.song.sections[si], k = +t.dataset.v; if (!s1) return;
    ED.msg = fillRole(si, k, ED.fillRole, ED.fillLen, ED.fillAll); persist(); refresh(); return;
  }
  if (act === "mel-dock") { ED.fp = null; try { localStorage.removeItem(K_KB); } catch (x) { } refresh(); return; }
  if (act === "mel-clear") { const s = S.song.sections[si]; if (s) { delete s.mel; (s.st || []).forEach(x => delete x.mel); persist(); refresh(); } return; }
  if (act === "mel-apply") {
    const s = S.song.sections[si]; if (!s) return;
    const r = fromText($("mel-t" + si).value, s.bars.length, secTon(s)), msg = $("mel-m" + si);
    if (r.errs.length && !r.notes.length) { msg.textContent = r.errs[0]; return; }
    if (r.notes.length) s.mel = r.notes; else delete s.mel;
    persist(); refresh();
    const m2 = $("mel-m" + si); if (m2 && r.errs.length) { m2.textContent = r.errs.slice(0, 3).join(" · "); const dt = m2.closest("details"); if (dt) dt.open = true; }
    return;
  }
  if (!sec || ED.si < 0) return;
  const total = sec.bars.length * perBar();
  if (act === "mel-pos") {
    ED.pos = +t.dataset.pos;
    if (ED.click === "note") {
      if (ED.mode === "rhythm") snapPos(cv(sec));
      else { const r = noteFromClick(ev, t, sec, clefOf(cv(sec))); doNote(sec, cv(sec), r.rel, r.m); persist(); }
    } else if (ED.mode === "rhythm") snapPos(cv(sec));
  }
  else if (act === "mel-click") ED.click = t.dataset.v;
  else if (act === "mel-sa") ED.stAcc = ED.stAcc === t.dataset.v ? "" : t.dataset.v;
  else if (act === "mel-dur") { doDur(sec, cv(sec), +t.dataset.v); persist(); }
  else if (act === "mel-mv") ED.pos = t.dataset.v === "home" ? 0 : Math.max(0, Math.min(total, ED.pos + +t.dataset.v));
  else if (act === "mel-acc") ED.acc = { auto: "#", "#": "b", b: "auto" }[ED.acc];
  else if (act === "mel-oct") ED.base = Math.max(36, Math.min(72, ED.base + 12 * +t.dataset.v));
  else if (act === "mel-rest") { doRest(sec, cv(sec)); persist(); }
  else if (act === "mel-back") { backspace(sec, cv(sec)); persist(); }
  else if (act === "mel-key") {
    const m = +t.dataset.m;
    doNote(sec, cv(sec), relOf(secTon(sec), m), m); persist();
  }
  if (ED.grew) { ED.grew = false; render(); } else refresh();
});

document.addEventListener("change", ev => {
  const t = ev.target; if (t.dataset && t.dataset.act === "mel-opt") {
    const f = t.dataset.f; ED[f] = t.type === "checkbox" ? t.checked : (f === "fillRole" ? +t.value : t.value);
    if (f === "addIns") ED.msg = ""; refresh(); return;
  }
  if (!t.dataset || t.dataset.act !== "mel-clef") return;
  const sec = S.song.sections[+t.dataset.si], k = +t.dataset.v; if (!sec || !CLEFS[t.value]) return;
  const v = vOf(sec, k); if (t.value === "sol") delete v.clef; else v.clef = t.value;
  ED.si = +t.dataset.si; ED.v = k; ED.base = CLEFS[t.value].base; persist(); refresh();
});

/* retirer une note : clic droit (souris) ou appui long (tactile) sur la note dans la portée, ou sur sa touche du clavier */
function delNoteAt(zone, ev) {
  const si = +zone.dataset.si, k = +zone.dataset.v || 0, a = +zone.dataset.pos, sec = S.song.sections[si]; if (!sec) return false;
  const v = vOf(sec, k), bot = CLEFS[clefOf(v)].bot, t = secTon(sec), pc = posFromY(ev, zone), list = toAbs(v);
  let best = null;
  list.forEach(x => { if (x.a <= a && a < x.a + x.n) { const dd = Math.abs(posOf(t, x, bot) - pc); if (dd <= 4 && (!best || dd < best.dd)) best = { x, dd }; } });
  if (!best) return false;
  fromAbs(sec, v, list.filter(x => x !== best.x));
  if (ED.si === si && ED.v === k) ED.pos = best.x.a;
  persist(); refresh(); return true;
}
function delKeyNote(key) {
  if (ED.si < 0) return false;
  const sec = S.song.sections[ED.si]; if (!sec) return false;
  const v = cv(sec), t = secTon(sec), m = +key.dataset.m, list = toAbs(v);
  let best = null;
  list.forEach(x => {
    if (midiOf(t, [0, 0, 0, x.d, x.s, x.o]) !== m) return;
    const before = x.a < ED.pos;                                // on préfère la dernière note posée avant le curseur
    if (!best || (before && !best.before) || (before === best.before && x.a > best.x.a)) best = { x, before };
  });
  if (!best) return false;
  fromAbs(sec, v, list.filter(x => x !== best.x)); ED.pos = best.x.a; persist(); refresh(); return true;
}
const RMSEL = '[data-act="mel-pos"],[data-act="mel-key"]';
const removeFrom = (z, ev) => z.dataset.act === "mel-key" ? delKeyNote(z) : delNoteAt(z, ev);
document.addEventListener("contextmenu", ev => {
  const z = ev.target.closest(RMSEL); if (!z) return;
  ev.preventDefault();
  if (Date.now() - lastTouchRm < 800) return;
  if (ev.pointerType && ev.pointerType !== "mouse") lastTouchRm = Date.now();
  removeFrom(z, ev);
});
document.addEventListener("pointerdown", ev => {
  if (ev.pointerType === "mouse") return;
  const z = ev.target.closest(RMSEL); if (!z) return;
  clearTimeout(lpTimer);
  const pt = { clientX: ev.clientX, clientY: ev.clientY }; lpStart = pt;
  lpTimer = setTimeout(() => { if (Date.now() - lastTouchRm < 800) return; lastTouchRm = Date.now(); removeFrom(z, pt); }, 520);
});
document.addEventListener("pointermove", ev => {            // le doigt bouge de plus de 10 px : c'est un défilement, pas un appui long
  if (lpTimer && lpStart && Math.hypot(ev.clientX - lpStart.clientX, ev.clientY - lpStart.clientY) > 10) { clearTimeout(lpTimer); lpTimer = null; }
});
["pointerup", "pointercancel"].forEach(n => document.addEventListener(n, () => { clearTimeout(lpTimer); lpTimer = null; }));

/* ---------- lecture : on joue le thème à chaque pulsation, par-dessus l'accompagnement ---------- */
const _songTick = songTick;
songTick = function () {
  const p0 = P.pulse;
  const r = _songTick.apply(this, arguments);
  try {
    if (!P.on || S.song.melOff) return r;
    const en = P.seq[P.i]; if (!en) return r;
    const sec = S.song.sections[en.si]; if (!sec || !hasMel(sec)) return r;
    const hits = [];
    for (let k = 0; k < nStaves(sec); k++) { const w = timbreOf(insName(sec, k)); (vOf(sec, k).mel || []).forEach(n => { if (n[0] === en.bi && n[1] === p0) hits.push([n, w]); }); }
    if (!hits.length) return r;
    const t = shiftOf(sec) ? shiftTon(S.tonic, shiftOf(sec)) : S.tonic;
    hits.forEach(([n, w]) => tone(midiOf(t, n), undefined, Math.max(.15, n[2] * 30 / S.song.bpm * .95), .09, w));
  } catch (x) { }
  return r;
};

const _render = render;
render = function () { _render.apply(this, arguments); if (S.tab !== "song" && ED.si >= 0) { ED.si = -1; syncFloat(); } };

/* ---------- export d'une partie : un instrument seul, toujours avec le chiffrage des accords ---------- */
function partHtml() {
  const ins = songInstruments();
  if (PART && PART !== "*" && !ins.includes(PART)) PART = "";
  return `<span class="muted">Exporter :</span><select data-act="part-sel" aria-label="Partie à exporter">
    <option value="" ${PART === "" ? "selected" : ""}>Le morceau en entier</option>
    ${ins.map(n => `<option value="${esc(n)}" ${PART === n ? "selected" : ""}>Seulement ${esc(n)} (avec les accords)</option>`).join("")}
    ${ins.length > 1 ? `<option value="*" ${PART === "*" ? "selected" : ""}>Toutes les parties, une par page</option>` : ""}</select>`;
}
function syncLabels(si) {                        // après un changement de nom d'instrument : libellés des listes, sans reconstruire la page
  const pb = $("partbox"); if (pb) pb.innerHTML = partHtml();
  document.querySelectorAll("option[data-lab]").forEach(o => {
    const [a, k] = o.dataset.lab.split(":").map(Number), sec = S.song.sections[a]; if (sec && k < nStaves(sec)) o.textContent = `Portée ${k + 1} · ${insName(sec, k)}`;
  });
}

/* ---------- arranger : répartir les notes d'un accord, harmoniser le thème, échanger les lignes ---------- */
const ARR = {};
const STEPS = [[2, "Tierce au-dessus"], [-2, "Tierce en dessous"], [3, "Quarte au-dessus"], [-3, "Quarte en dessous"], [4, "Quinte au-dessus"], [-4, "Quinte en dessous"], [5, "Sixte au-dessus"], [-5, "Sixte en dessous"], [7, "Octave au-dessus"], [-7, "Octave en dessous"]];
const ROLES = ["Fondamentale (do)", "Tierce (mi)", "Quinte (sol)", "Septième (si♭)"];
const CENTER = { sol: 67, fa: 48, ut3: 60, ut4: 55 };            // hauteur MIDI autour de laquelle on range les notes d'accord, selon la clé
const STEP_OF = { 0: 0, 3: 2, 4: 2, 5: 3, 6: 4, 7: 4, 9: 5, 10: 6, 11: 6 };        // intervalle en demi-tons -> nombre de lettres au-dessus de la fondamentale
const clampN = (x, a, b) => Math.max(a, Math.min(b, x));
function arrCfg(si, sec) {
  const nb = sec.bars.length, nst = nStaves(sec), c = ARR[si] || (ARR[si] = {});
  if (!Array.isArray(c.r)) c.r = nst < 2 ? [-1, -1, -1, -1] : [nst - 1, 0, Math.min(1, nst - 1), Math.min(2, nst - 1)];
  c.r = c.r.map(x => (x >= nst ? -1 : x));
  c.a = clampN(c.a || 1, 1, nb); c.b = clampN(c.b || nb, c.a, nb);
  if (!c.rh) c.rh = "w";
  if (!c.hi) c.hi = -2;
  c.hs = clampN(c.hs | 0, 0, nst - 1); c.sx = clampN(c.sx | 0, 0, nst - 1);
  c.sy = c.sy === undefined ? Math.min(1, nst - 1) : clampN(c.sy, 0, nst - 1);
  if (c.hd === undefined || c.hd >= nst) c.hd = -1;
  return c;
}
function arrHtml(si, sec) {
  const c = arrCfg(si, sec), nb = sec.bars.length, nst = nStaves(sec);
  const opts = (from, to, sel) => Array.from({ length: to - from + 1 }, (_, i) => `<option value="${from + i}" ${from + i === sel ? "selected" : ""}>${from + i}</option>`).join("");
  const stO = (sel, none) => (none ? `<option value="-1" ${sel < 0 ? "selected" : ""}>${none}</option>` : "") + Array.from({ length: nst }, (_, k) => `<option value="${k}" data-lab="${si}:${k}" ${k === sel ? "selected" : ""}>Portée ${k + 1} · ${esc(insName(sec, k))}</option>`).join("");
  const sel = (f, html, lab) => `<label class="muted">${lab} <select data-act="arr-f" data-si="${si}" data-f="${f}">${html}</select></label>`;
  return `<details class="arr" data-arr="${si}" ${c.open ? "open" : ""}><summary>🎼 Arranger : répartir les accords, harmoniser le thème, échanger les lignes</summary>
    <div class="tr" style="margin-top:6px"><span class="muted">Mesures</span>${sel("a", opts(1, nb, c.a), "")}<span class="muted">à</span>${sel("b", opts(c.a, nb, c.b), "")}
     <label class="muted"><input type="checkbox" data-act="arr-f" data-si="${si}" data-f="over" ${c.over ? "checked" : ""}> remplacer ce qui est déjà écrit sur la portée visée</label></div>
    <h4>1 · Répartir chaque accord entre les instruments</h4>
    <div class="muted">Pour chaque note de l’accord, choisis la portée qui la joue (sur un do7 : do à la basse, mi au thème, sol au violon, si♭ à un autre instrument). Les mesures déjà écrites sur la portée visée sont laissées telles quelles.</div>
    <div class="tr" style="margin-top:4px">${ROLES.map((n, i) => sel("r" + i, stO(c.r[i], "— personne"), n)).join("")}</div>
    <div class="tr" style="margin-top:4px">${sel("rh", `<option value="w" ${c.rh === "w" ? "selected" : ""}>Tenu toute la mesure</option><option value="b" ${c.rh === "b" ? "selected" : ""}>À chaque temps</option>`, "Jeu")}
     <button class="btn sm" data-act="arr-chords" data-si="${si}">Répartir sur ces mesures</button>
     <button class="btn sm sec" data-act="arr-chords-all" data-si="${si}" title="Toutes les mesures de toutes les sections ; les portées manquantes sont créées">Dans toutes les sections</button></div>
    <h4>2 · Harmoniser le thème (accompagnement à un intervalle)</h4>
    <div class="muted">Recopie une portée à un intervalle donné, dans la gamme de la tonalité.</div>
    <div class="tr" style="margin-top:4px">${sel("hs", stO(c.hs), "Source")}${sel("hi", STEPS.map(([v, n]) => `<option value="${v}" ${v === c.hi ? "selected" : ""}>${n}</option>`).join(""), "Intervalle")}
     ${sel("hd", stO(c.hd, "Nouvelle portée"), "Vers")}
     <input type="text" class="ins" list="ins-list" data-act="arr-f" data-si="${si}" data-f="hn" value="${esc(c.hn || "")}" placeholder="Instrument (facultatif)" maxlength="24" size="16" aria-label="Instrument de la ligne créée">
     <button class="btn sm" data-act="arr-harm" data-si="${si}">Harmoniser</button></div>
    <h4>3 · Échanger deux lignes (les instruments se passent la mélodie)</h4>
    <div class="tr" style="margin-top:4px">${sel("sx", stO(c.sx), "Entre")}${sel("sy", stO(c.sy), "et")}
     <button class="btn sm" data-act="arr-swap" data-si="${si}">Échanger sur ces mesures</button></div>
    ${c.msg ? `<div class="muted arrmsg" style="margin-top:6px">${esc(c.msg)}</div>` : ""}</details>`;
}
function shiftDia(n, step) {                      // décale une note {d,s,o} de « step » degrés de la gamme, en gardant son altération éventuelle
  const SC = S.song.mode === "min" ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  const alt = mod(n.s - SC[n.d] + 6, 12) - 6, D = n.d + 7 * (n.o + (n.s - alt - SC[n.d]) / 12) + step;
  const d2 = mod(D, 7), A = SC[d2] + 12 * ((D - d2) / 7) + alt, s2 = mod(A, 12);
  return { d: d2, s: s2, o: (A - s2) / 12 };
}
function chordNote(t, clef, role, ch, iv) {       // note de l'accord (rang 0 = fondamentale…), écrite dans le registre de la clé
  const root = spell(t, ch.d, ch.s), pc = mod(t.pc + ch.s + iv, 12), ctr = CENTER[clef] - (role === 0 && clef === "fa" ? 5 : 0);
  return relSpelled(t, mod(root.l + STEP_OF[iv], 7), ctr + mod(pc - ctr + 6, 12) - 6);
}
function ensureStaves(sec, k, ref) {              // crée les portées manquantes jusqu'à k, en copiant clé et instrument de la section de référence
  while (nStaves(sec) <= k && nStaves(sec) < MAXST) { const j = nStaves(sec), o = { clef: clefOf(vOf(ref, j)) }; if (o.clef === "sol") delete o.clef; if (vOf(ref, j).ins) o.ins = vOf(ref, j).ins; (sec.st = sec.st || []).push(o); }
}
const busyBar = (list, b, ppb) => list.some(x => x.a < (b + 1) * ppb && x.a + x.n > b * ppb);
function arrChords(si, c, all) {
  const ppb = perBar(), ref = S.song.sections[si], beats = S.song.sig === "6/8" ? 2 : ppb / 2, len = ppb / beats;
  let wrote = 0, kept = 0, nb0 = 0;
  (all ? S.song.sections : [ref]).forEach(sec => {
    c.r.forEach(k => { if (k >= 0 && sec !== ref) ensureStaves(sec, k, ref); });
    const t = secTon(sec), nb = sec.bars.length, lists = {};
    for (let b = all ? 0 : c.a - 1; b <= (all ? nb - 1 : Math.min(c.b, nb) - 1); b++) {
      const ch = sec.bars[b]; if (!ch || !CH[ch.q]) continue;
      const by = {}; CH[ch.q].slice(0, 4).forEach((iv, i) => { const k = c.r[i]; if (k >= 0 && k < nStaves(sec)) (by[k] = by[k] || []).push([i, iv]); });
      Object.keys(by).forEach(ks => {
        const k = +ks; let list = lists[k] || toAbs(vOf(sec, k));
        if (busyBar(list, b, ppb)) { if (!c.over) { kept++; lists[k] = list; return; } list = clearRange(list, b * ppb, (b + 1) * ppb); }
        by[k].forEach(([i, iv]) => {
          const rel = chordNote(t, clefOf(vOf(sec, k)), i, ch, iv);
          if (c.rh === "b") for (let j = 0; j < beats; j++) list.push({ a: b * ppb + j * len, n: len, d: rel.d, s: rel.s, o: rel.o });
          else list.push({ a: b * ppb, n: ppb, d: rel.d, s: rel.s, o: rel.o });
          wrote++;
        });
        lists[k] = list;
      });
    }
    Object.keys(lists).forEach(k => fromAbs(sec, vOf(sec, +k), lists[k]));
  });
  if (!wrote && !kept) return "Rien à répartir : choisis au moins une portée pour une note d’accord, et place des accords dans les mesures.";
  return `✓ ${wrote} note${wrote > 1 ? "s" : ""} écrite${wrote > 1 ? "s" : ""}.${kept ? ` ${kept} mesure${kept > 1 ? "s" : ""} déjà écrite${kept > 1 ? "s" : ""} laissée${kept > 1 ? "s" : ""} telle${kept > 1 ? "s" : ""} quelle${kept > 1 ? "s" : ""} (coche « remplacer » pour les réécrire).` : ""}`;
}
function arrHarm(si, c) {
  const sec = S.song.sections[si], ppb = perBar(), A = (c.a - 1) * ppb, B = c.b * ppb;
  if (c.hd === c.hs) return "Choisis une portée de destination différente de la source.";
  const src = vOf(sec, c.hs), notes = toAbs(src).filter(x => x.a >= A && x.a < B);
  if (!notes.length) return `La portée ${c.hs + 1} n’a pas de notes sur les mesures ${c.a} à ${c.b}.`;
  let k = c.hd;
  if (k < 0) {
    if (nStaves(sec) >= MAXST) return `Une section ne peut pas avoir plus de ${MAXST} portées : choisis une portée existante.`;
    const o = { clef: c.hi <= -5 ? "fa" : clefOf(src) }; if (o.clef === "sol") delete o.clef;
    (sec.st = sec.st || []).push(o); k = nStaves(sec) - 1;
  }
  const dv = vOf(sec, k); if (c.hn && c.hn.trim()) dv.ins = c.hn.trim().slice(0, 24);
  let list = toAbs(dv), wrote = 0, kept = 0, out = 0;
  if (c.over) list = clearRange(list, A, B);
  const busy = new Set(); for (let b = c.a - 1; b < c.b; b++) if (busyBar(list, b, ppb)) busy.add(b);
  notes.forEach(x => {
    if (busy.has(Math.floor(x.a / ppb))) { kept++; return; }
    const r = shiftDia(x, c.hi); if (Math.abs(r.o) > 3) { out++; return; }
    list.push({ a: x.a, n: x.n, d: r.d, s: r.s, o: r.o }); wrote++;
  });
  fromAbs(sec, dv, list);
  c.hd = k;
  return `✓ ${wrote} note${wrote > 1 ? "s" : ""} harmonisée${wrote > 1 ? "s" : ""} sur la portée ${k + 1} (${insName(sec, k)}).${kept ? ` ${kept} note${kept > 1 ? "s" : ""} non écrite${kept > 1 ? "s" : ""} : mesure déjà occupée.` : ""}${out ? ` ${out} note${out > 1 ? "s" : ""} hors de portée ignorée${out > 1 ? "s" : ""}.` : ""}`;
}
function arrSwap(si, c) {
  const sec = S.song.sections[si], ppb = perBar(), A = (c.a - 1) * ppb, B = c.b * ppb;
  if (c.sx === c.sy) return "Choisis deux portées différentes.";
  const cutAt = (list, p) => { const o = []; list.forEach(n => { if (n.a < p && n.a + n.n > p) { o.push(Object.assign({}, n, { n: p - n.a }), Object.assign({}, n, { a: p, n: n.a + n.n - p })); } else o.push(n); }); return o; };
  const vx = vOf(sec, c.sx), vy = vOf(sec, c.sy), lx = cutAt(cutAt(toAbs(vx), A), B), ly = cutAt(cutAt(toAbs(vy), A), B), inR = n => n.a >= A && n.a < B;
  fromAbs(sec, vx, lx.filter(n => !inR(n)).concat(ly.filter(inR)));
  fromAbs(sec, vy, ly.filter(n => !inR(n)).concat(lx.filter(inR)));
  return `✓ Mesures ${c.a} à ${c.b} échangées entre ${insName(sec, c.sx)} (portée ${c.sx + 1}) et ${insName(sec, c.sy)} (portée ${c.sy + 1}).`;
}
document.addEventListener("click", ev => {
  const t = ev.target.closest("[data-act]"), act = t && t.dataset.act; if (!/^arr-(chords|chords-all|harm|swap)$/.test(act || "")) return;
  const si = +t.dataset.si, sec = S.song.sections[si]; if (!sec) return;
  const c = arrCfg(si, sec); c.open = true;
  c.msg = act === "arr-harm" ? arrHarm(si, c) : act === "arr-swap" ? arrSwap(si, c) : arrChords(si, c, act === "arr-chords-all");
  persist(); render();
});
document.addEventListener("change", ev => {
  const t = ev.target, k = t.dataset && t.dataset.act;
  if (k === "part-sel") { PART = t.value; return; }
  if (k === "ins-name") {                         // nom d'instrument : mis à jour sur place (pas de reconstruction, pour ne pas perdre le clic suivant)
    const sec = S.song.sections[+t.dataset.si]; if (!sec) return;
    const v = vOf(sec, +t.dataset.v), n = t.value.trim().slice(0, 24);
    if (n) v.ins = n; else delete v.ins;
    persist(); syncLabels(); return;
  }
  if (k !== "arr-f") return;
  const si = +t.dataset.si, sec = S.song.sections[si]; if (!sec) return;
  const c = arrCfg(si, sec), f = t.dataset.f; c.msg = "";
  if (f === "over") c.over = t.checked;
  else if (f === "rh") c.rh = t.value;
  else if (f === "hn") { c.hn = t.value; return; }
  else if (/^r\d$/.test(f)) c.r[+f[1]] = +t.value;
  else c[f] = +t.value;
  if (f === "a" && c.b < c.a) c.b = c.a;
  refresh();
});
document.addEventListener("toggle", ev => { const d = ev.target; if (d && d.dataset && d.dataset.arr !== undefined) { const c = ARR[+d.dataset.arr]; if (c) c.open = d.open; } }, true);

/* ---------- partition en PDF (pour Google Drive / ZIP) : pages dessinées sur canvas, assemblées en PDF sans bibliothèque ---------- */
async function makePdf(jpgs) {
  const enc = t => new TextEncoder().encode(t), parts = [], offs = []; let len = 0;
  const push = d => { parts.push(d); len += d.size !== undefined ? d.size : d.byteLength; };
  const obj = (n, head, stream) => { offs[n] = len; push(enc(`${n} 0 obj\n${head}\n`)); if (stream) { push(enc("stream\n")); push(stream); push(enc("\nendstream\n")); } push(enc("endobj\n")); };
  push(enc("%PDF-1.4\n"));
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${jpgs.length} /Kids [${jpgs.map((_, i) => `${3 + 3 * i} 0 R`).join(" ")}] >>`);
  for (let i = 0; i < jpgs.length; i++) {
    const { blob, w, h } = jpgs[i], c = enc("q 595 0 0 842 0 0 cm /Im0 Do Q");
    obj(3 + 3 * i, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 ${4 + 3 * i} 0 R >> >> /Contents ${5 + 3 * i} 0 R >>`);
    obj(4 + 3 * i, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${blob.size} >>`, blob);
    obj(5 + 3 * i, `<< /Length ${c.byteLength} >>`, c);
  }
  const n = 3 + 3 * jpgs.length, xr = len;
  push(enc(`xref\n0 ${n}\n0000000000 65535 f \n${offs.slice(1).map(o => String(o).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${xr}\n%%EOF\n`));
  return new Blob(parts, { type: "application/pdf" });
}
function svgImage(svg) {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg), w = +m[1], h = +m[2];
  const src = svg.replace(/^<svg ([^>]*?)style="[^"]*"/, "<svg $1").replace("<svg ", `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" `);
  return new Promise((res, rej) => { const im = new Image(); im.onload = () => res({ im, w, h }); im.onerror = () => rej(new Error("Rendu de la partition impossible.")); im.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(src); });
}
async function songPdf(entry, part) {                   // entry = { song, tonic } tel qu'enregistré dans « Morceaux »
  if (!entry || !validSong(entry.song)) throw new Error("Morceau illisible.");
  /* 1) tout ce qui dépend de l'état de l'application (S.song, S.tonic) est calculé d'un trait, puis l'état est rétabli */
  const keep = [S.song, S.tonic, S.dict], old = [LINE, INK, GOLD, CHORD], lay = [];
  LINE = "#555"; INK = "#000"; GOLD = "#000"; CHORD = "#000";
  try {
    S.song = Object.assign(newSong(), JSON.parse(JSON.stringify(entry.song)));
    const tt = entry.tonic && TON.find(x => x.l === entry.tonic[0] && x.a === entry.tonic[1]); if (tt) { S.tonic = tt; S.dict = tt; }
    const so = S.song, mode = so.mode === "min" ? "mineur" : "majeur";
    lay.push({ t: "h1", x: (so.name || "Morceau") + (part ? " — " + part : "") }, { t: "sub", x: `Tonalité : ${nmN(S.tonic)} ${mode} · ${so.sig} · ♩ = ${so.bpm}` });
    so.sections.forEach((sec, si) => {
      const sh = shiftOf(sec), rows = Math.ceil(sec.bars.length / 4);
      const ks = part ? partStaves(sec, part) : null, tacet = part && !ks.some(k => (vOf(sec, k).mel || []).length);
      lay.push({ t: "h2", x: `${sec.name}${(sec.rep || 1) > 1 ? " ×" + sec.rep : ""}${sh ? ` — en ${nmN(secTon(sec))} ${mode}` : ""}${tacet ? " — silence (accords seuls)" : ""}` });
      if (part && ks.length) for (let r = 0; r < rows; r++) lay.push({ t: "sys", nb: so.cs === true ? 1 : 0, crops: ks.map((k, i) => cropOf(si, k, i === 0)), svgs: (so.cs === true ? [chordStaffSvg(si, true, r)] : []).concat(ks.map((k, i) => staffSvg(si, k, true, r, i === 0))) });
      else if (!part && hasMel(sec)) for (let r = 0; r < rows; r++) lay.push({ t: "sys", nb: so.cs === true ? 1 : 0, crops: Array.from({ length: nStaves(sec) }, (_, k) => cropOf(si, k)), svgs: (so.cs === true ? [chordStaffSvg(si, true, r)] : []).concat(Array.from({ length: nStaves(sec) }, (_, k) => staffSvg(si, k, true, r))) });
      else if (!part && so.cs === true) for (let r = 0; r < rows; r++) lay.push({ t: "sys", svgs: [chordStaffSvg(si, true, r)] });
      else for (let r = 0; r < rows; r++) lay.push({ t: "grid", cells: Array.from({ length: 4 }, (_, k) => { const b = r * 4 + k; if (b >= sec.bars.length) return null; const c = sec.bars[b]; return { n: b + 1, x: c ? cName(spell(secTon(sec), c.d, c.s), c.q) : "" }; }) });
    });
  } finally { S.song = keep[0]; S.tonic = keep[1]; S.dict = keep[2]; [LINE, INK, GOLD, CHORD] = old; }
  /* 2) dessin des pages (A4, 150 ppp) */
  const PW = 1240, PH = 1754, M = 90, CW = PW - 2 * M, pages = []; let cvs, cx, y;
  const page = () => { cvs = document.createElement("canvas"); cvs.width = PW; cvs.height = PH; cx = cvs.getContext("2d"); cx.fillStyle = "#fff"; cx.fillRect(0, 0, PW, PH); cx.fillStyle = "#000"; cx.textBaseline = "alphabetic"; y = M; pages.push(cvs); };
  const room = h => { if (y + h > PH - M) page(); };
  page();
  for (const it of lay) {
    if (it.t === "h1") { cx.fillStyle = "#000"; cx.font = "700 46px system-ui,sans-serif"; cx.fillText(it.x, M, y + 40, CW); y += 64; }
    else if (it.t === "sub") { cx.fillStyle = "#444"; cx.font = "26px system-ui,sans-serif"; cx.fillText(it.x, M, y + 24, CW); y += 58; }
    else if (it.t === "h2") { room(120); cx.fillStyle = "#000"; cx.font = "700 32px system-ui,sans-serif"; cx.fillText(it.x, M, y + 28, CW); y += 46; }
    else if (it.t === "grid") {
      room(100); const cw = CW / 4; cx.strokeStyle = "#555"; cx.lineWidth = 2;
      it.cells.forEach((c, k) => { if (!c) return; cx.strokeRect(M + k * cw, y, cw, 84); cx.fillStyle = "#666"; cx.font = "18px system-ui,sans-serif"; cx.fillText(c.n, M + k * cw + 8, y + 22); cx.fillStyle = "#000"; cx.font = "700 32px system-ui,sans-serif"; cx.fillText(c.x, M + k * cw + 14, y + 62, cw - 20); });
      y += 100;
    } else {
      const imgs = await Promise.all(it.svgs.map(svgImage)), sc = Math.min(CW / imgs[0].w, 2.2), tot = imgs.reduce((a, i) => a + i.h * sc, 0) + 20;
      room(tot);
      const y00 = y, nb = it.nb || 0, cr = it.crops || [], ns = cr.length;
      imgs.forEach(i => { cx.drawImage(i.im, M, y, i.w * sc, i.h * sc); y += i.h * sc; });
      if (ns > 1) {                                                              // accolade entre les portées du système
        const u0 = imgs[nb].h * sc / (ROWH - cr[0]), ul = imgs[imgs.length - 1].h * sc / (ROWH - cr[ns - 1]), top = y00 + imgs.slice(0, nb).reduce((a, i) => a + i.h * sc, 0) + (40 - cr[0]) * u0, bot = y - imgs[imgs.length - 1].h * sc + (72 - cr[ns - 1]) * ul;
        cx.save(); cx.strokeStyle = "#000"; cx.lineWidth = 3; cx.stroke(new Path2D(bracePath(M - 24, top, 20, bot - top))); cx.beginPath(); cx.moveTo(M - 4, top); cx.lineTo(M - 4, bot); cx.lineWidth = 2.5; cx.stroke(); cx.restore();
      }
      y += 20;
    }
  }
  pages.forEach((c, i) => { const g = c.getContext("2d"); g.fillStyle = "#888"; g.font = "18px system-ui,sans-serif"; g.fillText(`Atelier modal · ${i + 1}/${pages.length}`, M, PH - 40); });
  const jpgs = []; for (const c of pages) jpgs.push({ blob: await new Promise(r => c.toBlob(r, "image/jpeg", .9)), w: c.width, h: c.height });
  return makePdf(jpgs);
}

window.__melPdf = songPdf;
window.__melParts = entry => {                    // instruments d'un morceau enregistré (vide s'il n'y en a qu'un : la partie seule serait identique au morceau)
  try {
    if (!entry || !entry.song || !Array.isArray(entry.song.sections)) return [];
    const out = []; let any = false;
    entry.song.sections.forEach(sec => {
      const all = [sec].concat(sec.st || []);
      all.forEach((v, k) => { if (v && v.mel && v.mel.length) any = true; const n = ((v && v.ins) || "").trim() || (k === 0 ? "Thème" : "Portée " + (k + 1)); if (!out.includes(n)) out.push(n); });
    });
    return any && out.length > 1 ? out : [];
  } catch (x) { return []; }
};
document.addEventListener("keydown", ev => {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const tg = ev.target, tag = tg && tg.tagName; if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (tg && tg.isContentEditable)) return;
  if (ED.capture) {                                                    // réglage d'un raccourci
    ev.preventDefault();
    if (ev.key !== "Escape") { const a = ED.capture; Object.keys(KEYS).forEach(x => { if (KEYS[x] === ev.key && x !== a) KEYS[x] = ""; }); KEYS[a] = ev.key; saveKeys(); }
    ED.capture = null; refresh(); return;
  }
  if (ED.si < 0 || S.tab !== "song") return;
  const sec = S.song.sections[ED.si]; if (!sec) return;
  const v = cv(sec), total = sec.bars.length * perBar(), k = ev.key; let did = true;
  const act = Object.keys(KEYS).find(a => KEYS[a] && KEYS[a] === k);
  if (/^[1-7]$/.test(k)) { const rel = degreeRel(sec, +k - 1); doNote(sec, v, rel, midiOf(secTon(sec), [0, 0, 0, rel.d, rel.s, rel.o])); }
  else if (act && DURKEY[act]) doDur(sec, v, DURKEY[act]);
  else if (act === "silence") doRest(sec, v);
  else if (act === "back") backspace(sec, v);
  else if (act === "left") { if (ED.mode === "rhythm") { const l = toAbs(v).map(x => x.a).filter(a => a < ED.pos).sort((x, y) => y - x); ED.pos = l.length ? l[0] : 0; } else ED.pos = Math.max(0, ED.pos - 1); }
  else if (act === "right") { if (ED.mode === "rhythm") { const l = toAbs(v).map(x => x.a).filter(a => a > ED.pos).sort((x, y) => x - y); if (l.length) ED.pos = l[0]; } else ED.pos = Math.min(total, ED.pos + 1); }
  else if (act === "octUp") ED.base = Math.min(72, ED.base + 12);
  else if (act === "octDown") ED.base = Math.max(36, ED.base - 12);
  else if (act === "sharp") ED.stAcc = ED.stAcc === "#" ? "" : "#";
  else if (act === "flat") ED.stAcc = ED.stAcc === "b" ? "" : "b";
  else did = false;
  if (!did) return;
  ev.preventDefault(); persist(); if (ED.grew) { ED.grew = false; render(); } else refresh();
});
window.__mel = { toText, fromText, midiOf, vOf, chordProps, posOf, ED, printHtml };
if (S.tab === "song") render();
})();
