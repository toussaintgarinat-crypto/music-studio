import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { providerFromEnv, ProviderError } from './providers.mjs';
import { SYSTEM, SCHEMA, validateRequest, normalizeResults, extractJson } from './readsic/server.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 64 * 1024;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.sf3': 'application/octet-stream',
};
const BLOCK = /^\/(node_modules|\.git|readsic\/(test|scripts)|server\.mjs|providers\.mjs|package(-lock)?\.json|test)(\/|$)/;

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

export function createApp({ provider = null } = {}) {
  provider ??= providerFromEnv();

  async function analyze(body) {
    const { sentences, before } = validateRequest(body);
    const user = (before.length ? `Contexte (déjà lu) :\n${before.join(' ')}\n\n` : '') +
      `Phrases à annoter :\n${sentences.map((t, i) => `${i}. ${t}`).join('\n')}`;
    const text = await provider.complete({ system: SYSTEM, user, schema: SCHEMA });
    return { provider: provider.name, model: provider.model, results: normalizeResults(extractJson(text), sentences.length) };
  }

  const json = (res, status, obj) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { llm: provider.available(), provider: provider.name, model: provider.model ?? null });
      if (req.method === 'POST' && url.pathname === '/api/analyze') {
        if (!provider.available()) throw new HttpError(503, 'aucun fournisseur LLM configuré (voir README : MISTRAL_API_KEY / LLM_PROVIDER / ANTHROPIC_API_KEY)');
        let size = 0; const chunks = [];
        for await (const c of req) { size += c.length; if (size > MAX_BODY) throw new HttpError(413, 'corps trop volumineux'); chunks.push(c); }
        let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'JSON invalide'); }
        return json(res, 200, await analyze(body));
      }
      if (req.method === 'GET') {
        const p = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
        if (BLOCK.test(p)) throw new HttpError(404, 'introuvable');
        const file = path.normalize(path.join(ROOT, p));
        if (!file.startsWith(ROOT + path.sep)) throw new HttpError(404, 'introuvable');
        const data = await readFile(file);
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
        return res.end(data);
      }
      throw new HttpError(405, 'méthode non autorisée');
    } catch (e) {
      if (e instanceof HttpError) return json(res, e.status, { error: e.message });
      if (e instanceof ProviderError) return json(res, e.status, { error: e.message });
      if (e?.code === 'ENOENT') return json(res, 404, { error: 'introuvable' });
      console.error(e);
      return json(res, 500, { error: 'erreur interne' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 8080), host = process.env.HOST ?? '127.0.0.1';
  const provider = providerFromEnv();
  createApp({ provider }).listen(port, host, () => {
    console.log(`music-studio : http://${host}:${port}  (analyse LLM : ${provider.available() ? `${provider.name} / ${provider.model}` : 'désactivée — mots-clés locaux (voir README : MISTRAL_API_KEY ou LLM_PROVIDER)'})`);
  });
}
