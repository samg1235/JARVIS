// Jarvis — serveur local (Node.js, aucune dépendance)
// Démarrer : node server.js   puis ouvrir http://localhost:4321 dans Chrome
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = Number(process.env.BOB_PORT) || 4321;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const WS = path.join(ROOT, 'bob');                 // dossier de travail de l'IA
const ECRAN = path.join(WS, 'ecran');              // ce qui s'affiche à l'écran
const DOCS = path.join(WS, 'documents');           // diagrammes et notes sauvegardés
const INTERNE = path.join(WS, '.bob');             // fichiers internes
const { commandeDeLecteur, momentDit, debutDemande } = require(path.join(PUBLIC, 'commandes-musique.js')); // aussi utilisé par la page
const { calculAtelier } = require('./calculs.js');
const { commandeListe, creerListes, listeDite, enumerer, resumeListes, listeEnPage, cleListe } = require('./listes.js');
const { commandeEcole, creerCarnet, resumeCarnet, carnetEnPage, jourEnMots, aLEcole, visitesEnMots, quandDansLaJournee, fois, cle: cleEcole } = require('./ecoles.js');
const { commandeApp, marqueApp, aideApp, partieEnAvant, PARTIES_IDS } = require(path.join(PUBLIC, 'commandes-app.js'));
const APP_MD = '# Contrôler l\'app de Jarvis\n\n' + aideApp();
const CONVERSATIONS = path.join(WS, 'conversations'); // chaque conversation, en entier
const MEMOIRE = path.join(WS, 'MEMOIRE.md');         // l'essentiel, que Jarvis a toujours en tête
const SOUVENIRS = path.join(WS, 'souvenirs');        // une fiche par projet ou sujet (les détails)
const VERSIONS_MEMOIRE = path.join(INTERNE, 'memoire-versions'); // copies avant chaque rangement
const EN_COURS = path.join(INTERNE, 'conversation-en-cours.json'); // pour ne rien perdre si Jarvis se ferme
const CONFIG_FILE = path.join(ROOT, 'config.json');
const IS_WIN = process.platform === 'win32';
// Windows : on lance le vrai programme (ex. node …\@openai\codex\bin\codex.js) au lieu de passer par cmd.exe.
// Les arguments sont alors bien protégés (guillemets, espaces) et l'arrêt d'une réponse est net.
// Si le programme n'est pas trouvé, on garde l'ancienne façon (cmd.exe).
const commandesTrouvees = {};
const PAQUETS_NPM = {
  codex: ['@openai/codex/bin/codex.js'],
  claude: ['@anthropic-ai/claude-code/cli.js', '@anthropic-ai/claude-code/bin/claude.exe'],
};
function commandeOutil(nom) {
  if (!IS_WIN) return { cmd: nom, avant: [], shell: false };
  if (commandesTrouvees[nom]) return commandesTrouvees[nom];
  const racines = [path.join(process.env.APPDATA || '', 'npm', 'node_modules'), path.join(path.dirname(process.execPath), 'node_modules')];
  for (const r of racines) {
    for (const rel of PAQUETS_NPM[nom] || []) {
      const f = path.join(r, rel);
      if (fs.existsSync(f)) {
        return (commandesTrouvees[nom] = f.endsWith('.js')
          ? { cmd: process.execPath, avant: [f], shell: false }
          : { cmd: f, avant: [], shell: false });
      }
    }
  }
  const app = nom === 'codex' && codexDeLApplication();
  if (app) return (commandesTrouvees[nom] = { cmd: app, avant: [], shell: false });
  return (commandesTrouvees[nom] = { cmd: nom, avant: [], shell: true });
}
// L'application Codex (Microsoft Store) a son propre codex.exe, déjà connecté au compte ChatGPT. Son dossier change
// à chaque mise à jour de l'application : Windows le donne. (La copie dans AppData\Local\OpenAI\Codex\bin peut être
// trop vieille pour la configuration écrite par l'application.)
function codexDeLApplication() {
  try {
    const dossier = require('child_process').execFileSync('powershell', ['-NoProfile', '-Command', '(Get-AppxPackage -Name OpenAI.Codex).InstallLocation'],
      { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim();
    const exe = dossier && path.join(dossier, 'app', 'resources', 'codex.exe');
    return exe && fs.existsSync(exe) ? exe : '';
  } catch { return ''; }
}
function lancerOutil(nom, args, options = {}) {
  const c = commandeOutil(nom);
  return spawn(c.cmd, [...c.avant, ...args], { windowsHide: true, ...options, shell: c.shell });
}
// Argument vide : cmd.exe le perd, sauf entre guillemets
const argVide = (nom) => (commandeOutil(nom).shell ? '""' : '');
// Sur Windows, les programmes npm passent par cmd.exe : il faut tuer tout l'arbre
function tuerProc(p) {
  if (!p) return;
  if (IS_WIN && p.pid) {
    try { spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }); return; } catch {}
  }
  try { p.kill(); } catch {}
}

for (const d of [WS, ECRAN, DOCS, INTERNE, CONVERSATIONS, SOUVENIRS]) fs.mkdirSync(d, { recursive: true });
const SECTIONS_MEMOIRE = ['Lui et sa maison', 'Équipement', 'Projets en cours', 'Retenu à sa demande', 'Fiches', 'Dernières conversations'];
if (!fs.existsSync(MEMOIRE)) {
  fs.writeFileSync(MEMOIRE, '# Mémoire de Jarvis\n\n' + SECTIONS_MEMOIRE.map((s) => `## ${s}\n`).join('\n'), 'utf8');
}
const lireMemoire = () => { try { return fs.readFileSync(MEMOIRE, 'utf8').trim(); } catch { return ''; } };

// =====================================================================
// Configuration
// =====================================================================
const DEFAULT_CONFIG = {
  nom: '',                  // son prénom (Réglages)
  phraseReveil: 'hey jarvis',      // (secours si le détecteur ne se charge pas)
  reveilVocal: true,        // « Hey Jarvis » : détecté sur l'ordinateur (openWakeWord) ; false = seulement le bouton
  phraseFin: 'merci',
  langue: 'fr-CA',
  cerveau: 'claude',        // qui répond : claude | chatgpt | auto-claude | auto-chatgpt (l'autre si plus de crédits)
  versionReglages: 3,       // voir migrerConfig() et remettreChatgpt()
  modeVitesse: 'auto',      // auto | rapide | complet
  modeleClaudeRapide: 'haiku',
  modeleClaude: 'sonnet',   // gros modèle Claude : sonnet | opus | haiku
  reconnaissance: 'auto',   // auto (Whisper si installé) | navigateur
  sttModele: 'auto',        // modèle Whisper : auto (selon l'ordi) | large-v3-turbo | medium | small
  langueEcoute: 'fr',       // fr : toujours français (2 fois plus rapide) | auto : chaque phrase en français ou en anglais
  silenceFinMs: 700,
  pauseSec: 3,              // silence après son dernier mot avant que Jarvis réponde (il peut réfléchir en parlant)        // silence qui marque la fin d'une phrase
  // Mots que Whisper doit s'attendre à entendre (franglais, outils, noms…)
  vocabulaire: 'transcribe, transcription, tester, checker, le mode, live, whatever, setup, download, print, imprimante 3D, Codex, ChatGPT, Claude, frein, vis, perceuse, scie, pouces, pieds, millimètres',
  voixBob: 'edge:fr-CA-AntoineNeural', // « edge:<voix> », « piper:<voix>:<locuteur> » ou « navigateur »
  voix: '',                 // voix du navigateur si voixBob = navigateur (vide = auto)
  vitesseVoix: 1.1,
  volumeVoix: 1,             // force de sa voix : 1 = normal, jusqu'à 2 (« parle plus fort »)
  fermetureAutoSec: 120,    // ferme la conversation après ce silence (0 = jamais)
  dossiers: [],             // dossiers que Jarvis peut consulter (chemins complets)
  modele: '',               // gros modèle ChatGPT (vide = modèle par défaut de Codex)
  modeleChatgptRapide: '',  // petit modèle ChatGPT pour les questions simples ; vide = choisi tout seul (voir choisirPetitModele)
  reflexion: 'low',         // réflexion de Codex pour le gros modèle
  ville: '',                // ville pour la météo et les nouvelles locales (vide = Québec)
  chatgptChaud: true,       // ChatGPT reste ouvert entre les questions (plus rapide) ; false = ancienne méthode
  sandboxWindows: 'normal'  // Windows : normal (bac à sable) | complet (si Codex n'arrive pas à écrire le canvas)
};

function lireConfig() {
  let cfg;
  try {
    cfg = { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) };
  } catch {
    cfg = { ...DEFAULT_CONFIG };
  }
  return cfg;
}
function ecrireConfig(cfg) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), 'utf8');
}
if (!fs.existsSync(CONFIG_FILE)) ecrireConfig(DEFAULT_CONFIG);
// Réglages d'un ordi déjà installé : mis à niveau une seule fois
(function migrerConfig() {
  let brut;
  try { brut = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { return; }
  if ((Number(brut.versionReglages) || 0) >= 2) return;
  // v2 : Whisper en continu (l'ancien installateur imposait la reconnaissance du navigateur ;
  // « auto » reprend le navigateur tout seul si Whisper n'est pas installé)
  if (brut.reconnaissance === 'navigateur') brut.reconnaissance = 'auto';
  // Les anciens défauts étaient écrits tels quels dans config.json : le gros modèle (6-7 s par phrase sans carte
  // graphique) et la langue « auto » (2 fois plus lent). On passe aux nouveaux défauts, qui s'adaptent à l'ordi.
  if (!brut.sttModele || brut.sttModele === 'large-v3-turbo') brut.sttModele = 'auto';
  if (!brut.langueEcoute || brut.langueEcoute === 'auto') brut.langueEcoute = 'fr';
  brut.versionReglages = 2;
  ecrireConfig(brut);
})();

// =====================================================================
// Outils disponibles
// =====================================================================
function verifier(commande) {
  return new Promise((resolve) => {
    let out = '';
    let p;
    try { p = lancerOutil(commande, ['--version']); } catch { return resolve({ ok: false }); }
    p.stdout.on('data', (d) => (out += d));
    p.on('error', () => resolve({ ok: false }));
    p.on('close', (code) => resolve({ ok: code === 0, version: out.trim() }));
  });
}
let codexDispo = null, codexVersion = '';
let claudeDispo = null, claudeVersion = '';
async function verifierOutils() {
  const [a, b] = await Promise.all([verifier('codex'), verifier('claude')]);
  codexDispo = a.ok; codexVersion = a.version || '';
  claudeDispo = b.ok; claudeVersion = b.version || '';
}
// v3 : la v2 (8 décembre 2026) avait mis tous les ordis sur « Claude seulement ». Chez papa, l'installateur avait mis
// ChatGPT (Codex) : là où Codex est installé, on revient à ChatGPT d'abord, comme avant. Une seule fois : un choix
// fait ensuite dans les Réglages reste.
function remettreChatgpt() {
  let brut;
  try { brut = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { return; }
  if ((Number(brut.versionReglages) || 0) >= 3) return;
  if (brut.cerveau === 'claude' && codexDispo) brut.cerveau = 'auto-chatgpt';
  brut.versionReglages = 3;
  ecrireConfig(brut);
  journal('reglages.cerveau', { cerveau: brut.cerveau, codex: codexDispo, claude: claudeDispo });
}
// Qui répond, dans l'ordre d'essai (le 2e seulement si le 1er n'a plus de crédits ou n'est pas là)
function ordreCerveaux(cfg) {
  return { 'auto-chatgpt': ['chatgpt', 'claude'], 'auto-claude': ['claude', 'chatgpt'], chatgpt: ['chatgpt'], claude: ['claude'] }[cfg.cerveau]
    || ['chatgpt', 'claude'];
}

// =====================================================================
// État de la conversation
// =====================================================================
const limiteAtteinte = { chatgpt: 0, claude: 0 }; // moment où la limite a été vue
const limiteRecente = (c) => Date.now() - limiteAtteinte[c] < 30 * 60 * 1000;
// Ce qu'il reste à Claude : il le dit à chaque réponse (rate_limit_event), sur 5 heures et sur la semaine.
// Même forme que les limites de ChatGPT (account/rateLimits/read), pour que la page les lise pareil.
let limitesClaude = null;
function noterLimitesClaude(info) {
  const f = info && info.unifiedWindows;
  if (!f) return;
  const fenetre = (w) => w && { usedPercent: Math.round((Number(w.utilization) || 0) * 100), resetsAt: w.resetsAt };
  limitesClaude = { primary: fenetre(f.five_hour), secondary: fenetre(f.seven_day) };
}
// Le cerveau qui répondra à la prochaine question (même ordre que les essais de repondre)
function cerveauQuiRepond(cfg) {
  const ordre = ordreCerveaux(cfg).filter((c) => (c === 'claude' ? claudeDispo : codexDispo) !== false);
  return ordre.find((c) => !limiteRecente(c)) || ordre[0] || '';
}
let historique = [];      // [{ lui, bob }] — la conversation en cours
let aSynchroniser = [];   // réponses du gros modèle que le cerveau rapide n'a pas vues
const processusEnCours = new Set();

// Journal de ce qui se passe (pour diagnostiquer sans deviner) : bob/.bob/journal.txt
const JOURNAL = path.join(INTERNE, 'journal.txt');
function journal(type, donnees) {
  try {
    const d = new Date();
    const h = [d.getHours(), d.getMinutes(), d.getSeconds()].map((x) => String(x).padStart(2, '0')).join(':') +
      '.' + String(d.getMilliseconds()).padStart(3, '0');
    fs.appendFileSync(JOURNAL, `${h}  ${type}  ${donnees ? JSON.stringify(donnees) : ''}\n`);
    const t = fs.statSync(JOURNAL).size;
    if (t > 2e6) fs.renameSync(JOURNAL, JOURNAL + '.ancien');
  } catch {}
}

function detailErreur(tout) {
  const lignes = String(tout || '').split('\n').map((l) => l.trim()).filter(Boolean)
    .filter((l) => !/^\{/.test(l) || /error|message/i.test(l));
  const utile = lignes.reverse().find((l) => /error|erreur|failed|denied|refus|not |invalid|unknown|unsupported|sandbox|model/i.test(l)) || lignes[0] || '';
  return utile.replace(/\s+/g, ' ').slice(0, 300);
}
function classerErreur(tout) {
  tout = String(tout || '').toLowerCase();
  if (/usage limit|rate limit|429|quota|limit reached|hit your limit|limite|out of credits|credit balance/.test(tout)) return 'limite';
  if (/log ?in|not logged|unauthori|401|credential|authentication|oauth/.test(tout)) return 'connexion';
  if (/network|enotfound|econn|offline|dns|fetch failed/.test(tout)) return 'reseau';
  return 'inconnue';
}

// Découpe un texte qui arrive petit à petit en phrases complètes
class Decoupeur {
  constructor(surPhrase) { this.tampon = ''; this.surPhrase = surPhrase; this.premier = true; }
  ajouter(t) {
    this.tampon += t;
    let m;
    // fin de phrase : . ! ? … ; : suivi d'un espace, ou retour de ligne
    while ((m = this.tampon.match(/^([\s\S]*?(?:[.!?…;:](?=\s)|\n))\s*/))) {
      this.emettre(m[1]);
      this.tampon = this.tampon.slice(m[0].length);
    }
    // Pour que Jarvis commence à parler plus vite, le tout premier morceau peut s'arrêter à une virgule
    if (this.premier && (m = this.tampon.match(/^([^,]{18,}?,)\s+/))) {
      this.emettre(m[1]);
      this.tampon = this.tampon.slice(m[0].length);
    }
  }
  finir() { this.emettre(this.tampon); this.tampon = ''; }
  vider() { this.tampon = ''; } // réponse abandonnée avant d'être dite : on repart de zéro
  emettre(p) {
    // ChatGPT ajoute ses sources en liens malgré ses consignes (« [Fiche du magasin](https://…) ») : rien de ça ne se dit
    p = p.replace(/\[[^\]]*\]\([^)\s]*\)/g, '').replace(/\(?(?:https?:\/\/|www\.)[^\s)]*\)?/gi, '');
    p = p.replace(/[*_#`>]+/g, '').replace(/^\s*[-•]\s+/, '').trim();
    if (/[a-z0-9À-ÿ]/i.test(p)) { this.premier = false; this.surPhrase(p); }
  }
}

// =====================================================================
// Date, heure et lieu (donnés à chaque demande)
// =====================================================================
function maintenant(cfg) {
  const d = new Date();
  return {
    date: d.toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    heure: d.toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' }),
    lieu: cfg.ville ? `${cfg.ville}, Québec, Canada` : 'Québec, Canada',
  };
}
function contexteMaintenant(cfg) {
  const m = maintenant(cfg);
  return `Nous sommes le ${m.date}, il est ${m.heure}. Lieu : ${m.lieu}.`;
}

// Minuteurs et rappels en cours (la page les envoie avec chaque question) : Jarvis peut les corriger
let minuteursActifs = [];
function etatMinuteurs() {
  const l = minuteursActifs.filter((x) => x && x.id && x.fin > Date.now()).map((x) => {
    const d = new Date(x.fin);
    const quand = d.toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' }) + ' à ' +
      d.toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' });
    return x.genre === 'rappel'
      ? `- ${x.id} : rappel « ${x.libelle || ''} » le ${quand}`
      : `- ${x.id} : minuteur « ${x.libelle || 'sans nom'} », sonne le ${quand}`;
  });
  return l.length ? 'Minuteurs et rappels en cours (pour en corriger un : [ANNULER: id] puis le nouveau) :\n' + l.join('\n') : '';
}

// =====================================================================
// Calendrier : bob/calendrier.json, rempli à l'écran (calendrier.html) ou à la voix ([CALENDRIER: …])
// Un événement : { id, titre, date: 'AAAA-MM-JJ', heure: 'HH:MM' ou '', fin: 'HH:MM' ou '', repete: '' | 'semaine' | 'mois' | 'annee' }
// =====================================================================
const CALENDRIER = path.join(WS, 'calendrier.json');
const REPETITIONS = ['', 'semaine', 'mois', 'annee'];

function lireCalendrier() {
  let brut;
  try { brut = fs.readFileSync(CALENDRIER, 'utf8'); } catch { return []; }
  try {
    const liste = JSON.parse(brut);
    if (Array.isArray(liste)) return liste;
  } catch {}
  // Fichier abîmé : on le met de côté au lieu de l'écraser au prochain ajout
  const copie = CALENDRIER.replace(/\.json$/, `-illisible-${Date.now()}.json`);
  fs.renameSync(CALENDRIER, copie);
  console.log('[calendrier] fichier illisible, mis de côté :', path.basename(copie));
  journal('calendrier.illisible', { copie: path.basename(copie) });
  return [];
}
function ecrireCalendrier(liste) {
  // Écrit à côté puis remplace : une panne au milieu ne laisse jamais un fichier à moitié écrit
  fs.writeFileSync(CALENDRIER + '.tmp', JSON.stringify(liste, null, 1), 'utf8');
  fs.renameSync(CALENDRIER + '.tmp', CALENDRIER);
}
function versionCalendrier() {
  try { return Math.round(fs.statSync(CALENDRIER).mtimeMs); } catch { return 0; }
}

const deuxChiffres = (n) => String(n).padStart(2, '0');
const texteDate = (d) => `${d.getFullYear()}-${deuxChiffres(d.getMonth() + 1)}-${deuxChiffres(d.getDate())}`;
function dateValide(t) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(t || ''));
  if (!m) return false;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
}
const heureValide = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

// Ce qui arrive de la page ou d'une marque de Jarvis : on garde seulement ce qui a du sens
function evenementValide(e) {
  const titre = String(e.titre || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const date = String(e.date || '').trim();
  const heure = String(e.heure || '').trim();
  let fin = heure ? String(e.fin || '').trim() : '';
  const repete = REPETITIONS.includes(e.repete) ? e.repete : '';
  if (!titre || !dateValide(date) || (heure && !heureValide(heure)) || (fin && !heureValide(fin))) return null;
  if (fin <= heure) fin = ''; // une fin avant le début (« de 2 h à 1 h ») n'a pas de sens : on garde le début
  return { titre, date, heure, fin, repete };
}

function ajouterEvenement(donnees) {
  const ev = evenementValide(donnees);
  if (!ev) return null;
  const liste = lireCalendrier();
  let id;
  do id = 'e' + Math.random().toString(36).slice(2, 5); while (liste.some((e) => e.id === id)); // court : Jarvis s'en sert pour corriger
  const nouveau = { id, ...ev };
  liste.push(nouveau);
  ecrireCalendrier(liste);
  journal('calendrier.ajout', { id });
  return nouveau;
}
function changerEvenement(id, donnees) {
  const liste = lireCalendrier();
  const i = liste.findIndex((e) => e.id === id);
  if (i < 0) return null;
  const ev = evenementValide({ ...liste[i], ...donnees });
  if (!ev) return null;
  liste[i] = { id, ...ev };
  ecrireCalendrier(liste);
  journal('calendrier.changement', { id });
  return liste[i];
}
function enleverEvenement(id) {
  const liste = lireCalendrier();
  const reste = liste.filter((e) => e.id !== id);
  if (reste.length === liste.length) return false;
  ecrireCalendrier(reste);
  journal('calendrier.effacement', { id });
  return true;
}

// Les jours où un événement tombe entre du et au (inclus), répétitions comprises
function joursDe(e, du, au) {
  if (!e.repete) return e.date >= du && e.date <= au ? [e.date] : [];
  const [a, m, j] = e.date.split('-').map(Number);
  const debut = new Date(a, m - 1, j);
  const depart = new Date(du + 'T00:00:00');
  // On saute directement près de « du » (une fête ajoutée il y a 20 ans ne fait pas 20 tours pour rien)
  let n = 0;
  if (depart > debut) {
    n = e.repete === 'semaine' ? Math.floor((depart - debut) / (7 * 864e5))
      : e.repete === 'mois' ? (depart.getFullYear() - a) * 12 + depart.getMonth() - (m - 1)
        : depart.getFullYear() - a;
    n = Math.max(0, n - 1);
  }
  const jours = [];
  for (const fin = n + 600; n < fin; n++) {
    const d = e.repete === 'semaine' ? new Date(a, m - 1, j + 7 * n)
      : e.repete === 'mois' ? new Date(a, m - 1 + n, j) : new Date(a + n, m - 1, j);
    if (e.repete !== 'semaine' && d.getDate() !== j) continue; // pas de 31 avril ; le 29 février, seulement les années bissextiles
    const t = texteDate(d);
    if (t > au) break;
    if (t >= du) jours.push(t);
  }
  return jours;
}
function occurrences(du, au) {
  const l = [];
  for (const e of lireCalendrier()) for (const date of joursDe(e, du, au)) l.push({ ...e, date, debut: e.date });
  return l.sort((x, y) => (x.date + x.heure).localeCompare(y.date + y.heure));
}

// Ce qui s'en vient, pour que Jarvis réponde et corrige sans chercher.
// Les jours qui viennent sont écrits en toutes lettres : « jeudi » devient la bonne date du premier coup.
function etatCalendrier() {
  const auj = new Date();
  const jour = (d) => d.toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });
  const semaine = [];
  for (let i = 1; i <= 7; i++) {
    const d = new Date(auj.getFullYear(), auj.getMonth(), auj.getDate() + i);
    semaine.push(`${jour(d)} = ${texteDate(d)}`);
  }
  const dans60 = new Date(auj.getFullYear(), auj.getMonth(), auj.getDate() + 60);
  const quand = (e) => {
    const d = new Date(e.date + 'T12:00:00');
    return `${jour(d)} (${e.date})${e.heure ? ' ' + e.heure + (e.fin ? '-' + e.fin : '') : ', toute la journée'}`;
  };
  const revient = { semaine: ', chaque semaine', mois: ', chaque mois', annee: ', chaque année' };
  const ligne = (e) => `- ${e.id} : ${quand(e)} : ${e.titre}${revient[e.repete] || ''}`;
  const proches = occurrences(texteDate(auj), texteDate(dans60)).slice(0, 25);
  // Plus loin (une fête en mars, un rendez-vous dans 3 mois) : une ligne par événement, à sa prochaine date,
  // pour que Jarvis puisse aussi le déplacer ou l'enlever
  const vus = new Set(proches.map((e) => e.id));
  const apres = texteDate(new Date(dans60.getFullYear(), dans60.getMonth(), dans60.getDate() + 1));
  const dansUnAn = texteDate(new Date(auj.getFullYear() + 1, auj.getMonth(), auj.getDate() + 1));
  const loin = lireCalendrier().filter((e) => !vus.has(e.id))
    .map((e) => ({ ...e, date: joursDe(e, apres, dansUnAn)[0] })).filter((e) => e.date)
    .sort((x, y) => x.date.localeCompare(y.date)).slice(0, 25);
  return `Les 7 prochains jours : ${semaine.join(' ; ')}.\n` +
    'Son calendrier, 60 prochains jours (id : quand : quoi) :\n' + (proches.length ? proches.map(ligne).join('\n') : '- rien de prévu') +
    (loin.length ? '\nPlus loin :\n' + loin.map(ligne).join('\n') : '');
}

// Durée dite à voix haute → secondes (« 10 minutes », « une heure et demie », « 1 minute 30 »)
const NOMBRES = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
  onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16, vingt: 20, trente: 30, quarante: 40, cinquante: 50 };
function dureeEnSecondes(t) {
  let total = 0, trouve = false;
  if (/\bdemi heure\b/.test(t)) { total += 1800; trouve = true; }
  const re = /(\d+(?:[.,]\d+)?|quarante cinq|vingt cinq|trente cinq|[a-z]+)\s*(heures?|h|minutes?|min|secondes?|sec)\b(\s+et\s+(demie?|quart))?/g;
  let m, derniereUnite = 0;
  while ((m = re.exec(t))) {
    let n = /^\d/.test(m[1]) ? parseFloat(m[1].replace(',', '.'))
      : m[1].includes(' ') ? m[1].split(' ').reduce((a, w) => a + (NOMBRES[w] || 0), 0) : NOMBRES[m[1]];
    if (!n) continue;
    const u = /^h/.test(m[2]) ? 3600 : /^m/.test(m[2]) ? 60 : 1;
    if (m[4]) n += m[4] === 'quart' ? 0.25 : 0.5;
    total += n * u; derniereUnite = u; trouve = true;
  }
  // « 1 minute 30 » : le nombre qui suit compte dans l'unité plus petite
  const reste = t.match(/(?:heures?|minutes?)\s+(\d+)\s*$/);
  if (trouve && reste && derniereUnite > 1) total += parseInt(reste[1], 10) * (derniereUnite / 60);
  return trouve ? Math.round(total) : 0;
}
function dureeTexte(s) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = [];
  if (h) p.push(`${h} heure${h > 1 ? 's' : ''}`);
  if (m) p.push(`${m} minute${m > 1 ? 's' : ''}`);
  if (sec) p.push(`${sec} seconde${sec > 1 ? 's' : ''}`);
  return p.join(' ') || '0 seconde';
}

// Les choses simples se font tout de suite, sans modèle (instantané)
const POLI = String.raw`(?:(?:dis moi|peux tu me dire|tu peux me dire|sais tu|jarvis)\s+)?`;
const FIN_POLI = String.raw`(?:\s+(?:s il te plait|s il vous plait|jarvis))?`;
// musique : ce qui joue dans le lecteur de Jarvis ('' : rien)
function reponseLocale(t, cfg, musique = '') {
  t = t.trim();
  const m = maintenant(cfg);
  if (new RegExp(`^${POLI}(il est quelle heure|quelle heure il est|quelle heure est il|quelle heure qu il est|c est quoi l heure|t as l heure|l heure)${FIN_POLI}$`).test(t))
    return { texte: `Il est ${m.heure}.` };
  if (new RegExp(`^${POLI}(on est quel jour|quel jour on est|quel jour sommes nous|c est quel jour|on est le combien|quelle date on est|c est quoi la date|quelle est la date|quelle date|la date)( aujourd hui| d aujourd hui)?${FIN_POLI}$`).test(t))
    return { texte: `On est le ${m.date}.` };
  const mots = t.split(/\s+/).length;
  // « Ferme YouTube » parle de l'onglet du navigateur (voir reponseOrdi), pas du lecteur de Jarvis
  const ongletYoutube = /\b(ouvre|ouvrir|ferme|fermer|quitte)\b/.test(t) && /\byoutube\b/.test(t) && !/\b(musique|video|toune|chanson)\b/.test(t);
  // « Change de toune », « remets celle d'avant », « mets ça en aléatoire »
  const commande = commandeDeLecteur(t);
  // « Mets-le à 5 minutes » sans vidéo qui joue : peut-être son minuteur, le cerveau verra
  if (commande && (musique || !commande.startsWith('aller '))) return { texte: '', actions: [{ genre: 'lecteur', commande }] };
  if (mots <= 8 && /\b(musique|video|youtube|toune|chanson)\b/.test(t) && !ongletYoutube) {
    const c = /\b(arrete|arreter|stop|stoppe|coupe|ferme|enleve)\b/.test(t) ? 'stop'
      : /\bpause\b/.test(t) ? 'pause'
      : /^(repars|reprends|reprend|remets|continue|relance)( la| le)? (musique|video|toune|chanson)$/.test(t) ? 'reprendre'
      : /\b(suivante|prochaine|skip|next)\b/.test(t) ? 'suivante'
      : /\b(precedente|d avant)\b/.test(t) ? 'precedente'
      : /\b(monte|plus fort|augmente)\b/.test(t) ? 'plus fort'
      : /\b(baisse|moins fort|diminue)\b/.test(t) ? 'moins fort' : null;
    if (c) return { texte: '', actions: [{ genre: 'lecteur', commande: c }] };
  }
  if (/^(mets |met |mettre )?(sur )?pause$/.test(t)) return { texte: '', actions: [{ genre: 'lecteur', commande: 'pause' }] };
  // « Un minuteur de 5 minutes pis ferme le canvas » : deux demandes, le cerveau fait les deux
  // (« 2 minutes et 30 secondes », « une heure et demie » restent un seul minuteur)
  const autreDemande = /\b(pis|puis|ensuite|apres ca)\b|\bet (?!\d|demie?|quart|une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|quinze|vingt|trente|quarante|cinquante)/.test(t);
  if (/\b(minuteur|minuterie|chrono|chronometre|timer)\b/.test(t) && !autreDemande) {
    if (/\b(arrete|arreter|annule|annuler|enleve|stop|stoppe)\b/.test(t))
      return { texte: 'Minuteur annulé.', actions: [{ genre: 'minuteur', stop: true }] };
    const sec = dureeEnSecondes(t);
    if (sec >= 5) return { texte: `Minuteur de ${dureeTexte(sec)}, c'est parti.`, actions: [{ genre: 'minuteur', secondes: sec, libelle: '' }] };
  }
  return null;
}

// Montre une page dans le canvas (une liste, la dernière réponse). L'examen n'écrit rien.
function afficherDansCanvas(fichier, contenu) {
  if (modeExamen) return;
  fs.mkdirSync(ECRAN, { recursive: true });
  fs.writeFileSync(path.join(ECRAN, fichier), contenu, 'utf8');
  fs.writeFileSync(path.join(ECRAN, 'AFFICHER.txt'), fichier, 'utf8');
}

// ---------------------------------------------------------------
// Ses listes : « ajoute des vis à ma liste de quincaillerie », « qu'est-ce qu'il y a sur ma liste d'épicerie ? »
// Sans nom de liste, s'il y en a plusieurs : le cerveau choisit ([LISTE: …]).
// ---------------------------------------------------------------
const listesGardees = creerListes(path.join(WS, 'listes.json'));
let listesExamen = creerListes(null); // l'examen ne touche pas aux vraies listes ; vidées à chaque situation
const lesListes = () => (modeExamen ? listesExamen : listesGardees);
function montrerListe(liste) {
  afficherDansCanvas(`liste-${cleListe(liste.nom).replace(/[^a-z0-9]+/g, '-')}.md`, listeEnPage(liste));
}
// Fait la demande et renvoie la phrase à dire ; null si la liste n'existe pas (le cerveau répond)
function faireListe({ action, nom, choses }) {
  const store = lesListes();
  if (action === 'toutes') {
    const l = store.toutes();
    return l.length ? `Tes listes : ${enumerer(l.map((x) => x.nom))}.` : 'Tu n\'as pas encore de liste.';
  }
  if (action === 'ajouter') {
    const r = store.ajouter(nom, choses);
    if (!r) return null;
    const dite = listeDite(r.liste.nom);
    const deja = r.deja.length ? `${majuscule(enumerer(r.deja))} ${r.deja.length > 1 ? 'étaient' : 'était'} déjà sur ${dite}.` : '';
    return r.ajoutees.length ? `C'est sur ${dite}.${deja ? ' ' + deja : ''}` : deja;
  }
  const l = store.trouver(nom);
  if (!l) return null;
  const dite = listeDite(l.nom);
  if (action === 'lire') {
    const c = l.choses.map((x) => x.texte);
    if (!c.length) return `${majuscule(dite)} est vide.`;
    return `Sur ${dite} : ${enumerer(c.slice(0, 15))}${c.length > 15 ? `, et ${c.length - 15} autres choses` : ''}.`;
  }
  if (action === 'enlever') {
    const r = store.enlever(l.nom, choses);
    const absentes = r.absentes.length ? `Je trouve pas ${enumerer(r.absentes)} sur ${dite}.` : '';
    return r.enlevees.length ? `C'est enlevé de ${dite}.${absentes ? ' ' + absentes : ''}` : absentes;
  }
  if (action === 'vider') { store.vider(l.nom); return `C'est effacé : ${dite} est vide.`; }
  if (action === 'montrer') { montrerListe(l); return `${majuscule(dite)} est à l'écran.`; }
  return null;
}
function reponseListe(texte) {
  const c = commandeListe(texte);
  if (!c || (!c.nom && c.action !== 'toutes' && lesListes().toutes().length !== 1)) return null;
  const dit = faireListe(c);
  return dit ? { texte: dit } : null;
}

// ---------------------------------------------------------------
// Son carnet des écoles : « aujourd'hui je suis allé à Eurêka », « où je suis allé hier ? »
// Aussi montré dans le calendrier. Les corrections compliquées passent par le cerveau ([ECOLE: …]).
// ---------------------------------------------------------------
const carnetGarde = creerCarnet(path.join(WS, 'ecoles.json'));
let carnetExamen = creerCarnet(null); // l'examen ne touche pas au vrai carnet ; vidé à chaque situation
const leCarnet = () => (modeExamen ? carnetExamen : carnetGarde);
// Avant le carnet (9 décembre 2026), ses visites allaient dans le calendrier (« Allé à Sainte-Marie », « École Eurêka »).
// Au démarrage, ces vieilles entrées passent dans le carnet et quittent le calendrier. Seulement celles d'avant le
// carnet : après, un « Allé à Montréal » écrit à la main dans le calendrier y reste.
const AVANT_LE_CARNET = '2026-12-09';
function deplacerVisitesDuCalendrier() {
  const evenements = lireCalendrier();
  const restent = [];
  const visites = [];
  for (const e of evenements) {
    const titre = String(e.titre || '').trim();
    const ecole = (titre.match(/^(?:all[ée]e?|travaill[ée]e?)\s+(?:à|au)\s+(.+)$/i) || [])[1]
      || (/^(?:[ée]cole|polyvalente|acad[ée]mie|coll[èe]ge|c[ée]gep)\s/i.test(titre) && titre.split(/\s+/).length <= 5 ? titre : '');
    const c = ecole && !e.repete && e.date <= AVANT_LE_CARNET
      ? commandeEcole(`Aujourd'hui je suis allé à ${ecole}`, new Date(`${e.date}T12:00`)) : null;
    if (!c || c.action !== 'noter') { restent.push(e); continue; }
    for (const v of c.visites) visites.push({ ...v, ...(e.heure && { debut: e.heure }), ...(e.fin && { fin: e.fin }) });
  }
  if (!visites.length) return;
  carnetGarde.noter(visites);
  ecrireCalendrier(restent);
  journal('carnet.depuis_calendrier', { nb: visites.length, ecoles: visites.map((v) => v.ecole) });
  console.log(`[carnet] ${visites.length} visite(s) du calendrier passée(s) dans le carnet des écoles`);
}
try { deplacerVisitesDuCalendrier(); } catch (e) { journal('carnet.depuis_calendrier.erreur', { erreur: e.message }); }
function montrerCarnet(du, au, dit) {
  // Un mois au complet (ou jusqu'à aujourd'hui) : son nom, plus clair à l'écran que « ce mois-ci »
  const mois = du && au && du.slice(0, 7) === au.slice(0, 7) && du.endsWith('-01')
    ? new Date(+du.slice(0, 4), +du.slice(5, 7) - 1, 1).toLocaleDateString('fr-CA', { month: 'long', year: 'numeric' }) : '';
  const titre = mois || dit;
  afficherDansCanvas('mes-ecoles.md', carnetEnPage(leCarnet().entre(du, au), `Mes écoles${titre ? ` — ${titre}` : ''}`));
}
// Les visites groupées par jour, dans l'ordre : [[date, [visites]], …]
const parJourEcoles = (vs) => [...vs.reduce((m, v) => m.set(v.date, [...(m.get(v.date) || []), v]), new Map())];
function reponseEcole(texte) {
  const carnet = leCarnet();
  const auj = new Date();
  const c = commandeEcole(texte, auj, carnet.ecoles());
  if (!c) return null;
  const memeEcole = (nom) => (v) => cleEcole(v.ecole) === cleEcole(nom);
  if (c.action === 'noter') {
    const notees = carnet.noter(c.visites);
    return { texte: `C'est noté : ${parJourEcoles(notees).map(([d, vs]) => `${jourEnMots(d, auj)} ${visitesEnMots(vs)}`).join(' ; ')}.` };
  }
  if (c.action === 'ou') {
    const vs = carnet.entre(c.du, c.au);
    if (c.verifier) {
      if (vs.some(memeEcole(c.verifier))) return { texte: `Oui, ${c.dit}, tu es allé ${visitesEnMots(vs.filter(memeEcole(c.verifier)))}.` };
      return { texte: vs.length ? `Non. ${majuscule(c.dit)}, tu es allé ${visitesEnMots(vs)}.` : `Non, j'ai rien dans ton carnet pour ${c.dit}.` };
    }
    if (!vs.length) return { texte: `J'ai rien dans ton carnet pour ${c.dit}.` };
    const ecoles = [...new Map(vs.map((v) => [cleEcole(v.ecole), v.ecole])).values()];
    if (c.compter) return { texte: `${majuscule(c.dit)}, ${ecoles.length} école${ecoles.length > 1 ? 's' : ''} : ${enumerer(ecoles)}.` };
    const jours = parJourEcoles(vs);
    if (jours.length > 7) { // trop long à écouter : le résumé, et le détail à l'écran
      montrerCarnet(c.du, c.au, c.dit);
      return { texte: `${majuscule(c.dit)}, ${vs.length} visites dans ${ecoles.length} école${ecoles.length > 1 ? 's' : ''}. C'est à l'écran.` };
    }
    if (jours.length === 1 && c.du === c.au) return { texte: `${majuscule(c.dit)}, tu es allé ${visitesEnMots(vs)}.` };
    return { texte: `${majuscule(c.dit)} : ${jours.map(([d, l]) => `${jourEnMots(d, auj)} ${visitesEnMots(l)}`).join(' ; ')}.` };
  }
  if (c.action === 'derniere' || c.action === 'combien') {
    const nom = carnet.nomConnu(c.ecole);
    if (!nom) return { texte: `J'ai pas ${c.ecole} dans ton carnet.` };
    if (c.action === 'derniere') {
      const v = carnet.toutes().filter(memeEcole(nom)).pop();
      const quand = quandDansLaJournee(v);
      return { texte: `La dernière fois ${aLEcole(nom)}, c'était ${jourEnMots(v.date, auj)}${quand ? `, ${quand}` : ''}.` };
    }
    const jours = [...new Set(carnet.entre(c.du, c.au).filter(memeEcole(nom)).map((v) => v.date))];
    if (!jours.length) return { texte: `Aucune fois${c.dit ? ` ${c.dit}` : ''}.` };
    const lesquels = jours.length <= 5 ? ` : ${enumerer(jours.map((d) => jourEnMots(d, auj)))}` : '';
    return { texte: `${majuscule(fois(jours.length))}${c.dit ? ` ${c.dit}` : ''}${lesquels}.` };
  }
  if (c.action === 'montrer') {
    montrerCarnet(c.du, c.au, c.dit);
    return { texte: 'C\'est à l\'écran.' };
  }
  if (c.action === 'enlever') {
    let enlevees;
    if (c.derniere) enlevees = carnet.enleverDerniere();
    else {
      const nom = carnet.nomConnu(c.ecole);
      if (!nom) return null; // « enlève le minuteur d'aujourd'hui » : pas pour le carnet
      enlevees = carnet.enlever(nom, c.date);
    }
    if (!enlevees.length) return { texte: c.derniere ? 'Ton carnet est vide.' : `Je trouve pas ${c.ecole}${c.date ? ` ${jourEnMots(c.date, auj)}` : ''} dans ton carnet.` };
    return { texte: `C'est enlevé : ${enlevees.map((v) => `${jourEnMots(v.date, auj)} ${aLEcole(v.ecole)}`).join(', ')}.` };
  }
  return null;
}
// [ECOLE: noter | 2026-12-09 | Eurêka | 08:00-12:00 | réparé la porte]   [ECOLE: enlever | 2026-12-09 | Eurêka]
// [ECOLE: montrer] (ce mois-ci) ou [ECOLE: montrer | 2026-11]
function actionEcole(contenu) {
  const [quoi, date, ecole, heures = '', ...reste] = contenu.split('|').map((x) => x.trim());
  const q = simple(quoi);
  const carnet = leCarnet();
  if (/^(note|ajoute)/.test(q) && dateValide(date) && ecole) {
    const v = { date, ecole: ecole.slice(0, 80) };
    const h = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(heures);
    const moment = { matin: 'matin', apresmidi: 'après-midi', journee: 'journée', soir: 'soir' }[simple(heures)];
    const note = [...(h || moment || !heures ? [] : [heures]), ...reste].join(', ').trim();
    if (h) { v.debut = `${h[1].padStart(2, '0')}:${h[2]}`; v.fin = `${h[3].padStart(2, '0')}:${h[4]}`; }
    if (h && !(heureValide(v.debut) && heureValide(v.fin))) { delete v.debut; delete v.fin; }
    if (moment) v.moment = moment;
    if (note) v.note = note.slice(0, 120);
    carnet.noter([v]);
  } else if (/^(enleve|efface|retire)/.test(q) && ecole) {
    carnet.enlever(ecole, dateValide(date) ? date : null);
  } else if (/^(montre|affiche)/.test(q)) {
    const m = /^(\d{4})-(\d{2})$/.exec(date || '');
    const premier = m ? new Date(+m[1], +m[2] - 1, 1) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const dernier = new Date(premier.getFullYear(), premier.getMonth() + 1, 0);
    montrerCarnet(texteDate(premier), texteDate(dernier), '');
  } else console.log('[ecoles] marque pas comprise :', contenu);
}

// ---------------------------------------------------------------
// « Répète » : la dernière réponse, redite (plus lentement si on le demande) ou écrite dans le canvas
// ---------------------------------------------------------------
// { question, texte } ; l'examen garde la sienne pour ne pas effacer la vraie
const dernieres = { vraie: null, examen: null };
const REDIRE = '(?:repete|repetes|repeter|redis|redis le|redis ca|redis moi ca|repete moi ca|repete ca|repete le|repete ta reponse|repete donc|peux tu repeter|tu peux repeter|quoi|pardon|hein|comment|j ai pas compris|j ai pas entendu|j ai mal entendu|qu est ce que t as dit|qu est ce que tu as dit|t as dit quoi|tu as dit quoi|encore une fois)';
function reponseRepete(t, cfg) {
  t = t.replace(/\b(hey|ok|jarvis|s il te plait|s il vous plait|stp|svp)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const lent = new RegExp(`^${REDIRE}(?: ca| le| ta reponse)? (?:plus lentement|moins vite|tranquillement|lentement)$`).test(t);
  const ecran = /^(?:ecris|ecris moi|affiche|affiche moi|montre|montre moi|mets)(?: ca| le| la| ta reponse| ce que tu (?:viens de dire|as dit))(?: a l ecran| sur l ecran| dans le canvas)$|^ecris(?: moi)? (?:ca|le|la|ta reponse)$|^(?:affiche|montre)(?: moi)? (?:ta reponse|ce que tu (?:viens de dire|as dit))$|^repete(?: ca| le)? (?:a l ecran|sur l ecran|dans le canvas)$/.test(t);
  if (!lent && !ecran && !new RegExp(`^${REDIRE}(?: ca| ta reponse| la reponse| ce que tu as dit| ce que tu viens de dire| encore)?$`).test(t)) return null;
  const derniereReponse = dernieres[modeExamen ? 'examen' : 'vraie'];
  if (!derniereReponse) return { texte: 'J\'ai encore rien dit.' };
  if (ecran) {
    afficherDansCanvas('derniere-reponse.md', `# Ce que Jarvis a dit\n\n**Tu as demandé :** ${derniereReponse.question}\n\n${derniereReponse.texte}\n`);
    return { texte: 'C\'est à l\'écran.', repete: true };
  }
  return { repete: true, texte: derniereReponse.texte, vitesse: lent ? Math.max(0.7, (Number(cfg.vitesseVoix) || 1) - 0.25) : undefined };
}

// ---------------------------------------------------------------
// Sa voix réglée à la voix : « parle moins vite », « parle plus fort », « change de voix »
// ---------------------------------------------------------------
const VOIX = [
  { id: 'edge:fr-CA-AntoineNeural', nom: 'Antoine', femme: false },
  { id: 'edge:fr-CA-JeanNeural', nom: 'Jean', femme: false },
  { id: 'edge:fr-CA-ThierryNeural', nom: 'Thierry', femme: false },
  { id: 'edge:fr-CA-SylvieNeural', nom: 'Sylvie', femme: true },
];
const VITESSE_VOIX = { min: 0.7, max: 1.6, pas: 0.15 };
const VOLUME_VOIX = { min: 0.4, max: 2, pas: 0.3 }; // 1 = normal ; au-dessus, la page amplifie sa voix
// Renvoie { quoi: 'vitesse' | 'volume' | 'voix', sens, nom } ou null. t : texte normalisé.
// sansLecteur : rien ne joue dans Jarvis, donc « ralentis » ou « plus vite » tout court parle de sa voix.
function commandeVoix(t, sansLecteur) {
  t = t.replace(/\b(hey|ok|jarvis|s il te plait|s il vous plait|stp|svp|merci)\b/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:peux tu|tu peux|pourrais tu|essaie de|essaye de) /, '');
  if (!t || t.split(' ').length > 10) return null;
  if (sansLecteur && /^(?:ralentis|moins vite|plus lentement)(?: un peu)?$/.test(t)) return { quoi: 'vitesse', sens: -1 };
  if (sansLecteur && /^(?:accelere|plus vite)(?: un peu)?$/.test(t)) return { quoi: 'vitesse', sens: 1 };
  const PARLE = '(?:parle|parles|parler|jase)(?: un peu| encore| donc)?';
  if (new RegExp(`^${PARLE} (?:moins vite|plus lentement|plus tranquillement|moins rapidement)$|^tu parles? (?:trop vite|vite en masse|trop rapidement|ben trop vite)$|^ralentis(?: un peu)? (?:ta voix|quand tu parles|ton debit)$|^ta voix (?:est|va) trop vite$`).test(t)) return { quoi: 'vitesse', sens: -1 };
  if (new RegExp(`^${PARLE} (?:plus vite|plus rapidement)$|^tu parles? (?:trop lentement|trop lent|pas assez vite)$|^accelere(?: un peu)? (?:ta voix|quand tu parles|ton debit)$`).test(t)) return { quoi: 'vitesse', sens: 1 };
  if (new RegExp(`^${PARLE} (?:a (?:ta )?vitesse normale|normalement|a vitesse normale)$|^(?:remets|reprends) ta vitesse normale$`).test(t)) return { quoi: 'vitesse', sens: 0 };
  if (new RegExp(`^${PARLE} (?:plus fort|plus haut)$|^tu parles? (?:pas assez fort|trop bas|trop doucement)$|^(?:je t entends pas|je t entends mal)(?: bien| ben ben)?$|^monte ta voix$`).test(t)) return { quoi: 'volume', sens: 1 };
  if (new RegExp(`^${PARLE} (?:moins fort|plus bas|moins haut)$|^tu parles? trop fort$|^baisse ta voix$`).test(t)) return { quoi: 'volume', sens: -1 };
  const m = t.match(/^(?:change|changes|changer) (?:de|ta) voix(?: pour (?:une voix (?:de |d )|la voix (?:de |d )|celle (?:de |d ))?(\w+))?$|^(?:prends|mets|essaie|essaye|utilise|donne toi) (?:une )?(?:autre voix|voix (?:de |d )(\w+)|la voix (?:de |d )?(\w+))$|^(?:remets|reprends) (?:ta voix (normale|d avant|habituelle)|la voix (?:de |d )?(\w+))$/);
  if (m) return { quoi: 'voix', nom: m[1] || m[2] || m[3] || m[5] || '', normale: !!m[4] };
  return null;
}
async function reponseVoix(t, cfg, sansLecteur = false) {
  const c = commandeVoix(t, sansLecteur);
  if (!c) return null;
  const avant = { vitesseVoix: Number(cfg.vitesseVoix) || 1, volumeVoix: Number(cfg.volumeVoix) || 1, voixBob: cfg.voixBob };
  const apres = { ...avant };
  const borne = (v, b) => Math.round(Math.min(b.max, Math.max(b.min, v)) * 100) / 100;
  let texte;
  if (c.quoi === 'vitesse') {
    apres.vitesseVoix = c.sens ? borne(avant.vitesseVoix + c.sens * VITESSE_VOIX.pas, VITESSE_VOIX) : DEFAULT_CONFIG.vitesseVoix;
    texte = apres.vitesseVoix === avant.vitesseVoix
      ? (c.sens < 0 ? 'Je parle déjà le plus lentement possible.' : c.sens > 0 ? 'Je parle déjà le plus vite possible.' : 'Je parle déjà à ma vitesse normale.')
      : (c.sens < 0 ? 'Correct, je parle moins vite.' : c.sens > 0 ? 'Correct, je parle plus vite.' : 'Je reprends ma vitesse normale.');
  } else if (c.quoi === 'volume') {
    apres.volumeVoix = borne(avant.volumeVoix + c.sens * VOLUME_VOIX.pas, VOLUME_VOIX);
    if (apres.volumeVoix !== avant.volumeVoix) texte = c.sens > 0 ? 'Correct, je parle plus fort.' : 'Correct, je parle moins fort.';
    else if (c.sens < 0) texte = 'Je parle déjà le moins fort possible.';
    else { // déjà au plus fort : le son de l'ordi monte
      const r = await reglerSon('+10');
      texte = r.texte.startsWith('Son à') ? `Je suis déjà au plus fort, alors j'ai monté le son de l'ordi. ${r.texte}` : 'Je suis déjà au plus fort.';
    }
  } else {
    const ici = VOIX.findIndex((v) => v.id === avant.voixBob);
    const choix = c.normale ? VOIX.find((v) => v.id === DEFAULT_CONFIG.voixBob)
      : /^(femme|fille|madame)$/.test(c.nom) ? VOIX.find((v) => v.femme)
        : /^(homme|gars|monsieur)$/.test(c.nom) ? VOIX.find((v, k) => !v.femme && k !== ici)
          : c.nom ? VOIX.find((v) => simple(v.nom) === simple(c.nom))
            : VOIX[(ici + 1) % VOIX.length];
    if (!choix) return { texte: `Je connais pas la voix ${c.nom}. J'ai Antoine, Jean, Thierry et Sylvie.` };
    apres.voixBob = choix.id;
    texte = choix.id === avant.voixBob ? `C'est déjà la voix de ${choix.nom}.` : `Voici ma nouvelle voix : c'est ${choix.nom}.`;
  }
  journal('voix.reglage', { demande: c, avant, apres });
  if (!modeExamen) {
    ecrireConfig({ ...lireConfig(), ...apres });
    if (apres.voixBob !== avant.voixBob || apres.vitesseVoix !== avant.vitesseVoix) prechauffer();
  }
  return { texte, actions: [{ genre: 'reglages', reglages: apres }] };
}

// =====================================================================
// L'ordi : le son, la musique de Spotify ou d'un autre lecteur, ouvrir et fermer des sites et des programmes.
// Le travail dans Windows se fait dans outils/ordi.ps1 ; ici, on comprend la demande.
// =====================================================================
const ORDI = path.join(ROOT, 'outils', 'ordi.ps1');
function ordi(action, valeur = '') {
  if (!IS_WIN) return Promise.resolve({ ok: false, erreur: 'seulement sur Windows' });
  // L'examen (outils/examen.js) ne touche pas à l'ordi : il fait comme si tout avait marché, à partir de 50 %
  if (modeExamen && action !== 'applis') {
    // « Ferme ça » : on vient de parler à Jarvis, c'est lui qui est devant
    if (action === 'fermer' && !valeur) return Promise.resolve({ ok: false, erreur: 'jarvis' });
    const m = /^([+-]?)(\d{1,3})$/.exec(valeur);
    const volume = !m ? 50 : m[1] === '+' ? 50 + Number(m[2]) : m[1] === '-' ? 50 - Number(m[2]) : Number(m[2]);
    return Promise.resolve({ ok: true, volume, muet: action === 'muet' && valeur !== 'non', fait: true, comment: 'examen' });
  }
  return new Promise((resolve) => {
    let sortie = '';
    const p = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ORDI, action, String(valeur)], { windowsHide: true });
    const delai = setTimeout(() => tuerProc(p), 20000);
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => { sortie += d; });
    p.on('error', (e) => { clearTimeout(delai); resolve({ ok: false, erreur: e.message }); });
    p.on('close', () => {
      clearTimeout(delai);
      const ligne = sortie.trim().split(/\r?\n/).pop() || '';
      try { resolve(JSON.parse(ligne)); } catch { resolve({ ok: false, erreur: 'réponse illisible : ' + sortie.slice(0, 200) }); }
    });
  });
}
function lancerDetache(cmd, args) {
  if (modeExamen) return;
  const p = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  p.on('error', (e) => console.log(`[ordi] ${cmd} impossible :`, e.message));
  p.unref();
}
const simple = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

// Le son de l'ordi. c : « 30 », « +10 », « -10 », « coupe » ou « remets »
async function reglerSon(c) {
  const r = c === 'coupe' ? await ordi('muet', 'oui') : c === 'remets' ? await ordi('muet', 'non') : await ordi('volume', c);
  if (!r.ok) { console.log('[ordi] son :', r.erreur); return { texte: 'J\'ai pas réussi à changer le son.' }; }
  journal('ordi.son', { commande: c, volume: r.volume, muet: r.muet });
  if (r.muet) return { texte: '', affiche: '🔇 Son coupé' }; // il n'entendrait pas la réponse
  return { texte: `Son à ${r.volume} pour cent.`, affiche: `🔊 Son à ${r.volume} %` };
}
const NOMBRES_SON = { cent: 100, 'quatre vingt dix': 90, 'quatre vingt': 80, 'soixante quinze': 75, 'soixante dix': 70, soixante: 60,
  'cinquante cinq': 55, cinquante: 50, 'quarante cinq': 45, quarante: 40, 'trente cinq': 35, trente: 30, 'vingt cinq': 25,
  vingt: 20, quinze: 15, dix: 10, cinq: 5 };
// Le nombre qui suit « à », « de » ou « sur » : « mets le son à trente », « monte le son de 10 »
function nombreDit(t) {
  for (const m of t.matchAll(/\b(?:a|de|sur) (\S+(?: \S+){0,2})/g)) {
    const chiffres = m[1].match(/^\d{1,3}\b/);
    if (chiffres) return Math.min(100, Number(chiffres[0]));
    for (const [mot, n] of Object.entries(NOMBRES_SON)) if (new RegExp(`^${mot}\\b`).test(m[1])) return n;
  }
  return null;
}
// Une demande pour le son commence par ce qu'il faut faire ; « le son du moteur monte à 3000 tours » n'en est pas une
const COMMANDE_SON = /^(?:(?:peux tu|tu peux|pourrais tu)\s+)?(?:mets|met|mettre|monte|montes|monter|baisse|baisses|baisser|augmente|diminue|hausse|coupe|coupes|couper|ferme|fermes|eteins|remets|remet|rallume|reactive|ouvre|enleve|mute|unmute|parle|plus|moins|son|volume)\b/;

// Les programmes du menu Démarrer (Spotify, Calculatrice, Word…), relus au plus toutes les 10 minutes
let applis = { liste: [], quand: 0 };
async function listeApplis() {
  if (applis.liste.length && Date.now() - applis.quand < 10 * 60000) return applis.liste;
  const r = await ordi('applis');
  if (r.ok) applis = { liste: (r.applis || []).map((a) => ({ ...a, simple: simple(a.nom) })), quand: Date.now() };
  else console.log('[ordi] liste des programmes impossible :', r.erreur);
  return applis.liste;
}
// titre : un mot qu'on retrouve dans le titre de l'onglet, pour le fermer ensuite
const SITES = [
  { mots: ['facebook', 'fb'], nom: 'Facebook', url: 'https://www.facebook.com/' },
  { mots: ['marketplace'], nom: 'Marketplace', url: 'https://www.facebook.com/marketplace/' },
  { mots: ['messenger'], nom: 'Messenger', url: 'https://www.messenger.com/' },
  { mots: ['youtube'], nom: 'YouTube', url: 'https://www.youtube.com/' },
  { mots: ['gmail'], nom: 'Gmail', url: 'https://mail.google.com/' },
  { mots: ['hotmail', 'outlook'], nom: 'Outlook', url: 'https://outlook.live.com/mail/' },
  { mots: ['google maps', 'maps', 'google map'], nom: 'Google Maps', url: 'https://www.google.com/maps' },
  { mots: ['google'], nom: 'Google', url: 'https://www.google.com/' },
  { mots: ['kijiji'], nom: 'Kijiji', url: 'https://www.kijiji.ca/' },
  { mots: ['amazon'], nom: 'Amazon', url: 'https://www.amazon.ca/' },
  { mots: ['netflix'], nom: 'Netflix', url: 'https://www.netflix.com/' },
  { mots: ['spotify'], nom: 'Spotify', url: 'https://open.spotify.com/' },
  { mots: ['instagram'], nom: 'Instagram', url: 'https://www.instagram.com/' },
  { mots: ['radio canada'], nom: 'Radio-Canada', url: 'https://ici.radio-canada.ca/' },
  { mots: ['la presse'], nom: 'La Presse', url: 'https://www.lapresse.ca/' },
  { mots: ['tva nouvelles', 'tva'], nom: 'TVA Nouvelles', url: 'https://www.tvanouvelles.ca/', titre: 'TVA' },
  { mots: ['meteomedia', 'meteo media'], nom: 'MétéoMédia', url: 'https://www.meteomedia.com/ca/', titre: 'MétéoMédia' },
  { mots: ['canadian tire'], nom: 'Canadian Tire', url: 'https://www.canadiantire.ca/fr.html' },
  { mots: ['home depot'], nom: 'Home Depot', url: 'https://www.homedepot.ca/fr/accueil.html' },
  { mots: ['rona'], nom: 'RONA', url: 'https://www.rona.ca/fr' },
  { mots: ['princess auto'], nom: 'Princess Auto', url: 'https://www.princessauto.com/fr/' },
].map((s) => ({ ...s, simples: s.mots.map(simple) }));

// Un programme installé au nom exact passe avant un site (« Spotify » ouvre l'appli s'il l'a), puis un site connu,
// puis un programme au nom proche (« explorateur » → « Explorateur de fichiers »)
async function trouverCible(cible) {
  const s = simple(cible);
  if (s.length < 2) return null;
  const liste = await listeApplis();
  const appli = (a) => ({ genre: 'appli', nom: a.nom, id: a.id, cherche: a.nom });
  const exact = liste.find((a) => a.simple === s);
  if (exact) return appli(exact);
  const site = SITES.find((x) => x.simples.includes(s));
  if (site) return { genre: 'site', nom: site.nom, url: site.url, cherche: site.titre || site.nom };
  if (s.length < 4) return null;
  const proches = liste.filter((a) => a.simple.includes(s))
    .sort((a, b) => (b.simple.startsWith(s) - a.simple.startsWith(s)) || a.simple.length - b.simple.length);
  return proches.length ? appli(proches[0]) : null;
}
// Une adresse donnée par Claude (« canac.ca ») : seulement une page web
function adresseWeb(t) {
  if (/\s/.test(t) || !/\./.test(t)) return null;
  let u;
  try { u = new URL(/^https?:\/\//i.test(t) ? t : 'https://' + t); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || !/\.[a-z]{2,}$/i.test(u.hostname)) return null;
  return u;
}

let dernierOuvert = null; // pour « ferme ça » quand Jarvis est au premier plan
async function ouvrirSurOrdi(demande) {
  const u = adresseWeb(demande.trim());
  const nomSite = u && u.hostname.replace(/^www\./, '').split('.')[0];
  const c = u ? { genre: 'site', nom: nomSite, url: u.href, cherche: nomSite } : await trouverCible(demande);
  if (!c) return null;
  if (c.genre === 'site') lancerDetache('rundll32.exe', ['url.dll,FileProtocolHandler', c.url]);
  else lancerDetache('explorer.exe', ['shell:AppsFolder\\' + c.id]);
  dernierOuvert = c;
  journal('ordi.ouvrir', { nom: c.nom, genre: c.genre });
  return c;
}

const FENETRE_DEVANT = /^(ca|cela|ceci|la|le|tout ca|cette fenetre|la fenetre|cette page|la page|l onglet|cet onglet|ce site|ce programme|cette application|cette appli)?$/;
// etatApp : ce qui est ouvert dans Jarvis (donné par la page), pour « ferme ça » quand Jarvis est devant
async function fermerSurOrdi(cible, etatApp = {}) {
  let r, nom = '';
  if (FENETRE_DEVANT.test(cible)) {
    r = await ordi('fermer', '');
    const partie = !r.ok && r.erreur === 'jarvis' && partieEnAvant(etatApp);
    if (partie) return { texte: '', actions: [{ genre: 'app', partie, action: 'fermer' }] };
    // Jarvis est devant (on vient de lui parler) : « ça », c'est ce qu'il vient d'ouvrir
    if (!r.ok && (r.erreur === 'jarvis' || r.erreur === 'introuvable') && dernierOuvert) {
      nom = dernierOuvert.nom;
      r = await ordi('fermer', dernierOuvert.cherche);
    }
  } else {
    const c = await trouverCible(cible);
    nom = c ? c.nom : cible;
    // Un mot trop court se trouve dans le titre de n'importe quelle fenêtre
    r = c || simple(cible).length >= 4 ? await ordi('fermer', c ? c.cherche : cible) : { ok: false, erreur: 'introuvable' };
  }
  if (r.ok && dernierOuvert && nom === dernierOuvert.nom) dernierOuvert = null;
  journal('ordi.fermer', { cible, ok: r.ok, comment: r.comment || r.erreur });
  if (r.ok) return { texte: 'C\'est fermé.' };
  if (r.erreur === 'introuvable' || r.erreur === 'jarvis') return { texte: nom ? `Je vois pas ${nom} d'ouvert.` : 'Je vois rien à fermer.' };
  console.log('[ordi] fermer :', r.erreur || r.comment);
  return { texte: 'J\'ai pas réussi à le fermer.' };
}

// « l'application Spotify », « le site de Radio-Canada », « moi Facebook s'il te plaît » → ce qu'il faut ouvrir ou fermer
function cibleDe(reste) {
  return reste
    .replace(/\b(s il te plait|s il vous plait|stp|svp|jarvis|pour moi|sur l ordi|sur l ordinateur|dans le navigateur|sur internet)\b/g, ' ')
    .replace(/^\s*(moi|nous)\s+/, ' ')
    .replace(/^\s*((le|la|les|l|mon|ma|mes|un|une)\s+)?((site|page|application|appli|app|programme|logiciel)\s+((de|du|des|d)\s+)?)?((le|la|les|l)\s+)?/, '')
    .replace(/\s+/g, ' ').trim();
}
// Ce qui appartient à Jarvis lui-même (son canvas, son calendrier, sa musique) : pas des programmes de l'ordi
const A_JARVIS = /^(calendrier|agenda|canvas|ecran|plans?|documents?|fichiers?|notes?|dossiers?|musique|videos?|lecteur|minuteurs?|rappels?|reglages|historique|conversation|memoire|porte|portes|lumieres?)\b/;

// Le son, ouvrir et fermer : tout de suite, sans modèle. null = Claude s'en occupe.
async function reponseOrdi(t, etatApp) {
  if (!IS_WIN) return null;
  t = t.replace(/\b(hey|ok|jarvis|s il te plait|s il vous plait|stp|svp)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.split(' ').length > 12 || /\b(et|pis|puis|apres|ensuite)\b/.test(t)) return null; // deux demandes : Claude fait les deux

  if (/\b(le son|du son|au son|volume|sourdine|mute|unmute)\b/.test(t) || /^(parle )?(plus|moins) fort$/.test(t)) {
    if (t.split(' ').length <= 7 && /\b(combien|quel volume|niveau)\b/.test(t)) {
      const r = await ordi('volume');
      if (r.ok) return { texte: r.muet ? 'Le son est coupé.' : `Le son est à ${r.volume} pour cent.` };
      return null;
    }
    if (t.split(' ').length > 8 || !COMMANDE_SON.test(t)) return null;
    const n = nombreDit(t);
    const monte = /\b(monte|montes|augmente|hausse|plus fort|plus haut)\b/.test(t);
    const baisse = /\b(baisse|baisses|diminue|moins fort|plus bas)\b/.test(t);
    let c = null;
    if (/\b(au max|au maximum|a fond|au boutte)\b/.test(t)) c = '100';
    else if (n !== null && (monte || baisse) && /\bde \S+/.test(t)) c = (baisse ? '-' : '+') + n; // « monte le son de 10 »
    else if (n !== null) c = String(n);
    else if (/\b(remets|remet|rallume|reactive|ouvre|enleve la sourdine|unmute)\b/.test(t)) c = 'remets';
    else if (/\b(coupe|coupes|ferme|eteins|mute|sourdine)\b/.test(t)) c = 'coupe';
    else if (monte || baisse) c = (baisse ? '-' : '+') + (/\bun peu\b/.test(t) ? 5 : /\b(beaucoup|encore plus|ben plus)\b/.test(t) ? 20 : 10);
    if (c) {
      const r = await reglerSon(c);
      return { texte: r.texte, actions: r.affiche ? [{ genre: 'ordi', texte: r.affiche }] : [] };
    }
    return null;
  }

  const ouvre = t.match(/^(?:(?:peux tu|tu peux|veux tu|pourrais tu)\s+)?(?:m\s+|me\s+)?(?:ouvre|ouvres|ouvrir|ouvrez|lance|lances|lancer|demarre|demarrer)\s+(.+)$/);
  if (ouvre) {
    const cible = cibleDe(ouvre[1]);
    if (!cible || A_JARVIS.test(cible)) return null;
    const c = await ouvrirSurOrdi(cible);
    return c ? { texte: `J'ouvre ${c.nom}.` } : null; // pas trouvé : Claude essaie (un site qu'il connaît)
  }
  const ferme = t.match(/^(?:(?:peux tu|tu peux)\s+)?(?:me\s+)?(?:ferme|fermes|fermer|fermez|quitte|quitter)\b\s*(.*)$/);
  if (ferme) {
    const cible = cibleDe(ferme[1]);
    if (A_JARVIS.test(cible)) return null;
    return fermerSurOrdi(cible, etatApp);
  }
  return null;
}

// =====================================================================
// Météo et nouvelles : gardées prêtes, pour répondre en 2 secondes au lieu de chercher sur Internet.
// Météo : Open-Meteo (gratuit, sans clé). Alertes : Environnement Canada. Nouvelles : Radio-Canada.
// =====================================================================
const MOTS_METEO = /\b(meteo|temperature|degres|quel temps|le temps qu il|temps dehors|il fait (froid|chaud|beau|frette|doux)|il va faire|pleuvoir|pleut|pluie|neige|neiger|tempete|verglas|vent|venteux|parapluie|froid|chaud|frette|avertissement|previsions?)\b/;
const MOTS_NOUVELLES = /\b(nouvelles|actualites?|manchettes?|news|quoi de neuf|les infos)\b/;
const FRAICHEUR_INFOS = 15 * 60000;
const POUR_LES_SITES = { 'User-Agent': 'Jarvis (assistant vocal)' };
const infos = { lieu: null, meteo: null, nouvelles: null, enCours: {} };

const CIEL = { 0: 'ciel dégagé', 1: 'plutôt dégagé', 2: 'partiellement nuageux', 3: 'nuageux', 45: 'brouillard', 48: 'brouillard givrant',
  51: 'bruine faible', 53: 'bruine', 55: 'forte bruine', 56: 'bruine verglaçante', 57: 'bruine verglaçante', 61: 'pluie faible', 63: 'pluie',
  65: 'forte pluie', 66: 'pluie verglaçante', 67: 'forte pluie verglaçante', 71: 'neige faible', 73: 'neige', 75: 'forte neige', 77: 'grésil',
  80: 'averses', 81: 'averses', 82: 'fortes averses', 85: 'averses de neige', 86: 'fortes averses de neige', 95: 'orages',
  96: 'orages avec grêle', 99: 'orages avec grêle' };
const heureCourte = (d = new Date()) => d.toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' });
const villeMeteo = (cfg) => (cfg.ville || 'Québec').trim();

async function lireJSON(url) {
  const r = await fetch(url, { headers: POUR_LES_SITES, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${r.status} sur ${new URL(url).hostname}`);
  return r.json();
}
async function lieuMeteo(cfg) {
  const ville = villeMeteo(cfg);
  if (infos.lieu && infos.lieu.ville === ville) return infos.lieu;
  const d = await lireJSON(`https://geocoding-api.open-meteo.com/v1/search?count=5&language=fr&countryCode=CA&name=${encodeURIComponent(ville)}`);
  const l = d.results || [];
  const r = l.find((x) => x.admin1 === 'Québec') || l[0];
  if (!r) throw new Error('ville introuvable : ' + ville);
  return (infos.lieu = { ville, nom: r.name, lat: r.latitude, lon: r.longitude });
}

async function chargerMeteo(cfg) {
  const l = await lieuMeteo(cfg);
  const b = 0.01; // les alertes qui touchent sa ville
  const [m, alertes] = await Promise.all([
    lireJSON(`https://api.open-meteo.com/v1/forecast?latitude=${l.lat}&longitude=${l.lon}&timezone=auto&forecast_days=7&forecast_hours=24` +
      '&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_gusts_10m' +
      '&hourly=temperature_2m,precipitation_probability,weather_code' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,rain_sum,snowfall_sum,wind_gusts_10m_max'),
    lireJSON(`https://api.weather.gc.ca/collections/weather-alerts/items?f=json&lang=fr&bbox=${l.lon - b},${l.lat - b},${l.lon + b},${l.lat + b}`)
      .catch((e) => { console.log('[météo] alertes pas disponibles :', e.message); return null; }),
  ]);
  const deg = (x) => `${Math.round(x)} °C`;
  const c = m.current;
  const lignes = [`Météo à ${l.nom} (données de ${heureCourte()}) :`,
    `Maintenant : ${deg(c.temperature_2m)} (ressenti ${deg(c.apparent_temperature)}), ${CIEL[c.weather_code] || 'ciel inconnu'}, ` +
    `vent ${Math.round(c.wind_speed_10m)} km/h, rafales ${Math.round(c.wind_gusts_10m)} km/h.`];
  const h = m.hourly, heures = [];
  for (let i = 1; i < h.time.length; i += 3) {
    const p = h.precipitation_probability[i];
    heures.push(`${Number(h.time[i].slice(11, 13))} h : ${deg(h.temperature_2m[i])}, ${CIEL[h.weather_code[i]] || '?'}${p >= 20 ? `, ${p} % de chances de précipitations` : ''}`);
  }
  lignes.push(`Prochaines heures : ${heures.join(' ; ')}.`);
  const d = m.daily;
  d.time.forEach((t, i) => {
    const date = new Date(t + 'T12:00:00');
    const jour = i === 0 ? 'Aujourd\'hui' : i === 1 ? 'Demain' : date.toLocaleDateString('fr-CA', { weekday: 'long' });
    const precip = [];
    if (d.snowfall_sum[i] >= 0.5) precip.push(`neige ${Math.round(d.snowfall_sum[i])} cm`);
    if (d.rain_sum[i] >= 0.5) precip.push(`pluie ${Math.round(d.rain_sum[i])} mm`);
    const p = d.precipitation_probability_max[i];
    lignes.push(`${jour} ${date.toLocaleDateString('fr-CA', { day: 'numeric', month: 'long' })} : ${CIEL[d.weather_code[i]] || '?'}, ` +
      `minimum ${deg(d.temperature_2m_min[i])}, maximum ${deg(d.temperature_2m_max[i])}` +
      `${precip.length ? ', ' + precip.join(' et ') : ''}${typeof p === 'number' ? `, ${p} % de chances de précipitations` : ''}, ` +
      `rafales jusqu'à ${Math.round(d.wind_gusts_10m_max[i])} km/h.`);
  });
  if (!alertes) lignes.push('Alertes d\'Environnement Canada : pas disponibles en ce moment.');
  else {
    const vues = new Set();
    const actives = (alertes.features || []).map((f) => f.properties)
      .filter((p) => p.status_en !== 'ended' && new Date(p.expiration_datetime) > Date.now())
      .filter((p) => !vues.has(p.alert_name_fr) && vues.add(p.alert_name_fr));
    lignes.push(actives.length
      ? 'Alertes d\'Environnement Canada en vigueur :\n' + actives.map((p) => `- ${p.alert_name_fr} : ${String(p.alert_text_fr || '').replace(/\s+/g, ' ').slice(0, 400)}`).join('\n')
      : 'Alertes d\'Environnement Canada : aucune.');
  }
  return lignes.join('\n');
}

const FLUX_NOUVELLES = [['Canada et Québec', 'https://ici.radio-canada.ca/rss/4159', 6], ['Monde', 'https://ici.radio-canada.ca/rss/96', 5]];
function texteXml(t) {
  return t.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, '\'')
    .replace(/&#(\d+);/g, (x, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}
async function chargerNouvelles() {
  const sections = await Promise.all(FLUX_NOUVELLES.map(async ([titre, url, n]) => {
    const r = await fetch(url, { headers: POUR_LES_SITES, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`${r.status} sur ${url}`);
    const items = [...(await r.text()).matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, n).map((m) => {
      const champ = (nom) => texteXml((m[1].match(new RegExp(`<${nom}>([\\s\\S]*?)</${nom}>`)) || [])[1] || '');
      const resume = champ('description').slice(0, 220);
      return `- ${champ('title')}${resume ? ' : ' + resume : ''}`;
    });
    if (!items.length) throw new Error('aucune nouvelle dans ' + url);
    return `${titre} :\n${items.join('\n')}`;
  }));
  return `Nouvelles de Radio-Canada (mises à jour à ${heureCourte()}) :\n${sections.join('\n')}`;
}

const CHARGEURS_INFOS = { meteo: chargerMeteo, nouvelles: chargerNouvelles };
const infoAJour = (quoi, cfg) => infos[quoi] && Date.now() - infos[quoi].quand < FRAICHEUR_INFOS && (quoi !== 'meteo' || infos.meteo.ville === villeMeteo(cfg));
function rafraichirInfo(quoi, cfg) {
  if (!infos.enCours[quoi]) {
    infos.enCours[quoi] = CHARGEURS_INFOS[quoi](cfg)
      .then((texte) => { infos[quoi] = { texte, quand: Date.now(), ville: villeMeteo(cfg) }; })
      .catch((e) => console.log(`[${quoi}] pas mise à jour :`, e.message))
      .finally(() => { infos.enCours[quoi] = null; });
  }
  return infos.enCours[quoi];
}
// Pendant qu'il parle, on met la météo et les nouvelles à jour : elles sont prêtes quand sa question arrive
function prechargerInfos(cfg) {
  for (const quoi of Object.keys(CHARGEURS_INFOS)) if (!infoAJour(quoi, cfg)) rafraichirInfo(quoi, cfg);
}
// Ce qu'on donne aux cerveaux quand il parle de météo ou de nouvelles ('' sinon, ou si on n'a rien)
async function infosPour(t, cfg) {
  const voulues = [MOTS_METEO.test(t) && 'meteo', MOTS_NOUVELLES.test(t) && 'nouvelles'].filter(Boolean);
  // Pas à jour : on attend la mise à jour, mais jamais plus de 3 secondes (sinon on prend ce qu'on a)
  await Promise.all(voulues.filter((q) => !infoAJour(q, cfg))
    .map((q) => Promise.race([rafraichirInfo(q, cfg), new Promise((r) => setTimeout(r, 3000))])));
  return voulues.map((q) => infos[q] && infos[q].texte).filter(Boolean).join('\n');
}

// Recherche YouTube directe (sans clé ni modèle) : les premières vidéos trouvées
// Les vidéos d'une page de résultats : identifiant, titre et durée en secondes (null pour un direct).
// seulementVideos : le filtre « Vidéos » de YouTube, sans les listes de lecture ni les Shorts (20 vidéos au lieu d'une quinzaine)
async function videosYoutube(q, { seulementVideos = false } = {}) {
  const url = 'https://www.youtube.com/results?hl=fr&gl=CA&search_query=' + encodeURIComponent(q) + (seulementVideos ? '&sp=EgIQAQ%253D%253D' : '');
  const r = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      'Accept-Language': 'fr-CA,fr;q=0.9,en;q=0.8' },
    signal: AbortSignal.timeout(8000),
  });
  const html = await r.text();
  const debuts = [...html.matchAll(/"videoRenderer":\{"videoId":"([\w-]{11})"/g)];
  const videos = debuts.map((m, k) => {
    const bout = html.slice(m.index, k + 1 < debuts.length ? debuts[k + 1].index : html.length);
    const t = bout.match(/"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/);
    const d = bout.match(/"lengthText":\{.{0,200}?"simpleText":"([\d:]+)"/);
    let titre = '';
    try { titre = t ? JSON.parse('"' + t[1] + '"') : ''; } catch {}
    return { id: m[1], titre, duree: d ? d[1].split(':').reduce((s, x) => s * 60 + Number(x), 0) : null };
  });
  // Format de page différent : n'importe quel identifiant de vidéo
  if (!videos.length) for (const x of html.matchAll(/"videoId":"([\w-]{11})"/g)) videos.push({ id: x[1], titre: '', duree: null });
  const vus = new Set();
  return videos.filter((v) => !vus.has(v.id) && vus.add(v.id));
}
// Une même toune en clip, en paroles ou en spectacle : on la garde une fois
const pareille = (titre) => titre.toLowerCase().replace(/[([][^)\]]*[)\]]/g, '').replace(/[^a-z0-9]+/g, '');

// La musique enchaîne les tounes : on garde de vraies tounes (1 min 30 à 10 min), pas des compilations d'une heure.
// Pour un genre (« rock »), la recherche donne surtout des compilations : une 2e recherche de clips officiels complète.
async function chercherYoutube(q, { musique = false } = {}) {
  if (!musique) return (await videosYoutube(q)).slice(0, 6);
  const estToune = (v) => v.duree >= 90 && v.duree <= 600;
  let videos = await videosYoutube(q, { seulementVideos: true });
  if (videos.filter(estToune).length < 12) {
    const encore = await videosYoutube(q + ' official music video', { seulementVideos: true }).catch(() => []);
    const ids = new Set(videos.map((v) => v.id));
    videos = videos.concat(encore.filter((v) => !ids.has(v.id)));
  }
  const vues = new Set();
  const tounes = videos.filter(estToune).filter((v) => !vues.has(pareille(v.titre)) && vues.add(pareille(v.titre)));
  return tounes.length >= 3 ? tounes.slice(0, 30) : videos.slice(0, 10); // musique d'ambiance : les longues vidéos sont correctes
}

// Le titre d'une toune, dit à voix haute : « AC/DC - Thunderstruck (Official Video) » → « Thunderstruck, d'AC/DC »
function titreParle(titre, artiste = '') {
  const morceaux = String(titre || '').replace(/[([【][^)\]】]*[)\]】]/g, ' ').replace(/\s*[|•].*$/, '')
    .split(/\s+[-–—:]\s+|:\s+/).map((x) => x.replace(/["“”«»]/g, '').replace(/\s+/g, ' ').trim())
    .filter((x) => x && !/^(official|officiel|clip|video|vidéo|lyrics?|paroles|audio|live|remaster)/i.test(x));
  // TITRE EN MAJUSCULES → Titre En Majuscules (sinon la voix l'épelle parfois)
  const casse = (s) => (s === s.toUpperCase() && /\p{Lu}{4}/u.test(s) ? s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (x, a, b) => a + b.toUpperCase()) : s);
  const chanson = casse(morceaux.length > 1 ? morceaux.slice(1).join(', ') : morceaux[0] || '');
  const qui = casse(morceaux.length > 1 ? morceaux[0] : String(artiste || '').trim());
  if (!chanson) return '';
  if (!qui) return chanson;
  const de = /^les\s/i.test(qui) ? 'des ' + qui.slice(4) : /^le\s/i.test(qui) ? 'du ' + qui.slice(3)
    : /^[aeiouyéèêàâîô]/i.test(qui) ? 'd\'' + qui : 'de ' + qui;
  return `${chanson}, ${de}`;
}

// « C'est quoi qui joue ? », « c'est qui qui chante ? », « c'est quoi le nom de la toune ? »
function demandeCeQuiJoue(t) {
  t = t.trim();
  return t.split(' ').length <= 9 && /\b(quoi|quel|quelle|qui|nom|titre)\b/.test(t) &&
    /\b(joue|jouait|toune|chanson|chante|chantait|chanteur|chanteuse|groupe|band|artiste|musique|titre)\b/.test(t) &&
    /\b(joue|jouait|ca|toune|chanson|chante|chantait|chanteur|chanteuse|groupe|band|artiste|musique|titre|presentement|en ce moment|la)$/.test(t) &&
    !/\b(mets|met|mettre|fais jouer|joue moi|peux tu jouer)\b/.test(t);
}
// Ce que la page dit être ouvert à l'écran : seulement des parties connues et des titres d'onglets courts
function etatAppValide(app) {
  if (!app || typeof app !== 'object') return {};
  const ids = (l) => (Array.isArray(l) ? l.filter((x) => PARTIES_IDS.includes(x)) : []);
  const textes = (l) => (Array.isArray(l) ? l.filter((x) => typeof x === 'string').slice(0, 30).map((x) => x.replace(/\s+/g, ' ').trim().slice(0, 80)) : []);
  return { ouvert: ids(app.ouvert), grand: ids(app.grand), affiche: textes([app.affiche])[0] || '', onglets: textes(app.onglets) };
}
// Pour les cerveaux : « À l'écran de Jarvis : le canvas (onglet « plan cabanon »), en grand »
function ecranDeJarvis(app) {
  if (!app || !app.ouvert || !app.ouvert.length) return '';
  // Le calendrier et la mémoire s'ouvrent dans le canvas : on nomme ce qui s'y trouve
  const parties = app.ouvert.filter((id) => id !== 'canvas' || !app.ouvert.some((x) => x === 'calendrier' || x === 'memoire'));
  const dansLeCanvas = (id) => ['canvas', 'calendrier', 'memoire'].includes(id);
  const quoi = parties.map((id) => (id === 'canvas' && app.affiche ? `canvas (onglet « ${app.affiche} »)` : id)
    + (app.grand.includes(dansLeCanvas(id) ? 'canvas' : id) ? ' en grand' : ''));
  const onglets = app.onglets.length > 1 ? ` Onglets du canvas : ${app.onglets.map((o) => `« ${o} »`).join(', ')}.` : '';
  return `À l'écran de Jarvis, ouvert en ce moment : ${quoi.join(', ')}.${onglets}`;
}

// enCours : le titre de ce qui joue dans le lecteur de Jarvis (donné par la page) ; sinon, on demande à Windows
async function reponseCeQuiJoue(t, enCours) {
  if (!demandeCeQuiJoue(t)) return null;
  if (enCours) return { texte: `C'est ${titreParle(enCours) || enCours}.` };
  const r = await ordi('musique', 'quoi');
  if (r.ok && r.titre) return { texte: `C'est ${titreParle(r.titre, r.artiste) || r.titre}${r.joue ? '' : ', en pause'}.` };
  return { texte: 'Rien ne joue en ce moment.' };
}

// Ouvre une page dans le navigateur de l'ordinateur (secours quand YouTube refuse le lecteur intégré)
function ouvrirNavigateur(url) {
  if (!/^https:\/\/(www\.)?youtube\.com\//.test(url)) return;
  try {
    if (IS_WIN) spawn('cmd', ['/c', `start "" "${url}"`], { windowsVerbatimArguments: true, windowsHide: true, detached: true, stdio: 'ignore' }).unref();
    else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch {}
}

// Les modèles demandent des actions avec des marques : [MUSIQUE: ...] [VIDEO: ...] [LECTEUR: ...]
// [MINUTEUR: ...] [RAPPEL: ...] [RETENIR: ...] [OUBLIER: ...] [CALENDRIER: ...] [SON: ...] [OUVRIR: ...] [FERMER: ...] [APP: ...]
// [LISTE: ...] [VOIX: ...] [ECOLE: ...].
// Elles sont retirées de ce qui est dit, puis faites ici ou envoyées à la page.
class FiltreActions {
  constructor(sortie, finSortie, surAction) {
    this.sortie = sortie; this.finSortie = finSortie; this.surAction = surAction;
    this.tampon = ''; this.promesses = [];
  }
  ajouter(t) {
    this.tampon += t;
    for (;;) {
      const i = this.tampon.indexOf('[');
      if (i < 0) { if (this.tampon) this.sortie(this.tampon); this.tampon = ''; return; }
      if (i > 0) { this.sortie(this.tampon.slice(0, i)); this.tampon = this.tampon.slice(i); }
      const j = this.tampon.indexOf(']');
      if (j < 0) {
        if (this.tampon.length > 300) { this.sortie(this.tampon); this.tampon = ''; }
        return;
      }
      const marque = this.tampon.slice(0, j + 1);
      this.tampon = this.tampon.slice(j + 1);
      if (/^\[\s*GROS\s*\]$/i.test(marque)) continue; // passage au gros cerveau : jamais lu à voix haute
      if (/^\[\s*RIEN\s*\]$/i.test(marque)) { this.surAction('RIEN', ''); continue; } // pas pour lui : il ne dit rien
      const m = marque.match(/^\[\s*(MUSIQUE|VID[EÉ]O|LECTEUR|MINUTEUR|RAPPEL|ANNULER|RETENIR|OUBLIER|CALENDRIER|SON|OUVRIR|FERMER|APP|LISTE|VOIX|[EÉ]COLE)\s*:\s*([^\]]*)\]$/i);
      if (m) {
        const p = this.surAction(m[1].toUpperCase().replace('É', 'E'), m[2].trim());
        if (p) this.promesses.push(p);
      } else this.sortie(marque);
    }
  }
  finir() { if (this.tampon) this.sortie(this.tampon); this.tampon = ''; this.finSortie(); }
  vider() { this.tampon = ''; }
  attendre() { return Promise.all(this.promesses); }
}

// « 3 h 30 » dans un garage, c'est l'après-midi (sauf s'il dit « du matin » ou « la nuit »)
function heureDuJour(heures, minutes, texteLui) {
  let h = parseInt(heures, 10);
  const lui = texteLui.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (h >= 1 && h <= 6 && !/\b(matin|nuit|am)\b/.test(lui)) h += 12;
  return `${deuxChiffres(h)}:${minutes || '00'}`;
}

// [CALENDRIER: ajouter | 2026-12-10 14:00-15:00 | Dentiste | chaque semaine]
// [CALENDRIER: changer | id | 2026-12-11 10:00 | Dentiste]   [CALENDRIER: enlever | id]   [CALENDRIER: montrer | mois]
function actionCalendrier(contenu, emettre, texteLui) {
  const parties = contenu.split('|').map((x) => x.trim());
  const verbe = parties[0].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const montrer = (date = '', id = '', vue = '') => emettre({ type: 'action', genre: 'calendrier', vue, date, id });

  if (/^(montre|affiche|ouvre|voir)/.test(verbe)) {
    const cible = parties[1] || '';
    montrer(dateValide(cible) ? cible : '', '', /mois/i.test(cible) ? 'mois' : dateValide(cible) || /semaine|venir/i.test(cible) ? 'liste' : '');
    return null;
  }
  if (/^(enleve|efface|supprime|annule|retire)/.test(verbe)) {
    if (!modeExamen && !enleverEvenement(parties[1])) console.log('[calendrier] rien à enlever :', parties[1]);
    montrer();
    return null;
  }
  // « 2026-12-10 », « 2026-12-10 14:00 », « 2026-12-10 2h-3h30 »
  const lireQuand = (q) => {
    const m = /^(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2})\s*[:h]\s*(\d{2})?(?:\s*(?:-|à|a)\s*(\d{1,2})\s*[:h]\s*(\d{2})?)?)?$/.exec(q || '');
    if (!m) return null;
    return { date: m[1], heure: m[2] ? heureDuJour(m[2], m[3], texteLui) : '', fin: m[4] ? heureDuJour(m[4], m[5], texteLui) : '' };
  };
  const lireRepete = (t) => {
    const n = String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    return /semaine|hebdo/.test(n) ? 'semaine' : /mois|mensuel/.test(n) ? 'mois' : /an\b|annee|anniversaire|fete/.test(n) ? 'annee' : '';
  };

  const changer = /^(change|modifie|deplace|corrige|bouge)/.test(verbe);
  const debut = changer ? 2 : /^\d{4}-/.test(verbe) ? 0 : 1; // sans verbe, une date au début veut dire « ajouter »
  const quand = lireQuand(parties[debut]);
  const titre = parties[debut + 1] || '';
  if (!quand || !titre) { console.log('[calendrier] marque incomprise :', contenu.slice(0, 120)); return null; }
  const donnees = { ...quand, titre };
  // En corrigeant sans redire « chaque année », une fête reste une fête
  if (parties.length > debut + 2 || !changer) donnees.repete = lireRepete(parties[debut + 2]);
  let ev = null;
  if (modeExamen) ev = { id: 'examen', ...donnees };
  else ev = changer ? changerEvenement(parties[1], donnees) : ajouterEvenement(donnees);
  if (!ev) { console.log('[calendrier] pas enregistré :', contenu.slice(0, 120)); return null; }
  emettre({ type: 'action', genre: 'calendrier', vue: 'liste', date: ev.date, id: ev.id, titre: ev.titre, heure: ev.heure });
  return null;
}

// Une recherche qui parle de la vidéo qui joue déjà : la plupart de ses mots sont dans le titre
function memeVideo(requete, titre) {
  const mots = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter((m) => m.length >= 4);
  const cherches = mots(requete);
  const dansTitre = new Set(mots(titre || ''));
  return cherches.length >= 2 && cherches.filter((m) => dansTitre.has(m)).length >= cherches.length * 0.6;
}

// reponse : ce que les marques d'une même réponse partagent (la vidéo qu'elle ouvre, ce qui joue déjà)
function actionDepuisMarque(genre, contenu, emettre, texteLui = '', reponse = {}) {
  const normal = contenu.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (genre === 'MUSIQUE' || genre === 'VIDEO') {
    // [MUSIQUE: rock | aléatoire] ; l'aléatoire compte aussi s'il l'a dit et que Claude l'a oublié
    const requete = contenu.split('|')[0].trim();
    if (!requete) return null;
    const musique = genre === 'MUSIQUE';
    const options = normal.split('|').slice(1).join(' ');
    const lui = texteLui.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const aleatoire = musique && /aleatoire|hasard|shuffle|melang/.test(options + ' ' + lui);
    // [VIDEO: changer ses pneus | à 5:00] ; ou il l'a dit (« pis avance-la à la cinquième minute ») et Claude l'a oublié
    const sansPonctuation = (t) => t.replace(/[^a-z0-9]+/g, ' ').trim();
    const video = { debut: musique ? null : debutDemande(sansPonctuation(options)) || momentDit(sansPonctuation(options)) || debutDemande(sansPonctuation(lui)) };
    // « Ramène-la à 2 minutes » : Claude rouvre parfois la vidéo qui joue déjà ; c'est un saut dans celle-là
    if (!musique && video.debut && !/\b(autre|nouvelle|different)/.test(lui) && memeVideo(requete, reponse.joue)) {
      emettre({ type: 'action', genre: 'lecteur', commande: `aller ${video.debut}` });
      return null;
    }
    reponse.video = video;
    const envoyer = (liste) => {
      video.partie = true;
      emettre({ type: 'action', genre: 'youtube', mode: musique ? 'mini' : 'grand', requete, liste, aleatoire, debut: video.debut || 0 });
    };
    return chercherYoutube(requete, { musique })
      .then(envoyer)
      .catch((e) => { console.log('[youtube] recherche impossible :', e.message); envoyer([]); });
  }
  if (genre === 'LECTEUR') {
    const c = commandeDeLecteur(normal.replace(/[^a-z0-9]+/g, ' ')) // « recule 10 secondes », « plein écran »…
      || (/aleatoire|hasard|shuffle|melang/.test(normal) ? (/arret|enleve|pas|plus|desactiv|ordre/.test(normal) ? 'ordre' : 'aleatoire')
      : /ordre/.test(normal) ? 'ordre'
      : /stop|arret|ferme|coupe/.test(normal) ? 'stop' : /pause/.test(normal) ? 'pause'
      : /repr|repar|play|continu/.test(normal) ? 'reprendre' : /suiv|prochain|next/.test(normal) ? 'suivante'
      : /preced|avant/.test(normal) ? 'precedente' : /plus fort|monte/.test(normal) ? 'plus fort'
      : /moins fort|baisse/.test(normal) ? 'moins fort' : null);
    // « Ouvre un tutoriel pis avance-le à 5 minutes » : la vidéo de cette réponse-là n'est pas encore partie, elle commencera là
    const saut = c && c.match(/^(?:aller|avancer) (\d+)$/);
    if (saut && reponse.video && !reponse.video.partie) { reponse.video.debut = Number(saut[1]); return null; }
    if (c) emettre({ type: 'action', genre: 'lecteur', commande: c });
    return null;
  }
  if (genre === 'MINUTEUR') {
    if (/stop|annul|arret|enleve/.test(normal)) { emettre({ type: 'action', genre: 'minuteur', stop: true }); return null; }
    const [duree, ...reste] = contenu.split('|');
    const brut = duree.trim();
    const sec = /^\d+$/.test(brut) ? parseInt(brut, 10) : dureeEnSecondes(brut.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''));
    if (sec > 0) emettre({ type: 'action', genre: 'minuteur', secondes: sec, libelle: reste.join('|').trim() });
    return null;
  }
  if (genre === 'ANNULER') {
    for (const id of contenu.split(/[,\s]+/).filter(Boolean)) emettre({ type: 'action', genre: 'annuler', id });
    return null;
  }
  if (genre === 'RAPPEL') {
    const [quand, ...reste] = contenu.split('|');
    const q = quand.trim().match(/^(?:(\d{4}-\d{2}-\d{2})\s+)?(\d{1,2})\s*[:h]\s*(\d{2})?$/);
    if (!q) return null;
    emettre({ type: 'action', genre: 'rappel', date: q[1] || '', heure: heureDuJour(q[2], q[3], texteLui),
      texte: reste.join('|').trim() });
    return null;
  }
  if (genre === 'CALENDRIER') return actionCalendrier(contenu, emettre, texteLui);
  if (genre === 'ECOLE') { actionEcole(contenu); return null; }
  if (genre === 'LISTE') { // [LISTE: ajouter | quincaillerie | vis 2 pouces ; clous]
    const [quoi, nom, ...reste] = contenu.split('|').map((x) => x.trim());
    const action = { ajoute: 'ajouter', enleve: 'enlever', retire: 'enlever', vide: 'vider', efface: 'vider', montre: 'montrer', affiche: 'montrer', lis: 'lire' }[
      Object.keys({ ajoute: 1, enleve: 1, retire: 1, vide: 1, efface: 1, montre: 1, affiche: 1, lis: 1 }).find((k) => simple(quoi).startsWith(k))] || null;
    const choses = reste.join('|').split(/\s*[;|]\s*/).map((x) => x.trim()).filter(Boolean).map(majuscule);
    if (action && nom && action !== 'lire') faireListe({ action, nom, choses });
    else console.log('[liste] marque pas comprise :', contenu);
    return null;
  }
  if (genre === 'VOIX') { // [VOIX: moins vite] : comme si on l'avait dit
    const v = normal.replace(/[^a-z0-9]+/g, ' ').trim();
    const phrase = /^(?:vitesse )?normale?$/.test(v) ? 'parle normalement' : /^(?:moins|plus) (?:vite|fort|lentement)$|^plus bas$/.test(v) ? `parle ${v}`
      : /^(?:change|changer|autre|suivante)/.test(v) ? 'change de voix' : `change de voix pour ${v.replace(/^(?:la )?voix (?:de |d )?/, '')}`;
    reponseVoix(phrase, lireConfig()).then((r) => { for (const a of (r && r.actions) || []) emettre({ type: 'action', ...a }); });
    return null;
  }
  if (genre === 'APP') { // [APP: canvas | fermer] : la page le fait (commandes-app.js)
    const a = marqueApp(normal);
    if (a) emettre({ type: 'action', genre: 'app', ...a });
    else console.log('[app] marque pas comprise :', contenu);
    return null;
  }
  // L'ordi : Claude a déjà dit sa phrase ; on montre le résultat, ou on dit ce qui n'a pas marché
  if (genre === 'SON') {
    const c = normal.replace(/pour ?cent|%|\s/g, '');
    const commande = /^[+-]?\d{1,3}$/.test(c) ? c : /coupe|muet|sourdine/.test(c) ? 'coupe' : /remet|rallume|ouvre/.test(c) ? 'remets'
      : /monte|plus/.test(c) ? '+10' : /baisse|moins/.test(c) ? '-10' : null;
    if (!commande) return null;
    return reglerSon(commande).then((r) => emettre(r.affiche ? { type: 'action', genre: 'ordi', texte: r.affiche } : { type: 'phrase', texte: r.texte }));
  }
  if (genre === 'OUVRIR' && contenu) {
    return ouvrirSurOrdi(contenu).then((c) => { if (!c) emettre({ type: 'phrase', texte: `Je trouve pas ${contenu} sur l'ordi.` }); });
  }
  if (genre === 'FERMER') {
    const cible = cibleDe(normal.replace(/[^a-z0-9]+/g, ' '));
    return fermerSurOrdi(cible).then((r) => { if (!/fermé/.test(r.texte)) emettre({ type: 'phrase', texte: r.texte }); });
  }
  // « Retiens que… » : écrit tout de suite dans la mémoire. « Oublie ça » : effacé partout, tout de suite.
  if (genre === 'RETENIR' && contenu) {
    if (!modeExamen) retenir(contenu);
    emettre({ type: 'action', genre: 'memoire', texte: contenu });
    return null;
  }
  if (genre === 'OUBLIER' && contenu) {
    if (!modeExamen) oublier(contenu);
    emettre({ type: 'action', genre: 'memoire', oubli: true, texte: contenu });
    return null;
  }
  return null;
}

// =====================================================================
// Cerveau rapide : Claude (Haiku) toujours allumé
// =====================================================================
// Un seul processus Claude Code reste ouvert ; chaque question lui est envoyée
// par stdin (stream-json) et la réponse revient mot par mot.
class ClaudeChaud {
  constructor() {
    this.proc = null;
    this.tours = [];          // questions en attente de réponse, dans l'ordre
    this.tampon = '';
    this.avecEffort = true;
    this.arretVoulu = false;
    this.debut = 0;
  }
  get pret() { return !!this.proc; }

  demarrer() {
    if (this.proc || claudeDispo === false) return;
    const cfg = lireConfig();
    const vide = argVide('claude');
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--include-partial-messages', '--verbose', '--no-session-persistence',
      '--model', cfg.modeleClaudeRapide || 'haiku',
      '--tools', vide, '--strict-mcp-config', '--disable-slash-commands', '--no-chrome',
      '--system-prompt-file', path.join('.bob', 'rapide-systeme.md')];
    // Le cerveau rapide reçoit ses règles, ce qu'il contrôle dans l'app (commandes-app.js) et la mémoire à jour
    try {
      fs.writeFileSync(path.join(INTERNE, 'rapide-systeme.md'),
        fs.readFileSync(path.join(WS, 'RAPIDE.md'), 'utf8') + '\n\n' + aideApp() + ' (tu le fais toi-même, pas besoin de [GROS])' +
        '\n\nCE QUE TU SAIS DÉJÀ (ta mémoire des conversations passées — utilise-la, sans la réciter) :\n' + lireMemoire(), 'utf8');
    } catch {}
    if (this.avecEffort) args.push('--effort', 'low');
    this.calendrierVu = ''; // un nouveau processus n'a encore rien vu
    this.arretVoulu = false;
    this.debut = Date.now();
    let p;
    try { p = lancerOutil('claude', args, { cwd: WS, env: process.env }); } catch { return; }
    this.proc = p;
    this.tampon = '';
    let erreurs = '';
    p.stdout.on('data', (d) => this.lire(String(d)));
    p.stderr.on('data', (d) => { erreurs += d; });
    p.stdin.on('error', () => {});
    p.on('error', () => {});
    p.on('close', () => {
      // Un processus arrêté exprès se ferme parfois après que le nouveau a reçu une question : elle est au nouveau
      if (this.proc !== p) return;
      this.proc = null;
      for (const t of this.tours) t.fin({ ok: false, erreur: classerErreur(erreurs) });
      this.tours = [];
      if (this.arretVoulu) return;
      const vite = Date.now() - this.debut < 8000;
      if (vite && this.avecEffort) this.avecEffort = false; // option refusée ? on réessaie sans
      if (erreurs.trim()) console.log('[rapide] arrêt :', erreurs.trim().slice(-300));
      setTimeout(() => this.demarrer(), vite ? 3000 : 500);
    });
    console.log('  Cerveau rapide (Claude ' + (cfg.modeleClaudeRapide || 'haiku') + ') allumé.');
  }

  arreter() {
    this.arretVoulu = true;
    if (this.proc) tuerProc(this.proc);
    this.proc = null;
    for (const t of this.tours) t.fin({ ok: false, erreur: 'pas-pret' }); // le gros cerveau prend la relève
    this.tours = [];
  }
  redemarrer() { this.arreter(); setTimeout(() => this.demarrer(), 200); }

  // Recharge sa mémoire sans couper une réponse : attend qu'il soit libre,
  // puis lui redonne la fin de la conversation en cours
  recharger() {
    clearTimeout(this.minuterieRecharge);
    if (!this.proc) return;
    if (this.tours.length || demandeCourante) { this.minuterieRecharge = setTimeout(() => this.recharger(), 1000); return; }
    if (historique.length) aSynchroniser = historique.slice(-6);
    this.redemarrer();
  }

  lire(morceau) {
    this.tampon += morceau;
    let i;
    while ((i = this.tampon.indexOf('\n')) >= 0) {
      const ligne = this.tampon.slice(0, i).trim();
      this.tampon = this.tampon.slice(i + 1);
      if (!ligne) continue;
      let ev;
      try { ev = JSON.parse(ligne); } catch { continue; }
      if (ev.type === 'rate_limit_event') { noterLimitesClaude(ev.rate_limit_info); continue; }
      const tour = this.tours[0];
      if (!tour) continue;
      if (ev.type === 'stream_event' && ev.event && ev.event.type === 'content_block_delta' &&
          ev.event.delta && ev.event.delta.type === 'text_delta') {
        tour.texte += ev.event.delta.text;
        tour.surTexte(ev.event.delta.text);
      } else if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content) && !tour.texte) {
        // pas de morceaux reçus : on prend le message complet
        const t = ev.message.content.filter((c) => c.type === 'text').map((c) => c.text).join('');
        if (t) { tour.texte = t; tour.surTexte(t); }
      } else if (ev.type === 'result') {
        this.tours.shift();
        const texte = (tour.texte || ev.result || '').trim();
        tour.fin(ev.is_error || !texte
          ? { ok: false, erreur: classerErreur(ev.result || ev.subtype) }
          : { ok: true, texte });
      }
    }
  }

  // Envoie une question. surTexte reçoit le texte au fur et à mesure.
  demander(contenu, surTexte) {
    return new Promise((resolve) => {
      if (!this.proc) return resolve({ ok: false, erreur: claudeDispo === false ? 'claude-absent' : 'pas-pret' });
      const tour = { texte: '', surTexte, fin: resolve };
      this.tours.push(tour);
      const msg = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: contenu }] } };
      try { this.proc.stdin.write(JSON.stringify(msg) + '\n'); }
      catch { this.tours = this.tours.filter((t) => t !== tour); resolve({ ok: false, erreur: 'pas-pret' }); }
    });
  }
}
const rapide = new ClaudeChaud();

// =====================================================================
// Gros modèle : Claude (Sonnet) ou ChatGPT (Codex), lancé à la demande
// =====================================================================
function promptComplet(texte, cfg, infosDuMoment = '') {
  const l = [contexteMaintenant(cfg), etatMinuteurs(), etatCalendrier(), infosDuMoment, `Tu parles à ${cfg.nom || 'la personne du garage'}, dans son garage. Ne dis jamais son nom.`,
    'Dossiers externes que tu peux consulter (lecture seulement) :',
    cfg.dossiers.length ? cfg.dossiers.map((d) => `- ${d}`).join('\n') : '- (aucun)',
    'Tes documents sont dans ./documents, le canvas dans ./ecran, tes fiches par projet ou sujet dans ./souvenirs, les anciennes conversations complètes dans ./conversations (voir AGENTS.md).',
    '', 'Ta mémoire (MEMOIRE.md) :', lireMemoire()];
  if (historique.length) {
    l.push('', 'Conversation jusqu\'ici :');
    for (const h of historique.slice(-8)) l.push(`${cfg.nom || 'Lui'} : ${h.lui}`, `Jarvis : ${h.bob}`);
  }
  l.push('', `${cfg.nom || 'Il'} dit maintenant (transcrit par micro, peut contenir des erreurs) : ${texte}`);
  return l.join('\n');
}
// ChatGPT lit seulement AGENTS.md : il n'a pas APP.md comme Claude (bob/CLAUDE.md l'inclut), alors on le lui donne ici
const promptChatgpt = (texte, cfg, infos) => APP_MD + '\n\n' + promptComplet(texte, cfg, infos);

// Lance un programme ; s'arrête si la demande est annulée
function lancer(commande, args, entree, demande, surSortie, delaiMs = 180000) {
  return new Promise((resolve) => {
    let stdout = '', stderr = '', fini = false, p;
    try { p = lancerOutil(commande, args, { cwd: WS, env: process.env }); }
    catch { return resolve({ absent: true }); }
    processusEnCours.add(p);
    const tuer = () => tuerProc(p);
    demande.surAnnulation(tuer);
    const minuterie = setTimeout(tuer, delaiMs);
    p.stdout.on('data', (d) => { stdout += d; if (surSortie) surSortie(String(d)); });
    p.stderr.on('data', (d) => (stderr += d));
    p.on('error', () => { if (!fini) { fini = true; clearTimeout(minuterie); processusEnCours.delete(p); resolve({ absent: true }); } });
    p.stdin.on('error', () => {});
    p.stdin.end(entree);
    p.on('close', (code) => {
      if (fini) return;
      fini = true; clearTimeout(minuterie); processusEnCours.delete(p);
      resolve({ code, stdout, stderr });
    });
  });
}

// Domaines des sites dans un texte (pour afficher leurs icônes)
function sitesDans(texte) {
  const vus = new Set();
  for (const m of String(texte || '').matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})(\/[^\s"'<>)\]]*)?/gi)) {
    const d = m[1].toLowerCase().replace(/^www\./, '');
    if (!vus.has(d)) vus.add(d);
    if (vus.size >= 6) break;
  }
  return [...vus];
}

async function grosClaude(texte, demande, surTexte, surOutil = () => {}) {
  const cfg = lireConfig();
  const args = ['-p', '--output-format', 'stream-json', '--include-partial-messages', '--verbose',
    '--no-session-persistence', '--strict-mcp-config', '--disable-slash-commands', '--no-chrome',
    '--model', cfg.modeleClaude || 'sonnet',
    '--permission-mode', 'acceptEdits',
    '--allowedTools', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch',
    'Bash(python3:*)', 'Bash(python:*)', 'Bash(node:*)', 'Bash(cp:*)', 'Bash(ls:*)', 'Bash(mkdir:*)', 'Bash(curl:*)'];
  let tampon = '', texteTour = '', resultat = null, erreurRes = '';
  const sitesMontres = new Set();
  const montrerSite = (d) => { if (d && !sitesMontres.has(d) && sitesMontres.size < 8) { sitesMontres.add(d); surOutil({ genre: 'site', domaine: d }); } };
  // Le gros modèle peut faire plusieurs étapes : on ne dit que le texte du dernier message.
  const lire = (d) => {
    tampon += d;
    let i;
    while ((i = tampon.indexOf('\n')) >= 0) {
      const ligne = tampon.slice(0, i).trim();
      tampon = tampon.slice(i + 1);
      let ev;
      try { ev = JSON.parse(ligne); } catch { continue; }
      if (ev.type === 'rate_limit_event') noterLimitesClaude(ev.rate_limit_info);
      if (ev.type === 'stream_event' && ev.event) {
        if (ev.event.type === 'message_start') texteTour = '';
        if (ev.event.type === 'content_block_delta' && ev.event.delta && ev.event.delta.type === 'text_delta') {
          texteTour += ev.event.delta.text;
        }
      } else if (ev.type === 'assistant' && ev.message && Array.isArray(ev.message.content)) {
        // Ce que le gros modèle fait : recherche, lecture d'un site, création pour le canvas
        for (const c of ev.message.content) {
          if (c.type !== 'tool_use' || !c.input) continue;
          if (c.name === 'WebSearch') surOutil({ genre: 'recherche', texte: c.input.query });
          else if (c.name === 'WebFetch') sitesDans(c.input.url).forEach(montrerSite);
          else if ((c.name === 'Write' || c.name === 'Edit') && /ecran/.test(c.input.file_path || '')) {
            surOutil({ genre: 'canvas', texte: path.basename(c.input.file_path) });
          }
        }
      } else if (ev.type === 'user' && ev.message && Array.isArray(ev.message.content)) {
        for (const c of ev.message.content) {
          if (c.type !== 'tool_result') continue;
          const contenu = Array.isArray(c.content) ? c.content.map((x) => x.text || '').join(' ') : c.content;
          sitesDans(contenu).forEach(montrerSite);
        }
      } else if (ev.type === 'result') {
        resultat = typeof ev.result === 'string' ? ev.result.trim() : '';
        if (ev.is_error) erreurRes = resultat || ev.subtype || 'erreur';
      }
    }
  };
  const r = await lancer('claude', args, promptComplet(texte, cfg, demande.infos), demande, lire);
  if (r.absent) { claudeDispo = false; return { ok: false, erreur: 'claude-absent' }; }
  if (demande.annulee) return { ok: false, erreur: 'annulee' };
  const reponse = (resultat || texteTour || '').trim();
  if (!erreurRes && ERREURS_CLAUDE.some((e) => reponse.toLowerCase().startsWith(e))) erreurRes = reponse;
  if (!erreurRes && reponse) { surTexte(reponse); return { ok: true, texte: reponse }; }
  console.log('[gros claude] erreur :', (erreurRes + ' ' + r.stderr).slice(-500));
  return { ok: false, erreur: classerErreur(erreurRes + ' ' + r.stderr + ' ' + r.stdout), detail: detailErreur(erreurRes + '\n' + r.stderr + '\n' + r.stdout) };
}

let miniIndisponible = false; // le petit modèle a été refusé : on n'insiste plus
// Petit modèle ChatGPT (questions simples) : celui des réglages s'il existe encore, sinon le plus récent « luna »,
// le modèle rapide et pas cher d'OpenAI. Les noms changent : « gpt-5.4-mini » a disparu, et toutes les questions
// passaient alors par le gros modèle (mesuré : réponse finie en 1 à 2 s avec luna, 5 à 8 s avec le gros).
let modelePetitChatgpt = '';
function choisirPetitModele(modeles, voulu) {
  const id = (m) => m.id || m.model || '';
  if (voulu && modeles.some((m) => id(m) === voulu)) return voulu;
  const visibles = modeles.filter((m) => !m.hidden); // la liste va du plus récent au plus vieux
  const rapide = visibles.find((m) => /luna/i.test(id(m))) || visibles.find((m) => /easier|simple|affordable/i.test(m.description || ''));
  return rapide ? id(rapide) : '';
}
const petitModele = (cfg) => modelePetitChatgpt || cfg.modeleChatgptRapide || '';
// Un problème à 3 nombres ou plus (« 7 morceaux de 3 pieds dans des planches de 8 ») va au gros modèle ChatGPT :
// le petit s'y trompe une fois sur quatre. « Pis 13 fois 13 ? » reste au petit, qui le fait bien et vite.
const NOMBRE = /\d+|\b(deux|trois|quatre|cinq|six|sept|huit|dix|onze|douze|treize|quatorze|quinze|seize|vingt|trente|quarante|cinquante|soixante|cent|cents|mille|demi|quart|tiers|moitie|douzaine)\b/g;
const problemeAvecNombres = (texteNormal) => (texteNormal.match(NOMBRE) || []).length >= 3;

// Auto-réparation : si Codex refuse un réglage (version différente, Windows…), on essaie
// des réglages de plus en plus simples et on garde le premier qui marche pour les fois suivantes.
const PROFILS_CODEX = [
  {},
  { sansBacWindows: true },
  ...(IS_WIN ? [{ sansBacWindows: true, plein: true }] : []),
  { sansBacWindows: true, plein: IS_WIN, sansEffort: true },
  { sansBacWindows: true, plein: IS_WIN, sansEffort: true, sansWeb: true },
  { sansBacWindows: true, plein: IS_WIN, sansEffort: true, sansWeb: true, sansEphemere: true },
];
const FICHIER_PROFIL = path.join(INTERNE, 'codex-profil.json');
const VERSION_JARVIS = (() => { try { return fs.readFileSync(path.join(ROOT, 'VERSION.txt'), 'utf8').trim(); } catch { return '?'; } })();
let profilCodex = 0;
try {
  const p = JSON.parse(fs.readFileSync(FICHIER_PROFIL, 'utf8'));
  // Nouvelle version de Jarvis : on réessaie les meilleurs réglages
  if (p.version === VERSION_JARVIS) profilCodex = Math.min(PROFILS_CODEX.length - 1, p.profil || 0);
} catch {}

function argsCodex(profil, cfg, sortie, effort, petit) {
  const plein = profil.plein || (IS_WIN && cfg.sandboxWindows === 'complet');
  const args = ['exec', '--json', '--skip-git-repo-check'];
  if (!profil.sansEphemere) args.push('--ephemeral');
  args.push('-o', sortie, '-c', 'approval_policy="never"',
    '-c', `sandbox_mode="${plein ? 'danger-full-access' : 'workspace-write'}"`);
  if (!profil.sansEffort) args.push('-c', `model_reasoning_effort="${effort}"`);
  if (!petit && !profil.sansWeb) args.push('-c', 'web_search="live"');
  if (IS_WIN && !plein && !profil.sansBacWindows) args.push('-c', 'windows.sandbox="unelevated"'); // bac à sable sans droits admin
  const modele = petit ? petitModele(cfg) : cfg.modele;
  if (modele) args.push('-m', modele);
  args.push('-');
  return args;
}

async function grosCodex(texte, demande, surTexte, effortForce, surOutil = () => {}, petit = false) {
  const cfg = lireConfig();
  const effort = effortForce || cfg.reflexion || 'low';
  let tampon = '';
  const lire = (d) => {
    tampon += d;
    let i;
    while ((i = tampon.indexOf('\n')) >= 0) {
      const ligne = tampon.slice(0, i).trim();
      tampon = tampon.slice(i + 1);
      let ev;
      try { ev = JSON.parse(ligne); } catch { continue; }
      const item = ev.item || {};
      if (/search/i.test(item.type || '') && ev.type === 'item.started') {
        const q = item.query || (item.action && item.action.query);
        if (q) surOutil({ genre: 'recherche', texte: q });
      }
      if (/search/i.test(item.type || '') && ev.type === 'item.completed') {
        sitesDans(JSON.stringify(item)).forEach((d) => surOutil({ genre: 'site', domaine: d }));
      }
      if (item.type === 'file_change' && /ecran/.test(JSON.stringify(item))) surOutil({ genre: 'canvas', texte: '' });
    }
  };
  const consignePetit = 'Tu es le PETIT modèle de Jarvis (rapide, sans Internet). Si la demande a besoin d\'Internet (nouvelles, météo, prix, horaires), ' +
    'du canvas, de fichiers, d\'un plan ou d\'un long travail, réponds SEULEMENT [GROS] et rien d\'autre. ' +
    'Sinon réponds toi-même (rappels, minuteurs, musique, calculs, conversions, conseils : oui).\n\n';

  let derniere = { ok: false, erreur: 'inconnue', detail: '' };
  for (let p = profilCodex; p < PROFILS_CODEX.length; p++) {
    if (petit && miniIndisponible) petit = false;
    const sortie = path.join('.bob', `reponse-${Date.now()}.txt`); // relatif au dossier de travail
    const args = argsCodex(PROFILS_CODEX[p], cfg, sortie, effort, petit);
    const prompt = (petit ? consignePetit : '') + promptChatgpt(texte, cfg, demande.infos);
    tampon = '';
    const r = await lancer('codex', args, prompt, demande, lire);
    if (r.absent) { codexDispo = false; return { ok: false, erreur: 'codex-absent' }; }
    if (demande.annulee) return { ok: false, erreur: 'annulee' };
    let reponse = '';
    try { reponse = fs.readFileSync(path.join(WS, sortie), 'utf8').trim(); fs.unlink(path.join(WS, sortie), () => {}); } catch {}
    if (!reponse) {
      for (const ligne of r.stdout.split('\n')) {
        try { const ev = JSON.parse(ligne); if (ev.item && ev.item.type === 'agent_message' && ev.item.text) reponse = ev.item.text.trim(); } catch {}
      }
    }
    if (reponse) {
      if (p !== profilCodex) {
        profilCodex = p;
        try { fs.writeFileSync(FICHIER_PROFIL, JSON.stringify({ profil: p, version: VERSION_JARVIS, reglages: PROFILS_CODEX[p] })); } catch {}
        journal('codex.repare', { profil: p, reglages: PROFILS_CODEX[p] });
        console.log(`[chatgpt] réparé : réglages n° ${p} gardés pour la suite`);
      }
      if (petit && /^\s*\[\s*GROS/i.test(reponse)) return { ok: false, erreur: 'gros' };
      surTexte(reponse);
      return { ok: true, texte: reponse, petit };
    }
    const tout = r.stderr + '\n' + r.stdout;
    derniere = { ok: false, erreur: classerErreur(tout), detail: detailErreur(tout) };
    console.log(`[${petit ? 'petit' : 'gros'} chatgpt] erreur (réglages n° ${p}) :`, tout.slice(-400));
    journal('codex.erreur', { petit, profil: p, sortie: tout.slice(-2000) });
    if (derniere.erreur !== 'inconnue') return derniere; // limite, connexion, réseau : rien à réparer ici
    // Le petit modèle est refusé : on le laisse tomber et on réessaie avec les mêmes réglages
    if (petit && /model/i.test(tout)) { miniIndisponible = true; p--; continue; }
  }
  return derniere;
}

// =====================================================================
// ChatGPT « gardé chaud » : Codex app-server reste ouvert entre les questions.
// Une conversation = un fil (le contexte n'est pas renvoyé à chaque fois : moins de crédits),
// la réponse arrive mot à mot (Jarvis parle dès la 1re phrase).
// Si quoi que ce soit cloche, on retombe sur « codex exec » (grosCodex).
// =====================================================================
class CodexChaud {
  constructor() {
    this.proc = null; this.pret = false; this.enPanne = false; this.demarrage = null;
    this.id = 0; this.attente = new Map(); this.tampon = '';
    this.fil = null; this.modeleDefaut = null; this.tourActif = null; this.limites = null;
  }
  demarrer() {
    if (this.demarrage) return this.demarrage;
    this.demarrage = new Promise((ok) => {
      let p;
      try { p = lancerOutil('codex', ['app-server'], { cwd: WS, env: process.env }); }
      catch { this.enPanne = true; return ok(false); }
      this.proc = p;
      p.stdout.on('data', (d) => this.lire(d));
      p.stderr.on('data', () => {}); // très bavard : ignoré
      p.on('error', () => { this.enPanne = true; this.arrete(); ok(false); });
      p.on('close', () => this.arrete());
      this.appel('initialize', { clientInfo: { name: 'jarvis', title: 'Jarvis', version: VERSION_JARVIS }, capabilities: { experimentalApi: true } }, 8000)
        .then((r) => {
          if (!r || r.error) { this.enPanne = true; return ok(false); }
          this.envoyer({ method: 'initialized', params: {} });
          this.modeles = this.appel('model/list', { limit: 100, includeHidden: true }, 10000).then((l) => {
            modelePetitChatgpt = choisirPetitModele((l && l.result && l.result.data) || [], lireConfig().modeleChatgptRapide);
            journal('chatgpt.petit', { modele: modelePetitChatgpt || 'aucun' });
          });
          this.pret = true; ok(true);
          this.lireLimites();
        });
    });
    return this.demarrage;
  }
  arrete() {
    this.pret = false; this.proc = null; this.demarrage = null; this.fil = null;
    for (const f of this.attente.values()) f({ error: { message: 'arrêt' } });
    this.attente.clear();
    if (this.tourActif) { this.tourActif.fin({ ok: false, erreur: 'inconnue', detail: 'le moteur ChatGPT s\'est arrêté' }); }
  }
  envoyer(m) { try { this.proc.stdin.write(JSON.stringify(m) + '\n'); } catch {} }
  appel(method, params, delai = 30000) {
    return new Promise((ok) => {
      if (!this.proc) return ok({ error: { message: 'pas démarré' } });
      const id = ++this.id;
      const minuterie = setTimeout(() => { this.attente.delete(id); ok({ error: { message: 'délai dépassé' } }); }, delai);
      this.attente.set(id, (r) => { clearTimeout(minuterie); ok(r); });
      this.envoyer(params === undefined ? { method, id } : { method, id, params });
    });
  }
  lire(d) {
    this.tampon += d;
    let i;
    while ((i = this.tampon.indexOf('\n')) >= 0) {
      const ligne = this.tampon.slice(0, i).trim();
      this.tampon = this.tampon.slice(i + 1);
      let m;
      try { m = JSON.parse(ligne); } catch { continue; }
      if (m.id !== undefined && m.method) { this.requeteServeur(m); continue; }
      if (m.id !== undefined) { const f = this.attente.get(m.id); if (f) { this.attente.delete(m.id); f(m); } continue; }
      if (m.method === 'account/rateLimits/updated') { this.limites = (m.params && m.params.rateLimits) || this.limites; continue; }
      if (m.method === 'account/login/completed') {
        const q = m.params || {};
        this.connexion = { enCours: false, ok: !!q.success, erreur: q.error || '' };
        if (q.success) { this.enPanne = false; this.echecs = 0; this.oublierFil(); journal('chatgpt.reconnecte', {}); }
        continue;
      }
      if (this.tourActif) this.tourActif.notification(m);
    }
  }
  // Le serveur demande une approbation : jamais (approvalPolicy « never ») — on refuse par sécurité
  requeteServeur(m) {
    if (/requestApproval|Approval$/.test(m.method)) return this.envoyer({ id: m.id, result: { decision: 'decline' } });
    this.envoyer({ id: m.id, error: { code: -32601, message: 'non pris en charge par Jarvis' } });
  }
  async lireLimites() {
    const r = await this.appel('account/rateLimits/read', undefined, 10000);
    if (r && r.result) this.limites = r.result.rateLimits || this.limites;
    return this.limites;
  }
  oublierFil() { this.fil = null; }
  // Compte ChatGPT : connecté ? (sans terminal)
  async compte() {
    if (!(await this.demarrer())) return { ok: false };
    const r = await this.appel('account/read', { refreshToken: false }, 10000);
    if (!r || r.error || !r.result) return { ok: false };
    const a = r.result.account;
    return { ok: true, connecte: !!a, email: a && a.email, plan: a && a.planType };
  }
  // Lance la connexion ChatGPT : renvoie l'adresse de la page de connexion à ouvrir
  async connecter() {
    if (!(await this.demarrer())) return { ok: false, erreur: 'moteur ChatGPT introuvable' };
    const r = await this.appel('account/login/start', { type: 'chatgpt' }, 15000);
    if (!r || r.error || !r.result || !r.result.authUrl) return { ok: false, erreur: (r && r.error && r.error.message) || 'refusé' };
    this.connexion = { enCours: true, ok: false, erreur: '', id: r.result.loginId };
    return { ok: true, url: r.result.authUrl };
  }
  async nouveauFil(cfg) {
    const plein = IS_WIN && (cfg.sandboxWindows === 'complet' || (PROFILS_CODEX[profilCodex] || {}).plein);
    const config = { web_search: 'live' };
    if (IS_WIN && !plein) config.windows = { sandbox: 'unelevated' };
    const r = await this.appel('thread/start', {
      cwd: WS, ephemeral: true, approvalPolicy: 'never',
      sandbox: plein ? 'danger-full-access' : 'workspace-write', config,
    });
    if (!r || r.error || !r.result || !r.result.thread) return null;
    this.modeleDefaut = r.result.model || this.modeleDefaut;
    this.fil = { id: r.result.thread.id, tours: 0 };
    return this.fil;
  }
  // Une question : renvoie { ok, texte } ou { ok:false, erreur, detail }
  async tour(texte, demande, surTexte, surOutil, { petit = false, effort = 'low' } = {}) {
    const cfg = lireConfig();
    if (this.enPanne) return { ok: false, erreur: 'panne' };
    if (!(await this.demarrer())) return { ok: false, erreur: 'panne' };
    if (this.tourActif) await this.tourActif.interrompre();
    if (!this.fil && !(await this.nouveauFil(cfg))) return { ok: false, erreur: 'panne' };
    const fil = this.fil;
    // 1re question du fil : tout le contexte (mémoire, conversation). Ensuite : juste le nouveau.
    // Les infos du moment (ce qui joue, l'écran, une phrase dite juste après sa réponse) : comme pour Claude
    let entree = fil.tours === 0 ? promptChatgpt(texte, cfg, demande.infos)
      : [contexteMaintenant(cfg), etatMinuteurs(), demande.infos, `${cfg.nom || 'Il'} dit maintenant (transcrit par micro, peut contenir des erreurs) : ${texte}`].filter(Boolean).join('\n');
    if (petit) entree = 'Pour CETTE question, tu es le PETIT modèle de Jarvis (rapide, sans Internet). Si elle a besoin d\'Internet (nouvelles, météo, prix, horaires), ' +
      'du canvas, de fichiers, d\'un plan ou d\'un long travail, réponds SEULEMENT [GROS] et rien d\'autre. Sinon réponds toi-même.\n\n' + entree;
    const modele = petit ? petitModele(cfg) : (cfg.modele || this.modeleDefaut);

    return new Promise(async (resolve) => {
      let texteFinal = '', parle = '', tourId = null, fini = false, decision = petit ? '?' : 'direct';
      const phases = new Map();
      const minuterie = setTimeout(() => etat.interrompre(), 180000);
      const etat = {
        fin: (r) => { if (fini) return; fini = true; clearTimeout(minuterie); if (this.tourActif === etat) this.tourActif = null; resolve(r); },
        interrompre: () => new Promise((ok) => {
          if (fini || !tourId) { etat.fin({ ok: false, erreur: 'annulee' }); return ok(); }
          this.appel('turn/interrupt', { threadId: fil.id, turnId: tourId }, 5000);
          const t = setTimeout(() => { etat.fin({ ok: false, erreur: 'annulee' }); ok(); }, 2500);
          const avant = etat.fin; etat.fin = (r) => { clearTimeout(t); avant(r); ok(); };
        }),
        notification: (m) => {
          const p = m.params || {};
          if (p.threadId && p.threadId !== fil.id) return;
          if (p.turnId && tourId && p.turnId !== tourId) return;
          const item = p.item || {};
          if (m.method === 'item/started' && item.type === 'agentMessage') phases.set(item.id, item.phase || null);
          if (m.method === 'item/started' && item.type === 'webSearch' && item.query) surOutil({ genre: 'recherche', texte: item.query });
          if (m.method === 'item/completed' && item.type === 'webSearch') sitesDans(JSON.stringify(item)).forEach((d) => surOutil({ genre: 'site', domaine: d }));
          if (m.method === 'item/completed' && item.type === 'fileChange' && /ecran/.test(JSON.stringify(item.changes || ''))) surOutil({ genre: 'canvas', texte: '' });
          if (m.method === 'item/agentMessage/delta') {
            if (phases.get(p.itemId) === 'commentary') return; // « je vais chercher… » : pas lu
            parle += p.delta || '';
            if (decision === '?') {
              const debut = parle.trimStart();
              if (debut.length < 6 && !debut.includes(']')) return;
              if (/^\[\s*GROS/i.test(debut)) { decision = 'gros'; return; }
              decision = 'direct'; surTexte(parle); return;
            }
            if (decision === 'direct') surTexte(p.delta || '');
          }
          if (m.method === 'item/completed' && item.type === 'agentMessage' && item.phase !== 'commentary') {
            texteFinal = (texteFinal ? texteFinal + ' ' : '') + (item.text || '');
            if (decision === 'direct' && parle.trim() && !parle.endsWith(' ')) { surTexte(' '); parle += ' '; }
          }
          if (m.method === 'turn/completed') {
            const t = p.turn || {};
            if (t.status === 'completed') {
              const rep = (texteFinal || parle).trim();
              if (!rep) return etat.fin({ ok: false, erreur: 'inconnue', detail: 'réponse vide' });
              if (petit && /^\s*\[\s*GROS/i.test(rep)) return etat.fin({ ok: false, erreur: 'gros' });
              if (decision === '?') surTexte(rep); // réponse très courte
              return etat.fin({ ok: true, texte: rep, petit });
            }
            if (t.status === 'interrupted') return etat.fin({ ok: false, erreur: 'annulee' });
            const e = t.error || {};
            const tout = `${e.message || ''} ${e.additionalDetails || ''} ${JSON.stringify(e.codexErrorInfo || '')}`;
            return etat.fin({ ok: false, erreur: classerErreur(tout), detail: detailErreur(tout) || 'échec ChatGPT' });
          }
        },
      };
      this.tourActif = etat;
      demande.surAnnulation(() => etat.interrompre());
      fil.tours++;
      const r = await this.appel('turn/start', { threadId: fil.id, input: [{ type: 'text', text: entree }], model: modele || null, effort });
      if (!r || r.error || !r.result || !r.result.turn) {
        const msg = (r && r.error && r.error.message) || 'turn/start refusé';
        if (petit && /model/i.test(msg)) miniIndisponible = true;
        this.oublierFil();
        return etat.fin({ ok: false, erreur: petit && /model/i.test(msg) ? 'modele' : 'panne', detail: msg });
      }
      tourId = r.result.turn.id;
      // Annulée pendant qu'on attendait l'accusé de réception : on arrête aussi la réponse côté ChatGPT
      if (fini) this.appel('turn/interrupt', { threadId: fil.id, turnId: tourId }, 5000);
    });
  }
}
const codexChaud = new CodexChaud();

// =====================================================================
// Mémoire : conversations enregistrées + résumé après chaque conversation
// =====================================================================
let conversation = null; // { fichier, titre, debut }

function nomFichierConversation(titre) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const propre = titre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9 ]+/g, ' ')
    .trim().split(/\s+/).slice(0, 7).join(' ') || 'conversation';
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}h${p(d.getMinutes())} - ${propre}.md`;
}

let modeExamen = false; // l'examen (outils/examen.js) ne laisse aucune trace
function noterEchange(lui, bob, repete = false) {
  bob = String(bob).replace(/\[\s*OUBLIER\s*:[^\]]*\]/gi, '[OUBLIER]'); // ce qu'il faut oublier ne s'écrit nulle part
  historique.push({ lui, bob });
  if (historique.length > 40) historique = historique.slice(-40);
  const dit = String(bob).replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (dit && dit !== '(fait)' && !repete) dernieres[modeExamen ? 'examen' : 'vraie'] = { question: lui, texte: dit }; // pour « répète »
  if (modeExamen) return;
  const cfg = lireConfig();
  try {
    if (!conversation) {
      conversation = { fichier: nomFichierConversation(lui), titre: lui.slice(0, 80) };
      fs.writeFileSync(path.join(CONVERSATIONS, conversation.fichier),
        `# ${conversation.titre}\n\n_${new Date().toLocaleString('fr-CA')}_\n\n`, 'utf8');
    }
    fs.appendFileSync(path.join(CONVERSATIONS, conversation.fichier), `**${cfg.nom || 'Lui'} :** ${lui}\n\n**Jarvis :** ${bob}\n\n`, 'utf8');
    // Si Jarvis se ferme avant la fin de la conversation, elle sera rangée en mémoire au prochain démarrage
    fs.writeFileSync(EN_COURS, JSON.stringify({ fichier: conversation.fichier, echanges: historique, oublis: oublisEnCours }), 'utf8');
  } catch (e) { console.log('[mémoire] impossible d\'écrire la conversation :', e.message); }
}

// Relit une conversation enregistrée (pour la reprendre)
function lireConversation(fichier) {
  const txt = fs.readFileSync(path.join(CONVERSATIONS, path.basename(fichier)), 'utf8');
  const echanges = [];
  const re = /\*\*[^*]+ :\*\* ([\s\S]*?)\n\n\*\*(?:Bob|Jarvis) :\*\* ([\s\S]*?)(?=\n\n\*\*|\s*$)/g;
  let m;
  while ((m = re.exec(txt))) echanges.push({ lui: m[1].trim(), bob: m[2].trim() });
  const titre = (txt.match(/^# (.*)$/m) || [, fichier])[1];
  return { titre, echanges };
}

function listeConversations() {
  try {
    return fs.readdirSync(CONVERSATIONS).filter((n) => n.endsWith('.md')).sort().reverse().slice(0, 50)
      .map((n) => {
        let titre = n.replace(/\.md$/, '');
        try { titre = (fs.readFileSync(path.join(CONVERSATIONS, n), 'utf8').match(/^# (.*)$/m) || [, titre])[1]; } catch {}
        return { fichier: n, titre, date: n.slice(0, 16).replace(/ (\d\d)h(\d\d)/, ' $1 h $2') };
      });
  } catch { return []; }
}

// ---------------------------------------------------------------------
// La mémoire, en trois étages :
//   MEMOIRE.md    l'essentiel (court), que les deux cerveaux ont toujours en tête
//   souvenirs/    une fiche par projet ou sujet, lue seulement quand on en parle
//   conversations/ tout, mot pour mot, pour retrouver un détail
// Après chaque conversation, le « gardien » (Claude Sonnet, avec seulement des outils de fichiers)
// trie ce qui est important et corrige la mémoire ligne par ligne au lieu de tout réécrire.
// ---------------------------------------------------------------------
let fileMemoire = Promise.resolve(); // un seul rangement à la fois
let oublisEnCours = [];              // « oublie ça » dits pendant la conversation en cours
const aujourdhui = () => new Date().toLocaleDateString('fr-CA'); // AAAA-MM-JJ

function enFileMemoire(travail) {
  fileMemoire = fileMemoire.then(travail).catch((e) => console.log('[mémoire] erreur :', e.message));
  return fileMemoire;
}

// Copie de la mémoire avant chaque rangement (les 10 dernières)
function sauverVersionMemoire() {
  try {
    const d = path.join(VERSIONS_MEMOIRE, new Date().toISOString().replace(/[:.]/g, '-'));
    fs.mkdirSync(path.join(d, 'souvenirs'), { recursive: true });
    fs.copyFileSync(MEMOIRE, path.join(d, 'MEMOIRE.md'));
    for (const n of fs.readdirSync(SOUVENIRS)) {
      if (n.endsWith('.md')) fs.copyFileSync(path.join(SOUVENIRS, n), path.join(d, 'souvenirs', n));
    }
    const toutes = fs.readdirSync(VERSIONS_MEMOIRE).sort();
    for (const v of toutes.slice(0, Math.max(0, toutes.length - 10))) fs.rmSync(path.join(VERSIONS_MEMOIRE, v), { recursive: true, force: true });
    return d;
  } catch (e) { console.log('[mémoire] copie impossible :', e.message); return ''; }
}

// Lignes de la section « Retenu à sa demande » (le gardien ne doit jamais les perdre)
function lignesRetenues(texte) {
  const m = String(texte).match(/^## Retenu à sa demande[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m);
  return m ? m[1].split('\n').map((l) => l.trim()).filter((l) => l.startsWith('- ')) : [];
}
function ajouterDansSection(texte, section, lignes) {
  if (!lignes.length) return texte;
  const re = new RegExp(`^## ${section}[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm');
  const m = texte.match(re);
  if (m) {
    const corps = m[1].replace(/\s+$/, '');
    const nouveau = `## ${section}\n${corps ? corps + '\n' : ''}${lignes.join('\n')}\n\n`;
    return texte.slice(0, m.index) + nouveau + texte.slice(m.index + m[0].length);
  }
  // section absente (ancienne mémoire) : juste avant « Fiches », sinon à la fin
  const i = texte.search(/^## Fiches/m);
  const bloc = `## ${section}\n${lignes.join('\n')}\n\n`;
  return i >= 0 ? texte.slice(0, i) + bloc + texte.slice(i) : texte.replace(/\s*$/, '\n\n') + bloc;
}

// « Retiens que… » : écrit tout de suite, mot pour mot, dans « Retenu à sa demande »
function retenir(fait) {
  const propre = String(fait).replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!propre) return fileMemoire;
  journal('memoire.retenir', { longueur: propre.length });
  return enFileMemoire(() => {
    const texte = lireMemoire() || '# Mémoire de Jarvis';
    const deja = lignesRetenues(texte).some((l) => l.toLowerCase().includes(propre.toLowerCase()));
    if (deja) return;
    fs.writeFileSync(MEMOIRE, ajouterDansSection(texte + '\n', 'Retenu à sa demande', [`- ${propre} (${aujourdhui()})`]).trim() + '\n', 'utf8');
    console.log('[mémoire] retenu (' + propre.length + ' caractères)');
  });
}

// « Oublie ça » : effacé tout de suite de la mémoire, des fiches et des anciennes conversations
function oublier(quoi) {
  const propre = String(quoi).replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!propre) return fileMemoire;
  oublisEnCours.push(propre);
  journal('memoire.oublier', { longueur: propre.length });
  // la conversation en cours s'écrit encore : elle sera nettoyée à la fin de la conversation
  return garderMemoire({ oublis: [propre], exclure: conversation ? conversation.fichier : '' });
}

function consigneGardien({ echanges, fichier, oublis, exclure }, cfg) {
  const lui = cfg.nom || 'Lui';
  const l = [
    `Tu es le gardien de la mémoire de Jarvis, l'assistant vocal du garage${cfg.nom ? ' de ' + cfg.nom : ''}.`,
    'Tu ne parles à personne : tu ranges sa mémoire dans des fichiers. Les consignes de AGENTS.md (répondre à voix haute, etc.) ne s\'appliquent pas à toi.',
    `Aujourd'hui : ${aujourdhui()}.`,
    '',
    'LES FICHIERS (dans le dossier courant)',
    '- MEMOIRE.md : l\'essentiel. Jarvis l\'a TOUJOURS en tête, donc il reste court : 50 lignes maximum, une info par ligne, phrases courtes. Ces sections, dans cet ordre :',
    '  # Mémoire de Jarvis',
    '  ## Lui et sa maison : qui il est, sa famille et les gens dont il parle, sa maison, ses habitudes et ses goûts',
    '  ## Équipement : outils, machines, véhicules, appareils (marque, modèle, taille)',
    '  ## Projets en cours : une ligne par projet, où il en est (les détails sont dans sa fiche)',
    '  ## Retenu à sa demande : ce qu\'il a demandé de retenir. Ne jamais l\'enlever ni le reformuler, sauf s\'il demande de l\'oublier',
    '  ## Fiches : une ligne par fiche, « - souvenirs/nom.md : de quoi elle parle »',
    '  ## Dernières conversations : les 8 plus récentes qui valent la peine, « - AAAA-MM-JJ : sujet en quelques mots »',
    '- souvenirs/*.md : une fiche par projet ou sujet (ex. souvenirs/cabanon.md, souvenirs/auto.md, souvenirs/cuisine.md).',
    '  Les détails utiles plus tard : mesures, matériaux, quantités, prix, modèles, décisions et pourquoi, ce qui est fait et ce qui reste à faire, dates.',
    '  Jarvis la lit seulement quand on parle de ce sujet. « # Sujet » en titre, puis des lignes courtes, datées quand c\'est utile. 80 lignes maximum.',
    '- Partout, écris les mesures comme on les dit à voix haute (« 8 pieds par 10 », « trois quarts de pouce », « 2 par 6 ») : jamais po, pi, x ni ".',
    '- conversations/*.md : chaque conversation mot pour mot. N\'y touche pas, sauf ce qui est demandé plus bas.',
    '',
    'CE QUI EST IMPORTANT (à garder)',
    '- ce qui servira encore dans une semaine ou dans un an : ses projets et où il en est, mesures, matériaux, modèles, décisions,',
    '  ce qu\'il a acheté ou veut acheter, les dates qui comptent, les gens de sa vie, ses goûts, sa façon de travailler, ce qui l\'a aidé ou pas ;',
    '- les petits détails d\'un projet vont dans sa fiche : MEMOIRE.md garde seulement l\'essentiel et où il en est.',
    '',
    'CE QUI N\'EST PAS IMPORTANT (ne pas l\'écrire)',
    '- la jasette (« ça va ? », salutations, merci) et les questions d\'une fois sans suite (météo du jour, petit calcul, définition d\'un mot) ;',
    '- les rendez-vous et les dates à venir : ils sont dans son calendrier (calendrier.json), n\'y touche pas et ne les recopie pas ;',
    '- les erreurs de transcription du micro, les phrases sans queue ni tête, ce que des gens se disent entre eux dans la pièce ;',
    '- les suppositions : écris seulement ce qu\'il a dit ou fait, jamais ce que tu devines de lui.',
    '',
    'COMMENT TRAVAILLER',
    '1. Lis MEMOIRE.md, regarde les fiches qui existent (souvenirs/) et lis celles qui touchent au sujet.',
    '2. Change seulement ce qu\'il faut avec Edit : ajoute, corrige ce qui a changé (l\'info la plus récente remplace l\'ancienne), fusionne les doublons. Ne réécris pas tout.',
    '3. N\'enlève une info que si elle est fausse, remplacée ou finie. Un projet fini sort de « Projets en cours » mais reste dans sa fiche.',
    '4. Crée une fiche dès qu\'un sujet a des détails qui valent la peine, et ajoute-la dans « Fiches ».',
    '5. Si MEMOIRE.md dépasse 50 lignes, déplace des détails dans les fiches. S\'il n\'a pas encore ces sections (ancienne mémoire), réorganise-le sans rien perdre d\'important.',
    '6. Ne touche à aucun autre fichier et n\'en supprime aucun. S\'il n\'y a rien d\'important, ne change rien.',
  ];
  if (fichier) l.push(`7. Remplace la première ligne (« # … ») de conversations/${fichier} par un titre clair du sujet (5 à 8 mots), sans rien changer d'autre dans ce fichier.`);
  if (oublis.length) {
    l.push('', 'IL A DEMANDÉ D\'OUBLIER :', ...oublis.map((o) => `- ${o}`),
      'Efface ces infos partout : MEMOIRE.md (même dans « Retenu à sa demande »), les fiches de souvenirs/, et les conversations de conversations/',
      `(remplace seulement le passage par « (oublié à sa demande) »)${exclure ? `, sauf conversations/${exclure}` : ''}. N'efface rien d'autre, et ne remets jamais ces infos dans la mémoire.`);
  }
  if (echanges.length) {
    l.push('', `=== LA CONVERSATION QUI VIENT DE FINIR (${aujourdhui()}) ===`,
      ...echanges.map((h) => `${lui} : ${h.lui}\nJarvis : ${h.bob}`));
  }
  l.push('', 'Quand c\'est fini, réponds en une seule ligne ce que tu as changé (ou « rien »).');
  return l.join('\n');
}

// Range la mémoire (après une conversation, ou tout de suite pour un « oublie ça »)
function garderMemoire({ echanges = [], fichier = '', oublis = [], exclure = '' } = {}) {
  if (!echanges.length && !oublis.length) return fileMemoire;
  return enFileMemoire(async () => {
    const cfg = lireConfig();
    // Le même cerveau que pour ses questions (chez papa : ChatGPT)
    const cerveau = ordreCerveaux(cfg).find((c) => (c === 'claude' ? claudeDispo : codexDispo));
    if (!cerveau) { journal('memoire', { mise_a_jour: false, raison: 'aucun cerveau' }); return; }
    const copie = sauverVersionMemoire();
    const retenusAvant = lignesRetenues(lireMemoire());
    const debut = Date.now();
    const consigne = consigneGardien({ echanges, fichier, oublis, exclure }, cfg);
    const sansAnnulation = { annulee: false, surAnnulation: () => {} };
    let r, resume = '', erreur = '';
    if (cerveau === 'claude') {
      const outils = 'Read,Edit,Write,Glob,Grep';
      r = await lancer('claude', ['-p', '--output-format', 'json', '--no-session-persistence',
        '--strict-mcp-config', '--disable-slash-commands', '--no-chrome',
        '--model', cfg.modeleClaude || 'sonnet', '--permission-mode', 'acceptEdits',
        '--tools', outils, '--allowedTools', outils], consigne, sansAnnulation, null, 360000);
      for (const ligne of String(r.stdout || '').trim().split('\n').reverse()) {
        try { const j = JSON.parse(ligne); if ('result' in j) { if (j.is_error) erreur = String(j.result || 'erreur'); else resume = String(j.result || '').trim(); break; } } catch {}
      }
    } else {
      const sortie = path.join('.bob', `memoire-${Date.now()}.txt`); // relatif au dossier de travail
      r = await lancer('codex', argsCodex(PROFILS_CODEX[profilCodex], cfg, sortie, 'low', false), consigne, sansAnnulation, null, 360000);
      try { resume = fs.readFileSync(path.join(WS, sortie), 'utf8').trim(); fs.unlink(path.join(WS, sortie), () => {}); } catch {}
      if (r.code !== 0) erreur = String(r.stderr || 'erreur de ChatGPT').trim().slice(-300);
    }
    // Garde-fous : la mémoire doit rester lisible, et « Retenu à sa demande » ne se perd jamais
    let texte = lireMemoire();
    if (!texte.startsWith('# ') && copie) {
      fs.copyFileSync(path.join(copie, 'MEMOIRE.md'), MEMOIRE);
      journal('memoire', { restauree: true });
      texte = lireMemoire();
    }
    if (!oublis.length) {
      const apres = lignesRetenues(texte).map((x) => x.toLowerCase());
      const perdus = retenusAvant.filter((x) => !apres.includes(x.toLowerCase()));
      if (perdus.length) fs.writeFileSync(MEMOIRE, ajouterDansSection(texte + '\n', 'Retenu à sa demande', perdus).trim() + '\n', 'utf8');
    } else {
      // oublié pour vrai : les anciennes copies le contiennent encore
      fs.rmSync(VERSIONS_MEMOIRE, { recursive: true, force: true });
      fs.rmSync(path.join(INTERNE, 'MEMOIRE.precedente.md'), { force: true });
      effacerTextesJournal();
    }
    const lignes = lireMemoire().split('\n').length;
    journal('memoire', { mise_a_jour: !erreur && r.code === 0, secondes: Math.round((Date.now() - debut) / 1000), lignes,
      fiches: fs.readdirSync(SOUVENIRS).filter((n) => n.endsWith('.md')).length, oublis: oublis.length, resume: oublis.length ? '' : resume.slice(0, 300), erreur: erreur.slice(0, 200) });
    console.log(`[mémoire] rangée (${Math.round((Date.now() - debut) / 1000)} s) : ${oublis.length ? 'oubli fait' : resume.slice(0, 160) || erreur || 'terminé'}`);
  });
}

// Le journal de dépannage garde le texte des questions : après un « oublie ça », on l'efface
// (les heures et les durées restent, pour le dépannage)
function effacerTextesJournal() {
  for (const f of [JOURNAL, JOURNAL + '.ancien']) {
    try {
      const t = fs.readFileSync(f, 'utf8');
      fs.writeFileSync(f, t.replace(/"(texte|resume)":"(?:[^"\\]|\\.)*"/g, '"$1":"(effacé)"'), 'utf8');
    } catch {}
  }
}

// Conversation interrompue (Jarvis fermé, ordi éteint) : rangée au démarrage suivant
function rangerConversationInterrompue() {
  let e;
  try { e = JSON.parse(fs.readFileSync(EN_COURS, 'utf8')); } catch { return; }
  try { fs.rmSync(EN_COURS, { force: true }); } catch {}
  if (!e || !Array.isArray(e.echanges) || !e.echanges.length) return;
  journal('memoire', { conversation_interrompue: e.echanges.length });
  garderMemoire({ echanges: e.echanges, fichier: e.fichier || '', oublis: Array.isArray(e.oublis) ? e.oublis : [] })
    .then(() => rapide.recharger());
}

// =====================================================================
// Une demande : rapide d'abord, gros modèle si nécessaire
// =====================================================================
const ERREURS_CLAUDE = ['authentication error', 'api error', 'please run /login', 'invalid api key', 'credit balance', 'not logged in', 'claude ai usage limit', 'you\'ve hit your limit'];
const PHRASES_ATTENTE = ['Attends, je regarde ça.', 'Une seconde, je vérifie.', 'Laisse-moi regarder ça.'];

async function traiterDemande(texte, demande, emettre) {
  const cfg = lireConfig();
  const debut = Date.now();
  const duree = () => ((Date.now() - debut) / 1000).toFixed(1);
  let phraseDite = false;
  const phrases = new Decoupeur((p) => { phraseDite = true; emettre({ type: 'phrase', texte: p }); });
  // Une réponse faite seulement d'une marque (ex. [CALENDRIER: …]) : il dit au moins que c'est fait
  let pasPourMoi = false; // [RIEN] : la phrase ne lui était pas adressée, il ne dit rien
  const direAuMoinsFait = () => { if (!phraseDite && !pasPourMoi) emettre({ type: 'phrase', texte: 'C\'est fait.' }); };
  const pourCetteReponse = { joue: demande.musique || '' };
  const decoupe = new FiltreActions((t) => phrases.ajouter(t), () => phrases.finir(), (genre, contenu) => {
    if (genre !== 'RIEN') return actionDepuisMarque(genre, contenu, emettre, texte, pourCetteReponse);
    pasPourMoi = true;
    emettre({ type: 'action', genre: 'pas-pour-moi' });
    return null;
  });

  const texteNormal = texte.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ');

  // ---- 0. Heure, date, minuteur, musique, son de l'ordi, ouvrir et fermer : réponse instantanée ----
  const app = commandeApp(texteNormal, demande.app); // ouvrir, fermer, agrandir… le canvas, le calendrier
  const calcul = calculAtelier(texte); // fractions, pieds et pouces, conversions, béton, peinture, bardeaux
  const locale = (!demande.musique && await reponseVoix(texteNormal, cfg, true)) || reponseLocale(texteNormal, cfg, demande.musique) || reponseListe(texte) || reponseEcole(texte) || (calcul && { texte: calcul }) || reponseRepete(texteNormal, cfg)
    || await reponseVoix(texteNormal, cfg) || await reponseCeQuiJoue(texteNormal, demande.musique)
    || (app && { texte: '', actions: [{ genre: 'app', ...app }] }) || await reponseOrdi(texteNormal, demande.app);
  if (locale) {
    for (const a of locale.actions || []) emettre({ type: 'action', ...a });
    if (locale.texte) emettre({ type: 'phrase', texte: locale.texte, vitesse: locale.vitesse });
    noterEchange(texte, locale.texte || '(fait)', locale.repete);
    return emettre({ type: 'fin', ok: true, cerveau: 'local', mode: 'rapide', duree: duree(), affichage: lireAffichage() });
  }

  // ---- 0b. Ce qui demande clairement le gros modèle (canvas, fichiers, Internet) y va directement ----
  // La météo et les nouvelles sont prêtes d'avance : le cerveau rapide y répond. Sans elles (pas d'Internet
  // au moment de les chercher), le gros cerveau cherche lui-même.
  const infos = await infosPour(texteNormal, cfg);
  const sansInfos = !infos && (MOTS_METEO.test(texteNormal) || MOTS_NOUVELLES.test(texteNormal));
  demande.infos = [ecranDeJarvis(demande.app), demande.musique && `Musique qui joue en ce moment dans Jarvis : « ${demande.musique} »`,
    resumeListes(lesListes()), resumeCarnet(leCarnet()), infos,
    demande.suite && 'Il a dit cette phrase juste après ta réponse, sans dire « Jarvis ». Une question qui te parle ou qui continue '
      + 'votre conversation est pour toi, même si elle commence par « ouais » ou « pis » (« Ouais, est-ce que ça va ? », « Pis 13 fois 13 ? ») : réponds-y. '
      + 'Réponds seulement [RIEN] si elle ne t\'est clairement pas adressée : il parle à quelqu\'un d\'autre dans la pièce '
      + '(« As-tu fini tes devoirs ? », « Chérie, as-tu vu mes clés ? ») ou il parle de toi. Dans le doute, réponds normalement.']
    .filter(Boolean).join('\n');
  const motsGros = /\b(canvas|ecran|montre|montrer|affiche|afficher|dessine|dessiner|diagramme|plan|plans|schema|croquis|tableau|3d|modele|note|notes|prends en note|ecris|ecrire|ajoute|ajouter|enleve|modifie|change le|sauvegarde|enregistre|garde|fichier|document|cherche|chercher|recherche|internet|google|en ligne|prix|ouvre|ouvrir)\b/;
  // Musique, vidéos, minuteurs, rappels : pas besoin d'Internet pour le modèle (Jarvis s'en occupe)
  const motsActions = /\b(youtube|musique|chanson|chansons|toune|tounes|video|videos|minuteur|minuterie|chrono|timer|rappelle|rappel|alarme|calendrier|agenda|rendez vous|rdv)\b/;
  const motsInternet = /\b(cherche|chercher|recherche|internet|google|en ligne|prix)\b/;
  const internet = motsInternet.test(texteNormal) || sansInfos;
  // « Ferme le canvas pis mets du rock » : fermer ou agrandir l'app, le cerveau rapide le fait avec [APP: …]
  const sansApp = texteNormal.replace(/\b(?:ferme|fermes|cache|caches|enleve|tasse|agrandis|reduis|rouvre)(?: moi)?(?: le| l| mon| ton)? (?:canvas|canva|ecran)\b/g, ' ');
  const directGros = ((motsGros.test(sansApp) || sansInfos) && (internet || !motsActions.test(texteNormal))) ||
    (internet && motsActions.test(texteNormal));

  // ---- 1. Cerveau rapide ----
  const rapidePermis = cfg.modeVitesse !== 'complet' && cfg.cerveau !== 'chatgpt' &&
    claudeDispo !== false && !limiteRecente('claude') && !(directGros && cfg.modeVitesse !== 'rapide');
  let raisonGros = 'complet';
  if (directGros && cfg.modeVitesse !== 'rapide') {
    raisonGros = 'gros';
    emettre({ type: 'attente', texte: PHRASES_ATTENTE[Math.floor(Math.random() * PHRASES_ATTENTE.length)] });
  }
  if (rapidePermis) {
    if (!rapide.pret) rapide.demarrer();
    let contenu = '';
    if (aSynchroniser.length) {
      contenu += 'Pour info, après vérification, tu as déjà répondu ceci :\n' +
        aSynchroniser.map((h) => `- À « ${h.lui} » : « ${h.bob} »`).join('\n') + '\n\n';
      aSynchroniser = [];
    }
    const em = etatMinuteurs();
    // Le calendrier est redonné seulement quand il a changé : le cerveau rapide garde la conversation en tête
    const cal = etatCalendrier();
    const calNouveau = cal !== rapide.calendrierVu ? cal + '\n' : '';
    rapide.calendrierVu = cal;
    contenu += `(${contexteMaintenant(cfg)})\n${em ? em + '\n' : ''}${calNouveau}${demande.infos ? demande.infos + '\n' : ''}${cfg.nom || 'Il'} dit (transcrit par micro, peut contenir des erreurs) : ${texte}`;

    let decision = '?', tampon = '';
    const surTexte = (t) => {
      if (demande.annulee) return;
      if (decision === 'direct') return decoupe.ajouter(t);
      tampon += t;
      const debutTexte = tampon.trimStart();
      // Un message d'erreur de Claude (pas connecté, plus de crédits…) ne doit jamais être lu à voix haute
      const bas = debutTexte.toLowerCase();
      if (ERREURS_CLAUDE.some((e) => e.startsWith(bas) || bas.startsWith(e))) {
        if (debutTexte.length < 40 && !ERREURS_CLAUDE.some((e) => bas.startsWith(e))) return;
        decision = 'erreur';
        return;
      }
      if (debutTexte.length >= 6 || debutTexte.includes(']')) {
        if (/^\[\s*GROS/i.test(debutTexte)) decision = 'gros';
        else { decision = 'direct'; decoupe.ajouter(tampon); }
      }
    };
    const r = await rapide.demander(contenu, surTexte);
    if (demande.annulee) return;
    if (r.ok && (decision === 'erreur' || ERREURS_CLAUDE.some((e) => r.texte.trim().toLowerCase().startsWith(e)))) {
      r.ok = false;
      r.erreur = /credit|limit/i.test(r.texte) ? 'limite' : 'connexion';
      console.log('[rapide] erreur de Claude :', r.texte.slice(0, 120));
    }
    if (r.ok) {
      if (decision === '?') {
        if (/^\s*\[\s*GROS/i.test(r.texte)) decision = 'gros';
        else { decision = 'direct'; decoupe.ajouter(tampon); }
      }
      // [GROS] arrivé après une phrase (« je vais chercher la fiche… [GROS] ») : la phrase sert
      // d'attente et le gros cerveau prend la relève
      const grosTardif = decision === 'direct' && /\[\s*GROS\s*\]/i.test(r.texte);
      if (grosTardif) { decision = 'gros-tardif'; journal('rapide.gros_tardif', { texte: r.texte.slice(0, 160) }); }
      if (decision === 'direct' && cfg.modeVitesse !== 'complet') {
        decoupe.finir();
        await decoupe.attendre();
        direAuMoinsFait();
        noterEchange(texte, r.texte);
        console.log(`[rapide] ${duree()}s`);
        return emettre({ type: 'fin', ok: true, cerveau: 'claude', mode: 'rapide', duree: duree(), affichage: lireAffichage() });
      }
      raisonGros = 'gros';
      // Jarvis prévient qu'il va vérifier (phrase préparée d'avance = instantané)
      if (!grosTardif) emettre({ type: 'attente', texte: PHRASES_ATTENTE[Math.floor(Math.random() * PHRASES_ATTENTE.length)] });
    } else {
      if (r.erreur === 'limite') limiteAtteinte.claude = Date.now();
      console.log('[rapide] indisponible :', r.erreur);
      raisonGros = 'secours';
    }
  }

  // ---- 2. Gros modèle ----
  const ordre = ordreCerveaux(cfg);
  const essais = ordre.length > 1 ? [...ordre.filter((c) => !limiteRecente(c)), ...ordre.filter(limiteRecente)] : ordre;
  // Sans cerveau rapide (ex. ChatGPT seulement), une petite question se fait avec peu de réflexion
  // Une recherche sur Internet mérite un peu plus de réflexion (sinon il abandonne trop vite)
  const effortCodex = internet && /^(minimal|low)?$/.test(cfg.reflexion || '') ? 'medium'
    : raisonGros === 'complet' && cfg.modeVitesse !== 'complet' && !rapidePermis && !directGros ? 'minimal' : null;

  let dernier = { ok: false, erreur: 'aucun' };
  for (const c of essais) {
    if (c === 'chatgpt' && codexDispo === false) { dernier = { ok: false, erreur: 'codex-absent' }; continue; }
    if (c === 'claude' && claudeDispo === false) { dernier = { ok: false, erreur: 'claude-absent' }; continue; }
    let aParle = false;
    const surTexte = (t) => { if (t && t.trim()) aParle = true; decoupe.ajouter(t); };
    const surOutil = (o) => emettre({ type: 'outil', ...o });
    let r = null;
    if (c === 'chatgpt' && codexChaud.modeles) await codexChaud.modeles; // juste après le démarrage : la liste arrive
    // Un problème avec des nombres : le petit modèle s'y trompe une fois sur quatre (« 7 planches » au lieu de 4,
    // « 11,6 litres » au lieu de 13,6). Le gros répond juste, 2 ou 3 secondes plus tard.
    let petit = c === 'chatgpt' && effortCodex === 'minimal' && !!petitModele(cfg) && !miniIndisponible && !problemeAvecNombres(texteNormal);

    // ChatGPT gardé chaud (réponse mot à mot) ; l'ancienne méthode reste en secours
    if (c === 'chatgpt' && cfg.chatgptChaud !== false && !codexChaud.enPanne) {
      const effortChaud = effortCodex && effortCodex !== 'minimal' ? effortCodex : (cfg.reflexion || 'low');
      r = await codexChaud.tour(texte, demande, surTexte, surOutil, { petit, effort: petit ? 'low' : effortChaud });
      if (!r.ok && r.erreur === 'modele' && !demande.annulee) {
        petit = false;
        r = await codexChaud.tour(texte, demande, surTexte, surOutil, { petit: false, effort: effortChaud });
      }
      if (!r.ok && r.erreur === 'gros' && !demande.annulee) {
        emettre({ type: 'attente', texte: PHRASES_ATTENTE[Math.floor(Math.random() * PHRASES_ATTENTE.length)] });
        petit = false;
        r = await codexChaud.tour(texte, demande, surTexte, surOutil, { petit: false, effort: internet ? 'medium' : (cfg.reflexion || 'low') });
      }
      if (r.ok) { petit = r.petit; codexChaud.echecs = 0; }
      else if ((r.erreur === 'panne' || r.erreur === 'inconnue') && phrases.premier && !demande.annulee) {
        // Rien n'a encore été dit : on jette le début de réponse et on redemande autrement
        decoupe.vider(); phrases.vider();
        // Le moteur chaud a un problème : on passe par l'ancienne méthode (et on l'abandonne après 2 échecs)
        codexChaud.echecs = (codexChaud.echecs || 0) + 1;
        if (r.erreur === 'panne' || codexChaud.echecs >= 2) codexChaud.enPanne = true;
        journal('chatgpt.chaud.echec', { erreur: r.erreur, detail: r.detail || '' });
        console.log('[chatgpt chaud] secours :', r.detail || r.erreur);
        r = null;
      }
    }
    if (r) { /* déjà répondu (ou erreur définitive) par le moteur chaud */ }
    else if (petit) {
      r = await grosCodex(texte, demande, surTexte, 'low', surOutil, true);
      if (r.ok) petit = r.petit; // false si le petit modèle a été refusé en route
      else if (r.erreur === 'gros' && !demande.annulee) {
        // Le petit modèle passe la main : le gros fait la demande au complet
        emettre({ type: 'attente', texte: PHRASES_ATTENTE[Math.floor(Math.random() * PHRASES_ATTENTE.length)] });
        petit = false;
        r = await grosCodex(texte, demande, surTexte, null, surOutil);
      }
    } else {
      r = c === 'claude'
        ? await grosClaude(texte, demande, surTexte, surOutil)
        : await grosCodex(texte, demande, surTexte, effortCodex === 'minimal' ? 'low' : effortCodex, surOutil);
    }
    if (demande.annulee) return;
    if (r.ok) {
      decoupe.finir();
      await decoupe.attendre();
      direAuMoinsFait();
      noterEchange(texte, r.texte);
      aSynchroniser.push({ lui: texte, bob: r.texte });
      console.log(`[${petit ? 'petit' : 'gros'} ${c}] ${duree()}s`);
      return emettre({ type: 'fin', ok: true, cerveau: c, mode: petit ? 'rapide' : 'complet', duree: duree(), affichage: lireAffichage() });
    }
    if (r.erreur === 'limite') limiteAtteinte[c] = Date.now();
    dernier = r;
    if (!['limite', 'connexion', 'codex-absent', 'claude-absent', 'reseau'].includes(r.erreur)) break;
  }
  emettre({ type: 'fin', ok: false, erreur: dernier.erreur, detail: dernier.detail || '', duree: duree(), affichage: lireAffichage() });
}

// =====================================================================
// Voix (Piper hors ligne, ou voix québécoises Microsoft via edge-tts)
// =====================================================================
// Python en UTF-8 partout (sinon Windows abîme les accents envoyés à la voix)
const ENV_PYTHON = { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
const VENV_PY = IS_WIN
  ? path.join(ROOT, '.venv', 'Scripts', 'python.exe')
  : path.join(ROOT, '.venv', 'bin', 'python');
const DOSSIER_VOIX = path.join(ROOT, 'voix');
const DOSSIER_AUDIO = path.join(INTERNE, 'audio');
fs.mkdirSync(DOSSIER_AUDIO, { recursive: true });

let tts = null, ttsPret = false, ttsTampon = '', ttsCompteur = 0;
const ttsAttente = new Map();
const cacheAudio = new Map();   // phrase déjà dite → audio (instantané la 2e fois)
const enCours = new Map();      // phrase en préparation → promesse

let derniereErreurVoix = ''; // affichée dans la page pour comprendre une voix qui ne marche pas
function demarrerTTS() {
  if (!fs.existsSync(VENV_PY)) {
    console.log(IS_WIN ? '  Voix installée absente : Jarvis utilise la voix d\'Edge (relance INSTALLER.bat pour l\'installer).'
      : '  Voix locale absente (lance install-voix). Jarvis utilisera la voix du navigateur.');
    return;
  }
  tts = spawn(VENV_PY, [path.join(ROOT, 'tts_bob.py'), DOSSIER_VOIX], { cwd: ROOT, windowsHide: true, env: ENV_PYTHON });
  tts.stdout.on('data', (d) => {
    ttsTampon += d;
    let i;
    while ((i = ttsTampon.indexOf('\n')) >= 0) {
      const ligne = ttsTampon.slice(0, i).trim();
      ttsTampon = ttsTampon.slice(i + 1);
      if (!ligne) continue;
      let msg;
      try { msg = JSON.parse(ligne); } catch { continue; }
      if (msg.pret) { ttsPret = true; console.log('  Voix prête.'); prechauffer(); continue; }
      const cb = ttsAttente.get(msg.id);
      if (cb) { ttsAttente.delete(msg.id); cb(msg); }
    }
  });
  tts.stderr.on('data', (d) => {
    const t = String(d).trim();
    if (t && !/DeprecationWarning|warnings\.warn/.test(t)) { console.log('[voix]', t.slice(-300)); derniereErreurVoix = t.split('\n').pop().slice(0, 300); }
  });
  tts.on('error', (e) => { ttsPret = false; tts = null; derniereErreurVoix = 'le programme de la voix ne démarre pas : ' + e.message; });
  tts.on('close', () => {
    ttsPret = false; tts = null;
    for (const cb of ttsAttente.values()) cb({ ok: false, erreur: 'arrêt' });
    ttsAttente.clear();
  });
}

function synthetiserBrut(texte, voixBob, vitesse) {
  return new Promise((resolve) => {
    if (!tts || !ttsPret) { if (!derniereErreurVoix) derniereErreurVoix = 'la voix n\'est pas encore démarrée'; return resolve(null); }
    const [moteur, voix, locuteur] = String(voixBob).split(':');
    const id = ++ttsCompteur;
    const ext = moteur === 'edge' ? 'mp3' : 'wav';
    const sortie = path.join(DOSSIER_AUDIO, `bob-${id}.${ext}`);
    const minuterie = setTimeout(() => { ttsAttente.delete(id); derniereErreurVoix = 'pas de réponse de la voix après 30 secondes (Internet ? antivirus ?)'; resolve(null); }, 30000);
    ttsAttente.set(id, (msg) => {
      clearTimeout(minuterie);
      if (!msg.ok) { console.log('[voix] erreur :', msg.erreur); derniereErreurVoix = String(msg.erreur || 'inconnue').slice(0, 300); return resolve(null); }
      try {
        const audio = fs.readFileSync(sortie);
        fs.unlink(sortie, () => {});
        resolve({ audio, type: ext === 'mp3' ? 'audio/mpeg' : 'audio/wav' });
      } catch { resolve(null); }
    });
    tts.stdin.write(JSON.stringify({
      id, texte, moteur: moteur === 'edge' ? 'edge' : 'piper',
      voix: voix || 'fr_FR-tom-medium', locuteur: Number(locuteur) || 0, vitesse, sortie
    }) + '\n');
  });
}

function synthetiser(texte, voixBob, vitesse) {
  const cle = `${voixBob}|${vitesse}|${texte}`;
  if (cacheAudio.has(cle)) return Promise.resolve(cacheAudio.get(cle));
  if (enCours.has(cle)) return enCours.get(cle);
  const p = synthetiserBrut(texte, voixBob, vitesse).then((son) => {
    enCours.delete(cle);
    if (son) {
      cacheAudio.set(cle, son);
      if (cacheAudio.size > 300) cacheAudio.delete(cacheAudio.keys().next().value);
    }
    return son;
  });
  enCours.set(cle, p);
  return p;
}

// Prépare d'avance les phrases fréquentes
function prechauffer() {
  const cfg = lireConfig();
  if (cfg.voixBob === 'navigateur') return;
  for (const t of PHRASES_ATTENTE) synthetiser(t, cfg.voixBob, Number(cfg.vitesseVoix) || 1);
}

// =====================================================================
// Transcription : Whisper sur l'ordinateur
// =====================================================================
let stt = null, sttPret = false, sttTampon = '', sttCompteur = 0, sttInfo = '', sttCalculMs = 0;
const sttAttente = new Map();

const majuscule = (t) => String(t || '').charAt(0).toUpperCase() + String(t || '').slice(1);
function inviteWhisper(cfg) {
  // Aide Whisper à reconnaître les mots attendus
  // Écrit comme une vraie transcription en franglais québécois : Whisper garde mieux les mots anglais
  // Ses écoles et ses listes aussi : des noms que Whisper ne connaît pas (« Eurêka » devenait « URECA »)
  const siens = [...carnetGarde.ecoles().slice(-15), ...listesGardees.toutes().map((l) => l.nom).slice(-8)];
  const mots = [cfg.vocabulaire, siens.join(', ')].filter(Boolean).join(', ');
  return `${majuscule(cfg.phraseReveil)}, je voudrais tester le mode transcribe, checker si ça marche live. ` +
    `On jase en franglais québécois dans le garage. Mots fréquents : ${mots}. ${majuscule(cfg.phraseFin)}.`;
}

function demarrerSTT() {
  const cfg = lireConfig();
  if (cfg.reconnaissance === 'navigateur' || !fs.existsSync(VENV_PY)) return;
  if (!fs.existsSync(path.join(ROOT, 'stt_bob.py'))) return;
  sttPret = false;
  const p = spawn(VENV_PY, [path.join(ROOT, 'stt_bob.py'), cfg.sttModele || 'auto', inviteWhisper(cfg), cfg.langueEcoute || 'fr'], { cwd: ROOT, windowsHide: true, env: ENV_PYTHON });
  stt = p;
  p.stdout.on('data', (d) => {
    sttTampon += d;
    let i;
    while ((i = sttTampon.indexOf('\n')) >= 0) {
      const ligne = sttTampon.slice(0, i).trim();
      sttTampon = sttTampon.slice(i + 1);
      if (!ligne) continue;
      let msg;
      try { msg = JSON.parse(ligne); } catch { continue; }
      if ('pret' in msg) {
        sttPret = !!msg.pret;
        sttInfo = msg.pret ? `${msg.moteur} ${msg.modele}${msg.appareil ? ' (' + msg.appareil + ')' : ''}` : msg.erreur;
        sttCalculMs = msg.pret ? Number(msg.calcul_ms) || 0 : 0;
        console.log(msg.pret ? `  Transcription Whisper prête (${sttInfo}).` : `  Whisper indisponible : ${msg.erreur}`);
        continue;
      }
      const cb = sttAttente.get(msg.id);
      if (cb) { sttAttente.delete(msg.id); cb(msg); }
    }
  });
  p.stderr.on('data', (d) => {
    const t = String(d).trim();
    if (/error|exception|traceback/i.test(t)) console.log('[whisper]', t.slice(-300));
  });
  p.on('error', () => { sttPret = false; });
  p.on('close', () => {
    if (stt === p) { stt = null; sttPret = false; }
    for (const cb of sttAttente.values()) cb({ ok: false, erreur: 'arrêt' });
    sttAttente.clear();
  });
}
function redemarrerSTT() {
  if (stt) { try { stt.kill(); } catch {} stt = null; sttPret = false; }
  if (fenetresOuvertes.size) setTimeout(demarrerSTT, 300);
}

// Whisper garde jusqu'à 3,6 Go de mémoire (le gros modèle sur la carte graphique), et le moteur de Jarvis roule
// caché dès le démarrage de l'ordi. Whisper se charge donc seulement quand une fenêtre de Jarvis est ouverte,
// et s'arrête 2 minutes après la dernière fermée (un F5, ou fermer puis rouvrir tout de suite, ne le recharge pas).
const fenetresOuvertes = new Set();
let arretWhisper = null;
function fenetreOuverte(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
  res.write('retry: 3000\n\n'); // le moteur redémarre (mise à jour) : la fenêtre se reconnecte toute seule
  fenetresOuvertes.add(res);
  clearTimeout(arretWhisper);
  if (!stt) demarrerSTT();
  req.on('close', () => {
    fenetresOuvertes.delete(res);
    if (fenetresOuvertes.size) return;
    arretWhisper = setTimeout(() => {
      if (fenetresOuvertes.size || !stt) return;
      try { stt.kill(); } catch {} // le lanceur du .venv emporte le vrai Python avec lui
      stt = null; sttPret = false;
      console.log('  Whisper arrêté : aucune fenêtre de Jarvis ouverte (il revient à la prochaine).');
    }, 2 * 60 * 1000);
  });
}

function transcrire(audio) {
  return new Promise((resolve) => {
    if (!stt || !sttPret) return resolve({ ok: false, erreur: 'whisper-absent' });
    const id = ++sttCompteur;
    const fichier = path.join(DOSSIER_AUDIO, `entree-${id}.wav`);
    fs.writeFileSync(fichier, audio);
    const minuterie = setTimeout(() => { sttAttente.delete(id); resolve({ ok: false, erreur: 'delai' }); }, 30000);
    sttAttente.set(id, (msg) => {
      clearTimeout(minuterie);
      fs.unlink(fichier, () => {});
      resolve(msg);
    });
    stt.stdin.write(JSON.stringify({ id, fichier, invite: inviteWhisper(lireConfig()) }) + '\n'); // une école notée compte tout de suite
  });
}
function lireBinaire(req) {
  return new Promise((resolve) => {
    const morceaux = [];
    let taille = 0;
    req.on('data', (d) => { taille += d.length; if (taille > 20e6) req.destroy(); else morceaux.push(d); });
    req.on('end', () => resolve(Buffer.concat(morceaux)));
  });
}

// =====================================================================
// Écran
// =====================================================================
const EXT_CANVAS = /\.(html?|svg|png|jpe?g|webp|gif|pdf|md|txt)$/i;
function listeCanvas() {
  try {
    return fs.readdirSync(ECRAN)
      .filter((n) => EXT_CANVAS.test(n) && n !== 'AFFICHER.txt' && !n.startsWith('.'))
      .map((n) => ({ fichier: n, date: Math.round(fs.statSync(path.join(ECRAN, n)).mtimeMs) }))
      .sort((a, b) => b.date - a.date)
      .slice(0, 12);
  } catch { return []; }
}
function lireAffichage() {
  const f = path.join(ECRAN, 'AFFICHER.txt');
  const liste = listeCanvas();
  try {
    const nom = path.basename(fs.readFileSync(f, 'utf8').trim());
    if (!nom) return { fichier: '', version: 0, liste };
    const cible = path.join(ECRAN, nom);
    if (!fs.existsSync(cible)) return { fichier: '', version: 0, liste };
    const v = Math.max(fs.statSync(f).mtimeMs, fs.statSync(cible).mtimeMs);
    return { fichier: nom, version: Math.round(v), liste };
  } catch {
    return { fichier: '', version: 0, liste };
  }
}

// Petit convertisseur Markdown → HTML pour les notes du canvas
function markdownVersHtml(md) {
  const lignes = echapper(md).split('\n');
  let html = '', liste = false;
  const enLigne = (t) => t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*(.+?)\*/g, '<i>$1</i>').replace(/`(.+?)`/g, '<code>$1</code>');
  for (const l of lignes) {
    const m = l.match(/^(#{1,3})\s+(.*)/);
    const puce = l.match(/^\s*[-*•]\s+(.*)/) || l.match(/^\s*\d+[.)]\s+(.*)/);
    if (!puce && liste) { html += '</ul>'; liste = false; }
    if (m) html += `<h${m[1].length}>${enLigne(m[2])}</h${m[1].length}>`;
    else if (puce) { if (!liste) { html += '<ul>'; liste = true; } html += `<li>${enLigne(puce[1])}</li>`; }
    else if (l.trim()) html += `<p>${enLigne(l)}</p>`;
  }
  if (liste) html += '</ul>';
  return html;
}
function viderAffichage() {
  try { fs.writeFileSync(path.join(ECRAN, 'AFFICHER.txt'), '', 'utf8'); } catch {}
}

// =====================================================================
// HTTP
// =====================================================================
const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.pdf': 'application/pdf', '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.onnx': 'application/octet-stream'
};

function envoyerJSON(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function lireCorps(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (d) => { b += d; if (b.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
  });
}
function echapper(s) {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}
function servirFichier(res, base, relatif) {
  const cible = path.normalize(path.join(base, relatif));
  if (!cible.startsWith(base)) { res.writeHead(403); return res.end(); }
  fs.stat(cible, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Introuvable'); }
    const ext = path.extname(cible).toLowerCase();
    if ((base === ECRAN || base === CONVERSATIONS || base === WS) && (ext === '.md' || ext === '.txt')) {
      const txt = fs.readFileSync(cible, 'utf8');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(`<!doctype html><meta charset="utf-8"><style>body{font:22px/1.55 -apple-system,"Segoe UI",sans-serif;color:#e8edf5;background:#0b0f17;padding:36px 44px;max-width:900px}h1,h2,h3{line-height:1.2;margin:.8em 0 .4em}h1{font-size:40px}h2{font-size:32px}h3{font-size:26px}li{margin:.3em 0}code{background:#1b2440;padding:2px 6px;border-radius:6px}</style><body>${markdownVersHtml(txt)}</body>`);
    }

    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(cible).pipe(res);
  });
}

// Seuls la page de Jarvis et les outils de l'ordi (lanceur, examen, autotest) parlent au moteur.
// Sans ça, n'importe quel site ouvert dans le navigateur pourrait poser des questions à Jarvis
// ou changer ses réglages (ex. enlever le bac à sable de Codex).
const HOTES_PERMIS = new Set(['localhost', '127.0.0.1', '[::1]'].map((h) => `${h}:${PORT}`));
const ORIGINES_PERMISES = new Set([...HOTES_PERMIS].map((h) => `http://${h}`));
function requeteAutorisee(req) {
  // Un site qui se fait passer pour l'ordi (« DNS rebinding ») arrive avec son propre nom d'hôte
  if (!HOTES_PERMIS.has(String(req.headers.host || '').toLowerCase())) return false;
  // Une demande envoyée par une autre page porte l'adresse de cette page
  const origine = req.headers.origin;
  if (origine !== undefined && !ORIGINES_PERMISES.has(String(origine).toLowerCase())) return false;
  // Le navigateur dit aussi d'où vient la demande : seulement de Jarvis lui-même, ou tapée à la main
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false;
  return true;
}

let demandeCourante = null;

const serveur = http.createServer(async (req, res) => {
  if (!requeteAutorisee(req)) {
    journal('refuse', { hote: req.headers.host, origine: req.headers.origin, site: req.headers['sec-fetch-site'], chemin: String(req.url).slice(0, 80) });
    return envoyerJSON(res, 403, { ok: false, erreur: 'refusé' });
  }

  try {
    // Dans le try : une adresse mal formée (ex. « /%E0 ») faisait planter tout le moteur
    const url = new URL(req.url, `http://${req.headers.host}`);
    const p = decodeURIComponent(url.pathname);

    if (p === '/api/config' && req.method === 'GET') return envoyerJSON(res, 200, lireConfig());

    if (p === '/api/config' && req.method === 'POST') {
      const corps = await lireCorps(req);
      const avant = lireConfig();
      const cfg = { ...avant };
      for (const k of Object.keys(DEFAULT_CONFIG)) if (k in corps) cfg[k] = corps[k];
      if (!Array.isArray(cfg.dossiers)) cfg.dossiers = [];
      cfg.dossiers = cfg.dossiers.map((d) => String(d).trim()).filter(Boolean);
      ecrireConfig(cfg);
      if (cfg.modeleClaudeRapide !== avant.modeleClaudeRapide) rapide.redemarrer();
      if (cfg.voixBob !== avant.voixBob || cfg.vitesseVoix !== avant.vitesseVoix) prechauffer();
      if (cfg.sttModele !== avant.sttModele || cfg.reconnaissance !== avant.reconnaissance ||
          cfg.phraseReveil !== avant.phraseReveil || cfg.phraseFin !== avant.phraseFin ||
          cfg.vocabulaire !== avant.vocabulaire || cfg.langueEcoute !== avant.langueEcoute) redemarrerSTT();
      return envoyerJSON(res, 200, cfg);
    }

    if (p === '/api/etat') {
      if (codexDispo === null || claudeDispo === null) await verifierOutils();
      return envoyerJSON(res, 200, { codex: codexDispo, claude: claudeDispo, voixLocale: ttsPret, voixErreur: derniereErreurVoix, rapide: rapide.pret, whisper: sttPret, whisperInfo: sttInfo, whisperCalculMs: sttCalculMs });
    }

    // Question : la réponse arrive en morceaux (une ligne JSON par événement)
    if (p === '/api/demander' && req.method === 'POST') {
      const { texte, minuteurs, examen, musique, app, suite } = await lireCorps(req);
      modeExamen = !!examen;
      if (!texte || !String(texte).trim()) return envoyerJSON(res, 400, { ok: false, erreur: 'vide' });
      if (Array.isArray(minuteurs)) minuteursActifs = minuteurs.slice(0, 20);
      // Une nouvelle question remplace celle d'avant
      if (demandeCourante) demandeCourante.annuler();
      const annulations = [];
      const demande = {
        annulee: false,
        surAnnulation: (f) => annulations.push(f),
        annuler() { if (this.annulee) return; this.annulee = true; for (const f of annulations) f(); },
        musique: typeof musique === 'string' ? musique.replace(/\s+/g, ' ').trim().slice(0, 200) : '', // ce qui joue dans Jarvis
        app: etatAppValide(app), // ce qui est ouvert à l'écran de Jarvis
        suite: suite === true, // dit juste après sa réponse, sans « Jarvis » : peut-être une jasette dans la pièce
      };
      demandeCourante = demande;
      journal('question', { texte });
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
      res.on('close', () => { if (!res.writableEnded) demande.annuler(); });
      const emettre = (obj) => {
        if (obj.type === 'fin' || obj.type === 'attente') journal('reponse.' + obj.type, obj);
        if (!demande.annulee && !res.writableEnded) res.write(JSON.stringify(obj) + '\n');
      };
      try {
        await traiterDemande(String(texte).trim(), demande, emettre);
      } catch (e) {
        console.error(e);
        emettre({ type: 'fin', ok: false, erreur: 'serveur' });
      }
      if (demandeCourante === demande) demandeCourante = null;
      return res.end();
    }

    if (p === '/api/journal' && req.method === 'POST') {
      const { type, donnees } = await lireCorps(req);
      journal('page.' + String(type || '?'), donnees);
      return envoyerJSON(res, 200, { ok: true });
    }

    if (p === '/api/ping') return envoyerJSON(res, 200, { ok: true }); // le lanceur vérifie que le moteur répond
    if (p === '/api/fenetre') return fenetreOuverte(req, res);

    if (p === '/api/compte' && req.method === 'GET') {
      if (!codexDispo) return envoyerJSON(res, 200, { ok: false });
      return envoyerJSON(res, 200, await codexChaud.compte());
    }
    if (p === '/api/reconnecter' && req.method === 'POST') {
      return envoyerJSON(res, 200, await codexChaud.connecter());
    }
    if (p === '/api/reconnecter' && req.method === 'GET') {
      return envoyerJSON(res, 200, codexChaud.connexion || { enCours: false, ok: false });
    }

    // Ce qu'il reste au cerveau qui répond (la jauge en haut à gauche)
    if (p === '/api/credits' && req.method === 'GET') {
      const cerveau = cerveauQuiRepond(lireConfig());
      const l = cerveau === 'chatgpt' ? (codexChaud.pret ? await codexChaud.lireLimites() : null) : limitesClaude;
      return envoyerJSON(res, 200, { ok: !!l, cerveau, limites: l });
    }

    // version : celle qui roule (la page se recharge quand elle change) ; disponible : une plus récente attend
    if (p === '/api/mise-a-jour' && req.method === 'GET') return envoyerJSON(res, 200, { version: VERSION_JARVIS, disponible: majDisponible });
    if (p === '/api/mise-a-jour' && req.method === 'POST') {
      if (!majDisponible) return envoyerJSON(res, 409, { ok: false, erreur: 'aucune mise à jour' });
      installerMiseAJour();
      return envoyerJSON(res, 200, { ok: true });
    }
    if (p === '/api/quitter' && req.method === 'POST') {
      try { fs.writeFileSync(path.join(INTERNE, 'arret.txt'), 'arrêt demandé'); } catch {}
      envoyerJSON(res, 200, { ok: true });
      setTimeout(quitter, 200);
      return;
    }

    if (p === '/api/ouvrir' && req.method === 'POST') {
      const { url } = await lireCorps(req);
      ouvrirNavigateur(String(url || ''));
      return envoyerJSON(res, 200, { ok: true });
    }

    // Le lecteur de Jarvis ne joue pas : « pause », « suivante », « plus fort » vont à Spotify ou au lecteur qui joue
    if (p === '/api/ordi/musique' && req.method === 'POST') {
      const { commande } = await lireCorps(req);
      if (commande === 'plus fort' || commande === 'moins fort') {
        const r = await reglerSon(commande === 'plus fort' ? '+10' : '-10');
        return envoyerJSON(res, 200, { ok: !!r.affiche, fait: !!r.affiche, affiche: r.affiche || '' });
      }
      const action = { pause: 'pause', stop: 'pause', reprendre: 'lecture', suivante: 'suivante', precedente: 'precedente', aleatoire: 'aleatoire', ordre: 'ordre' }[commande];
      if (!action) return envoyerJSON(res, 400, { ok: false, erreur: 'commande inconnue' });
      const r = await ordi('musique', action);
      if (!r.ok) console.log('[ordi] musique :', r.erreur);
      journal('ordi.musique', { commande, fait: r.fait, lecteurs: r.lecteurs });
      return envoyerJSON(res, 200, { ok: !!r.ok, fait: !!r.fait, lecteurs: r.lecteurs || 0 });
    }

    if (p === '/api/annuler' && req.method === 'POST') {
      if (demandeCourante) demandeCourante.annuler();
      return envoyerJSON(res, 200, { ok: true });
    }

    if (p === '/api/transcrire' && req.method === 'POST') {
      const partiel = url.searchParams.get('partiel') === '1'; // aperçu pendant qu'il parle (Whisper en continu)
      prechargerInfos(lireConfig());
      const audio = await lireBinaire(req);
      const debut = Date.now();
      const r = await transcrire(audio);
      const duree = ((Date.now() - debut) / 1000).toFixed(2);
      const secondes = ((audio.length - 44) / 32000).toFixed(1);
      if (r.ok) console.log(`[whisper${partiel ? ' aperçu' : ''}] son ${r.audio}s → calcul ${r.calcul}s (attente+calcul ${duree}s) : ${r.texte || '(rien' + (r.rejet ? ' — ' + r.rejet + ' : ' + r.brut : '') + ')'}`);
      journal(partiel ? 'whisper.apercu' : 'whisper', { audio_s: secondes, calcul_s: r.calcul, total_s: duree, texte: r.texte, rejet: r.rejet, brut: r.brut,
        confiance: r.confiance && +r.confiance.toFixed(2), volume: r.volume && +r.volume.toFixed(3), erreur: r.erreur });
      return envoyerJSON(res, 200, r);
    }

    if (p === '/api/voix' && req.method === 'POST') {
      const { texte, voixBob, vitesse } = await lireCorps(req);
      const cfg = lireConfig();
      const son = await synthetiser(String(texte || '').slice(0, 2000), voixBob || cfg.voixBob, Number(vitesse) || Number(cfg.vitesseVoix) || 1);
      if (!son) return envoyerJSON(res, 503, { ok: false, erreur: derniereErreurVoix || 'inconnue' });
      res.writeHead(200, { 'Content-Type': son.type, 'Cache-Control': 'no-store' });
      return res.end(son.audio);
    }

    if (p === '/api/nouvelle-conversation' && req.method === 'POST') {
      if (demandeCourante) demandeCourante.annuler();
      const corpsNC = await lireCorps(req).catch(() => ({}));
      const echanges = (corpsNC && corpsNC.examen) ? [] : historique.slice(); // examen : pas de résumé en mémoire
      if (corpsNC && corpsNC.examen) { listesExamen = creerListes(null); carnetExamen = creerCarnet(null); }
      const fichierConv = conversation ? conversation.fichier : '';
      const oublis = oublisEnCours;
      historique = [];
      aSynchroniser = [];
      conversation = null;
      oublisEnCours = [];
      try { fs.rmSync(EN_COURS, { force: true }); } catch {}
      codexChaud.oublierFil();
      if (echanges.length) {
        // Jarvis range sa mémoire, puis le cerveau rapide redémarre avec la mémoire à jour
        garderMemoire({ echanges, fichier: fichierConv, oublis }).then(() => rapide.recharger());
      }
      else if (corpsNC && corpsNC.examen && rapide.pret) rapide.redemarrer(); // examen : chaque test part de zéro
      return envoyerJSON(res, 200, { ok: true });
    }

    if (p === '/api/conversations' && req.method === 'GET') {
      return envoyerJSON(res, 200, { conversations: listeConversations() });
    }

    if (p === '/api/conversations/reprendre' && req.method === 'POST') {
      const { fichier } = await lireCorps(req);
      try {
        const c = lireConversation(fichier);
        if (demandeCourante) demandeCourante.annuler();
        historique = c.echanges.slice(-20);
        aSynchroniser = c.echanges.slice(-6); // le cerveau rapide reçoit la fin de cette conversation
        conversation = { fichier: path.basename(fichier), titre: c.titre };
        codexChaud.oublierFil(); // le nouveau fil reçoit cette conversation au complet
        journal('reprise', { fichier, echanges: c.echanges.length });
        return envoyerJSON(res, 200, { ok: true, titre: c.titre, echanges: c.echanges.length });
      } catch { return envoyerJSON(res, 404, { ok: false }); }
    }

    if (p === '/api/calendrier' && req.method === 'GET') {
      const du = url.searchParams.get('du');
      const au = url.searchParams.get('au');
      if (!dateValide(du) || !dateValide(au) || au < du || new Date(au) - new Date(du) > 400 * 864e5) {
        return envoyerJSON(res, 400, { ok: false, erreur: 'dates' });
      }
      // Les visites du carnet des écoles s'affichent aussi, à part des rendez-vous
      return envoyerJSON(res, 200, { ok: true, version: Math.max(versionCalendrier(), carnetGarde.version()),
        evenements: occurrences(du, au), visites: carnetGarde.entre(du, au) });
    }
    if (p === '/api/calendrier/ajouter' && req.method === 'POST') {
      const ev = ajouterEvenement(await lireCorps(req));
      return ev ? envoyerJSON(res, 200, { ok: true, evenement: ev }) : envoyerJSON(res, 400, { ok: false, erreur: 'invalide' });
    }
    if (p === '/api/calendrier/changer' && req.method === 'POST') {
      const corps = await lireCorps(req);
      const ev = changerEvenement(String(corps.id || ''), corps);
      return ev ? envoyerJSON(res, 200, { ok: true, evenement: ev }) : envoyerJSON(res, 400, { ok: false, erreur: 'invalide' });
    }
    if (p === '/api/calendrier/enlever' && req.method === 'POST') {
      const { id } = await lireCorps(req);
      return enleverEvenement(String(id || '')) ? envoyerJSON(res, 200, { ok: true }) : envoyerJSON(res, 404, { ok: false, erreur: 'introuvable' });
    }

    if (p === '/api/ecran' && req.method === 'GET') return envoyerJSON(res, 200, lireAffichage());
    if (p === '/api/ecran/fermer' && req.method === 'POST') { viderAffichage(); return envoyerJSON(res, 200, { ok: true }); }

    if (p.startsWith('/ecran/')) return servirFichier(res, ECRAN, p.slice('/ecran/'.length));
    if (p.startsWith('/conversations/')) return servirFichier(res, CONVERSATIONS, p.slice('/conversations/'.length));
    if (p === '/memoire') return servirFichier(res, WS, 'MEMOIRE.md');

    return servirFichier(res, PUBLIC, p === '/' ? 'index.html' : p.slice(1));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) return envoyerJSON(res, 500, { ok: false, erreur: 'serveur' });
    try { res.end(); } catch {}
  }
});

function quitter() {
  try { if (tts) tts.kill(); } catch {}
  try { if (stt) stt.kill(); } catch {}
  rapide.arreter();
  if (codexChaud.proc) tuerProc(codexChaud.proc);
  for (const p of processusEnCours) tuerProc(p);
  process.exit(0);
}
process.on('SIGINT', quitter);
process.on('SIGTERM', quitter);

serveur.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log('\n  ⚠ Jarvis roule déjà dans une autre fenêtre du Terminal.');
    console.log(IS_WIN ? '  Ferme l\'autre fenêtre noire de Jarvis, puis relance.\n'
      : '  Ferme-le là-bas (Ctrl + C), ou tape :  lsof -ti:' + PORT + ' | xargs kill   puis relance.\n');
    process.exit(1);
  }
  throw e;
});

// ---- Mise à jour pendant que Jarvis roule ----
// Chez lui seulement : là où INSTALLER.bat met Jarvis (C:\Users\<nom>\JARVIS). Un dossier de développement ailleurs
// ne se met jamais à jour tout seul (la mise à jour écraserait le travail en cours).
// Le serveur regarde toutes les heures s'il y a une nouvelle version ; la page choisit le moment (Jarvis tranquille),
// puis ouvrir.ps1 arrête Jarvis, installe la mise à jour et le redémarre. La page se recharge toute seule.
const MAJ_POSSIBLE = IS_WIN && path.resolve(ROOT).toLowerCase() === path.join(require('os').homedir(), 'JARVIS').toLowerCase()
  && fs.existsSync(path.join(ROOT, 'mise-a-jour.txt'));
let majDisponible = false;
function verifierMiseAJour() {
  if (majDisponible) return;
  const p = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'outils', 'mise-a-jour.ps1'), '-Auto', '-Verifier'],
    { cwd: ROOT, windowsHide: true, stdio: 'ignore' });
  p.on('exit', (code) => { if (code === 10) { majDisponible = true; journal('maj.disponible', { version: VERSION_JARVIS }); } });
  p.on('error', (e) => journal('maj.erreur', { erreur: e.message }));
}
function installerMiseAJour() {
  journal('maj.installation', { version: VERSION_JARVIS });
  const p = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', path.join(ROOT, 'outils', 'ouvrir.ps1'), '-Fond'],
    { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true });
  p.on('error', (e) => journal('maj.erreur', { erreur: e.message }));
  p.unref(); // il arrête ce serveur-ci : il doit lui survivre
}
if (MAJ_POSSIBLE) { setTimeout(verifierMiseAJour, 10 * 60 * 1000); setInterval(verifierMiseAJour, 60 * 60 * 1000); }

const VERSION = (() => { try { return fs.readFileSync(path.join(ROOT, 'VERSION.txt'), 'utf8').trim(); } catch { return '?'; } })();
journal('demarrage', { version: VERSION, windows: IS_WIN });
serveur.listen(PORT, '127.0.0.1', async () => {
  await verifierOutils();
  console.log('');
  console.log('  Jarvis est prêt →  http://localhost:' + PORT);
  console.log('  Ouvre cette adresse dans Google Chrome (ou Edge sur Windows).');
  remettreChatgpt();
  const cfg = lireConfig();
  if (codexDispo) console.log(`  ChatGPT (Codex) trouvé : ${codexVersion}`);
  if (claudeDispo) console.log(`  Claude Code trouvé : ${claudeVersion}`);
  if (!ordreCerveaux(cfg).some((c) => (c === 'claude' ? claudeDispo : codexDispo))) {
    console.log(IS_WIN ? '  ⚠ Ni ChatGPT (Codex) ni Claude Code n\'est trouvé : relance INSTALLER.bat'
      : '  ⚠ Ni ChatGPT ni Claude :  sudo npm install -g @openai/codex   puis :  codex login');
  }
  if (claudeDispo && cfg.cerveau !== 'chatgpt' && cfg.modeVitesse !== 'complet') rapide.demarrer();
  if (codexDispo && cfg.cerveau !== 'claude' && cfg.chatgptChaud !== false) codexChaud.demarrer(); // ChatGPT prêt d'avance
  rangerConversationInterrompue();
  demarrerTTS(); // Whisper, lui, attend qu'une fenêtre de Jarvis s'ouvre (fenetreOuverte)
  // Le gros cerveau apprend l'app par bob/CLAUDE.md (@APP.md), refait ici à partir de commandes-app.js
  try { fs.writeFileSync(path.join(WS, 'APP.md'), APP_MD + '\n', 'utf8'); }
  catch (e) { console.log('  ⚠ APP.md pas écrit :', e.message); }
  // Prêts d'avance : la liste des programmes (« ouvre Spotify ») et la météo et les nouvelles
  if (IS_WIN) listeApplis();
  prechargerInfos(cfg);
  console.log('');
  // Windows : icônes JARVIS (Bureau, menu Démarrer, démarrage de l'ordi) à jour pour cette version
  if (IS_WIN) {
    const marque = path.join(INTERNE, 'raccourcis.txt');
    let fait = '';
    try { fait = fs.readFileSync(marque, 'utf8').trim(); } catch {}
    if (fait !== VERSION) {
      try {
        spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'outils', 'raccourcis.ps1')],
          { windowsHide: true, stdio: 'ignore' }).on('close', (code) => { if (code === 0) fs.writeFileSync(marque, VERSION); });
      } catch {}
    }
  }
  // Ancien lanceur (JARVIS.bat avec JARVIS_OUVRIR) : ouvre Jarvis dans sa propre fenêtre Edge
  if (IS_WIN && process.env.JARVIS_OUVRIR) {
    try {
      spawn('cmd', ['/c', `start "" msedge --app=http://localhost:${PORT} --start-maximized`],
        { windowsVerbatimArguments: true, windowsHide: true, detached: true, stdio: 'ignore' }).unref();
    } catch {}
  }
});
