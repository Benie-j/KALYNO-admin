// Pas de cache : toujours la dernière version ; simple message quand il n'y a pas de réseau.
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    "<meta charset=utf-8><meta name=viewport content='width=device-width'><p style='font:16px sans-serif;padding:24px'>Pas de connexion. Vérifie ton réseau puis recharge la page.</p>",
    { headers: { "Content-Type": "text/html; charset=utf-8" } })));
});
