import { useEffect, useState } from "react";
import { Download } from "lucide-react";

type Invite = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let invite: Invite | null = null;
const suivis = new Set<() => void>();
export const installee = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

/** Déclare l'application installable correspondant à l'adresse ouverte (admin ou espace apprenant). */
export function preparerInstallation(nom: "admin" | "espace") {
  const lien = document.createElement("link");
  lien.rel = "manifest";
  lien.href = `/${nom}.webmanifest`;
  document.head.appendChild(lien);
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); invite = e as Invite; suivis.forEach((f) => f()); });
  addEventListener("appinstalled", () => { invite = null; suivis.forEach((f) => f()); });
  if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => {});
}

export default function BoutonInstaller({ className }: { className?: string }) {
  const [, rafraichir] = useState(0);
  const [aide, setAide] = useState(false);
  useEffect(() => {
    const f = () => rafraichir((n) => n + 1);
    suivis.add(f);
    return () => { suivis.delete(f); };
  }, []);
  if (installee()) return null;
  const installer = async () => {
    if (!invite) { setAide(true); return; }
    const demande = invite;
    invite = null;
    await demande.prompt();
    await demande.userChoice;
    rafraichir((n) => n + 1);
  };
  return <>
    <button type="button" className={className} onClick={() => void installer()}><Download size={18} /> <span>Installer l’application</span></button>
    {aide && <p role="status">Sur Android (Chrome) : menu ⋮ puis « Ajouter à l’écran d’accueil ». Sur iPhone (Safari) : Partager puis « Sur l’écran d’accueil ».</p>}
  </>;
}
