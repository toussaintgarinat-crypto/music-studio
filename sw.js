const V='atelier-modal-v51';
const FILES=['./','index.html','pourquoi.html','i18n-en.js','i18n-es.js','i18n.js','app.js','analyse.js','qrcode.js','share.js','transpose.js','modul.js','melody.js','partitions.js','sauvegarde.js','agencement.js','bande.js','exercices.js','style.css','manifest.webmanifest','icons/icon.svg','icons/icon-192.png','icons/icon-512.png'];
/* Cloudflare renvoie 307 pourquoi.html → /pourquoi : une réponse « redirigée » mise en cache puis servie à une navigation est refusée par le navigateur (page blanche / erreur). On la remet à plat. */
const clean=r=>r.redirected?r.blob().then(b=>new Response(b,{status:200,statusText:'OK',headers:r.headers})):Promise.resolve(r);
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>Promise.all(FILES.map(f=>fetch(f,{cache:'reload'}).then(r=>{if(!r.ok)throw new Error(f);return clean(r);}).then(r=>c.put(f,r))))).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;
  e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).then(n=>{if(n.ok&&n.type==='basic'){const c=n.clone();caches.open(V).then(x=>clean(c).then(y=>x.put(e.request,y)));}return n;}).catch(()=>caches.match('index.html'))));});
