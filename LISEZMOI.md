# Jarvis — l'assistant vocal du garage

## Installation (une seule fois)

1. **Node.js** : installe la version LTS depuis https://nodejs.org (si `node -v` ne marche pas dans le Terminal).
2. **Codex** : dans le Terminal,
   ```
   npm install -g @openai/codex
   codex login
   ```
   Choisis **« Sign in with ChatGPT »** et connecte-toi avec le compte ChatGPT (celui à 30 $).
   Jarvis utilise les limites de cet abonnement : aucune facture API.

3. **Claude (optionnel, 2e cerveau)** : `sudo npm install -g @anthropic-ai/claude-code` puis `claude` pour te connecter
   avec ton compte Claude (tape `/exit` après). Dans ⚙️ « Cerveau de Jarvis », Jarvis passe automatiquement
   à l'autre quand ChatGPT ou Claude n'a plus de crédits.
4. **Voix (recommandé)** : double-clic sur `install-voix.command` (Mac) ou `install-voix.bat` (Windows).
   Ça installe les voix québécoises de Microsoft (Antoine, Jean, Thierry, Sylvie — besoin d'Internet)
   et Piper (voix open source hors ligne, accent français) en secours.
   Sans ça, Jarvis utilise la voix du navigateur (robotique).

5. **Whisper (fortement recommandé)** : après la voix, double-clic sur `install-ecoute.command` (Mac) ou
   `install-ecoute.bat` (Windows). Jarvis comprend beaucoup mieux le français québécois (téléchargement ~1,6 Go une fois).

## Démarrer

- **Mac** : double-clic sur `start.command` (la première fois : clic droit → Ouvrir).
  Ou dans le Terminal : `cd "~/Downloads/AI PAPA"` puis `node server.js`.
- **Windows** : double-clic sur `start.bat`.
- Ouvre **http://localhost:4321** dans **Google Chrome** (ou Edge sur Windows).
- Clique sur le **micro** une fois pour activer Jarvis, et autorise le micro.

## Utiliser

- « **Bonjour Jarvis** » → Jarvis se réveille (carillon). Tu peux aussi enchaîner directement :
  « Bonjour Jarvis, combien font 37 fois 22 ? »
- Ensuite, parle normalement : pas besoin de redire « Bonjour Jarvis ».
- Pour **couper Jarvis** pendant qu'il parle : parle par-dessus lui (nouvelle question), dis « arrête », ou appuie sur le micro.
- « **Merci** » → fin de la conversation. Il faudra redire « Bonjour Jarvis ».
- Après 2 minutes de silence, la conversation se ferme toute seule (réglable).
- « Montre-moi le plan de la boîte en verre » → Jarvis cherche dans `bob/documents` et l'affiche.
- Le ⚙️ en haut à droite : nom, phrase de réveil, phrase de fin, voix, dossiers à consulter.

## Les dossiers

- `bob/AGENTS.md` : la personnalité et les règles de Jarvis (modifiable).
- `bob/documents/` : la mémoire de Jarvis (diagrammes, plans, notes). Il y sauvegarde ce qu'il crée.
- `bob/ecran/` : ce qui est affiché à l'écran.
- `config.json` : les réglages.

## À savoir (prototype)

- La reconnaissance vocale passe par Chrome (service de Google) : il faut Internet,
  et l'audio est envoyé à Google pendant que Jarvis écoute. Version 2 : Whisper en local.
- Codex prend quelques secondes à répondre. « Réflexion » dans les réglages : plus bas = plus rapide.
