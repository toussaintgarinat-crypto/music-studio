# Music studio — un texte en entrée, un morceau en sortie

**Music studio** est la fusion de deux projets :

- **readsic** (moteur, dossier `readsic/`) : analyse un texte phrase par phrase (mots-clés locaux, ou LLM via `/api/analyze`) et en construit un **storyboard musical** — lieux, valences, tension, phases (introduction → développement → paroxysme → résolution), modulations, leitmotifs de personnages — puis le convertit en **morceau** (`src/score-export.js`).
- **atelier-modal** (interface, fichiers racine) : solfège, modes, grilles d'accords, et surtout l'onglet **Morceaux** avec portée, lecture, **export PDF / impression**, partage par QR code ou lien `#m=`, playlists, sauvegarde ZIP / Google Drive.

Résultat : on écrit ou colle un texte dans l'onglet **📖 Texte**, on analyse, on génère le morceau — il s'ouvre dans **Morceaux** avec sa partition, jouable, exportable en PDF, partageable. C'est ce que les deux apps faisaient séparément, plus le passage texte → partition.

## Lancer

```bash
npm install
npm start          # puis ouvrir http://localhost:8080
npm test           # tests readsic + test de bout en bout texte → morceau → lien #m=
```

Sans serveur (fichier `index.html` ouvert directement) : tout fonctionne hors ligne, l'analyse se fait par mots-clés.

## Analyse par LLM — deux modes, au choix

**1. Ta propre clé, directement dans le navigateur (recommandé, par défaut).** Dans l'onglet 📖 Texte → *Réglages LLM*, choisis le mode **Navigateur** et colle ta clé (Mistral par défaut, `https://api.mistral.ai/v1`, modèle `mistral-small-latest`). L'appel part du navigateur vers l'API (CORS autorisée) ; la clé est stockée uniquement dans le `localStorage` de ce navigateur et n'est jamais envoyée ailleurs. **Aucune clé n'est donc requise sur Vercel** : les variables d'environnement Vercel ne sont de toute façon lisibles que côté serveur, jamais par les visiteurs.

**2. Clé côté serveur (optionnel).** Le navigateur ne parle alors qu'à `/api/analyze` ; le serveur (`server.mjs`) porte la clé et choisit le fournisseur (`providers.mjs`) :

| Fournisseur | Lancement |
|---|---|
| **Mistral** | `LLM_PROVIDER=mistral MISTRAL_API_KEY=… npm start` (modèle `mistral-small-latest` par défaut, `LLM_MODEL` pour changer) |
| Anthropic | `ANTHROPIC_API_KEY=… npm start` |
| OpenAI / compatible | `LLM_PROVIDER=openai LLM_API_KEY=… LLM_MODEL=gpt-4o-mini npm start` |
| Local (Ollama, LM Studio) | `LLM_PROVIDER=ollama LLM_MODEL=llama3.1 npm start` — aucune clé |

⚠️ En mode serveur, la clé reste secrète (jamais envoyée au navigateur) mais l'endpoint `/api/analyze` est public : n'importe quel visiteur peut l'utiliser et consommer tes crédits. À n'activer que si tu ajoutes une protection (authentification, rate limiting, Vercel Firewall).

L'onglet **Analyse** (lecture de photo de grille) accepte aussi un preset **Mistral** (`pixtral-*`) avec ta propre clé, stockée seulement dans le navigateur.

## Texte → morceau en ligne de commande

```bash
node readsic/scripts/text-to-score.mjs readsic/examples/le-loup-et-le-chien.txt --out export
# produit : <nom>.morceau.json, <nom>.zip (importable), <nom>.plan.json, <nom>.lien.txt (#m=)
```

## Structure

```
index.html, app.js, melody.js, …   interface atelier-modal (portées, lecture, PDF, partage)
texte.js                           onglet « 📖 Texte » : texte → storyboard → morceau → onglet Morceaux
server.mjs, providers.mjs          handler local : statique + /api/analyze + /api/health (createHandler réutilisé par Vercel)
api/                               fonctions serverless Vercel (analyze, health, _handler partagé)
readsic/                           moteur readsic (src/, test/, scripts/, examples/) — modules ES purs
test/                              smoke : exemple → morceau → lien #m= valide + handler api
vercel.json, .vercelignore, .env.example   config déploiement Vercel
```

## Déploiement Vercel (prêt)

Le site est 100 % statique (servi tel quel par Vercel) ; seule l'analyse LLM passe par deux fonctions serverless Node :

```
api/analyze.mjs   -> POST /api/analyze   (maxDuration 60 s)
api/health.mjs    -> GET  /api/health
api/_handler.mjs  -> handler partagé (createHandler de server.mjs, providerFromEnv)
```

**Déployer :**

1. Dashboard Vercel → *Add New → Project* → importer le dépôt GitHub `music-studio` → *Deploy* ; **ou** en CLI : `vercel login && vercel link && vercel --prod`.
2. **Aucune variable d'environnement requise** : chaque utilisateur entre sa propre clé LLM dans l'onglet 📖 Texte (mode « Navigateur », clé en localStorage uniquement). Les env Vercel ne sont jamais exposées aux clients.
3. Optionnel — mode serveur : définir `LLM_PROVIDER=mistral` + `MISTRAL_API_KEY=…` (*Settings → Environment Variables* ; CLI : `vercel env add MISTRAL_API_KEY production`). Attention : `/api/analyze` reste public, protége-le si tu définis une clé serveur.
4. Sans LLM du tout, tout fonctionne : analyse par mots-clés locaux, `/api/health` renvoie `llm:false`.

`vercel.json` pose les en-têtes (sw.js, manifest, cache immutable pour `vendor/` et `openstand/`) ; `.vercelignore` exclut `node_modules`, `test`, `readsic/scripts` du déploiement.

## Licences

- AGPL-3.0 (voir `LICENSE`) pour l'ensemble, à cause du moteur d'accompagnement OpenStand (`openstand/`, banque de sons `vendor/`).
- Le moteur `readsic/` est repris tel quel (MIT à l'origine) : `readsic/src/`, `readsic/scripts/`, `readsic/test/`.
