// Apparitions au défilement (site public et espace élève).
// Seuls les éléments encore sous l'écran sont masqués : rien de visible ne disparaît.
// Sans JavaScript ou avec « réduire les animations », tout reste affiché.
const CIBLES = [
  ".acc section:not(.acc-hero)>:not(.acc-tools,.acc-grid,.acc-classes,.acc-steps,.acc-split>div,div:has(>.acc-classes))",
  // Titre et texte séparés : ils arrivent l'un après l'autre
  ".acc-split>div:not(.acc-phone)>*", "div:has(>.acc-classes)>h3",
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
      // Entrées : les titres grossissent, les cartes pivotent en 3D, la FAQ arrive en alternant
      // de gauche et de droite, le reste monte en fondu.
      const rang = Array.from(el.parentElement!.children).indexOf(el);
      const cote = rang % 2 ? 1 : -1;
      let depart: Keyframe = { opacity: 0, transform: "translateY(60px)" };
      let arrivee: Keyframe = { opacity: 1, transform: "none" };
      if (el.matches("h2")) depart = { opacity: 0, transform: "scale(.7)" };
      else if (el.matches(".acc-tools>*, .acc-steps>*, .offer, .acc-phone")) {
        depart = { opacity: 0, transform: "perspective(900px) rotateY(-90deg)" };
        arrivee = { opacity: 1, transform: "perspective(900px) rotateY(0deg)" };
      } else if (el.matches(".acc-faq details")) depart = { opacity: 0, transform: `translateX(${cote * 80}px)` };
      else if (el.matches(".acc-classes>*")) depart = { opacity: 0, transform: "scale(.6)" };
      el.animate(
        [depart, arrivee],
        { duration: 1000, delay: Math.min(i, 6) * 180, easing: "cubic-bezier(.25,.8,.25,1)", fill: "backwards" },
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
