const OFFRES = [
  { nom: "Access classe", prix: 2500, inclus: ["Textes", "Dojo illimité", "100 requêtes IA"] },
  { nom: "Pro classe", prix: 6000, inclus: ["Tout Access", "Explique à KALYNO (vocal)", "Examens blancs corrigés"] },
];

export default function TarifsClasses() {
  return (
    <div className="cmp">
      <h3>Pour les classes (BEPC, BAC)</h3>
      {OFFRES.map(o => <div key={o.nom}>
        <h3><strong>{o.nom} : {o.prix.toLocaleString("fr-FR")} F</strong></h3>
        {o.inclus.map(i => <p key={i}>{i}</p>)}
        <div className="cmp-cta"><span className="acc-soon">Bientôt disponible</span></div>
      </div>)}
    </div>
  );
}
