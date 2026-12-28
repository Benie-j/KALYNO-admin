// Apparitions au défilement (site public et espace élève).
// Seuls les éléments encore sous l'écran sont masqués : rien de visible ne disparaît.
// Sans JavaScript ou avec « réduire les animations », tout reste affiché.
const CIBLES = [
  ".acc section:not(.acc-hero)>:not(.acc-tools,.acc-grid,.acc-classes,.acc-steps)",
  ".acc-tools>*", ".acc-grid>*", ".acc-classes>*", ".acc-steps>*",
  ".esp-main>*", ".offer",
].join(",");

export function animer() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (!("IntersectionObserver" in window)) return;
  const vus = new WeakSet<Element>();

  const io = new IntersectionObserver(entrees => {
    entrees.filter(e => e.isIntersecting).forEach((e, i) => {
      const el = e.target as HTMLElement;
      io.unobserve(el);
      el.removeAttribute("data-rv");
      // Les questions de la FAQ arrivent en alternance par la gauche et la droite.
      const x = el.matches(".acc-faq details")
        ? (Array.from(el.parentElement!.children).indexOf(el) % 2 ? 20 : -20) : 0;
      // « translate » (et non « transform ») pour ne pas gêner les effets de survol.
      el.animate(
        [{ opacity: 0, translate: x ? `${x}px 0` : "0 24px" }, { opacity: 1, translate: "0 0" }],
        { duration: 550, delay: Math.min(i, 4) * 80, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" },
      );
    });
  });

  const chercher = () => document.querySelectorAll(CIBLES).forEach(el => {
    if (vus.has(el)) return;
    vus.add(el);
    if (el.getBoundingClientRect().top < innerHeight) return;
    el.setAttribute("data-rv", "");
    io.observe(el);
  });
  // Le contenu arrive après le premier rendu (React, puis Supabase).
  new MutationObserver(chercher).observe(document.getElementById("root")!, { childList: true, subtree: true });
  chercher();
}
