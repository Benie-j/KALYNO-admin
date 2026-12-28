// Apparitions au défilement sur les pages publiques et l'espace élève.
// Rien n'est masqué en CSS : sans JavaScript ou avec « réduire les animations », tout reste visible.
const CIBLES = ".acc-hero>*, .acc-head, .acc section:not(.acc-hero)>*, .acc-steps li, .acc-faq details, .esp-auth>*, .esp-main>*, .offer";

export function animer() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const vus = new WeakSet<Element>();
  const io = new IntersectionObserver(entrees => {
    entrees.filter(e => e.isIntersecting).forEach((e, i) => {
      io.unobserve(e.target);
      e.target.animate(
        [{ opacity: 0, transform: "translateY(48px) scale(.95)" }, { opacity: 1, transform: "none" }],
        { duration: 700, delay: i * 110, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" },
      );
    });
  }, { threshold: 0.1 });
  const chercher = () => document.querySelectorAll(CIBLES).forEach(el => {
    if (!vus.has(el)) { vus.add(el); io.observe(el); }
  });
  // Le contenu arrive après le premier rendu (React, puis Supabase).
  new MutationObserver(chercher).observe(document.getElementById("root")!, { childList: true, subtree: true });
  chercher();
}
