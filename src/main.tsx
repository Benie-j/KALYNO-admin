import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Espace from "./Espace";
import OAuthConsent from "./OAuthConsent";
import PdfViewerPage from "./PdfViewerPage";
import "./styles.css";

const isOAuthConsent =
  window.location.pathname.replace(/\/+$/, "") === "/oauth/consent";

// Lien d'affichage de la rubrique Passerelle : page publique, autorisée uniquement par l'URL signée du fragment.
const isPdfViewer = window.location.hash.startsWith("#pdf=");

// Espace apprenant : abonnement, réservé au site web.
const isEspace = window.location.pathname.replace(/\/+$/, "") === "/espace";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isPdfViewer ? <PdfViewerPage /> : isOAuthConsent ? <OAuthConsent /> : isEspace ? <Espace /> : <App />}
  </React.StrictMode>
);
