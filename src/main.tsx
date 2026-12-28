import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Espace from "./Espace";
import Accueil from "./Accueil";
import OAuthConsent from "./OAuthConsent";
import PdfViewerPage from "./PdfViewerPage";
import "./styles.css";
import { applySeo } from "./seo";
import { animer } from "./anim";

const isOAuthConsent =
  window.location.pathname.replace(/\/+$/, "") === "/oauth/consent";

// Lien d'affichage de la rubrique Passerelle : page publique, autorisée uniquement par l'URL signée du fragment.
const isPdfViewer = window.location.hash.startsWith("#pdf=");

// Espace apprenant : abonnement, réservé au site web.
const isEspace = ["/espace", "/connexion", "/inscription"].includes(window.location.pathname.replace(/\/+$/, ""));

// L'administration vit sur /admin ; toute autre adresse affiche l'accueil.
const isAdmin = window.location.pathname.replace(/\/+$/, "") === "/admin";

applySeo();
if (!isAdmin && !isPdfViewer) animer();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isPdfViewer ? <PdfViewerPage /> : isOAuthConsent ? <OAuthConsent /> : isEspace ? <Espace /> : isAdmin ? <App /> : <Accueil />}
  </React.StrictMode>
);
