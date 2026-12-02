/* Atelier modal — partage d'un morceau par QR code / lien, et réception.
   Chargé après app.js, qrcode.js et analyse.js. */
(function () {
"use strict";
const $ = id => document.getElementById(id);
const PUBLIC_URL = "https://atelier-modal.vercel.app/";
const base = () => /^https?:$/.test(location.protocol) ? location.origin + location.pathname : PUBLIC_URL;
const K_SONGS = "atelier-modal-songs";

/* ---------- Codage compact du morceau ---------- */
const b64e = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64d = s => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))));
function encodeSong(song, tonic) {
  const ti = TON.findIndex(t => t.l === tonic.l && t.a === tonic.a);
  const arr = [1, song.name, song.mode, song.bpm, song.sig, song.pstyle, song.gstyle, song.loop ? 1 : 0, ti < 0 ? 0 : ti,
    song.sections.map(s => [s.name, s.rep || 1, s.bars.map(b => b ? b.s + ":" + b.q : ""), s.shift | 0, s.mel && s.mel.length ? s.mel : 0,
      s.st && s.st.length ? s.st.map(v => [v.clef || "sol", v.mel || [], v.ins || 0]) : 0, s.clef || 0, s.ins || 0]), song.cs === true ? 2 : 0, song.ck | 0];
  return b64e(JSON.stringify(arr));
}
function decodeSong(code) {
  let a;
  try { a = JSON.parse(b64d(code)); } catch (x) { return null; }
  try {
    if (!Array.isArray(a) || a[0] !== 1 || a.length < 10) return null;
    const [, name, mode, bpm, sig, ps, gs, loop, ti, secs] = a;
    if (typeof name !== "string" || !["maj", "min"].includes(mode) || !SIGS[sig]) return null;
    if (!["none", "bloc", "ballade", "arpege"].includes(ps) || !["none", "noires", "pop", "arpege"].includes(gs)) return null;
    if (!Number.isInteger(ti) || !TON[ti] || !Number.isFinite(bpm) || !Array.isArray(secs) || !secs.length || secs.length > 24) return null;
    const sections = secs.map(s => {
      if (!Array.isArray(s) || typeof s[0] !== "string" || !Array.isArray(s[2]) || s[2].length > 96) throw 0;
      const bars = s[2].map(b => {
        if (b === "") return null;
        const m = /^(\d+):([A-Za-z0-9]+)$/.exec(b);
        if (!m || +m[1] > 11 || !CH[m[2]]) throw 0;
        return mkChord(+m[1], m[2]);
      });
      const sh = Math.max(-11, Math.min(11, s[3] | 0)), o = { name: s[0].slice(0, 60), rep: Math.min(4, Math.max(1, s[1] | 0)), bars };
      if (sh) o.shift = sh;
      const CL = ["sol", "fa", "ut3", "ut4"];
      const okMel = a => Array.isArray(a) && a.length <= 400 ? a.filter(n => Array.isArray(n) && n.length === 6 && n.every(Number.isInteger) && n[0] >= 0 && n[0] < bars.length && n[1] >= 0 && n[1] < 12 && n[2] >= 1 && n[2] <= 32 && n[3] >= 0 && n[3] < 7 && n[4] >= 0 && n[4] < 12 && Math.abs(n[5]) <= 3) : [];
      const mel = okMel(s[4]); if (mel.length) o.mel = mel;
      if (CL.includes(s[6]) && s[6] !== "sol") o.clef = s[6];
      const okIns = x => typeof x === "string" && x.trim() ? x.trim().slice(0, 24) : "";
      if (okIns(s[7])) o.ins = okIns(s[7]);
      if (Array.isArray(s[5])) {
        const st = s[5].slice(0, 11).filter(v => Array.isArray(v) && CL.includes(v[0])).map(v => { const x = {}; if (v[0] !== "sol") x.clef = v[0]; const m2 = okMel(v[1]); if (m2.length) x.mel = m2; if (okIns(v[2])) x.ins = okIns(v[2]); return x; });
        if (st.length) o.st = st;
      }
      return o;
    });
    const song = Object.assign(newSong(), a[10] === 2 ? { cs: true } : {}, Number.isInteger(a[11]) && a[11] >= -1 && a[11] < 12 && a[11] !== 0 ? { ck: a[11] } : {}, { name: name.slice(0, 80) || "Morceau reçu", mode, bpm: Math.min(220, Math.max(40, Math.round(bpm))), sig, pstyle: ps, gstyle: gs, loop: !!loop, sections });
    return { song, tonic: [TON[ti].l, TON[ti].a] };
  } catch (x) { return null; }
}
const linkFor = (song, tonic) => base() + "#m=" + encodeSong(song, tonic);
function qrSvg(text) {
  for (const lvl of ["M", "L"]) {
    try { const q = qrcode(0, lvl); q.addData(text, "Byte"); q.make(); return q.createSvgTag({ cellSize: 4, margin: 4, scalable: true }); } catch (x) { }
  }
  return null;
}
window.__share = { encodeSong, decodeSong, linkFor, qrSvg };

/* ---------- Travail à plusieurs : chacun envoie SA partie, le chef de projet les fusionne ---------- */
const vOf2 = (sec, k) => k > 0 && sec.st && sec.st[k - 1] ? sec.st[k - 1] : sec;
const nSt = sec => 1 + (sec.st ? sec.st.length : 0);
const insN = (sec, k) => ((vOf2(sec, k).ins || "").trim()) || (k === 0 ? "Thème" : "Portée " + (k + 1));
const instrumentsOf = song => { const out = []; song.sections.forEach(sec => { for (let k = 0; k < nSt(sec); k++) { const n = insN(sec, k); if (!out.includes(n)) out.push(n); } }); return out; };
function partOnly(song, ins) {                       // copie du morceau : mêmes accords, mais seulement les portées de cet instrument
  const c = JSON.parse(JSON.stringify(song));
  c.sections.forEach(sec => {
    const vs = []; for (let k = 0; k < nSt(sec); k++) if (insN(sec, k) === ins) { const v = vOf2(sec, k); vs.push({ clef: v.clef, mel: v.mel || [] }); }
    delete sec.mel; delete sec.clef; delete sec.ins; delete sec.st;
    if (!vs.length) return;
    const f = vs.shift(); if (f.mel.length) sec.mel = f.mel; if (f.clef && f.clef !== "sol") sec.clef = f.clef; sec.ins = ins;
    if (vs.length) sec.st = vs.map(v => { const o = { ins }; if (v.clef && v.clef !== "sol") o.clef = v.clef; if (v.mel.length) o.mel = v.mel; return o; });
  });
  return c;
}
function mergeParts(cur, inc) {                      // range les portées reçues dans le morceau : même instrument = remplacée, sinon ajoutée
  const r = { rep: 0, add: 0, diff: false };
  inc.sections.forEach((is, i) => {
    const cs = cur.sections[i]; if (!cs) { r.diff = true; return; }
    if (cs.bars.length !== is.bars.length) r.diff = true;
    const used = new Set();
    for (let j = 0; j < nSt(is); j++) {
      const iv = vOf2(is, j), name = insN(is, j), mel = (iv.mel || []).filter(n => n[0] < cs.bars.length);
      if (!mel.length && !(iv.ins || "").trim()) continue;
      let k = -1; for (let q = 0; q < nSt(cs); q++) if (!used.has(q) && insN(cs, q) === name) { k = q; break; }
      if (k < 0) {
        if (nSt(cs) >= 12) continue;
        const o = { ins: name }; if (iv.clef && iv.clef !== "sol") o.clef = iv.clef; if (mel.length) o.mel = mel;
        (cs.st = cs.st || []).push(o); used.add(nSt(cs) - 1); r.add++;
      } else if (mel.length) {
        const v = vOf2(cs, k); v.mel = mel; if (iv.clef && iv.clef !== "sol") v.clef = iv.clef; else delete v.clef; used.add(k); r.rep++;
      } else used.add(k);
    }
  });
  return r;
}
const mergeMsg = (r, same) => `${r.rep} portée${r.rep > 1 ? "s" : ""} remplacée${r.rep > 1 ? "s" : ""}, ${r.add} ajoutée${r.add > 1 ? "s" : ""}.` + (r.diff ? " Attention : les grilles n’ont pas le même nombre de mesures ou de sections, ce qui dépasse a été ignoré." : "") + (same ? "" : " Attention : la tonalité ou le mode n’est pas le même.");
function saveText(text, name) {
  try { const f = new File([text], name, { type: "text/plain" });
    if (navigator.canShare && navigator.canShare({ files: [f] })) { navigator.share({ files: [f], title: name }).catch(() => { }); return; } } catch (x) { }
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" })); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/* ---------- Fenêtre de partage ---------- */
let cam = null;
function stopCam() { if (cam) { cam.stop = true; try { cam.stream.getTracks().forEach(t => t.stop()); } catch (x) { } cam = null; } }
function closeModal() { stopCam(); const m = $("shmodal"); if (m) m.remove(); }
function modal(html) {
  closeModal();
  const d = document.createElement("div");
  d.id = "shmodal"; d.className = "shmodal";
  d.innerHTML = `<div class="shbox"><button class="shx" data-act="sh-close" aria-label="Fermer">✕</button>${html}</div>`;
  document.body.appendChild(d);
}
function openShare(ins) {
  const song = ins ? partOnly(S.song, ins) : S.song, link = linkFor(song, S.tonic), svg = qrSvg(link), insl = instrumentsOf(S.song);
  modal(`<h2>${ins ? "Ma partie (" + esc(ins) + ")" : "Partager"} « ${esc(song.name)} »</h2>
   ${svg ? `<div class="qrbox">${svg}</div><div class="muted" style="margin:8px 0">Demande à l’autre personne de scanner ce QR code avec l’appareil photo de son téléphone : le morceau s’ouvre dans l’application et elle choisit de l’importer.</div>`
     : `<div class="muted" style="margin:8px 0">Morceau trop long pour un QR code : envoie le lien ci-dessous.</div>`}
   <div class="tr"><button class="btn sm" data-act="sh-copy">Copier le lien</button>${navigator.share ? `<button class="btn sm sec" data-act="sh-native">Partager…</button>` : ""}</div>
   <div class="tr" style="margin-top:6px"><button class="btn sm sec" data-act="sh-file">💾 Enregistrer en fichier${ins ? " (à déposer dans le dossier partagé)" : ""}</button></div>
   ${ins ? "" : `<div style="margin-top:12px;border-top:1px solid #8884;padding-top:8px"><b>Travailler à plusieurs</b><div class="muted" style="margin:4px 0">Envoie seulement ta partie : celui qui rassemble le morceau la fusionne dans sa partition, à côté des autres instruments.</div>
    <div class="tr"><select id="shpart">${insl.map(n => `<option>${esc(n)}</option>`).join("")}</select><button class="btn sm" data-act="sh-part">Partager ma partie</button></div></div>`}
   <div class="muted" id="shmsg" style="margin-top:6px"></div>`);
  $("shmodal").dataset.link = link; $("shmodal").dataset.fname = song.name + (ins ? " - " + ins : "") + ".atelier";
}
function openScan() {
  const can = "BarcodeDetector" in window && navigator.mediaDevices && navigator.mediaDevices.getUserMedia;
  modal(`<h2>Recevoir un morceau</h2>
   ${can ? `<video id="shvid" playsinline muted style="width:100%;border-radius:12px;background:#000"></video><div class="muted" id="shmsg" style="margin:6px 0">Vise le QR code…</div>`
     : `<div class="muted" style="margin:6px 0">Scanne le QR code avec l’appareil photo de ton téléphone : le lien ouvre l’application. Tu peux aussi coller le lien reçu ci-dessous.</div><div class="muted" id="shmsg"></div>`}
   <div class="tr" style="margin-top:8px"><input class="nm" id="shpaste" placeholder="Coller un lien reçu"><button class="btn sm" data-act="sh-paste">Importer</button></div>
   <div style="margin-top:12px;border-top:1px solid #8884;padding-top:8px"><b>Rassembler les parties</b><div class="muted" style="margin:4px 0">Choisis les fichiers « .atelier » déposés par chacun dans le dossier partagé (Drive, Dropbox, clé…) : leurs portées sont fusionnées dans le morceau ouvert.</div>
   <input type="file" id="shfiles" multiple><div class="muted" id="shfmsg" style="margin-top:6px"></div></div>`);
  if (can) startCam();
}
async function startCam() {
  const msg = t => { const m = $("shmsg"); if (m) m.textContent = t; };
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    const v = $("shvid"); if (!v) { stream.getTracks().forEach(t => t.stop()); return; }
    cam = { stream, stop: false }; v.srcObject = stream; await v.play();
    const det = new BarcodeDetector({ formats: ["qr_code"] }), me = cam;
    const loop = async () => {
      if (me.stop) return;
      try { const r = await det.detect(v); if (r.length && handleText(r[0].rawValue)) return; } catch (x) { }
      setTimeout(loop, 250);
    };
    loop();
  } catch (x) { msg("Caméra indisponible : autorise-la, ou scanne avec l’appareil photo du téléphone."); }
}

/* ---------- Réception ---------- */
function handleText(text) {
  const m = /[#&]m=([A-Za-z0-9_-]+)/.exec(String(text || ""));
  if (!m) return false;
  const got = decodeSong(m[1]);
  if (!got) { const e = $("shmsg"); if (e) e.textContent = "Ce lien n’est pas un morceau valide."; return false; }
  showReceived(got);
  return true;
}
let RECV = null;
function showReceived(got) {
  RECV = got; closeModal();
  const bars = got.song.sections.reduce((n, s) => n + s.bars.length, 0), t = TON.find(x => x.l === got.tonic[0] && x.a === got.tonic[1]);
  modal(`<h2>Morceau reçu</h2>
   <div style="font-size:16px;margin-bottom:4px"><b>${esc(got.song.name)}</b></div>
   <div class="muted">${esc(nmN(t))} ${got.song.mode === "min" ? "mineur" : "majeur"} · ${esc(got.song.sig)} · ${got.song.bpm} BPM · ${got.song.sections.length} section(s) · ${bars} mesures</div>
   <div class="muted" style="margin:8px 0">Ce morceau a été envoyé par quelqu’un d’autre. Tu peux l’ouvrir pour l’écouter, ou l’ajouter à tes morceaux.</div>
   <div class="tr"><button class="btn" data-act="sh-open">Ouvrir</button>${S.song && S.song.sections.length ? `<button class="btn sm" data-act="sh-merge" title="Ajoute ou remplace les portées de cet envoi dans le morceau ouvert">Fusionner dans mon morceau</button>` : ""}<button class="btn sm sec" data-act="sh-keep">Ajouter à mes morceaux</button><button class="btn sm sec" data-act="sh-close">Ignorer</button></div>`);
}
function clearHash() { try { history.replaceState(null, "", location.pathname + location.search); } catch (x) { } }
function fromHash() { if (/#m=/.test(location.hash)) { const ok = handleText(location.hash); if (!ok) clearHash(); } }

/* ---------- Brancher l'interface dans l'onglet Morceaux ---------- */
const _renderSong = renderSong;
renderSong = function () {
  _renderSong();
  const p = $("panel");
  if (!p || $("shcard")) return;
  const c = document.createElement("div");
  c.className = "card"; c.id = "shcard";
  c.innerHTML = `<h2>Envoyer / recevoir</h2><div class="tr"><button class="btn sm" data-act="sh-open-share">📱 Partager par QR code</button><button class="btn sm sec" data-act="sh-open-scan">📷 Recevoir</button></div>
   <div class="tr" style="margin-top:8px"><button class="btn sm" data-act="sng-photo">🖼 Ajouter un morceau depuis une photo</button></div>
   <div class="muted" style="margin-top:6px">Recevoir un morceau (QR code ou lien) ne demande aucune clé. Lire une photo de partition demande une clé d’API (OpenRouter, Google, OpenAI…), à régler une fois dans l’onglet Analyse ; sans clé, tu peux taper les accords en regardant la photo. Pour garder une photo ou un PDF <b>tel quel</b>, utilise l’onglet <b>Partitions</b>.</div>`;
  p.insertBefore(c, p.children[1] || null);
};

document.addEventListener("click", ev => {
  const t = ev.target.closest("[data-act]"); if (!t) return;
  switch (t.dataset.act) {
    case "sh-open-share": openShare(); break;
    case "sh-part": { const sel = $("shpart"); if (sel) openShare(sel.value); break; }
    case "sh-file": { const m = $("shmodal"); if (m) saveText(m.dataset.link, m.dataset.fname); break; }
    case "sh-merge": if (RECV) {
      const got = RECV, r = mergeParts(S.song, got.song), same = got.tonic[0] === S.tonic.l && got.tonic[1] === S.tonic.a && got.song.mode === S.song.mode;
      RECV = null; clearHash(); persist(); render();
      modal(`<h2>Parties fusionnées</h2><div class="muted" style="margin:8px 0">${esc(mergeMsg(r, same))}</div><div class="tr"><button class="btn sm" data-act="sh-close">OK</button></div>`);
    } break;
    case "sh-open-scan": openScan(); break;
    case "sh-close": closeModal(); RECV = null; clearHash(); break;
    case "sh-copy": {
      const link = $("shmodal") && $("shmodal").dataset.link, m = $("shmsg");
      const ok = () => { if (m) m.textContent = "Lien copié."; }, ko = () => { if (m) m.textContent = "Copie impossible ici : appuie longuement sur le lien pour le copier."; };
      try { navigator.clipboard.writeText(link).then(ok).catch(ko); } catch (x) { ko(); }
      break;
    }
    case "sh-native": { const link = $("shmodal").dataset.link; try { navigator.share({ title: S.song.name, text: "Un morceau de l’Atelier modal", url: link }).catch(() => { }); } catch (x) { } break; }
    case "sh-paste": { const v = $("shpaste"); if (v && !handleText(v.value)) { const m = $("shmsg"); if (m) m.textContent = "Lien non reconnu."; } break; }
    case "sh-open": if (RECV) { const got = RECV; RECV = null; closeModal(); clearHash(); S.tab = "song"; loadSongObj(got); } break;
    case "sh-keep": if (RECV) {
      const m = lsGet(K_SONGS) || {}; let name = RECV.song.name; if (m[name]) name += " (reçu)";
      RECV.song.name = name; m[name] = JSON.parse(JSON.stringify(RECV)); lsSet(K_SONGS, m);
      const msg = document.createElement("div"); msg.className = "muted"; msg.style.marginTop = "8px"; msg.textContent = "Ajouté à tes morceaux : « " + name + " ».";
      const b = document.querySelector("#shmodal .shbox"); if (b) b.appendChild(msg);
    } break;
  }
});
document.addEventListener("change", async ev => {
  const t = ev.target; if (!t || t.id !== "shfiles" || !t.files.length) return;
  const out = $("shfmsg"); let ok = 0, bad = 0, rep = 0, add = 0, diff = false, same = true;
  for (const f of t.files) {
    try {
      const m = /[#&]m=([A-Za-z0-9_-]+)/.exec(await f.text()), got = m && decodeSong(m[1]);
      if (!got) { bad++; continue; }
      const r = mergeParts(S.song, got.song); ok++; rep += r.rep; add += r.add; diff = diff || r.diff;
      if (got.tonic[0] !== S.tonic.l || got.tonic[1] !== S.tonic.a || got.song.mode !== S.song.mode) same = false;
    } catch (x) { bad++; }
  }
  t.value = ""; if (ok) { persist(); render(); }
  const o2 = $("shfmsg"); if (o2) o2.textContent = `${ok} fichier${ok > 1 ? "s" : ""} fusionné${ok > 1 ? "s" : ""}` + (bad ? `, ${bad} illisible${bad > 1 ? "s" : ""}` : "") + ". " + (ok ? mergeMsg({ rep, add, diff }, same) : "");
});
window.addEventListener("hashchange", fromHash);
if (S.tab === "song") render();
fromHash();
})();
