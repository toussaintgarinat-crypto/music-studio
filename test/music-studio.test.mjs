import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { splitSentences, analyzeWindow } from '../readsic/src/analyzer.js';
import { buildStoryboard } from '../readsic/src/storyboard.js';
import { buildSongEntry, encodeSong, atelierLink } from '../readsic/src/score-export.js';
import { LlmScores } from '../readsic/src/llm-analyzer.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const text = readFileSync(path.join(root, 'readsic/examples/le-loup-et-le-chien.txt'), 'utf8');
const sentences = splitSentences(text);
assert.ok(sentences.length > 5, 'exemple découpé en phrases');

const sb = buildStoryboard(sentences, (i) => analyzeWindow(sentences, i, [1]), {});
assert.ok(sb.chapters.length >= 1, 'chapitres');
assert.equal(sb.plan.tension.length, sentences.length, 'plan phrase par phrase');

const { song, tonic, tonicPc } = buildSongEntry(sentences, sb, { wpm: 170, name: 'Test' });
assert.ok(song.sections.length >= 1, 'sections');
const bars = song.sections.reduce((n, s) => n + s.bars.length, 0);
assert.ok(bars > 0 && bars <= 96, `mesures dans la limite du décodeur (${bars})`);
assert.ok(song.sections.some((s) => s.mel && s.mel.length), 'une mélodie (leitmotif) est générée');
assert.ok(Array.isArray(tonic) && tonic.length === 2 && Number.isInteger(tonicPc), 'tonalité');

const code = encodeSong({ song, tonic });
const decoded = JSON.parse(Buffer.from(code, 'base64url').toString('utf8'));
assert.equal(decoded[0], 1, 'format lien #m= v1 (décodable par share.js d’atelier-modal)');
assert.equal(decoded[1], 'Test', 'nom du morceau dans le lien');
assert.ok(Array.isArray(decoded[9]) && decoded[9].length === song.sections.length, 'sections dans le lien');

const link = atelierLink({ song, tonic }, 'https://exemple.app/');
assert.ok(link.startsWith('https://exemple.app/#m='), 'lien de partage');

const fakeSend = async (body) => ({
  provider: 'fake', model: 'fake',
  results: body.sentences.map((_, i) => ({ i, tension: 0.5, valence: 'neutre', movement: 0.5, place: null })),
});
const ls = new LlmScores(['Le loup dort.', 'Le chien veille.'], { send: fakeSend });
assert.equal(await ls.completeAll(), true, 'analyse LLM directe (send injecté, ex. clé navigateur)');
assert.equal(ls.done, 2, 'toutes les phrases scorées via send');

console.log(`OK music-studio : ${sentences.length} phrases, ${sb.chapters.length} chapitres, ${song.sections.length} sections, ${bars} mesures, lien ${link.length} car.`);
