#!/usr/bin/env python3
from pathlib import Path
from datetime import datetime
import shutil
import sys

ROOT = Path.cwd()
APP = ROOT / "src" / "App.tsx"
CSS = ROOT / "src" / "styles.css"
COMPONENT = Path(__file__).with_name("DocumentLibraryManager.tsx")
MARKER = "/* Bibliothèque documentaire KALYNO */"

def fail(message):
    print("ERREUR:", message, file=sys.stderr)
    raise SystemExit(1)

if not APP.is_file() or not CSS.is_file():
    fail("Lance ce script depuis la racine du dépôt KALYNO-admin (src/App.tsx et src/styles.css introuvables).")
if not COMPONENT.is_file():
    fail("DocumentLibraryManager.tsx est absent du dossier du correctif.")

app = APP.read_text(encoding="utf-8")
css = CSS.read_text(encoding="utf-8")
component_target = ROOT / "src" / "DocumentLibraryManager.tsx"

if "DocumentLibraryManager" in app or MARKER in css:
    fail("Le correctif semble déjà intégré. Aucun fichier n'a été modifié.")

required = [
    'import ReportsManager, { isWelcomeReport, type ReportSourceRef } from "./ReportsManager";',
    'type Section = "errors"',
    '{ id: "platformapi" as Section, label: "Platform API · Console", icon: Cloud },',
    '{section === "platformapi" && <PlatformApiManager />}',
]
for item in required:
    if item not in app:
        fail("Structure App.tsx différente du dépôt inspecté; insertion annulée: " + item)

backup_dir = ROOT / (".kalyno-document-library-backup-" + datetime.now().strftime("%Y%m%d-%H%M%S"))
backup_dir.mkdir()
shutil.copy2(APP, backup_dir / "App.tsx")
shutil.copy2(CSS, backup_dir / "styles.css")
if component_target.exists():
    shutil.copy2(component_target, backup_dir / "DocumentLibraryManager.tsx")

new_app = app.replace(
    'import ReportsManager, { isWelcomeReport, type ReportSourceRef } from "./ReportsManager";',
    'import ReportsManager, { isWelcomeReport, type ReportSourceRef } from "./ReportsManager";\nimport DocumentLibraryManager from "./DocumentLibraryManager";',
    1
)
new_app = new_app.replace('type Section = "errors"', 'type Section = "documents" | "errors"', 1)
new_app = new_app.replace(
    '{ id: "platformapi" as Section, label: "Platform API · Console", icon: Cloud },',
    '{ id: "platformapi" as Section, label: "Platform API · Console", icon: Cloud },\n    { id: "documents" as Section, label: "Bibliothèque documentaire", icon: FileText },',
    1
)
new_app = new_app.replace(
    '{section === "platformapi" && <PlatformApiManager />}',
    '{section === "platformapi" && <PlatformApiManager />}\n          {section === "documents" && <DocumentLibraryManager />}',
    1
)

shutil.copy2(COMPONENT, component_target)
APP.write_text(new_app, encoding="utf-8")
CSS.write_text(css.rstrip() + "\n\n" + Path(__file__).with_name("document-library.css").read_text(encoding="utf-8") + "\n", encoding="utf-8")

print("Correctif intégré.")
print("Sauvegarde:", backup_dir)
print("Fichiers ajoutés/modifiés:")
print(" - src/DocumentLibraryManager.tsx")
print(" - src/App.tsx")
print(" - src/styles.css")
print("Aucune migration SQL ni modification Edge Function.")
print("Vérifie ensuite avec: git diff --check && npm run build && npm test")
