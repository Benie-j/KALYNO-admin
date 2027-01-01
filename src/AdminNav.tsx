import { useState } from "react";
import { LogOut, Menu, X, type LucideIcon } from "lucide-react";
import "./pro.css";
import BoutonInstaller from "./installer";
import { useRetour } from "./retour";

type Item = { id: string; label: string; icon: LucideIcon };
const GROUPES: [string, string[]][] = [
  ["Pilotage", ["overview", "prelancement", "reports"]],
  ["Contenus", ["courses", "themes", "levels", "freeexercises", "concours", "documents"]],
  ["Application élève", ["banners", "motivation", "firstchallenge", "pushes", "faq"]],
  ["IA et technique", ["generation", "aiusage", "errors"]],
];
const BARRE: [string, string][] = [["overview", "Accueil"], ["courses", "Cours"], ["concours", "Examens"], ["reports", "Signalements"]];

export default function AdminNav<T extends string>({ items, section, onSelect, badge, onSignOut }:
  { items: (Item & { id: T })[]; section: T; onSelect: (id: T) => void; badge: number; onSignOut: () => void }) {
  const [ouvert, setOuvert] = useState(false);
  useRetour(ouvert, () => setOuvert(false));
  const bouton = (item: Item & { id: T }, libelle = item.label) => {
    const Icon = item.icon;
    return <button key={item.id} type="button" className={`an-item ${section === item.id ? "on" : ""}`}
      aria-current={section === item.id ? "page" : undefined}
      onClick={() => { onSelect(item.id); setOuvert(false); window.scrollTo(0, 0); }}>
      <Icon size={19} /><span>{libelle}</span>
      {item.id === "reports" && badge > 0 && <em className="an-badge">{badge}</em>}
    </button>;
  };
  return <>
    <aside className={`an-side ${ouvert ? "open" : ""}`}>
      <div className="an-head">
        <div className="brand-mark">K</div><div><strong>KALYNO</strong><small>Espace admin</small></div>
        <button type="button" className="an-close" aria-label="Fermer le menu" onClick={() => setOuvert(false)}><X size={20} /></button>
      </div>
      <nav>{GROUPES.map(([titre, ids]) => <div key={titre} className="an-group">
        <h4>{titre}</h4>
        {ids.map((id) => { const it = items.find((x) => x.id === id); return it ? bouton(it) : null; })}
      </div>)}</nav>
      <BoutonInstaller className="an-item" />
      <button type="button" className="an-item an-out" onClick={onSignOut}><LogOut size={19} /><span>Déconnexion</span></button>
    </aside>
    <div className="an-bar">
      {BARRE.map(([id, court]) => { const it = items.find((x) => x.id === id); return it ? bouton(it, court) : null; })}
      <button type="button" className={`an-item ${BARRE.some(([id]) => id === section) ? "" : "on"}`} onClick={() => setOuvert(true)}><Menu size={19} /><span>Menu</span></button>
    </div>
  </>;
}
