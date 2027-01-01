import React, { lazy, Suspense, useEffect } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import Accueil from "./Accueil";
import "./styles.css";
import { applySeo } from "./seo";
import { preparerInstallation } from "./installer";
import { animer } from "./anim";

// Chargés à la demande : les visiteurs des pages publiques ne téléchargent pas ce code.
const App = lazy(() => import("./App"));
const Espace = lazy(() => import("./Espace"));
const OAuthConsent = lazy(() => import("./OAuthConsent"));
const PdfViewerPage = lazy(() => import("./PdfViewerPage"));

const isOAuthConsent =
  window.location.pathname.replace(/\/+$/, "") === "/oauth/consent";

// Lien d'affichage de la rubrique Passerelle : page publique, autorisée uniquement par l'URL signée du fragment.
const isPdfViewer = window.location.hash.startsWith("#pdf=");

// Espace apprenant : abonnement, réservé au site web.
const isEspace = ["/espace", "/connexion", "/inscription"].includes(window.location.pathname.replace(/\/+$/, ""));

// L'administration vit sur /admin ; toute autre adresse affiche l'accueil.
const isAdmin = window.location.pathname.replace(/\/+$/, "") === "/admin";

applySeo();
if (isAdmin) preparerInstallation("admin");
if (isEspace) preparerInstallation("espace");
const racine = document.getElementById("root")!;
// Seules les pages publiques pré-rendues arrivent avec du HTML (les autres reçoivent app.html, vide).
const prerendu = racine.hasChildNodes() && !isPdfViewer && !isOAuthConsent && !isEspace && !isAdmin;

// Les animations modifient le DOM : on attend la fin de l'hydratation.
let anime = false;
function AccueilHydrate() {
  useEffect(() => { if (!anime) { anime = true; animer(); } }, []);
  return <Accueil />;
}

if (prerendu) {
  // Même arbre que le pré-rendu : pas de Suspense ici.
  hydrateRoot(racine, <React.StrictMode><AccueilHydrate /></React.StrictMode>);
} else {
  if (!isAdmin && !isPdfViewer) animer();
  createRoot(racine).render(
  <React.StrictMode>
    <Suspense fallback={null}>{isPdfViewer ? <PdfViewerPage /> : isOAuthConsent ? <OAuthConsent /> : isEspace ? <Espace /> : isAdmin ? <App /> : <Accueil />}</Suspense>
  </React.StrictMode>

  );
}
