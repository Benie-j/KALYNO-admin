// Barème des réductions. Le même est appliqué au paiement par la fonction kalyno-pay.
export const REMISES: Record<number, number> = { 1: 0, 3: 10, 9: 20 };
export const total = (prix: number, mois: number) => Math.round(prix * mois * (100 - REMISES[mois]) / 100);
