// Mêmes règles que « Ma progression » dans l'application.
export type Tentative = { flashcard_id: string; level_id: string | null; is_success: boolean; attempted_at: number | string };
export type Carte = { flashcard_id: string; repetitions: number; due_date: number | string };
export const REPETITIONS_MAITRISE = 3;

// classes : identifiant de carte du catalogue -> classe
export function calculer(tentatives: Tentative[], cartes: Carte[], classes: Map<string, string>, classe: string, maintenant: number) {
  const siennes = tentatives.filter(t => classes.has(t.flashcard_id) ? classes.get(t.flashcard_id) === classe : t.level_id === classe);
  const succes = siennes.filter(t => t.is_success);
  const fiches = cartes.filter(c => classes.get(c.flashcard_id) === classe);
  return {
    siennes,
    reponses: siennes.length,
    succes: succes.length,
    echecs: siennes.length - succes.length,
    reussite: siennes.length ? Math.round(100 * succes.length / siennes.length) : null,
    fichesReussies: new Set(succes.map(t => t.flashcard_id)).size,
    maitrisees: fiches.filter(c => c.repetitions >= REPETITIONS_MAITRISE).length,
    aRevoir: fiches.filter(c => Number(c.due_date) <= maintenant).length,
  };
}
