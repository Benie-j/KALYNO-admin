import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import OAuthConsent from "./OAuthConsent";
import PdfViewerPage from "./PdfViewerPage";
import "./styles.css";

const isOAuthConsent =
  window.location.pathname.replace(/\/+$/, "") === "/oauth/consent";

// Lien d'affichage de la rubrique Passerelle : page publique, autorisée uniquement par l'URL signée du fragment.
const isPdfViewer = window.location.hash.startsWith("#pdf=");

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isPdfViewer ? <PdfViewerPage /> : isOAuthConsent ? <OAuthConsent /> : <App />}
  </React.StrictMode>
);
