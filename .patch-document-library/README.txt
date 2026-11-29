KALYNO ADMIN — BIBLIOTHÈQUE DOCUMENTAIRE

Prérequis : dépôt KALYNO-admin, branche main, Python 3, Node/npm.
Depuis la racine du dépôt :
  python install.py
  git diff --check
  npm ci
  npm run build
  npm test

Le script sauvegarde App.tsx et styles.css dans un dossier .kalyno-document-library-backup-<date>.
Il refuse une seconde intégration si le composant est déjà référencé.
Aucune migration SQL n'est fournie : les tables, bucket, politiques RLS et actions Edge Function sont déjà présents.

Après validation :
  git status --short
  git diff -- src/App.tsx src/styles.css
  git add src/App.tsx src/styles.css src/DocumentLibraryManager.tsx
  git commit -m "feat(admin): add document library pipeline screen"
  git push origin main

Le bouton « Exécuter le worker global » appelle l'action process existante de kalyno-library.
Cette action traite la file globale et peut déclencher plusieurs analyses Gemini.
