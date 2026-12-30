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
      // Chaque famille d'éléments a son entrée. « translate », « scale » et « rotate » (et non
      // « transform ») pour ne pas gêner les effets de survol.
      const rang = Array.from(el.parentElement!.children).indexOf(el);
      const cote = rang % 2 ? 1 : -1;
      let depart: Keyframe = { opacity: 0, translate: "0 48px", scale: "0.96" };
      if (el.matches(".acc-faq details, .acc-steps>*")) depart = { opacity: 0, translate: `${cote * 48}px 0` };
      else if (el.matches(".acc-classes>*")) depart = { opacity: 0, translate: "0 24px", scale: "0.6" };
      else if (el.matches(".acc-tools>*, .offer")) depart = { opacity: 0, translate: "0 70px", rotate: `${cote * 4}deg` };
      else if (el.matches(".acc-split>.acc-phone")) depart = { opacity: 0, translate: "80px 0", rotate: "8deg" };
      else if (el.matches(".acc-split>*")) depart = { opacity: 0, translate: "-56px 0" };
      el.animate(
        [depart, { opacity: 1, translate: "0 0", scale: "1", rotate: "0deg" }],
        { duration: 750, delay: Math.min(i, 6) * 110, easing: "cubic-bezier(.2,.9,.25,1.15)", fill: "backwards" },
      );
    });
  }, { rootMargin: "0px 0px -8% 0px" });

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
