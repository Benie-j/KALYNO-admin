import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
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
if (!isAdmin && !isPdfViewer) animer();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Suspense fallback={null}>{isPdfViewer ? <PdfViewerPage /> : isOAuthConsent ? <OAuthConsent /> : isEspace ? <Espace /> : isAdmin ? <App /> : <Accueil />}</Suspense>
  </React.StrictMode>
);
