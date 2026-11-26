// texte -> storyboard readsic -> morceau Atelier modal ({ song, tonic }) + ZIP importable + lien #m=
// Usage :
//   node scripts/text-to-score.mjs texte.txt [--analyse analyse.json] [--out dossier] [--name "Titre"]
//                                      [--wpm 170] [--characters "loup,chien"] [--atelier-url http://127.0.0.1:8090/]
// Sorties dans --out (défaut ./export) : <nom>.morceau.json, <nom>.zip, <nom>.plan.json, <nom>.lien.txt
// Rien n'est envoyé sur le réseau.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { splitSentences, analyzeWindow } from '../src/analyzer.js';
import { buildStoryboard } from '../src/storyboard.js';
import { normalizeScores } from '../src/llm-analyzer.js';
import { keyInfo } from '../src/places.js';
import { buildSongEntry, atelierLink } from '../src/score-export.js';

// ---- arguments -------------------------------------------------------------------------------
const args = process.argv.slice(2);
const texteFile = args[0];
if (!texteFile) {
  console.error('usage: node scripts/text-to-score.mjs <texte.txt> [--analyse f.json] [--out dir] [--name "…"] [--wpm 170] [--characters "a,b"] [--atelier-url URL]');
  process.exit(1);
}
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const name = opt('name', path.basename(texteFile).replace(/\.[^.]+$/, ''));
const wpm = Number(opt('wpm', 170));
const outDir = opt('out', 'export');
const analyseFile = opt('analyse', null);
const atelierUrl = opt('atelier-url', 'http://127.0.0.1:8090/');
const characters = (opt('characters', '') || '').split(',').map((s) => s.trim()).filter(Boolean);

// ---- texte -> phrases -> scores -> storyboard -> morceau --------------------------------------
const text = readFileSync(texteFile, 'utf8');
const sentences = splitSentences(text);
let scores = null;
if (analyseFile) {
  const raw = JSON.parse(readFileSync(analyseFile, 'utf8'));
  scores = normalizeScores(raw.scores ?? raw, sentences.length);
}
const sentScore = (i) => scores ? { tension: scores[i].tension, valence: scores[i].valence, movement: scores[i].movement } : analyzeWindow(sentences, i, [1]);
const detect = scores ? (s, i) => scores[i].place ?? undefined : undefined;
const sb = buildStoryboard(sentences, sentScore, { detect, characters });

const { song, tonic, plan, tonicPc, modeId0 } = buildSongEntry(sentences, sb, { wpm, name });
const entry = { song, tonic };
const link = atelierLink(entry, atelierUrl);

// ---- ZIP "sauvegarde Atelier modal" (méthode 0, stored) --------------------------------------
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function makeZipStored(entries) {
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const chunks = [], central = [];
  let offset = 0;
  for (const { name: nm, data } of entries) {
    const nameBuf = Buffer.from(nm, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8); local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, data);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(0, 10); cd.writeUInt16LE(dosTime, 12); cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28); cd.writeUInt32LE(0, 38); cd.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([cd, nameBuf]));
    offset += 30 + nameBuf.length + data.length;
  }
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cdBuf, eocd]);
}

const backup = { v: 1, saved: new Date().toISOString(), songs: { [name]: entry }, playlists: { lists: [], cur: 0 } };

// ---- écriture --------------------------------------------------------------------------------
mkdirSync(outDir, { recursive: true });
writeFileSync(path.join(outDir, name + '.morceau.json'), JSON.stringify(entry, null, 1));
writeFileSync(path.join(outDir, name + '.zip'), makeZipStored([{ name: 'morceaux.json', data: Buffer.from(JSON.stringify(backup, null, 1), 'utf8') }]));
writeFileSync(path.join(outDir, name + '.plan.json'), JSON.stringify({ name, tonic, wpm, sentences: sentences.length, chapters: sb.chapters, characters: sb.characters, plan }, null, 1));
writeFileSync(path.join(outDir, name + '.lien.txt'), link + '\n');

const bars = song.sections.reduce((n, s) => n + s.bars.length, 0);
const notes = song.sections.reduce((n, s) => n + (s.mel?.length ?? 0) + s.st.reduce((a, v) => a + (v.mel?.length ?? 0), 0), 0);
console.log(`OK — ${name}`);
console.log(`  ${sentences.length} phrases, ${sb.chapters.length} chapitre(s), ${song.sections.length} section(s), ${bars} mesures, ${notes} notes`);
console.log(`  tonalité : ${keyInfo(tonicPc, modeId0).label} (pc ${tonicPc}), bpm ${song.bpm}, mode song=${song.mode}`);
console.log(`  -> ${path.join(outDir, name + '.morceau.json')}  (objet {song, tonic})`);
console.log(`  -> ${path.join(outDir, name + '.zip')}  (importable dans Atelier modal : sauvegarde > importer le ZIP)`);
console.log(`  -> ${path.join(outDir, name + '.lien.txt')}  (lien #m= à ouvrir dans Atelier modal)`);
console.log(`  lien : ${link.slice(0, 120)}${link.length > 120 ? '…' : ''} (${link.length} caractères)`);
