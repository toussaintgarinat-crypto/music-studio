import { splitSentences, analyzeWindow, detectPlace } from './readsic/src/analyzer.js';
import { buildStoryboard } from './readsic/src/storyboard.js';
import { LlmScores, normalizeScores } from './readsic/src/llm-analyzer.js';
import { buildSongEntry, atelierLink } from './readsic/src/score-export.js';
import { keyInfo } from './readsic/src/places.js';
import { SYSTEM, SCHEMA, normalizeResults, extractJson } from './readsic/src/llm-prompt.mjs';

const $ = id => document.getElementById(id);

let sentences = [], sb = null, llm = null, entry = null, llmInfo = { llm: false };
const state = { source: 'kw', wpm: 170, chars: '', busy: false, msg: '' };

const LLM_PROVIDERS = [
  { id: 'mistral', name: 'Mistral', base: 'https://api.mistral.ai/v1', model: 'mistral-small-latest', keyPh: 'Clé Mistral (console.mistral.ai)' },
  { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini', keyPh: 'Clé OpenAI (sk-…)' },
  { id: 'openrouter', name: 'OpenRouter (plein de modèles)', base: 'https://openrouter.ai/api/v1', model: 'google/gemini-2.5-flash', keyPh: 'Clé OpenRouter (sk-or-…)' },
  { id: 'groq', name: 'Groq (rapide, gratuit)', base: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', keyPh: 'Clé Groq' },
  { id: 'together', name: 'Together AI', base: 'https://api.together.xyz/v1', model: 'meta-llama/Llama-3.3-70B-Instruct-Turbo', keyPh: 'Clé Together' },
  { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat', keyPh: 'Clé DeepSeek' },
  { id: 'ollama', name: 'Ollama (local)', base: 'http://localhost:11434/v1', model: 'llama3.1', keyPh: 'Aucune clé requise' },
  { id: 'lmstudio', name: 'LM Studio (local)', base: 'http://localhost:1234/v1', model: 'ton modèle chargé', keyPh: 'Aucune clé requise' },
  { id: 'custom', name: 'Autre API compatible OpenAI…', base: '', model: '', keyPh: 'Clé de l’API' },
];

const LLM_KEY = 'musicstudio.llm';
let llmCfg = Object.assign(
  { mode: 'direct', provider: 'mistral', key: '', model: 'mistral-small-latest', base: 'https://api.mistral.ai/v1' },
  (() => { try { return JSON.parse(localStorage.getItem(LLM_KEY) ?? '{}'); } catch { return {}; } })(),
);
if (llmCfg.base && !LLM_PROVIDERS.some((p) => p.id !== 'custom' && p.base === llmCfg.base)) llmCfg.provider = 'custom';
const saveLlm = () => { try { localStorage.setItem(LLM_KEY, JSON.stringify(llmCfg)); } catch { /* quota */ } };

async function directSend(body) {
  const sys = SYSTEM + '\n\nRéponds avec un unique objet JSON conforme à ce schéma, sans texte autour :\n' + JSON.stringify(SCHEMA);
  const user = (body.before?.length ? `Contexte (déjà lu) :\n${body.before.join(' ')}\n\n` : '') +
    `Phrases à annoter :\n${body.sentences.map((t, i) => `${i}. ${t}`).join('\n')}`;
  const base = (llmCfg.base || 'https://api.mistral.ai/v1').replace(/\/+$/, '');
  const call = (withFormat) => fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + llmCfg.key.trim() },
    body: JSON.stringify({
      model: llmCfg.model || 'mistral-small-latest', temperature: 0,
      messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
      ...(withFormat ? { response_format: { type: 'json_object' } } : {}),
    }),
  });
  let r = await call(true);
  if (r.status === 400) r = await call(false);
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) throw new Error('clé API invalide ou accès refusé');
  if (r.status === 429) throw new Error('limite de débit atteinte, réessayez');
  if (!r.ok) throw new Error(d.error?.message ?? `erreur fournisseur (${r.status})`);
  const text = d.choices?.[0]?.message?.content;
  if (typeof text !== 'string') throw new Error('réponse du modèle illisible');
  return { provider: 'mistral (navigateur)', model: llmCfg.model, results: normalizeResults(extractJson(text), body.sentences.length) };
}

function esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

async function refreshHealth() {
  llmInfo = await LlmScores.available();
  const sel = $('tx-source');
  if (sel) {
    const opt = sel.querySelector('option[value="llm"]');
    if (opt) { opt.disabled = !llmInfo.llm && !(llmCfg.mode === 'direct' && llmCfg.key.trim()); opt.textContent = llmInfo.llm ? `LLM (${llmInfo.provider}${llmInfo.model ? ' · ' + llmInfo.model : ''})` : (llmCfg.key ? 'LLM (ta clé, navigateur)' : 'LLM (règle une clé ci-dessous)'); }
  }
}

function sentScore(i) {
  const s = llm ? llm.sentScore(i) : null;
  return s || analyzeWindow(sentences, i, [1]);
}
const detect = (s, i) => (llm ? llm.placeAt(i) : detectPlace(s));

async function analyze() {
  const text = $('tx-text').value.trim();
  if (!text) { state.msg = 'Écris ou colle un texte d’abord.'; renderTexte(); return; }
  state.busy = true; state.msg = 'Analyse en cours…'; sb = null; entry = null; llm = null; renderTexte();
  await new Promise(r => setTimeout(r, 30));
  sentences = splitSentences(text);
  state.chars = $('tx-chars').value.split(',').map(s => s.trim()).filter(Boolean);
  if (state.source === 'llm') {
    const direct = llmCfg.mode === 'direct' && llmCfg.key.trim();
    if (direct) {
      llm = new LlmScores(sentences, { send: directSend });
    } else {
      if (!llmInfo.llm) state.msg = 'Pas de clé côté serveur (Vercel sans env) — mets ta propre clé en mode « Navigateur », ou passe en mots-clés.';
      llm = new LlmScores(sentences, {});
    }
    const ok = await llm.completeAll();
    if (!ok) { state.msg = 'LLM indisponible (' + (llm.error ?? 'erreur') + ') — repli sur les mots-clés.'; llm = null; }
  } else if (state.source === 'import' && state.importList) {
    try { const l = new LlmScores(sentences, {}); l.import(state.importList); llm = l; state.msg = 'Analyse importée.'; }
    catch (e) { state.msg = 'Import impossible : ' + e.message; state.source = 'kw'; }
  }
  sb = buildStoryboard(sentences, sentScore, { detect, characters: state.chars });
  state.busy = false;
  state.msg = state.msg && state.msg.startsWith('LLM') ? state.msg : `${sentences.length} phrases analysées, ${sb.chapters.length} chapitre(s).`;
  renderTexte();
}

function generate() {
  if (!sb) return;
  const name = (state.text.match(/^#+\s*(.+)$/m)?.[1] ?? 'Morceau').slice(0, 60);
  entry = buildSongEntry(sentences, sb, { wpm: Number($('tx-wpm').value) || 170, name });
  S.tab = 'song';
  loadSongObj({ song: entry.song, tonic: entry.tonic });
}

function exportJson() {
  if (!entry) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(entry, null, 1)], { type: 'application/json' }));
  a.download = entry.song.name.replace(/[^\wÀ-ÿ-]+/g, '_') + '.morceau.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function planRows() {
  const p = sb.plan;
  return sentences.map((s, i) => `<tr>
    <td class="muted">${i + 1}</td><td>${esc(s.slice(0, 70))}${s.length > 70 ? '…' : ''}</td>
    <td>${esc(p.place[i])}</td><td>${esc(p.valence[i])}</td><td>${esc(p.phase[i])}</td>
    <td><div style="background:#222;border-radius:4px;height:8px;width:70px"><div style="background:#e5675f;height:8px;border-radius:4px;width:${Math.round(p.tension[i] * 100)}%"></div></div></td>
    <td class="muted">${Math.round(p.tension[i] * 100)}</td></tr>`).join('');
}

function renderTexte() {
  const p = $('panel'); if (!p) return;
  const chars = sb ? sb.characters.map(c => `<span class="chip sm">${esc(c.name)} · ${esc(c.instrument)}</span>`).join(' ') : '';
  const chapters = sb ? sb.chapters.map((c, k) => `<li><b>${esc(c.title)}</b> — phrases ${c.start + 1}–${c.end + 1}${c.climax != null ? `, climax p. ${c.climax + 1}` : ''}</li>`).join('') : '';
  const tonic = entry ? keyInfo(entry.tonicPc, entry.modeId0).label : '';
  p.innerHTML = `
  <div class="card"><h2>📖 Texte</h2>
    <textarea id="tx-text" rows="10" style="width:100%;box-sizing:border-box" placeholder="Écris ou colle un texte ici…">${esc(state.text ?? '')}</textarea>
    <div class="tr" style="margin-top:8px;flex-wrap:wrap">
      <button class="btn sm sec" data-act="tx-example">Exemple : Le Loup et le Chien</button>
      <label class="muted">Mots/min <input class="nm" id="tx-wpm" type="number" min="80" max="300" value="${state.wpm}" style="width:70px"></label>
      <label class="muted">Personnages <input class="nm" id="tx-chars" placeholder="loup, chien" value="${esc(state.charsRaw ?? '')}" style="width:140px"></label>
      <select id="tx-source" class="nm">
        <option value="kw" ${state.source === 'kw' ? 'selected' : ''}>Mots-clés (local, sans clé)</option>
        <option value="llm" ${state.source === 'llm' ? 'selected' : ''}>LLM</option>
        <option value="import" ${state.source === 'import' ? 'selected' : ''}>Importer une analyse JSON</option>
      </select>
      <input type="file" id="tx-file" accept=".json" style="display:none">
      <button class="btn sm sec" data-act="tx-file">📂 Fichier d’analyse…</button>
      <button class="btn" data-act="tx-analyze" ${state.busy ? 'disabled' : ''}>Analyser</button>
    </div>
    <details style="margin-top:8px">
      <summary>Réglages LLM</summary>
      <div class="tr" style="margin-top:6px;flex-wrap:wrap">
        <select id="tx-llmmode" class="nm">
          <option value="direct" ${llmCfg.mode === 'direct' ? 'selected' : ''}>Navigateur — ta propre clé (Mistral, stockée seulement dans ce navigateur)</option>
          <option value="server" ${llmCfg.mode === 'server' ? 'selected' : ''}>Serveur — clé en variable d’environnement Vercel (jamais exposée au navigateur, mais l’endpoint est public)</option>
        </select>
      </div>
      <div class="tr" style="margin-top:6px;flex-wrap:wrap">
        <select id="tx-llmprov" class="nm" style="flex:1;min-width:220px">
          ${LLM_PROVIDERS.map((p) => `<option value="${p.id}" ${llmCfg.provider === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
        </select>
      </div>
      <div class="tr" style="margin-top:6px;flex-wrap:wrap">
        <input class="nm" id="tx-llmkey" type="password" autocomplete="off" placeholder="${esc((LLM_PROVIDERS.find((p) => p.id === llmCfg.provider) ?? {}).keyPh ?? 'Clé API')}" value="${esc(llmCfg.key)}" style="flex:1;min-width:200px">
        <input class="nm" id="tx-llmmodel" placeholder="Modèle" value="${esc(llmCfg.model)}" style="width:200px">
      </div>
      <div class="tr" style="margin-top:6px">
        <input class="nm" id="tx-llmbase" placeholder="https://api.…/v1" value="${esc(llmCfg.base)}" style="flex:1">
      </div>
      <div class="muted" style="margin-top:6px">En mode « Navigateur », la clé n’est envoyée qu’à l’API que tu indiques (CORS autorisée) et reste dans ce navigateur (localStorage). Aucune clé n’est requise sur Vercel.</div>
    </details>
    <div class="muted" id="tx-msg" style="margin-top:6px">${esc(state.msg || (llmInfo.llm ? `LLM serveur prêt : ${llmInfo.provider} / ${llmInfo.model}` : llmCfg.key ? 'LLM navigateur prêt (ta clé).' : 'Mode mots-clés (local). Règle une clé LLM ci-dessus pour l’analyse sémantique.'))}</div>
  </div>
  ${sb ? `<div class="card"><h2>Storyboard musical</h2>
    <div class="muted">${sentences.length} phrases · ${sb.chapters.length} chapitre(s) · tonalité du morceau : <b>${esc(tonic || '—')}</b></div>
    ${chars ? `<div class="tr" style="margin:6px 0">Personnages : ${chars}</div>` : ''}
    <details style="margin:6px 0"><summary>Chapitres</summary><ol style="margin:6px 0">${chapters}</ol></details>
    <details style="margin:6px 0"><summary>Plan phrase par phrase</summary>
      <div class="scroll" style="max-height:300px"><table><tr><th>#</th><th>Phrase</th><th>Lieu</th><th>Valence</th><th>Phase</th><th>Tension</th><th></th></tr>${planRows()}</table></div>
    </details>
    <div class="tr" style="margin-top:8px">
      <button class="btn" data-act="tx-generate">🎼 Générer le morceau</button>
      <button class="btn sm sec" data-act="tx-json" ${entry ? '' : 'disabled'}>💾 Télécharger le .morceau.json</button>
      <button class="btn sm sec" data-act="tx-copy" ${entry ? '' : 'disabled'}>🔗 Copier le lien du morceau</button>
    </div>
    <div class="muted" style="margin-top:6px">Le morceau s’ouvre dans l’onglet <b>Morceaux</b> : partition, lecture, export PDF, partage QR/lien. Le lien « #m= » s’ouvre aussi dans Atelier modal (atelier-modal.vercel.app).</div>
  </div>` : ''}`;
  refreshHealth();
}

async function loadExample() {
  try {
    const r = await fetch('readsic/examples/le-loup-et-le-chien.txt');
    state.text = await r.text();
    state.msg = 'Exemple chargé.';
  } catch { state.msg = 'Exemple introuvable (sers l’app via `npm start`).'; }
  renderTexte();
}

document.addEventListener('click', ev => {
  const t = ev.target.closest('[data-act]'); if (!t) return;
  const act = t.dataset.act;
  if (act === 'tx-analyze') {
    state.text = $('tx-text').value;
    state.wpm = Number($('tx-wpm').value) || 170;
    state.charsRaw = $('tx-chars').value;
    state.source = $('tx-source').value;
    llmCfg.mode = $('tx-llmmode')?.value ?? llmCfg.mode;
    llmCfg.provider = $('tx-llmprov')?.value ?? llmCfg.provider;
    llmCfg.key = $('tx-llmkey')?.value ?? '';
    llmCfg.model = $('tx-llmmodel')?.value || 'mistral-small-latest';
    llmCfg.base = $('tx-llmbase')?.value || 'https://api.mistral.ai/v1';
    saveLlm();
    analyze();
  } else if (act === 'tx-generate') {
    state.text = $('tx-text').value;
    state.wpm = Number($('tx-wpm').value) || 170;
    generate();
  } else if (act === 'tx-example') loadExample();
  else if (act === 'tx-file') $('tx-file').click();
  else if (act === 'tx-json') exportJson();
  else if (act === 'tx-copy' && entry) {
    const link = atelierLink(entry, location.origin + location.pathname);
    const done = ok => { state.msg = ok ? 'Lien copié.' : 'Copie impossible ici : copie le lien à la main.'; const m = $('tx-msg'); if (m) m.textContent = state.msg; };
    try { navigator.clipboard.writeText(link).then(() => done(true)).catch(() => done(false)); } catch { done(false); }
  }
});

document.addEventListener('change', ev => {
  if (ev.target.id === 'tx-llmprov') {
    const p = LLM_PROVIDERS.find((x) => x.id === ev.target.value);
    llmCfg.provider = ev.target.value;
    if (p && p.id !== 'custom') {
      llmCfg.base = p.base; llmCfg.model = p.model;
      const b = $('tx-llmbase'), m = $('tx-llmmodel'), k = $('tx-llmkey');
      if (b) b.value = p.base;
      if (m) m.value = p.model;
      if (k) k.placeholder = p.keyPh;
    }
    saveLlm();
  }
  if (ev.target.id === 'tx-file' && ev.target.files[0]) {
    ev.target.files[0].text().then(txt => {
      try {
        const raw = JSON.parse(txt);
        state.importList = raw.scores ?? raw;
        state.source = 'import'; state.msg = 'Analyse prête à être importée (bouton Analyser).';
      } catch (e) { state.msg = 'JSON illisible : ' + e.message; }
      renderTexte();
    });
  }
});

const _render = render;
render = function () {
  if (S.tab === 'texte') renderTexte();
  else _render.apply(this, arguments);
};

refreshHealth();
