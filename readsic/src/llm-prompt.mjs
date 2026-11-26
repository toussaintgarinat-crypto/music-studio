export const VALENCES = ['neutre', 'joyeux', 'festif', 'melancolique', 'menacant', 'tragique', 'onirique', 'exotique', 'angoissant'];
export const PLACE_IDS = ['marais', 'taverne', 'foret', 'cite', 'mer', 'chateau', 'grotte', 'desert'];

export const SYSTEM = `Tu annotes un texte narratif, phrase par phrase, pour piloter une bande originale adaptative.
Pour chaque phrase numérotée, donne :
- tension : 0 (calme) à 1 (danger / paroxysme dramatique), en tenant compte du contexte et de ce que la phrase laisse présager ;
- valence : une valeur parmi ${VALENCES.join(', ')} (neutre si aucune ambiance nette ; angoissant = menace extrême ; festif = fête et réjouissance ; onirique = rêve, féerie ; exotique = orient, désert) ;
- movement : 0 (statique, contemplatif) à 1 (action rapide) ;
- place : le lieu où se déroule la phrase parmi ${PLACE_IDS.join(', ')}, ou "none" s'il n'est pas explicitement présent dans la phrase ou son contexte immédiat.
Tiens compte des négations et de l'ironie. Réponds uniquement avec le JSON demandé, avec un élément par phrase, dans l'ordre.`;

export const SCHEMA = {
  type: 'object',
  properties: {
    results: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          i: { type: 'integer' },
          tension: { type: 'number' },
          valence: { type: 'string', enum: VALENCES },
          movement: { type: 'number' },
          place: { type: 'string', enum: [...PLACE_IDS, 'none'] },
        },
        required: ['i', 'tension', 'valence', 'movement', 'place'],
        additionalProperties: false,
      },
    },
  },
  required: ['results'],
  additionalProperties: false,
};

const clamp = (x) => Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));

export function normalizeResults(parsed, count) {
  const out = new Array(count).fill(null);
  for (const r of parsed?.results ?? []) {
    if (!Number.isInteger(r?.i) || r.i < 0 || r.i >= count) continue;
    out[r.i] = {
      tension: clamp(r.tension),
      valence: VALENCES.includes(r.valence) ? r.valence : 'neutre',
      movement: clamp(r.movement),
      place: PLACE_IDS.includes(r.place) ? r.place : null,
    };
  }
  return out;
}

export function extractJson(text) {
  const t = String(text ?? '').replace(/```(?:json)?/gi, '');
  try { return JSON.parse(t); } catch { /* essai suivant */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* illisible */ } }
  throw Object.assign(new Error('réponse du modèle illisible'), { status: 502 });
}
