import { REMISES, total } from "./remises";

const f = (n: number) => `${n.toLocaleString("fr-FR")} F`;

export default function Durees({ prix, jours, mois, choisir }: { prix: number; jours: number; mois?: number; choisir?: (m: number) => void }) {
  return (
    <div className="durees">{[1, 3, 9].map(m => {
      const contenu = <>
        <span className="duree-nom">{m * jours} jours</span>
        {REMISES[m] > 0 && <em>−{REMISES[m]} %</em>}
        <span className="duree-prix">{REMISES[m] > 0 && <s>{f(prix * m)}</s>}<strong>{f(total(prix, m))}</strong></span>
        <small>{REMISES[m] > 0 ? `Tu économises ${f(prix * m - total(prix, m))}` : "Sans réduction"}</small>
      </>;
      return choisir
        ? <button type="button" key={m} className={mois === m ? "on" : ""} aria-pressed={mois === m} onClick={() => choisir(m)}>{contenu}</button>
        : <div key={m}>{contenu}</div>;
    })}</div>
  );
}
