import { useEffect, useRef } from "react";

// Bouton « retour » du téléphone : chaque niveau ouvert occupe une entrée d'historique.
type Niveau = { fermer: () => void };
const pile: Niveau[] = [];
let prevu = false;
const rang = () => (window.history.state?.kr as number) || 0;

function synchroniser() {
  if (prevu) return;
  prevu = true;
  setTimeout(() => {
    prevu = false;
    const actuel = rang();
    for (let i = actuel + 1; i <= pile.length; i++) window.history.pushState({ kr: i }, "");
    if (actuel > pile.length) window.history.go(pile.length - actuel);
  });
}

window.addEventListener("popstate", () => {
  const haut = pile[pile.length - 1];
  if (haut && pile.length > rang()) {
    haut.fermer();
    setTimeout(synchroniser, 50);
  }
});

export function useRetour(actif: boolean, fermer: () => void) {
  const ref = useRef(fermer);
  ref.current = fermer;
  useEffect(() => {
    if (!actif) return;
    const niveau = { fermer: () => ref.current() };
    pile.push(niveau);
    synchroniser();
    return () => { pile.splice(pile.indexOf(niveau), 1); synchroniser(); };
  }, [actif]);
}
