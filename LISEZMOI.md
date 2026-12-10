# Jarvis — l'assistant vocal du garage

## Installation (une seule fois)

### Windows (l'ordi de papa)
Double-clic sur `INSTALLER.bat`. Il installe tout, gratuitement :
Node.js, Python, la voix québécoise, **Whisper** (comprend ta voix, sur l'ordi : 0,5 Go, ou 2,5 Go de plus
avec une carte NVIDIA) et **ChatGPT** (Codex), le cerveau de Jarvis chez papa.
À la fin, une page Internet s'ouvre une fois : connecte-toi avec le compte ChatGPT de papa.
Jarvis utilise les limites de cet abonnement : aucune facture API.

### Mac
1. **Node.js** : version LTS depuis https://nodejs.org.
2. **Le cerveau** : ChatGPT (`sudo npm install -g @openai/codex` puis `codex login`) ou Claude
   (`sudo npm install -g @anthropic-ai/claude-code` puis `claude`, tape `/exit` après), avec le compte de l'abonnement :
   aucune facture API. Avec les deux, ⚙️ « Qui répond ? » choisit, et Jarvis passe à l'autre quand l'un n'a plus de crédits.
3. **Voix** : double-clic sur `install-voix.command` (voix québécoises de Microsoft + Piper hors ligne).
4. **Whisper** : double-clic sur `install-ecoute.command` (comprend beaucoup mieux le français québécois).

## Démarrer

- **Windows** : l'icône JARVIS sur le Bureau (ou `JARVIS.bat`). Jarvis se met à jour tout seul depuis GitHub.
- **Mac** : double-clic sur `start.command` (la première fois : clic droit → Ouvrir), puis http://localhost:4321 dans Chrome.
- Clique sur le **micro** une fois pour activer Jarvis, et autorise le micro.

## Utiliser

- « **Bonjour Jarvis** » → Jarvis se réveille (carillon). Tu peux aussi enchaîner directement :
  « Bonjour Jarvis, combien font 37 fois 22 ? »
- Ensuite, parle normalement : pas besoin de redire « Bonjour Jarvis ».
- Pour **couper Jarvis** pendant qu'il parle : parle par-dessus lui (nouvelle question), dis « arrête », ou appuie sur le micro.
- **Couper le micro** (pendant la conversation, même quand il réfléchit) : vous pouvez vous parler entre vous,
  Jarvis n'entend rien mais continue sa réponse. « Rallumer le micro » pour lui reparler. Si le micro reste
  coupé 10 minutes sans rien, la conversation se ferme et Jarvis réattend « Bonjour Jarvis ».
- « **Merci** » → fin de la conversation. Il faudra redire « Bonjour Jarvis ».
- Après 2 minutes de silence, la conversation se ferme toute seule (réglable).
- « Montre-moi le plan de la boîte en verre » → Jarvis cherche dans `bob/documents` et l'affiche.
- « **Retiens que** ma scie à table c'est une DeWalt 10 pouces » → Jarvis le garde pour toujours.
  « **Oublie** ma scie à table » → c'est effacé de sa mémoire, de ses fiches et des anciennes conversations.
  Le reste, il le trie tout seul après chaque conversation : il garde ce qui est important (projets, mesures,
  matériaux, équipement, décisions) et laisse faire la jasette.
- **Calendrier** : le bouton 📅 en haut, ou à la voix : « mets le dentiste jeudi à 2 h », « qu'est-ce que j'ai cette semaine ? »,
  « déplace le dentiste à vendredi », « enlève le dentiste ». Les fêtes peuvent revenir chaque année.
  Le prochain rendez-vous de la semaine s'affiche sous la date. Tout est gardé dans `bob/calendrier.json`.
- Le ⚙️ en haut à droite : nom, phrase de réveil, phrase de fin, voix, dossiers à consulter.

## Les dossiers

- `bob/AGENTS.md` : la personnalité et les règles de Jarvis (modifiable).
- `bob/MEMOIRE.md` : l'essentiel que Jarvis a toujours en tête (court, 50 lignes au plus).
- `bob/souvenirs/` : une fiche par projet ou sujet (cabanon, auto…), avec les détails. Jarvis la lit quand on en parle.
- `bob/conversations/` : chaque conversation mot pour mot, pour retrouver un détail.
- `bob/documents/` : les diagrammes, plans et notes que Jarvis a créés.
- `bob/.bob/memoire-versions/` : une copie de la mémoire avant chacun des 10 derniers rangements (en cas de pépin).
- `bob/ecran/` : ce qui est affiché à l'écran.
- `config.json` : les réglages.

## À savoir (prototype)

- Avec Whisper, la voix est transcrite sur l'ordi, **en continu** : le texte s'affiche pendant que tu parles,
  et le cerveau commence à répondre dès que ta phrase a l'air finie. Jarvis s'ajuste tout seul à la vitesse de l'ordi
  (carte graphique NVIDIA si elle marche, sinon le processeur).
- Sans Whisper, Jarvis utilise la reconnaissance du navigateur (Internet, moins précise en québécois).
- Chez papa, ChatGPT répond (un petit modèle pour les questions simples, le gros pour le reste). Avec Claude :
  Haiku pour les réponses rapides, Sonnet pour le reste (réglable).
