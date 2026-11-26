// Pont readsic -> Atelier modal : convertit un storyboard en "morceau" au format natif
// d'Atelier modal ({ song, tonic }) et sait l'encoder en lien de partage #m= (share.js).
// Utilisé par l'UI (bouton « Ouvrir dans Atelier modal ») et par scripts/text-to-score.mjs.
import { PLACES, MODES, VALENCE_MODE, keyInfo } from './places.js';
import { lyricTimings } from './lyrics.js';
import { makeMotif } from './motif.js';

const mod = (x, m) => ((x % m) + m) % m;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// ---- tables Atelier modal (app.js) -----------------------------------------------------------
const NAT = [0, 2, 4, 5, 7, 9, 11];
const TON_BY_PC = [[0, 0], [0, 1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]]; // index = pc
const TI_BY_PC = [0, 1, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13]; // index de [l,a] dans TON (14 entrées, app.js)
const D_OF_S = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
const ROM12 = ['I', '♭II', 'II', '♭III', 'III', 'IV', '♭V', 'V', '♭VI', 'VI', '♭VII', 'VII'];
const MINQ = ['m', 'm7', 'm6', 'm7b5', 'dim'];
const RSUF = { maj: '', m: '', 7: '7', maj7: 'maj7', m7: '7', m7b5: 'ø7', dim: '°', 6: '6', m6: '6', sus4: 'sus4' };
const mkChord = (s, q) => {
  let r = ROM12[s];
  if (MINQ.includes(q)) r = r.toLowerCase();
  return { d: D_OF_S[s], s, q, r: r + RSUF[q] };
};
const refOfPc = (pc) => 60 + (pc > 6 ? pc - 12 : pc); // refOf(tonic) de melody.js
const PPB = 8; // croches par mesure en 4/4 (SE de app.js)
const MAX_BARS = 96; // limite du décodeur de partage d'Atelier modal
const INS_MAP = { flute: 'Flûte', bell: 'Piano', strings: 'Violon', brass: 'Trompette', pluck: 'Guitare' };

// ---- storyboard -> { song, tonic } ------------------------------------------------------------
export function buildSongEntry(sentences, sb, { wpm = 170, name = 'Morceau' } = {}) {
  const timings = lyricTimings(sentences, wpm);
  const durOf = (i) => (timings.starts[i + 1] ?? timings.end) - timings.starts[i];

  const rootPc0 = mod(PLACES[sb.plan.place[0]].pc + sb.plan.offset[0], 12);
  const tonicPc = rootPc0;
  const tonic = TON_BY_PC[rootPc0];
  const modeId0 = VALENCE_MODE[sb.plan.valence[0]] ?? PLACES[sb.plan.place[0]].mode;
  const tempo0 = PLACES[sb.plan.place[0]].tempo * (0.8 + 0.6 * sb.plan.movement[0] + 0.4 * sb.plan.tension[0]);

  const song = {
    name, mode: MODES[modeId0].q === 'M' ? 'maj' : 'min',
    bpm: clamp(Math.round(tempo0), 50, 160), sig: '4/4',
    pstyle: 'ballade', gstyle: 'pop', loop: false, sections: [],
  };

  const plan = [];
  let cur = null, barCursor = 0;
  const newSection = (title) => {
    cur = { name: title.slice(0, 40), rep: 1, bars: [], mel: [], st: [{ clef: 'fa', ins: 'Basse', mel: [] }], clef: 'sol', ins: 'Thème' };
    song.sections.push(cur);
    barCursor = 0;
  };

  for (const ch of sb.chapters) {
    newSection(ch.title);
    for (let i = ch.start; i <= ch.end; i++) {
      const place = sb.plan.place[i];
      const off = sb.plan.offset[i];
      const rootPc = mod(PLACES[place].pc + off, 12);
      const modeId = VALENCE_MODE[sb.plan.valence[i]] ?? PLACES[place].mode;
      const mode = MODES[modeId];
      const tension = sb.plan.tension[i];
      const tempoI = PLACES[place].tempo * (0.8 + 0.6 * sb.plan.movement[i] + 0.4 * tension);
      const nbMes = clamp(Math.round(durOf(i) / (4 * 60 / tempoI)), 1, 8);

      // accord de la phrase, relativement à la tonique globale du morceau
      const sT = mod(rootPc - tonicPc, 12);
      const mv = sb.plan.move[i];
      let acc;
      if (mv?.kind === 'dominante') acc = mkChord(mod(sT + 7, 12), '7');
      else if (mv?.kind === 'sousDominante') acc = mkChord(mod(sT + 5, 12), 'maj');
      else if (mv?.kind === 'relatifMajeur') acc = mkChord(mod(sT + 3, 12), 'maj');
      else if (mv?.kind === 'parallele') acc = mkChord(sT, mode.q === 'M' ? 'm' : 'maj');
      else if (tension >= 0.75 || (sb.plan.phase[i] === 'paroxysme' && tension >= 0.5)) acc = mkChord(sT, 'dim');
      else if (tension >= 0.55) acc = mkChord(mod(sT + 7, 12), '7');
      else acc = mkChord(sT, mode.q === 'M' ? 'maj' : 'm');

      for (let m = 0; m < nbMes; m++) {
        // montée vers le climax : dernière mesure en dominante si la tension monte
        const last = m === nbMes - 1 && nbMes >= 2 && tension >= 0.45 && sb.plan.phase[i] !== 'resolution';
        cur.bars.push(last ? mkChord(mod(sT + 7, 12), '7') : acc);
        cur.st[0].mel.push([barCursor + m, 0, PPB, D_OF_S[sT], sT, -1]); // basse = fondamentale du lieu
        if (barCursor + m >= MAX_BARS) break;
      }

      // leitmotif : personnage annoncé à cette phrase, sinon motif du lieu
      const cue = sb.cues[i][0];
      const character = cue ? sb.characters.find((c) => c.id === cue) : null;
      const motif = character ? character.motif : makeMotif(place);
      const insId = character ? character.instrument : PLACES[place].instrument;
      if (i === ch.start) cur.ins = INS_MAP[insId] ?? 'Thème';
      motif.forEach((g, k) => {
        const posCroches = k * 1.5; // le moteur readsic joue le leitmotif à 0.75 temps/note
        let bar = barCursor + Math.floor(posCroches / PPB);
        let pos = Math.round(posCroches % PPB);
        if (pos >= PPB) { bar += 1; pos = 0; }
        if (bar >= Math.min(barCursor + nbMes, MAX_BARS)) return; // le motif ne déborde pas de sa phrase
        const octG = Math.floor(g / 7), deg = mod(g, 7);
        const midiT = refOfPc(rootPc) + mode.iv[deg] + 12 * octG;
        const delta = midiT - refOfPc(tonicPc);
        cur.mel.push([bar, pos, 2, D_OF_S[mod(delta, 12)], mod(delta, 12), Math.floor(delta / 12)]);
      });

      plan.push({
        i, text: sentences[i].slice(0, 80), phase: sb.plan.phase[i], place, rootPc,
        key: keyInfo(rootPc, modeId).label, mode: modeId, tempo: Math.round(tempoI),
        tension: +tension.toFixed(2), valence: sb.plan.valence[i], movement: +sb.plan.movement[i].toFixed(2),
        move: mv?.kind ?? null, mesures: nbMes, cue: cue ?? null,
      });
      barCursor += nbMes;
      if (barCursor >= MAX_BARS) newSection(ch.title + ' (suite)');
    }
  }

  return { song, tonic, plan, tonicPc, modeId0 };
}

// ---- lien de partage #m= compatible Atelier modal (share.js encodeSong/decodeSong) ------------
export function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64url');
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function encodeSong({ song, tonic }) {
  const [l, a] = tonic;
  const ti = TI_BY_PC[mod(NAT[l] + a, 12)];
  const arr = [1, song.name, song.mode, song.bpm, song.sig, song.pstyle, song.gstyle, song.loop ? 1 : 0, ti,
    song.sections.map((s) => [s.name, s.rep || 1, s.bars.map((b) => (b ? b.s + ':' + b.q : '')), s.shift | 0,
      s.mel && s.mel.length ? s.mel : 0,
      s.st && s.st.length ? s.st.map((v) => [v.clef || 'sol', v.mel || [], v.ins || 0]) : 0,
      s.clef || 0, s.ins || 0]),
    song.cs === false ? 0 : 1];
  return b64urlEncode(JSON.stringify(arr));
}

export function atelierLink(entry, baseUrl) {
  return baseUrl.replace(/\/*$/, '/') + '#m=' + encodeSong(entry);
}
