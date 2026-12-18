// Jarvis — interface vocale
'use strict';

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------
// État
// ---------------------------------------------------------------
// off       : pas encore activé (il faut un clic pour le micro)
// veille    : écoute seulement la phrase de réveil
// ecoute    : conversation ouverte, écoute les questions
// reflexion : Codex réfléchit
// parle     : Jarvis répond à voix haute
let etat = 'off';
let derniereActivite = Date.now(); // dernière conversation ou dernier toucher de l'écran (la mise à jour attend qu'il soit tranquille)
// Micro coupé pendant une conversation : Jarvis continue de réfléchir et de répondre, mais n'écoute plus
// (on peut se parler entre nous sans qu'il le prenne pour une demande). Se rallume en fin de conversation.
let microCoupe = false;
let cfg = null;
let voixChoisie = null;

const TEXTES = {
  off:       () => ['Jarvis est en pause', 'Appuie sur « Activer Jarvis »'],
  veille:    () => cfg.reveilVocal
    ? [`Dis « ${reveil.actif ? 'Hey Jarvis' : majuscule(cfg.phraseReveil)} »`, 'Jarvis attend que tu l\'appelles']
    : ['Jarvis est prêt', 'Appuie sur « Parler à Jarvis »'],
  ecoute:    () => microCoupe
    ? ['Micro coupé', 'Appuie sur « Rallumer le micro » pour me parler']
    : [cfg.nom ? `Je t'écoute, ${cfg.nom}…` : 'Je t\'écoute…', 'Qu\'est-ce que je peux faire pour toi ?'],
  reflexion: () => ['Je réfléchis…', microCoupe ? 'Micro coupé : vous pouvez parler entre vous' : ''],
  parle:     () => ['Jarvis parle…', microCoupe ? 'Micro coupé : il ne vous entend pas' : 'Parle par-dessus lui pour le couper'],
  muet:      () => ['Micro coupé', 'Jarvis n\'écoute pas'],
};

// Journal de diagnostic (écrit dans bob/.bob/journal.txt par le serveur)
function journal(type, donnees) {
  try { fetch('/api/journal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, donnees }) }); } catch {}
}

function majuscule(s) { return (s || '').replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase()); }

const EN_CONVERSATION = ['ecoute', 'reflexion', 'parle'];
function changerEtat(nouvel, principal, sous) {
  if (nouvel !== etat) journal('etat', { de: etat, a: nouvel });
  etat = nouvel;
  if (EN_CONVERSATION.includes(nouvel)) derniereActivite = Date.now();
  if (microCoupe && !EN_CONVERSATION.includes(nouvel)) { microCoupe = false; appliquerMicro(); } // conversation finie
  document.body.className = document.body.className.replace(/\betat-\S+/g, '').trim() + ' etat-' + nouvel;
  document.body.classList.toggle('micro-coupe', microCoupe);
  const [p, s] = TEXTES[nouvel] ? TEXTES[nouvel]() : ['', ''];
  $('statut').textContent = principal ?? p;
  $('sousStatut').textContent = sous ?? s;
  $('indice').textContent = EN_CONVERSATION.includes(nouvel) && !microCoupe
    ? `Dis « ${majuscule(cfg.phraseFin)} » pour terminer la conversation` : '';
  majBoutons();
  ecouteSelonEtat();
  ajusterVolumeLecteur();
}

// ---------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------
async function chargerConfig() {
  const r = await fetch('/api/config');
  cfg = await r.json();
  $('nom').textContent = cfg.nom || '';
}

// ---------------------------------------------------------------
// Horloge et salutation
// ---------------------------------------------------------------
function majHorloge() {
  const d = new Date();
  const h = d.getHours();
  $('salutation').textContent = h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir';
  $('horloge').textContent = d.toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' });
  $('date').textContent = d.toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });
}
setInterval(majHorloge, 10000);
majHorloge();

// ---------------------------------------------------------------
// Texte : normalisation et détection des phrases
// ---------------------------------------------------------------
function normaliser(s) {
  return (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}
function distance(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}
function ressemblance(a, b) {
  const max = Math.max(a.length, b.length) || 1;
  return 1 - distance(a, b) / max;
}
// Cherche la phrase de réveil dans le texte (tolère les petites erreurs de transcription).
// Retourne null si absente, sinon le texte SANS la phrase : ce qui suit, et aussi ce qui la précède,
// car on dit souvent le nom à la fin (« Ça va, Jarvis ? », « Quelle heure il est, Jarvis ? »).
// avantMax : au-delà de ce nombre de mots, ce qui vient avant la phrase est oublié
function trouverPhrase(texte, phrase, seuil = 0.72, avantMax = Infinity) {
  // chaque mot normalisé garde l'index du mot original d'où il vient
  const originaux = (texte || '').trim().split(/\s+/).filter(Boolean);
  const mots = [];
  originaux.forEach((o, idx) => normaliser(o).split(' ').filter(Boolean).forEach((m) => mots.push({ m, idx })));
  const cible = normaliser(phrase);
  const n = cible.split(' ').length;
  let meilleur = { score: 0, fin: -1 };
  const motsCible = cible.split(' ');
  for (const taille of [n, n + 1, n - 1]) {
    if (taille < 1) continue;
    for (let i = 0; i + taille <= mots.length; i++) {
      const fenetre = mots.slice(i, i + taille).map((x) => x.m);
      let score = ressemblance(fenetre.join(' '), cible);
      if (taille === n) {
        // chaque mot doit ressembler au mot attendu (« bonjour tout » ≠ « bonjour bob »)
        const pire = Math.min(...motsCible.map((m, j) => ressemblance(fenetre[j], m)));
        if (pire < 0.55) score = 0;
      } else if (score < 0.82) {
        score = 0; // mots collés ou séparés : on exige une ressemblance plus forte
      }
      if (score > meilleur.score) meilleur = { score, debut: i, fin: i + taille };
    }
  }
  if (meilleur.score < seuil) return null;
  // texte original autour de la phrase (avec ponctuation et accents)
  const avantMots = originaux.slice(0, mots[meilleur.debut].idx);
  const avant = avantMots.length > avantMax ? '' : avantMots.join(' ').replace(/[,;:\s]+$/, '');
  const apres = originaux.slice(mots[meilleur.fin - 1].idx + 1).join(' ');
  return (avant + ' ' + apres).replace(/^[,.!?;:\s]+/, '').trim();
}
// « Hey Jarvis », « Hé Jarvis », ou juste « Jarvis » (tolère « jarvisse », « djarvis »…). null si absent, sinon la suite.
const MOTS_APPEL = new Set(['hey', 'he', 'eh', 'hi', 'hello', 'ok', 'okay', 'allo', 'bonjour', 'bonsoir', 'salut', 'yo',
  'bon', 'ben', 'bien', 'la', 'dis', 'coudonc', 'alors', 'pis', 'euh', 'heu', 'hum']);
// couperAvant (en veille, ou juste réveillé) : ce qui précède le nom est souvent la vidéo ou une jasette dans la pièce.
// On garde « Ferme la musique, Jarvis », pas « C'est cool là, si tu étais capable dans l'agenda, Hey Jarvis ».
function trouverReveil(texte, couperAvant = false) {
  const avantMax = couperAvant ? 4 : Infinity;
  let r = trouverPhrase(texte, cfg.phraseReveil, 0.72, avantMax);
  if (r === null) r = trouverPhrase(texte, 'jarvis', 0.78, avantMax);
  if (r === null) return null;
  // « Allô Jarvis », « Ok là Jarvis » : juste un appel, pas une question
  return normaliser(r).split(' ').filter(Boolean).every((m) => MOTS_APPEL.has(m)) ? '' : r;
}
let reveilT = -1e9; // moment du dernier réveil (les mots « Hey Jarvis » qui arrivent ensuite sont enlevés de la question)
// Ce qu'on entend ressemble à ce que Jarvis dit en ce moment → c'est l'écho de sa voix
function estEcho(texte) {
  const mots = normaliser(texte).split(' ').filter(Boolean);
  if (!mots.length) return true;
  const motsBob = new Set(normaliser(texteEnCours).split(' '));
  const communs = mots.filter((m) => motsBob.has(m)).length;
  return communs / mots.length >= 0.5;
}
// « Arrête », « c'est bon », « ok ok » : seulement quand c'est (presque) tout ce qu'il dit.
// Dans une vraie phrase (« C'est bon, t'as fait ça avec quoi ? »), ce n'est pas un ordre d'arrêter.
function estStop(texte) {
  const t = normaliser(texte);
  if (nbMots(t) > 6) return false;
  if (/\b(musique|video|youtube|toune|chanson|minuteur|timer|chrono|rappel)\b/.test(t)) return false;
  return /\b(arrete|arretes|stop|stoppe|tais toi|chut|laisse faire|c est beau|c est bon|ok ok)\b/.test(t);
}

// La phrase de fin compte seulement si c'est (presque) tout ce qu'il a dit : « merci », « ok merci Jarvis »
function estPhraseFin(texte) {
  const t = normaliser(texte);
  const f = normaliser(cfg.phraseFin);
  if (!t) return false;
  const mots = t.split(' ');
  if (mots.length > f.split(' ').length + 3) return false;
  return t === f || t.includes(f) || ressemblance(t, f) > 0.8;
}

// ---------------------------------------------------------------
// Sons (petit carillon)
// ---------------------------------------------------------------
let audioCtx = null;
function carillon(monte = true) {
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  const notes = monte ? [660, 990] : [880, 520];
  notes.forEach((f, i) => {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t + i * 0.11);
    g.gain.linearRampToValueAtTime(0.12, t + i * 0.11 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.11 + 0.35);
    o.connect(g).connect(audioCtx.destination);
    o.start(t + i * 0.11); o.stop(t + i * 0.11 + 0.4);
  });
}

// ---------------------------------------------------------------
// Micro (niveau sonore pour l'orbe et l'onde)
// ---------------------------------------------------------------
let analyseur = null;
let donneesFreq = null;
let donneesTemps = null;
let niveauMicro = 0;

async function ouvrirMicro() {
  audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') await audioCtx.resume();
  const flux = await navigator.mediaDevices.getUserMedia({
    // Pas de suppression de bruit du navigateur : elle coupe la fin des phrases dites doucement
    audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true }
  });
  fluxMicro = flux;
  const source = audioCtx.createMediaStreamSource(flux);
  analyseur = audioCtx.createAnalyser();
  analyseur.fftSize = 512;
  analyseur.smoothingTimeConstant = 0.75;
  source.connect(analyseur);
  donneesFreq = new Uint8Array(analyseur.frequencyBinCount);
  donneesTemps = new Uint8Array(analyseur.fftSize);
}
function lireNiveauMicro() {
  if (!analyseur) return 0;
  analyseur.getByteTimeDomainData(donneesTemps);
  let s = 0;
  for (let i = 0; i < donneesTemps.length; i++) { const v = (donneesTemps[i] - 128) / 128; s += v * v; }
  const rms = Math.sqrt(s / donneesTemps.length);
  return Math.min(1, rms * 4.5);
}

// ---------------------------------------------------------------
// Écoute avec Whisper : on détecte quand il parle, puis on envoie la phrase
// au serveur qui la transcrit sur l'ordinateur.
// ---------------------------------------------------------------
let modeWhisper = false;      // true quand Whisper est prêt et choisi
let fluxMicro = null;
const vadSeuil = { actif: false, parle: false, preroll: [], paquets: [], silence: 0, voix: 0, bruit: 0.004, sortie: 0, voises: 0, pic: 0 };

// Détection de la voix avec Silero VAD (petit modèle d'IA open source) : il reconnaît la voix
// humaine même quand on parle doucement ou qu'on fait une pause, contrairement à un simple seuil de volume.
let micVad = null;
let silero = false;
async function ouvrirSilero() {
  if (!window.vad || !window.ort) return false;
  try {
    ort.env.wasm.wasmPaths = '/vad/';
    ort.env.wasm.numThreads = 1;
    micVad = await window.vad.MicVAD.new({
      model: 'v5',
      audioContext: audioCtx,
      getStream: async () => fluxMicro,
      pauseStream: async () => {},
      resumeStream: async (s) => s,
      baseAssetPath: '/vad/',
      onnxWASMBasePath: '/vad/',
      positiveSpeechThreshold: 0.5,
      negativeSpeechThreshold: 0.35,
      redemptionMs: Math.max(800, Number(cfg.silenceFinMs) || 900), // pause tolérée au milieu d'une phrase
      preSpeechPadMs: 400,
      minSpeechMs: 250,
      startOnLoad: true,
      onFrameProcessed: (probs, trame) => tramePourContinu(probs, trame),
      onSpeechStart: () => { paroleIgnoree = microCoupe; debutPhraseContinu(); if (ecouteActive()) debutParoleHumaine(); },
      onVADMisfire: () => { paroleIgnoree = false; abandonPhraseContinu(); journal('son', { silero: true, raison: 'trop court' }); finTranscription('', true); },
      onSpeechEnd: (audio) => {
        const duree = Math.round(audio.length / 16);
        // Phrase commencée pendant que le micro était coupé : jetée au complet, même si on l'a rallumé entre-temps
        if (!ecouteActive() || paroleIgnoree) { paroleIgnoree = false; return abandonPhraseContinu(); }
        const tropLongEnVeille = etat === 'veille' && duree > 9000;
        journal('son', { silero: true, duree_ms: duree, envoye: !tropLongEnVeille, etat });
        if (tropLongEnVeille) { abandonPhraseContinu(); return finTranscription('', true); }
        finPhraseContinu(audio);
      },
    });
    silero = true;
    journal('ecoute', { moteur: 'silero' });
    return true;
  } catch (e) {
    console.warn('Silero VAD indisponible', e);
    journal('ecoute', { moteur: 'seuil de volume', erreur: String(e && e.message || e) });
    return false;
  }
}
function ecouteActive() {
  return !(microCoupe || etat === 'off' || etat === 'muet' || (etat === 'veille' && !cfg.reveilVocal));
}
let paroleIgnoree = false; // la phrase en cours a été dite (en partie) micro coupé

// Bouton « Couper le micro » pendant une conversation. Le micro donne du silence (Silero, Whisper et
// l'animation n'entendent plus rien) et ce qu'on était en train de dire au moment de couper est jeté.
function appliquerMicro() {
  try { if (fluxMicro) fluxMicro.getAudioTracks().forEach((t) => { t.enabled = !microCoupe; }); } catch {}
}
function basculerMicro(couper) {
  if (couper === microCoupe || (couper && !EN_CONVERSATION.includes(etat))) return;
  microCoupe = couper;
  journal('micro', { coupe: couper, etat });
  if (couper) {
    if (continu.actif) paroleIgnoree = true;
    abandonPhraseContinu();
    continu.avant = [];
    vadSeuil.parle = false;
    vadSeuil.paquets = [];
    vadSeuil.preroll = [];
    clearTimeout(minuterieAnticipation);
    if (volumeBaisse) retablirVolume();
    $('entendu').classList.remove('visible');
  }
  appliquerMicro();
  // Rafraîchit textes et boutons sans changer d'état (garde « Je regarde ça… » pendant qu'il travaille)
  changerEtat(etat, etat === 'ecoute' ? undefined : $('statut').textContent);
  relancerFermetureAuto();
}

async function ouvrirCapture() {
  if (!audioCtx || !fluxMicro) return false;
  if (await ouvrirSilero()) { vadSeuil.actif = false; return true; }
  try {
    await audioCtx.audioWorklet.addModule('capture.js');
    const noeud = new AudioWorkletNode(audioCtx, 'capture-bob');
    audioCtx.createMediaStreamSource(fluxMicro).connect(noeud);
    const muet = audioCtx.createGain();
    muet.gain.value = 0;
    noeud.connect(muet).connect(audioCtx.destination);
    noeud.port.onmessage = (e) => paquetMicro(e.data);
    vadSeuil.actif = true;
    return true;
  } catch (e) {
    console.warn('Capture impossible', e);
    return false;
  }
}

function paquetMicro(p) {
  if (!vadSeuil.actif || !ecouteActive()) { vadSeuil.parle = false; return; }
  let s = 0;
  for (let i = 0; i < p.length; i++) s += p[i] * p[i];
  const rms = Math.sqrt(s / p.length);
  // Quand Jarvis parle, une partie de sa voix revient dans le micro : on monte le seuil
  const sortieBob = sourceCourante ? Math.max(0, niveauSortie()) / 3.5 : 0;
  vadSeuil.sortie += (sortieBob - vadSeuil.sortie) * 0.3;
  const seuil = Math.max(0.015, vadSeuil.bruit * 3) + 0.4 * vadSeuil.sortie;

  if (!vadSeuil.parle) {
    vadSeuil.preroll.push(p);
    if (vadSeuil.preroll.length > 15) vadSeuil.preroll.shift(); // garde 300 ms avant le début
    if (rms > seuil) vadSeuil.voix++;
    else { vadSeuil.voix = 0; if (!sourceCourante) vadSeuil.bruit = Math.min(0.05, vadSeuil.bruit * 0.995 + rms * 0.005); }
    if (vadSeuil.voix >= 5) {
      vadSeuil.parle = true;
      vadSeuil.paquets = vadSeuil.preroll.slice();
      vadSeuil.preroll = [];
      vadSeuil.silence = 0;
      vadSeuil.voises = vadSeuil.voix;
      vadSeuil.pic = rms;
      debutParoleHumaine();
    }
    return;
  }
  vadSeuil.paquets.push(p);
  if (rms > seuil) vadSeuil.voises++;
  vadSeuil.pic = Math.max(vadSeuil.pic, rms);
  if (rms < seuil * 0.8) vadSeuil.silence += 20; else vadSeuil.silence = 0;
  const duree = vadSeuil.paquets.length * 20;
  if (vadSeuil.silence >= (Number(cfg.silenceFinMs) || 700) || duree >= 20000) {
    vadSeuil.parle = false;
    const paquets = vadSeuil.paquets;
    vadSeuil.paquets = [];
    const voixMs = vadSeuil.voises * 20;
    // Trop peu de vraie voix (un coup de marteau, un clic) : on n'envoie pas à Whisper
    // En veille, on cherche juste « Bonjour Jarvis » : un long son (radio, télé, quelqu'un qui jase)
    // ou une file d'attente pleine ne sont pas envoyés, pour ne pas ralentir Whisper.
    const tropLongEnVeille = etat === 'veille' && duree > 9000;
    const fileChargee = etat === 'veille' && transcriptionsEnAttente >= 1;
    const garder = voixMs >= 300 && !tropLongEnVeille && !fileChargee;
    journal('son', { duree_ms: duree, voix_ms: voixMs, pic: +vadSeuil.pic.toFixed(3), seuil: +seuil.toFixed(3), envoye: garder,
      raison: tropLongEnVeille ? 'trop long en veille' : fileChargee ? 'file pleine' : voixMs < 300 ? 'trop court' : '', etat });
    if (garder) envoyerATranscrire(paquets);
    else finTranscription('', true);
  }
}

function debutParoleHumaine() {
  if (sourceCourante && (etat === 'parle' || etat === 'reflexion')) baisserVolume();
  if (etat === 'ecoute') clearTimeout(minuterieEnvoi); // il continue de parler : on attend la suite
  montrerEntendu('🎙️ J\'écoute…', true);
}

// Affiche ce que Jarvis a entendu (toujours, même en veille), pour voir la transcription
let minuterieEntendu = null;
function montrerEntendu(texte, enCours = false) {
  const el = $('entendu');
  el.textContent = texte;
  el.classList.toggle('en-cours', enCours);
  el.classList.add('visible');
  clearTimeout(minuterieEntendu);
  if (!enCours) minuterieEntendu = setTimeout(() => el.classList.remove('visible'), 7000);
}

// Les phrases sont transcrites dans l'ordre.
// « deja » : la transcription est déjà faite (ou en train) par Whisper en continu : pas de 2e calcul.
let fileTranscription = Promise.resolve();
let transcriptionsEnAttente = 0;
function envoyerATranscrire(paquets, deja = null) {
  const wav = deja ? null : versWav(paquets);
  const finParole = performance.now();
  transcriptionsEnAttente++;
  fileTranscription = fileTranscription.then(async () => {
    try {
      montrerEntendu('… transcription', true);
      const r = deja ? await deja
        : await (await fetch('/api/transcrire', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav })).json();
      transcriptionsEnAttente--;
      journal('continu.fin', { reutilise: !!deja, attente_ms: Math.round(performance.now() - finParole) });
      finTranscription(r.ok ? r.texte : '', false, r);
    } catch { transcriptionsEnAttente--; finTranscription(''); }
  });
}

// ---------------------------------------------------------------
// Whisper en continu : Jarvis transcrit PENDANT qu'il parle, au lieu d'attendre la fin.
// À chaque petite pause (0,3 s), tout ce qu'il a dit est transcrit et s'affiche. S'il ne dit rien
// d'autre ensuite, ce texte devient la phrase finale (aucun 2e calcul à la fin) et Claude commence
// à répondre pendant que Jarvis s'assure qu'il a fini de parler (Silero attend 0,8 s de silence).
// Sur un ordi lent (calculMs), on attend une pause un peu plus longue.
// ---------------------------------------------------------------
const continu = {
  actif: false,          // une phrase est en cours (entre le début et la fin de la parole)
  numero: 0,             // numéro de la phrase en cours
  avant: [],             // ~400 ms de son juste avant le début de la parole
  trames: [], ech: 0,    // son de la phrase depuis son début (16 kHz)
  derniereVoix: 0,       // position (en échantillons) de la dernière trame de voix
  silenceMs: 0,          // silence depuis la dernière trame de voix
  enCours: null,         // aperçu en train de se calculer : { promesse, numero, voix }
  resultat: null,        // dernier aperçu terminé de cette phrase : { r, voix }
  dernierEnvoi: 0,
  nbApercus: 0,
  calculMs: 1200,        // temps d'une transcription sur cet ordi (s'ajuste tout seul)
  echReveil: 0,          // en veille pendant la musique : où était la phrase au dernier aperçu de réveil
  reveilEnCours: false,  // un aperçu de réveil se calcule
  coupee: false,         // réveillé au milieu de la phrase : le début (la musique) a été enlevé
};
const SEUIL_VOIX = 0.35; // comme le seuil de fin de Silero : sous ce seuil, c'est du silence

function debutPhraseContinu() {
  continu.actif = true;
  continu.numero++;
  continu.trames = continu.avant;
  continu.avant = [];
  continu.ech = continu.trames.reduce((t, x) => t + x.length, 0);
  continu.derniereVoix = continu.ech;
  continu.silenceMs = 0;
  continu.resultat = null;
  continu.nbApercus = 0;
  continu.dernierEnvoi = performance.now();
  continu.echReveil = 0;
  continu.coupee = false;
}
function abandonPhraseContinu() {
  continu.actif = false;
  continu.numero++;
  continu.trames = [];
  continu.resultat = null;
  continu.coupee = false;
}

function tramePourContinu(probs, trame) {
  if (!trame || !modeWhisper || microCoupe || paroleIgnoree) return;
  const copie = trame.slice(); // Silero peut réutiliser son tampon
  if (!continu.actif) {
    continu.avant.push(copie);
    if (continu.avant.length > 13) continu.avant.shift(); // ~400 ms (trames de 32 ms)
    return;
  }
  continu.trames.push(copie);
  continu.ech += copie.length;
  if (probs && probs.isSpeech >= SEUIL_VOIX) {
    continu.derniereVoix = continu.ech;
    continu.silenceMs = 0;
    // Il parle encore : Jarvis ne commence pas sa réponse à voix haute avant qu'il ait fini
    if (etat === 'ecoute' || etat === 'reflexion') silenceJusqua = Math.max(silenceJusqua, performance.now() + 900);
  } else continu.silenceMs += copie.length / 16;

  if (etat === 'veille' && cfg.reveilVocal && musiqueActive()) { apercuReveil(); return; }

  // Un aperçu à chaque petite pause, quand la conversation écoute (pas en veille, pas pendant que Jarvis parle).
  // Pas d'aperçus réguliers pendant qu'il parle : mesuré, ils occupaient Whisper juste au moment où il finissait
  // sa phrase, et la phrase finale attendait derrière (plus lent qu'avant).
  if (etat !== 'ecoute' || continu.enCours || continu.ech > 16000 * 28) return;
  const pauseMs = continu.calculMs > 1500 ? 450 : 300; // ordi lent : on attend une vraie pause
  const dejaCouvert = continu.resultat && continu.resultat.voix >= continu.derniereVoix;
  if (continu.silenceMs >= pauseMs && !dejaCouvert) lancerApercu(true);
}

function lancerApercu(enPause) {
  const numero = continu.numero;
  const voix = continu.derniereVoix;
  const son = sonDeLaPhrase();
  continu.dernierEnvoi = performance.now();
  continu.nbApercus++;
  const debut = performance.now();
  const promesse = fetch('/api/transcrire?partiel=1', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: versWav([son]) })
    .then((x) => x.json())
    .catch(() => ({ ok: false }))
    .then((r) => {
      continu.calculMs = Math.round(continu.calculMs * 0.6 + (performance.now() - debut) * 0.4);
      if (continu.enCours && continu.enCours.promesse === promesse) continu.enCours = null;
      if (numero !== continu.numero || !r.ok) return r; // phrase finie ou annulée : finPhraseContinu s'en occupe
      continu.resultat = { r, voix };
      if (continu.actif && r.texte && etat === 'ecoute') {
        // Toujours rien dit depuis la pause : la phrase a l'air finie → Claude peut commencer d'avance
        anticipationWhisper = enPause && continu.derniereVoix <= voix;
        try { traiterParole('', r.texte); } finally { anticipationWhisper = false; }
      }
      return r;
    });
  continu.enCours = { promesse, numero, voix };
}

// En veille pendant la musique ou une vidéo : il n'y a presque jamais de pause, alors la transcription attendait
// la fin de 5 à 8 secondes de son avant de voir « Hey Jarvis ». On transcrit les 2,5 dernières secondes au fur
// et à mesure (une à la fois) : dès que « Jarvis » y est, il se réveille, et la phrase repart de cette fenêtre-là.
const FENETRE_REVEIL = 16000 * 2.5;
function apercuReveil() {
  if (continu.reveilEnCours || continu.ech < 16000 || continu.ech - continu.echReveil < 16000 * 0.8) return;
  const numero = continu.numero;
  const depuis = Math.max(0, continu.ech - FENETRE_REVEIL);
  continu.echReveil = continu.ech;
  continu.reveilEnCours = true;
  fetch('/api/transcrire?partiel=1', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: versWav([sonDeLaPhrase(depuis)]) })
    .then((x) => x.json())
    .catch(() => ({ ok: false }))
    .then((r) => {
      continu.reveilEnCours = false;
      if (numero !== continu.numero || etat !== 'veille' || !r.ok || !r.texte || trouverReveil(r.texte) === null) return;
      journal('reveil', { par: 'apercu', texte: r.texte });
      // Le son d'avant la fenêtre, c'est la musique : la phrase finale commence à la fenêtre
      let pos = 0;
      continu.trames = continu.trames.filter((t) => { pos += t.length; return pos > depuis; });
      const enleve = continu.ech - continu.trames.reduce((n, t) => n + t.length, 0);
      continu.ech -= enleve;
      continu.derniereVoix = Math.max(0, continu.derniereVoix - enleve);
      continu.resultat = null;
      continu.coupee = true;
      ouvrirConversation();
    });
}
function sonDeLaPhrase(depuis = 0) {
  const son = new Float32Array(continu.ech - depuis);
  let pos = 0, o = 0;
  for (const t of continu.trames) {
    const a = Math.max(0, depuis - pos);
    if (a < t.length) { son.set(t.subarray(a), o); o += t.length - a; }
    pos += t.length;
  }
  return son;
}

// Fin de la phrase (Silero) : on réutilise l'aperçu s'il couvre déjà tout ce qu'il a dit
function finPhraseContinu(audio) {
  if (continu.coupee) audio = sonDeLaPhrase(); // réveillé au milieu : seulement depuis « Hey Jarvis »
  const numero = continu.numero;
  const voix = continu.derniereVoix;
  const res = continu.resultat;
  const enCours = continu.enCours && continu.enCours.numero === numero ? continu.enCours : null;
  let deja = null;
  if (modeWhisper && continu.actif) {
    if (res && res.voix >= voix) deja = Promise.resolve(res.r);
    else if (enCours && enCours.voix >= voix) deja = enCours.promesse.then((r) => (r.ok ? r : transcrireSon(audio)));
  }
  journal('continu', { apercus: continu.nbApercus, reutilise: !!deja, calcul_ms: continu.calculMs });
  abandonPhraseContinu();
  if (deja) envoyerATranscrire(null, deja);
  else envoyerATranscrire([audio]);
}
function transcrireSon(audio) {
  return fetch('/api/transcrire', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: versWav([audio]) })
    .then((x) => x.json()).catch(() => ({ ok: false }));
}

function finTranscription(texte, ignore = false, r = null) {
  texte = (texte || '').trim();
  if (ignore) $('entendu').classList.remove('visible');
  else if (texte) montrerEntendu(`Entendu : « ${texte} »`);
  else montrerEntendu(r && r.rejet ? `Entendu : (ignoré${r.brut ? ' : « ' + r.brut + ' »' : ''})` : 'Entendu : (rien de clair)');
  if (!texte) { if (volumeBaisse) retablirVolume(); return; }
  const avant = jetonParole;
  traiterParole(texte, '');
  // reconnu comme l'écho de Jarvis ou du bruit : il continue normalement
  if (volumeBaisse && avant === jetonParole) retablirVolume();
}

function versWav(paquets) {
  const n = paquets.reduce((t, p) => t + p.length, 0);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const ecrire = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ecrire(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); ecrire(8, 'WAVE');
  ecrire(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  ecrire(36, 'data'); v.setUint32(40, n * 2, true);
  let o = 44;
  for (const p of paquets) for (let i = 0; i < p.length; i++) {
    const x = Math.max(-1, Math.min(1, p[i]));
    v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true); o += 2;
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// ---------------------------------------------------------------
// Reconnaissance vocale (Chrome / Edge)
// ---------------------------------------------------------------
const Reco = window.SpeechRecognition || window.webkitSpeechRecognition;
let reco = null;
let recoActive = false;
let recoDoitTourner = false;
let tamponFinal = '';
let minuterieEnvoi = null;
let minuterieFermeture = null;
const SUITE_SEC = 12;         // après une réponse, le temps qu'il attend une suite avant de retourner en veille
let attendSuite = false;     // Jarvis vient de répondre : ce qu'on dit maintenant est une suite, pas un nouvel appel
let minuterieOubli = null;   // en veille, oublie la conversation après le délai « Fermer après »
let reveilVisuel = false;

function creerReco() {
  reco = new Reco();
  reco.lang = cfg.langue || 'fr-CA';
  reco.continuous = true;
  reco.interimResults = true;
  reco.maxAlternatives = 1;

  reco.onstart = () => { recoActive = true; };
  reco.onend = () => {
    recoActive = false;
    if (recoDoitTourner) setTimeout(demarrerReco, 150);
  };
  let erreursReseau = [];
  reco.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      recoDoitTourner = false;
      avertir('Le micro est bloqué. Autorise le micro pour ce site dans Chrome (icône à gauche de l\'adresse).');
    } else if (e.error === 'network') {
      // Edge a parfois un petit raté réseau passager : on avertit seulement si ça se répète
      const t = performance.now();
      erreursReseau = erreursReseau.filter((x) => t - x < 30000);
      erreursReseau.push(t);
      journal('reco.reseau', { nb: erreursReseau.length });
      if (erreursReseau.length >= 3) avertir('La reconnaissance vocale a besoin d\'Internet.');
    } else if (e.error === 'audio-capture') {
      avertir('Aucun micro trouvé.');
    }
    // 'no-speech' et 'aborted' sont normaux : on redémarre tout seul
  };
  reco.onresult = (e) => {
    if (microCoupe) return;
    let interim = '';
    let final = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const alt = e.results[i][0];
      const t = alt.transcript;
      if (e.results[i].isFinal) {
        // Mots « fantômes » : une phrase courte dont le navigateur n'est pas sûr = bruit ou écho
        const conf = typeof alt.confidence === 'number' ? alt.confidence : 0;
        if (conf > 0 && conf < 0.5 && nbMots(t) <= 3) {
          journal('fantome', { texte: t, confiance: +conf.toFixed(2), etat });
          clearTimeout(minuterieAnticipation);
          // si Jarvis avait déjà commencé à répondre à ces mots-là, on annule
          if (speculation && normaliser(speculation.texte).endsWith(normaliser(t))) {
            speculation = null; annulerQuestion(); passerEnEcoute();
          }
          continue;
        }
        final += t + ' ';
      } else interim += t + ' ';
    }
    if (!final.trim() && !interim.trim()) return;
    const entendu = (final + ' ' + interim).trim();
    if ((etat === 'ecoute' || etat === 'reflexion') && !(performance.now() - finParoleT < 3000 && estEcho(entendu))) {
      silenceJusqua = performance.now() + pausePour(entendu);
    }
    traiterParole(final.trim(), interim.trim());
  };
}

function demarrerReco() {
  if (!reco || recoActive || !recoDoitTourner) return;
  try { reco.start(); } catch { /* déjà démarré */ }
}
function arreterReco() {
  recoDoitTourner = false;
  if (reco && recoActive) { try { reco.abort(); } catch {} }
}
// Le micro écoute tout le temps une fois Jarvis activé (même quand il réfléchit ou parle)
function ecouteSelonEtat() {
  // En veille avec « Hey Jarvis » : le détecteur sur l'ordi ET la reconnaissance du navigateur écoutent ensemble ;
  // le premier des deux qui entend « Jarvis » réveille (beaucoup plus fiable qu'un seul)
  if (!ecouteActive() || modeWhisper) arreterReco();
  else { recoDoitTourner = true; demarrerReco(); }
  majReveil();
}

// ---------------------------------------------------------------
// « Hey Jarvis » : détecteur de mot de réveil sur l'ordinateur (openWakeWord, voir reveil.js)
// ---------------------------------------------------------------
// generation : change chaque fois qu'il se remet à attendre « Hey Jarvis » (un calcul d'avant ne compte plus)
const reveil = { actif: false, chargement: null, detecteur: null, ctx: null, noeud: null, file: [], occupe: false, dernier: 0, tampon: [],
  ecoutait: false, generation: 0 };
async function chargerReveil() {
  if (reveil.chargement) return reveil.chargement;
  reveil.chargement = (async () => {
    try {
      if (!window.ort || !window.DetecteurReveil) throw new Error('modules absents');
      ort.env.wasm.wasmPaths = '/vad/';
      ort.env.wasm.numThreads = 1;
      const d = new DetecteurReveil(ort);
      await d.charger({ mel: '/reveil/melspectrogram.onnx', empreinte: '/reveil/embedding_model.onnx', modele: '/reveil/hey_jarvis_v0.1.onnx' });
      reveil.detecteur = d;
      const flux = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true, channelCount: 1 } });
      reveil.ctx = new AudioContext({ sampleRate: 16000 });
      await reveil.ctx.audioWorklet.addModule('/reveil-capture.js');
      const source = reveil.ctx.createMediaStreamSource(flux);
      reveil.noeud = new AudioWorkletNode(reveil.ctx, 'capture-reveil');
      reveil.noeud.port.onmessage = (e) => recevoirSonReveil(e.data);
      source.connect(reveil.noeud);
      reveil.actif = true;
      journal('reveil.pret', {});
      return true;
    } catch (e) {
      journal('reveil.echec', { erreur: String(e && e.message || e) });
      reveil.actif = false;
      return false;
    }
  })();
  return reveil.chargement;
}
function recevoirSonReveil(f32) {
  if (!(etat === 'veille' && cfg.reveilVocal)) { reveil.tampon = []; return; }
  for (let i = 0; i < f32.length; i++) reveil.tampon.push(f32[i]);
  while (reveil.tampon.length >= 1280) {
    const bloc = new Int16Array(1280);
    for (let i = 0; i < 1280; i++) bloc[i] = Math.max(-32768, Math.min(32767, Math.round(reveil.tampon[i] * 32767)));
    reveil.tampon.splice(0, 1280);
    if (reveil.file.length < 8) reveil.file.push(bloc); // ordi trop lent : on saute des blocs plutôt que d'accumuler du retard
  }
  traiterFileReveil();
}
async function traiterFileReveil() {
  if (reveil.occupe) return;
  reveil.occupe = true;
  try {
    while (reveil.file.length) {
      const generation = reveil.generation;
      const score = await reveil.detecteur.bloc(reveil.file.shift());
      if (generation !== reveil.generation) continue; // un bloc d'avant la remise à neuf
      const musique = musiqueActive();
      // Musique : un « Hey Jar… » probable baisse le son 3 s, pour que la suite s'entende mieux
      if (musique && score >= 0.12) reveil.baisseJusqua = performance.now() + 3000;
      if (score >= 0.2 && score < (musique ? 0.3 : 0.4)) reveil.presque = Math.max(reveil.presque || 0, score);
      else if (reveil.presque && score < 0.05) { journal('reveil.presque', { score: +reveil.presque.toFixed(3), musique }); reveil.presque = 0; }
      if (score >= (musique ? 0.3 : 0.4) && performance.now() - reveil.dernier > 2500 && etat === 'veille') {
        reveil.dernier = performance.now();
        reveil.file = [];
        journal('reveil', { par: 'detecteur', score: +score.toFixed(3) });
        ouvrirConversation();
      }
    }
  } catch (e) { journal('reveil.erreur', { erreur: String(e && e.message || e) }); }
  reveil.occupe = false;
}
function majReveil() {
  if (!reveil.ctx) return;
  const ecoute = etat === 'veille' && cfg.reveilVocal && reveil.actif;
  // Il se remet à attendre « Hey Jarvis » : il repart à neuf, sans les blocs entendus avant
  if (ecoute && !reveil.ecoutait) { reveil.detecteur.recommencer(); reveil.file = []; reveil.tampon = []; reveil.generation++; }
  reveil.ecoutait = ecoute;
  if (ecoute && reveil.ctx.state === 'suspended') reveil.ctx.resume().catch(() => {});
  if (!ecoute && reveil.ctx.state === 'running') reveil.ctx.suspend().catch(() => {});
}

const nbMots = (t) => normaliser(t).split(' ').filter(Boolean).length;

function afficherLui(texte) {
  $('ligneLui').textContent = texte;
  $('ligneLui').classList.remove('ouverte');
  $('ligneLui').classList.add('visible');
}

function traiterParole(final, interim) {
  // --- Jarvis attend qu'on l'appelle ---
  if (etat === 'veille' && !cfg.reveilVocal) return; // pas de mot de réveil : on attend le bouton
  if (etat === 'veille') {
    if (interim && !final && trouverReveil(interim) !== null) {
      journal('reveil', { par: 'navigateur', texte: interim });
      ouvrirConversation(); // tout de suite : la suite de sa phrase devient la question
      return;
    }
    if (!final) return;
    const reste = trouverReveil(final, true);
    reveilVisuel = false;
    if (reste === null) return;
    journal('reveil', { par: 'navigateur', texte: final });
    ouvrirConversation();
    if (nbMots(reste) >= 2) {
      tamponFinal = reste;
      afficherLui(reste);
      programmerEnvoi(delaiEnvoi());
    }
    return;
  }

  if (etat === 'ecoute' && performance.now() - reveilT < 8000) {
    if (final) { const r = trouverReveil(final, true); if (r !== null) final = r; }
    if (interim) { const r = trouverReveil(interim, true); if (r !== null) interim = r; }
  }
  const t = final || interim;
  if (!t) return;

  // --- Jarvis réfléchit ou parle : est-ce qu'on lui coupe la parole ? ---
  if (etat === 'reflexion' || etat === 'parle') {
    if (estEcho(t)) return;                        // c'est sa propre voix dans les haut-parleurs
    // Question envoyée d'avance : est-ce que la phrase finale est la même ?
    if (speculation) {
      const actuelle = (speculation.base + ' ' + t).trim();
      if (normaliser(actuelle) === normaliser(speculation.texte)) {
        if (final) { journal('anticipation', { resultat: 'bonne' }); speculation = null; }
        return; // pareil : Jarvis continue avec la réponse déjà commencée
      }
      // Il a continué ou changé sa phrase : on jette le brouillon
      journal('anticipation', { resultat: 'changée', avant: speculation.texte, apres: actuelle });
      const base = speculation.base;
      speculation = null;
      annulerQuestion();
      passerEnEcoute();
      if (final) {
        if (estPhraseFin(final)) return fermerConversation('phrase de fin : ' + final);
        tamponFinal = (base + ' ' + final).trim();
        afficherLui(tamponFinal);
        programmerEnvoi(delaiEnvoi());
      } else {
        tamponBase = base;
        afficherLui(actuelle);
      }
      return;
    }
    if (final && estPhraseFin(final)) return fermerConversation('phrase de fin : ' + final);
    if (estStop(t)) { annulerQuestion(); passerEnEcoute(); return; }
    if (nbMots(t) < 2 && !final) return;           // un bruit, un « euh »

    // Pendant la réflexion : il précise ou corrige sa question → on garde les deux.
    // Pendant qu'il parle : c'est une nouvelle question.
    const base = etat === 'reflexion' ? questionCourante : '';
    annulerQuestion();
    passerEnEcoute();
    tamponBase = base;
    if (final) {
      tamponFinal = (base + ' ' + final).trim();
      afficherLui(tamponFinal);
      programmerEnvoi(delaiEnvoi());
    } else {
      afficherLui((base + ' ' + interim).trim());
    }
    $('ligneBob').classList.remove('visible');
    return;
  }

  // --- Conversation ouverte : il parle ---
  if (etat === 'ecoute') {
    // juste après que Jarvis a parlé, la fin de sa phrase peut encore être entendue
    if (performance.now() - finParoleT < 3000 && estEcho(t)) return;
    relancerFermetureAuto();
    if (interim) {
      afficherLui((tamponFinal || tamponBase) + ' ' + interim);
      $('ligneBob').classList.remove('visible');
      if (minuterieEnvoi) programmerEnvoi(800); // il parle encore : on attend
      // Envoi anticipé : si ses mots ne changent plus pendant un instant, on commence déjà.
      // Whisper en continu : seulement quand l'aperçu a été pris pendant une pause et que la phrase a l'air finie.
      clearTimeout(minuterieAnticipation);
      if (!modeWhisper || anticipationWhisper) {
        const base = tamponFinal || tamponBase;
        const texte = (base + ' ' + interim).trim();
        const suspendue = modeWhisper && MOTS_SUSPENDUS.test(normaliser(texte));
        minuterieAnticipation = setTimeout(() => {
          if (etat !== 'ecoute' || nbMots(texte) < 2 || estPhraseFin(texte) || suspendue) return;
          clearTimeout(minuterieEnvoi);
          speculation = { texte, base };
          journal('anticipation', { envoyee: texte, whisper: modeWhisper });
          poserQuestion(texte, { anticipee: true });
        }, modeWhisper ? 0 : Math.max(650, pauseMs() - 1500));
      }
    }
    if (final) {
      clearTimeout(minuterieAnticipation);
      if (!tamponFinal && tamponBase) tamponFinal = tamponBase;
      tamponFinal = (tamponFinal + ' ' + final).trim();
      tamponBase = '';
      afficherLui(tamponFinal);
      // Whisper : une phrase qui finit sur « et… », « pis… », « euh… » → il cherche ses mots, on lui laisse le temps
      programmerEnvoi(modeWhisper && MOTS_SUSPENDUS.test(normaliser(tamponFinal)) ? 1200 : delaiEnvoi());
    }
  }
}
let tamponBase = ''; // début de phrase gardé quand il coupe Jarvis pendant la réflexion
// Pause : Jarvis attend ce silence après le dernier mot avant de parler (on peut réfléchir en parlant)
let silenceJusqua = 0;
const pauseMs = () => Math.max(0.5, Math.min(8, Number(cfg && cfg.pauseSec) || 3)) * 1000;
// Pause intelligente : plus longue si la phrase finit sur « et… », « pis… », « euh… » (il cherche ses mots),
// plus courte si elle a l'air finie (question, « merci », phrase complète avec un point).
const MOTS_SUSPENDUS = /\b(et|pis|puis|mais|ou|donc|euh+|heu+|hum+|genre|comme|le|la|les|l|un|une|des|du|de|d|à|a|au|aux|pour|avec|que|qui|quoi|si|sur|dans|parce|mon|ma|mes|ton|ta|son|sa|ce|cette|en|ben|faque|fait que|là)$/;
function pausePour(texte) {
  const base = pauseMs();
  const brut = String(texte || '').trim();
  const t = normaliser(brut);
  if (!t) return base;
  if (MOTS_SUSPENDUS.test(t)) return base * 1.6;
  if (/[?.!]$/.test(brut) && nbMots(t) >= 3) return Math.max(1200, base * 0.6);
  return base;
}
let speculation = null;          // question envoyée avant la fin de sa phrase : { texte, base }
let minuterieAnticipation = null;
let anticipationWhisper = false; // l'aperçu Whisper vient d'une pause : on peut répondre d'avance

const delaiEnvoi = () => (modeWhisper ? 150 : 100);
function programmerEnvoi(delai) {
  clearTimeout(minuterieEnvoi);
  minuterieEnvoi = setTimeout(() => {
    minuterieEnvoi = null;
    const texte = tamponFinal.trim();
    tamponFinal = '';
    tamponBase = '';
    if (!texte) return;
    if (estPhraseFin(texte)) return fermerConversation('phrase de fin : ' + texte);
    poserQuestion(texte);
  }, delai);
}

function relancerFermetureAuto() {
  clearTimeout(minuterieFermeture);
  const s = cfg.reveilVocal ? (Number(cfg.fermetureAutoSec) || 0) : 0;
  // Micro coupé : on se parle entre nous, ça peut durer. La conversation reste ouverte au moins 10 minutes,
  // puis se ferme (micro rallumé, Jarvis attend « Hey Jarvis ») au cas où on aurait oublié de le rallumer.
  // Une vidéo attend en pause qu'on parle : s'il ne dit rien, elle repart vite (fausse alerte de « Hey Jarvis »)
  let videoEnPause = false;
  try { videoEnPause = lecteur.mode === 'grand' && lecteur.pauseParJarvis; } catch {} // lecteur est déclaré plus bas
  // Après une réponse, il attend une suite quelques secondes seulement (sinon la jasette dans la pièce devient
  // une question), puis il se remet à attendre « Hey Jarvis » sans oublier la conversation.
  const pause = attendSuite && !microCoupe;
  const delai = microCoupe ? Math.max(s, 600) : videoEnPause ? Math.min(s, 10) : pause ? Math.min(s, SUITE_SEC) : s;
  if (s > 0 && etat === 'ecoute') {
    minuterieFermeture = setTimeout(function fin() {
      if (etat !== 'ecoute') return;
      // Il est en train de parler (la transcription n'est pas encore arrivée) : on ne lui coupe pas la parole
      if (continu.actif || vadSeuil.parle || transcriptionsEnAttente > 0) { minuterieFermeture = setTimeout(fin, 2000); return; }
      if (pause) mettreEnVeille(`${delai} s sans suite`);
      else fermerConversation(`${delai} s sans parler${microCoupe ? ' (micro coupé)' : ''}`);
    }, delai * 1000);
  }
}

// Jarvis attend « Hey Jarvis » en gardant la conversation (une question de suite marche encore).
// Elle est oubliée après le délai « Fermer après » des réglages, comme si elle avait été fermée.
function mettreEnVeille(raison) {
  journal('veille', { raison });
  clearTimeout(minuterieFermeture);
  carillon(false);
  changerEtat('veille');
  clearTimeout(minuterieOubli);
  const s = Number(cfg.fermetureAutoSec) || 0;
  if (s > 0) minuterieOubli = setTimeout(() => { if (etat === 'veille') fermerConversation(`${s} s en veille`); }, s * 1000);
}

// ---------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------
let idQuestion = 0;          // une question annulée ou remplacée ne parle plus
let questionCourante = '';
let controleur = null;       // pour annuler la demande en cours

function ouvrirConversation() {
  reveilT = performance.now();
  attendSuite = false;
  clearTimeout(minuterieOubli);
  carillon(true);
  orbe.flash = 1;
  $('ligneLui').classList.remove('visible');
  $('ligneBob').classList.remove('visible');
  changerEtat('ecoute');
  relancerFermetureAuto();
}

function passerEnEcoute(apresReponse = false) {
  attendSuite = apresReponse;
  changerEtat('ecoute');
  relancerFermetureAuto();
}

function annulerQuestion() {
  idQuestion++;
  if (controleur) { try { controleur.abort(); } catch {} controleur = null; }
  arreterParole();
}

function fermerConversation(raison = '?') {
  journal('fermeture', { raison });
  speculation = null;
  clearTimeout(minuterieAnticipation);
  annulerQuestion();
  clearTimeout(minuterieFermeture);
  clearTimeout(minuterieEnvoi);
  tamponFinal = '';
  tamponBase = '';
  fetch('/api/nouvelle-conversation', { method: 'POST' }).catch(() => {});
  carillon(false);
  $('ligneLui').classList.remove('visible');
  $('ligneBob').classList.remove('visible');
  changerEtat('veille');
}

const MESSAGES_ERREUR = {
  limite: 'Plus de crédits pour l\'instant. Ça va revenir tantôt.',
  connexion: 'Je suis pas connecté. Il faut refaire la connexion sur l\'ordinateur.',
  'claude-absent': 'Claude est pas installé sur cet ordinateur.',
  'codex-absent': 'ChatGPT est pas installé sur cet ordinateur.',
  reseau: 'J\'ai pas d\'Internet en ce moment.',
};

// Pendant la musique : « arrête la musique », « pause », « plus fort »… se font tout de suite, sans Claude
function musiqueActive() { return !!(lecteur.yt && !$('lecteur').hidden); }
function commandeMusiqueLocale(texte) {
  if (!musiqueActive()) return null;
  const t = normaliser(texte).replace(/\b(hey|he|eh|ok|jarvis|s il te plait|stp)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  // « Change de toune », « avance à 5 minutes et 30 secondes » (commandes-musique.js) : des phrases complètes, jamais deux demandes
  const c = commandeDeLecteur(t);
  if (c) return c;
  if (nbMots(t) > 7 || /\b(et|pis|puis|apres|ensuite)\b/.test(t)) return null; // une 2e demande : Claude s'en occupe
  if (/\b(parle|parles|voix)\b/.test(t)) return null; // « parle plus fort » : sa voix, pas la musique
  // « Ferme Facebook » pendant la musique, c'est pour l'ordi : on arrête seulement si rien d'autre n'est nommé
  const autreChose = t.replace(/\b(arrete|arretes|stop|stoppe|ferme|fermes|coupe|coupes|eteins|enleve|ote|la|le|les|l|ca|ça|tout|musique|toune|chanson|video|youtube|son)\b/g, '').trim();
  if (/\b(arrete|arretes|stop|stoppe|ferme|fermes|coupe|coupes|eteins|enleve|ote)\b/.test(t) && !/\b(pas|minuteur|timer|rappel|alarme)\b/.test(t) && !autreChose) return 'arreter';
  if (/\b(pause|attends)\b/.test(t)) return 'pause';
  if (/\b(reprends|continue|remets|repars|play)\b/.test(t)) return 'reprendre';
  if (/\b(plus fort|monte|augmente)\b/.test(t)) return 'plus fort';
  if (/\b(moins fort|baisse|diminue)\b/.test(t)) return 'moins fort';
  return null;
}
function faireCommandeMusique(c, texte) {
  journal('musique.locale', { commande: c, texte });
  afficherLui(texte);
  if (c === 'arreter') arreterLecteur();
  else commandeLecteur(c);
  // Jarvis retourne attendre « Hey Jarvis » (la musique, elle, continue sauf si on l'a arrêtée)
  mettreEnVeille('commande de musique');
}

async function poserQuestion(texte, { anticipee = false } = {}) {
  const cm = !anticipee && commandeMusiqueLocale(texte);
  if (cm) { annulerQuestion(); return faireCommandeMusique(cm, texte); }
  if (!anticipee) speculation = null;
  clearTimeout(minuterieAnticipation);
  annulerQuestion();
  clearTimeout(minuterieFermeture);
  const maQuestion = idQuestion;
  questionCourante = texte;
  controleur = new AbortController();
  afficherLui(texte);
  $('ligneBob').textContent = '';
  $('ligneBob').classList.remove('visible');
  $('cerveau').textContent = '';
  $('activite').innerHTML = '';
  changerEtat('reflexion');
  commencerParole();

  let dit = '';
  fermerApres = false;
  pasPourMoi = false;
  // Une suite dite sans « Jarvis » : le cerveau peut juger que ce n'était pas pour lui (on se parlait entre nous)
  const suite = attendSuite && trouverReveil(texte) === null;
  const traiterEvenement = (ev) => {
    if (maQuestion !== idQuestion) return;
    if (ev.type === 'attente') {
      changerEtat('reflexion', 'Je regarde ça…');
      direPhrase(ev.texte, 'attente');
    } else if (ev.type === 'outil') {
      montrerActivite(ev);
    } else if (ev.type === 'action') {
      if (ev.genre === 'pas-pour-moi') { pasPourMoi = true; journal('pas-pour-moi', { texte }); return; }
      executerAction(ev);
      if (ev.genre === 'youtube' && (ev.liste || []).length) fermerApres = true;
    } else if (ev.type === 'phrase') {
      dit = (dit + ' ' + ev.texte).trim();
      $('ligneBob').textContent = dit;
      $('ligneBob').classList.add('visible');
      majDebordeReponse();
      direPhrase(ev.texte, 'reponse', ev.vitesse);
    } else if (ev.type === 'fin') {
      if (ev.affichage) majEcran(ev.affichage);
      const r = $('activite').querySelector('.requete');
      if (r && r.textContent.startsWith('✏️')) r.remove(); // le canvas est prêt
      if (ev.cerveau && ev.cerveau !== 'local') setTimeout(verifierCredits, 1500);
      if (ev.cerveau) {
        $('cerveau').textContent = ev.cerveau === 'local' ? `Jarvis · instantané · ${ev.duree} s`
          : `${ev.cerveau === 'claude' ? 'Claude' : 'ChatGPT'} · ${ev.mode === 'rapide' ? 'rapide' : 'complet'} · ${ev.duree} s`;
      }
      if (!ev.ok) {
        const msg = MESSAGES_ERREUR[ev.erreur] || 'Oups, j\'ai eu un problème. Peux-tu répéter ?';
        // Le détail technique s'affiche en petit (pas lu à voix haute) pour pouvoir le corriger
        if (ev.detail) $('cerveau').textContent = `Erreur : ${ev.detail}`;
        $('ligneBob').textContent = msg;
        $('ligneBob').classList.add('visible');
        direPhrase(msg);
      }
    }
  };

  try {
    const rep = await fetch('/api/demander', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      // musique : ce qui joue dans Jarvis, pour « c'est quoi qui joue ? ». app : ce qui est ouvert à l'écran.
      body: JSON.stringify({ texte, minuteurs: minuteurs.filter((m) => !m.sonne), musique: titreEnCours(), app: etatApp(), suite }), signal: controleur.signal
    });
    const lecteur = rep.body.getReader();
    const dec = new TextDecoder();
    let tampon = '';
    for (;;) {
      const { value, done } = await lecteur.read();
      if (done) break;
      tampon += dec.decode(value, { stream: true });
      let i;
      while ((i = tampon.indexOf('\n')) >= 0) {
        const ligne = tampon.slice(0, i).trim();
        tampon = tampon.slice(i + 1);
        if (ligne) { try { traiterEvenement(JSON.parse(ligne)); } catch {} }
      }
    }
  } catch (e) {
    if (maQuestion !== idQuestion) return; // annulée : normal
    traiterEvenement({ type: 'fin', ok: false, erreur: 'serveur' });
  }
  if (maQuestion !== idQuestion) return;
  controleur = null;
  finirParole();
  await attendreFinParole();
  if (maQuestion !== idQuestion || !(etat === 'parle' || etat === 'reflexion')) return;
  // La musique joue : on ferme la conversation pour ne pas transcrire les paroles des chansons.
  // Une vidéo mise en pause pendant qu'on parlait : elle repart.
  if (fermerApres || lecteur.pauseParJarvis) mettreEnVeille('musique lancée'); // le bouton reprend la conversation
  else if (pasPourMoi) mettreEnVeille('pas pour lui');
  else passerEnEcoute(true);
}

// Ce que le gros modèle fait pendant qu'il travaille : recherche, sites consultés, canvas
function montrerActivite(ev) {
  const zone = $('activite');
  if (ev.genre === 'recherche' && ev.texte) {
    let r = zone.querySelector('.requete');
    if (!r) { r = document.createElement('span'); r.className = 'requete'; zone.prepend(r); }
    r.textContent = `🔎 ${ev.texte}`;
  } else if (ev.genre === 'site' && ev.domaine) {
    if ([...zone.querySelectorAll('.puce-site')].some((p) => p.dataset.d === ev.domaine)) return;
    const p = document.createElement('span');
    p.className = 'puce-site';
    p.dataset.d = ev.domaine;
    p.innerHTML = `<img alt="" src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(ev.domaine)}&sz=64">${ev.domaine}`;
    zone.appendChild(p);
  } else if (ev.genre === 'canvas') {
    if (!zone.querySelector('.requete')) {
      const r = document.createElement('span'); r.className = 'requete'; zone.prepend(r);
    }
    zone.querySelector('.requete').textContent = '✏️ Je prépare le canvas…';
  }
}

// ---------------------------------------------------------------
// Voix de Jarvis : file de phrases, dites au fur et à mesure
// ---------------------------------------------------------------
// Voix locale/en ligne via le serveur ; sinon voix du navigateur.
let voixLocaleDispo = false;
let whisperDispo = false;
let parleNiveau = 0;      // animation quand la voix du navigateur parle
let jetonParole = 0;      // change à chaque nouvelle parole : les anciennes s'arrêtent
let sourceCourante = null;
let sortie = null;        // { gain, analyseur, donnees }
let texteEnCours = '';    // tout ce que Jarvis dit pour cette réponse (pour reconnaître l'écho)
let fileParole = [];
let lectureEnCours = false;
let fluxFini = true;
let attenteFin = [];
let reglagesParole = null;

const forceVoix = () => Math.min(2, Math.max(0.2, Number(cfg && cfg.volumeVoix) || 1));
function preparerSortie() {
  if (sortie || !audioCtx) return;
  const gain = audioCtx.createGain();
  gain.gain.value = forceVoix();
  const analyseur = audioCtx.createAnalyser();
  analyseur.fftSize = 512;
  gain.connect(analyseur);
  analyseur.connect(audioCtx.destination);
  sortie = { gain, analyseur, donnees: new Uint8Array(analyseur.fftSize) };
}

let finParoleT = 0; // moment où Jarvis a fini de parler (l'écho peut arriver un peu après)
function arreterParole() {
  if (lectureEnCours || sourceCourante) finParoleT = performance.now();
  jetonParole++;
  speechSynthesis.cancel();
  if (sourceCourante) { try { sourceCourante.stop(); } catch {} sourceCourante = null; }
  fileParole = [];
  lectureEnCours = false;
  fluxFini = true;
  parleNiveau = 0;
  retablirVolume();
  const a = attenteFin; attenteFin = [];
  a.forEach((f) => f());
}

function commencerParole(reglages = null) {
  arreterParole();
  texteEnCours = '';
  fluxFini = false;
  reglagesParole = reglages;
}

let erreurVoix = '';          // pourquoi la voix d'Antoine n'a pas marché (affiché une fois)
let erreurVoixMontree = false;
function sonDe(texte, r) {
  if (!voixLocaleDispo || !audioCtx || r.voixBob === 'navigateur') return Promise.resolve(null);
  const demander = (voixBob) => fetch('/api/voix', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ texte, voixBob, vitesse: r.vitesseVoix })
  })
    .then(async (x) => {
      if (x.ok) { erreurVoix = ''; return x.arrayBuffer(); }
      try { erreurVoix = (await x.json()).erreur || 'inconnue'; } catch { erreurVoix = 'inconnue'; }
      if (String(voixBob).startsWith('edge:')) {
        journal('voix.erreur', { erreur: erreurVoix });
        if (!erreurVoixMontree) { erreurVoixMontree = true; avertir(`La voix d'Antoine ne marche pas : ${erreurVoix}`); }
      }
      return null;
    })
    .then((b) => (b ? audioCtx.decodeAudioData(b) : null))
    .catch(() => null);
  return demander(r.voixBob).then((son) => {
    // voix en ligne indisponible (pas d'Internet ?) : voix hors ligne
    if (!son && String(r.voixBob).startsWith('edge:')) return demander('piper:fr_FR-tom-medium:0');
    return son;
  });
}

// Ajoute une phrase : sa voix se prépare tout de suite, elle sera dite à son tour
function direPhrase(texte, genre = 'reponse', vitesse = 0) {
  texte = nettoyerPourVoix(texte);
  if (!texte) return;
  const r = vitesse ? { ...(reglagesParole || cfg), vitesseVoix: vitesse } : reglagesParole || cfg;
  texteEnCours += ' ' + texte;
  fileParole.push({ texte, genre, son: sonDe(texte, r), jeton: jetonParole, reglages: r });
  if (!lectureEnCours) lireFile();
}

async function lireFile() {
  lectureEnCours = true;
  const monJeton = jetonParole;
  const r = reglagesParole || cfg;
  while (fileParole.length && monJeton === jetonParole) {
    const item = fileParole.shift();
    const tampon = await item.son;
    const reglagesItem = item.reglages || r;
    if (monJeton !== jetonParole) return;
    while (etat === 'reflexion' && performance.now() < silenceJusqua) {
      await new Promise((ok) => setTimeout(ok, 100));
      if (monJeton !== jetonParole) return;
    }
    if (etat === 'reflexion' && item.genre === 'reponse') changerEtat('parle');
    if (tampon) {
      preparerSortie();
      await new Promise((fin) => {
        const src = audioCtx.createBufferSource();
        src.buffer = tampon;
        src.connect(sortie.gain);
        src.onended = () => { if (sourceCourante === src) sourceCourante = null; fin(); };
        sourceCourante = src;
        src.start();
      });
    } else {
      await direNavigateur(item.texte, reglagesItem, monJeton);
    }
  }
  if (monJeton !== jetonParole) return;
  lectureEnCours = false;
  finParoleT = performance.now();
  verifierFinParole();
}

function direNavigateur(texte, r, monJeton) {
  return new Promise((resolve) => {
    if (monJeton !== jetonParole) return resolve();
    const u = new SpeechSynthesisUtterance(texte);
    if (voixChoisie) u.voice = voixChoisie;
    u.lang = voixChoisie ? voixChoisie.lang : (cfg.langue || 'fr-CA');
    u.rate = Number(r.vitesseVoix) || 1;
    u.volume = Math.min(1, forceVoix());
    u.onstart = () => { parleNiveau = 0.6; };
    u.onboundary = () => { parleNiveau = 0.75 + Math.random() * 0.25; };
    u.onend = () => { parleNiveau = 0; resolve(); };
    u.onerror = () => { parleNiveau = 0; resolve(); };
    speechSynthesis.speak(u);
  });
}

function finirParole() { fluxFini = true; verifierFinParole(); }
function verifierFinParole() {
  if (fluxFini && !lectureEnCours && !fileParole.length) {
    const a = attenteFin; attenteFin = [];
    a.forEach((f) => f());
  }
}
function attendreFinParole() {
  return new Promise((resolve) => { attenteFin.push(resolve); verifierFinParole(); });
}

// Dire un texte complet (tests, messages)
async function parler(texte, { reglages = null } = {}) {
  commencerParole(reglages);
  for (const p of decouper(texte)) direPhrase(p);
  finirParole();
  await attendreFinParole();
}

function decouper(texte) {
  return texte.match(/[^.!?;\n]+[.!?;]*|\n/g)?.map((s) => s.trim()).filter((s) => /[a-z0-9]/i.test(s)) || [texte];
}

function nettoyerPourVoix(t) {
  return (t || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\[\s*GROS\s*\]/gi, '')
    .replace(/\[\s*(MUSIQUE|VID[EÉ]O|LECTEUR|MINUTEUR|RAPPEL|ANNULER|RETENIR|OUBLIER|CALENDRIER|SON|OUVRIR|FERMER|APP|LISTE|VOIX|[EÉ]COLE)[^\]]*\]/gi, '')
    .replace(/[*_#>]+/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function niveauSortie() {
  if (!sortie || !sourceCourante) return -1;
  sortie.analyseur.getByteTimeDomainData(sortie.donnees);
  let s = 0;
  for (let i = 0; i < sortie.donnees.length; i++) { const v = (sortie.donnees[i] - 128) / 128; s += v * v; }
  return Math.min(1, Math.sqrt(s / sortie.donnees.length) * 3.5);
}

// ---------------------------------------------------------------
// Couper Jarvis tout de suite : dès qu'on entend quelqu'un parler par-dessus,
// sa voix baisse ; si les mots reconnus ne sont pas son écho, il se tait.
// ---------------------------------------------------------------
let tempsVoixHumaine = 0;
let volumeBaisse = false;
let momentBaisse = 0;
let sortieLissee = 0;

function baisserVolume() {
  if (!sortie || volumeBaisse) return;
  volumeBaisse = true;
  momentBaisse = performance.now();
  sortie.gain.gain.setTargetAtTime(0.15 * forceVoix(), audioCtx.currentTime, 0.03);
}
function retablirVolume() {
  if (!sortie || !volumeBaisse) return;
  volumeBaisse = false;
  sortie.gain.gain.setTargetAtTime(forceVoix(), audioCtx.currentTime, 0.08);
}
function surveillerInterruption(dt) {
  if (modeWhisper) return; // avec Whisper, c'est la détection de voix qui baisse le volume
  if (microCoupe) { tempsVoixHumaine = 0; if (volumeBaisse) retablirVolume(); return; } // on se parle entre nous
  const bobParle = !!sourceCourante;
  const s = bobParle ? Math.max(0, niveauSortie()) : 0;
  sortieLissee += (s - sortieLissee) * Math.min(1, dt * 10);
  if (!bobParle) { tempsVoixHumaine = 0; if (volumeBaisse) retablirVolume(); return; }
  // Le micro annule déjà l'écho ; ce qui reste de la voix de Jarvis monte avec son volume
  const seuil = 0.16 + 0.6 * sortieLissee;
  if (niveauMicro > seuil) tempsVoixHumaine += dt; else tempsVoixHumaine = Math.max(0, tempsVoixHumaine - dt * 2);
  if (tempsVoixHumaine > 0.15) baisserVolume();
  // fausse alerte (pas de mots reconnus) : on remonte le volume
  if (volumeBaisse && performance.now() - momentBaisse > 1600 && tempsVoixHumaine === 0) retablirVolume();
}

function listerVoix() {
  const toutes = speechSynthesis.getVoices();
  const fr = toutes.filter((v) => v.lang && v.lang.toLowerCase().startsWith('fr'));
  return fr.length ? fr : toutes;
}
function choisirVoix() {
  const voix = listerVoix();
  voixChoisie =
    voix.find((v) => v.name === cfg.voix) ||
    // Edge a les mêmes voix québécoises en ligne : on prend celle choisie dans les réglages (ex. Antoine)
    voix.find((v) => v.lang === 'fr-CA' && /online|natural/i.test(v.name) &&
      v.name.toLowerCase().includes(String(cfg.voixBob || '').replace(/^edge:fr-CA-|Neural$/g, '').toLowerCase() || '§')) ||
    voix.find((v) => v.lang === 'fr-CA' && /natural|neural|premium|enhanced|amélioré/i.test(v.name)) ||
    voix.find((v) => v.lang === 'fr-CA') ||
    voix.find((v) => v.lang && v.lang.startsWith('fr')) ||
    null;
}
speechSynthesis.onvoiceschanged = () => { if (cfg) { choisirVoix(); remplirVoix(); } };

// ---------------------------------------------------------------
// Musique et vidéos (YouTube) — le son baisse quand on parle à Jarvis
// ---------------------------------------------------------------
let fermerApres = false;
let pasPourMoi = false; // le cerveau a jugé que la phrase ne lui était pas adressée : il ne dit rien et retourne en veille
// mode : 'mini' pour la musique, qui enchaîne les tounes ; 'grand' pour une vidéo, qui s'arrête à la fin.
// historique : les tounes jouées, pour « celle d'avant ». tour : celles déjà jouées depuis le début du tour (aléatoire).
// ratees : les vidéos que YouTube refuse de jouer dans Jarvis.
// pauseParJarvis : la vidéo s'est mise en pause parce qu'on parle à Jarvis ; elle repart quand il a fini.
// debut : où commencer la vidéo qui s'en vient (« … pis avance-la à 5 minutes ») ; enRoute : elle n'a pas encore commencé.
const lecteur = { yt: null, pret: false, liste: [], i: 0, requete: '', volume: 70, applique: -1,
  mode: 'mini', aleatoire: false, historique: [], tour: new Set(), ratees: new Set(), pauseParJarvis: false, pauseA: 0,
  debut: 0, enRoute: false };
let promesseApiYT = null;
function chargerApiYT() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (!promesseApiYT) {
    promesseApiYT = new Promise((ok, ko) => {
      window.onYouTubeIframeAPIReady = () => ok();
      const sc = document.createElement('script');
      sc.src = 'https://www.youtube.com/iframe_api';
      sc.onerror = () => { promesseApiYT = null; ko(new Error('api')); };
      document.head.appendChild(sc);
      setTimeout(() => ko(new Error('délai')), 12000);
    });
  }
  return promesseApiYT;
}
function ouvrirSurYoutube(requete) {
  journal('youtube.navigateur', { requete });
  fetch('/api/ouvrir', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(requete) }) }).catch(() => {});
}
async function jouerYoutube(ev) {
  lecteur.liste = ev.liste || [];
  lecteur.requete = ev.requete || '';
  lecteur.mode = ev.mode === 'grand' ? 'grand' : 'mini';
  lecteur.aleatoire = !!ev.aleatoire;
  lecteur.historique = []; lecteur.tour = new Set(); lecteur.ratees = new Set(); lecteur.pauseParJarvis = false;
  lecteur.i = lecteur.aleatoire ? Math.floor(Math.random() * lecteur.liste.length) : 0;
  if (!lecteur.liste.length) return ouvrirSurYoutube(lecteur.requete);
  lecteur.debut = Number(ev.debut) || 0;
  lecteur.enRoute = true;
  if (lecteur.debut) { // « mets-la à 5 minutes » : une vidéo qui se rend là
    const assezLongue = lecteur.liste.findIndex((v) => !v.duree || v.duree > lecteur.debut + 30);
    if (assezLongue >= 0) lecteur.i = assezLongue;
  }
  $('lecteur').classList.toggle('grand', lecteur.mode === 'grand');
  $('lecteurTitre').textContent = lecteur.requete;
  $('lecteur').hidden = false;
  try { await chargerApiYT(); } catch { arreterLecteur(); return ouvrirSurYoutube(lecteur.requete); }
  chargerVideo();
}
// La toune d'après : la suivante dans la liste, ou une pas encore jouée en aléatoire. Au bout, on recommence.
// null : YouTube refuse de jouer toutes les vidéos de la liste.
function indexSuivant() {
  const jouables = lecteur.liste.map((v, k) => k).filter((k) => !lecteur.ratees.has(k));
  if (!jouables.length) return null;
  if (!lecteur.aleatoire) return jouables.find((k) => k > lecteur.i) ?? jouables[0];
  let restantes = jouables.filter((k) => !lecteur.tour.has(k) && k !== lecteur.i);
  if (!restantes.length) { // toutes jouées : un nouveau tour, sans reprendre tout de suite celle qui vient de jouer
    lecteur.tour = new Set();
    restantes = jouables.length > 1 ? jouables.filter((k) => k !== lecteur.i) : jouables;
  }
  return restantes[Math.floor(Math.random() * restantes.length)];
}
function allerA(i) {
  if (i === null) { arreterLecteur(); return ouvrirSurYoutube(lecteur.requete); }
  lecteur.i = i;
  chargerVideo();
}
// Où commencer la vidéo choisie : jamais après sa fin
function debutDansLaVideo() {
  const v = lecteur.liste[lecteur.i];
  return v && v.duree ? Math.min(lecteur.debut, Math.max(0, v.duree - 5)) : lecteur.debut;
}
function chargerVideo() {
  const v = lecteur.liste[lecteur.i];
  $('lecteurTitre').textContent = v.titre || lecteur.requete;
  journal('youtube', { id: v.id, titre: v.titre, essai: lecteur.i });
  if (lecteur.yt && lecteur.pret) { lecteur.yt.loadVideoById({ videoId: v.id, startSeconds: debutDansLaVideo() }); return; }
  if (!$('lecteurVideo')) { const d = document.createElement('div'); d.id = 'lecteurVideo'; $('lecteurCorps').appendChild(d); }
  lecteur.yt = new YT.Player('lecteurVideo', {
    videoId: v.id, width: '100%', height: '100%',
    playerVars: { autoplay: 1, rel: 0, playsinline: 1, origin: location.origin, start: Math.floor(debutDansLaVideo()) },
    events: {
      onReady: (e) => {
        lecteur.pret = true; lecteur.applique = -1; ajusterVolumeLecteur();
        if (lecteur.debut) e.target.seekTo(debutDansLaVideo(), true); // demandé pendant que le lecteur se préparait
        e.target.playVideo();
      },
      // Vidéo qui refuse d'être jouée dans Jarvis : on passe à une autre
      onError: () => { lecteur.ratees.add(lecteur.i); allerA(indexSuivant()); },
      onStateChange: (e) => {
        $('btnLecteurPause').textContent = e.data === YT.PlayerState.PLAYING ? '⏸' : '▶';
        if (e.data === YT.PlayerState.PLAYING) {
          lecteur.enRoute = false; lecteur.debut = 0; // la suivante commence au début
          if (lecteur.historique[lecteur.historique.length - 1] !== lecteur.i) lecteur.historique.push(lecteur.i);
          lecteur.tour.add(lecteur.i);
        }
        if (e.data === YT.PlayerState.ENDED && lecteur.mode === 'mini') allerA(indexSuivant());
      },
    },
  });
}
// « Celle d'avant » : la toune jouée juste avant ; s'il n'y en a pas, celle-ci recommence
function tounePrecedente() {
  if (lecteur.historique.length < 2) { if (lecteur.yt && lecteur.pret) lecteur.yt.seekTo(0, true); return; }
  lecteur.historique.pop();
  allerA(lecteur.historique[lecteur.historique.length - 1]);
}
function titreEnCours() {
  const v = musiqueActive() && lecteur.liste[lecteur.i];
  return v ? v.titre || lecteur.requete : '';
}
function arreterLecteur() {
  try { if (lecteur.yt) lecteur.yt.destroy(); } catch {}
  lecteur.yt = null; lecteur.pret = false; lecteur.pauseParJarvis = false; lecteur.enRoute = false; lecteur.debut = 0;
  $('lecteur').hidden = true;
  $('lecteur').classList.remove('grand', 'plein');
  $('lecteurCorps').innerHTML = '<div id="lecteurVideo"></div>';
}
function ajusterVolumeLecteur() {
  if (window.jarvisRetire) return;
  if (!lecteur.yt || !lecteur.pret || !lecteur.yt.setVolume) return;
  const onLuiParle = etat === 'ecoute' || etat === 'reflexion' || etat === 'parle' || !!sourceCourante || lectureEnCours;
  const occupe = onLuiParle || performance.now() < (reveil.baisseJusqua || 0);
  if (lecteur.mode === 'grand') { // une vidéo : pause pendant qu'on parle à Jarvis (on ne manque rien), puis elle repart
    let etatYT = -1;
    try { etatYT = lecteur.yt.getPlayerState(); } catch {}
    if (onLuiParle && (etatYT === YT.PlayerState.PLAYING || etatYT === YT.PlayerState.BUFFERING)) {
      lecteur.pauseParJarvis = true;
      lecteur.pauseA = performance.now();
      try { lecteur.yt.pauseVideo(); } catch {}
      if (etat === 'ecoute') relancerFermetureAuto();
    } else if (!onLuiParle && lecteur.pauseParJarvis) {
      // L'état du lecteur arrive en retard : juste après la pause, il dit encore « joue ».
      // On relance jusqu'à ce qu'il joue vraiment.
      if (etatYT === YT.PlayerState.ENDED || (etatYT === YT.PlayerState.PLAYING && performance.now() - lecteur.pauseA > 1000)) lecteur.pauseParJarvis = false;
      else if (etatYT !== YT.PlayerState.PLAYING) { try { lecteur.yt.playVideo(); } catch {} }
    }
  }
  const v = occupe ? Math.min(12, lecteur.volume) : lecteur.volume;
  if (v !== lecteur.applique) { lecteur.applique = v; try { lecteur.yt.setVolume(v); } catch {} }
}
setInterval(ajusterVolumeLecteur, 300);
const VITESSES_YT = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const POUR_UNE_VIDEO = /^(reculer|avancer|aller|debut|plus lent|plus vite|vitesse normale|plein ecran|quitter plein ecran)/;
const enMinutes = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function commandeLecteur(c) {
  // La vidéo qu'on vient de demander se prépare encore : elle commencera là
  const saut = c.match(/^(?:aller|avancer) (\d+)$/);
  if (saut && lecteur.enRoute) {
    lecteur.debut = Number(saut[1]);
    if (lecteur.yt && lecteur.pret) lecteur.yt.seekTo(debutDansLaVideo(), true);
    return montrerEntendu(`⏩ À ${enMinutes(debutDansLaVideo())}`);
  }
  if (!musiqueActive()) {
    if (c === 'plein ecran' && ecranVisible) return PARTIES_APP.canvas.agrandir(); // pas de vidéo : le canvas
    if (c === 'quitter plein ecran') return PARTIES_APP.canvas.reduire();
    if (POUR_UNE_VIDEO.test(c)) return montrerEntendu('🎬 Aucune vidéo ne joue');
    return commandeAutreLecteur(c === 'en arriere' ? 'precedente' : c);
  }
  if (c === 'stop') return arreterLecteur();
  if (c === 'en arriere') c = lecteur.mode === 'grand' ? 'reculer 10' : 'precedente'; // une vidéo recule ; la musique revient à la toune d'avant
  if (c === 'plein ecran') { $('lecteur').classList.add('grand', 'plein'); return; }
  if (c === 'quitter plein ecran') { $('lecteur').classList.remove('plein'); return; }
  if (c === 'suivante') return allerA(indexSuivant());
  if (c === 'precedente') return tounePrecedente();
  if (!lecteur.yt || !lecteur.pret) return;
  const deplacement = c.match(/^(reculer|avancer) (\d+)$/);
  if (deplacement) {
    const ici = lecteur.yt.getCurrentTime() || 0;
    const ou = Math.max(0, ici + (deplacement[1] === 'reculer' ? -1 : 1) * Number(deplacement[2]));
    lecteur.yt.seekTo(ou, true);
    const n = Number(deplacement[2]);
    return montrerEntendu(`${deplacement[1] === 'reculer' ? '⏪' : '⏩'} ${n < 60 ? `${n} secondes` : n % 60 ? enMinutes(n) : `${n / 60} minute${n > 60 ? 's' : ''}`}`);
  }
  const aller = c.match(/^aller (\d+)$/);
  if (aller) { // « mets-la à 5 minutes » ; plus loin que la fin : juste avant la fin
    const fin = lecteur.yt.getDuration() || 0;
    const ou = fin ? Math.min(Number(aller[1]), Math.max(0, fin - 3)) : Number(aller[1]);
    lecteur.yt.seekTo(ou, true);
    return montrerEntendu(`⏩ À ${enMinutes(ou)}`);
  }
  if (c === 'debut') { lecteur.yt.seekTo(0, true); return montrerEntendu('⏮ Au début'); }
  if (c === 'plus lent' || c === 'plus vite' || c === 'vitesse normale') {
    const ici = VITESSES_YT.indexOf(lecteur.yt.getPlaybackRate()) >= 0 ? VITESSES_YT.indexOf(lecteur.yt.getPlaybackRate()) : 3;
    const v = c === 'vitesse normale' ? 1 : VITESSES_YT[Math.min(VITESSES_YT.length - 1, Math.max(0, ici + (c === 'plus vite' ? 1 : -1)))];
    lecteur.yt.setPlaybackRate(v);
    return montrerEntendu(v === 1 ? '▶ Vitesse normale' : `${v < 1 ? '🐢' : '🐇'} Vitesse ${String(v).replace('.', ',')} ×`);
  }
  if (c === 'aleatoire' || c === 'ordre') {
    lecteur.aleatoire = c === 'aleatoire';
    lecteur.tour = new Set([lecteur.i]);
    return montrerEntendu(lecteur.aleatoire ? '🔀 En aléatoire' : '➡️ Dans l\'ordre');
  }
  if (!lecteur.yt || !lecteur.pret) return;
  if (c === 'pause') { lecteur.pauseParJarvis = false; lecteur.yt.pauseVideo(); } // il reste en pause après la réponse
  // Une vidéo repart quand Jarvis a fini de parler (sinon elle couvrirait sa réponse)
  else if (c === 'reprendre' && lecteur.mode === 'grand' && etat !== 'veille') lecteur.pauseParJarvis = true;
  else if (c === 'reprendre') lecteur.yt.playVideo();
  else if (c === 'plus fort') lecteur.volume = Math.min(100, lecteur.volume + 20);
  else if (c === 'moins fort') lecteur.volume = Math.max(10, lecteur.volume - 20);
  lecteur.applique = -1;
  ajusterVolumeLecteur();
}
// Le lecteur de Jarvis ne joue pas : la commande va à Spotify ou au lecteur qui joue sur l'ordi
async function commandeAutreLecteur(c) {
  try {
    const r = await fetch('/api/ordi/musique', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commande: c }) }).then((x) => x.json());
    if (r.affiche) montrerEntendu(r.affiche);
    else if (!r.fait && r.lecteurs && (c === 'aleatoire' || c === 'ordre')) montrerEntendu('🔀 Ce lecteur-là ne fait pas l\'aléatoire');
    else if (!r.fait) montrerEntendu('🎵 Rien ne joue sur l\'ordi');
    else if (c === 'aleatoire' || c === 'ordre') montrerEntendu(c === 'aleatoire' ? '🔀 En aléatoire' : '➡️ Dans l\'ordre');
  } catch (e) {
    journal('musique.ordi.erreur', { commande: c, erreur: e.message });
  }
}
$('btnLecteurFermer').onclick = () => arreterLecteur();
$('btnLecteurTaille').onclick = () => { // en plein écran : revient à la vidéo en grand
  if ($('lecteur').classList.contains('plein')) $('lecteur').classList.remove('plein');
  else $('lecteur').classList.toggle('grand');
};
$('btnLecteurSuivante').onclick = () => commandeLecteur('suivante');
$('btnLecteurPause').onclick = () => {
  if (!lecteur.yt || !lecteur.pret) return;
  if (lecteur.yt.getPlayerState() === 1) lecteur.yt.pauseVideo(); else lecteur.yt.playVideo();
};

// ---------------------------------------------------------------
// Minuteurs et rappels — restent même si la page est rechargée
// ---------------------------------------------------------------
let minuteurs = [];
function sauverMinuteurs() { try { localStorage.setItem('jarvis-minuteurs', JSON.stringify(minuteurs)); } catch {} }
try { minuteurs = JSON.parse(localStorage.getItem('jarvis-minuteurs') || '[]').filter((m) => m.fin > Date.now() - 60000); } catch { minuteurs = []; }
function ajouterMinuteur(fin, libelle, genre) {
  const id = (genre === 'rappel' ? 'r' : 'm') + Math.random().toString(36).slice(2, 6); // court : Jarvis s'en sert pour corriger
  minuteurs.push({ id, fin, libelle: libelle || '', genre });
  sauverMinuteurs();
  dessinerMinuteurs();
}
function enleverMinuteur(id) {
  minuteurs = minuteurs.filter((m) => m.id !== id);
  sauverMinuteurs();
  dessinerMinuteurs();
}
function texteRestant(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const d = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${d(m)}:${d(sec)}` : `${m}:${d(sec)}`;
}
function dessinerMinuteurs() {
  const zone = $('minuteurs');
  zone.innerHTML = '';
  for (const m of minuteurs) {
    const el = document.createElement('div');
    el.className = 'minuteur' + (m.sonne ? ' sonne' : '');
    el.dataset.id = m.id;
    const icone = m.genre === 'rappel' ? '🔔' : '⏱';
    const autreJour = new Date(m.fin).toDateString() !== new Date().toDateString();
    const temps = m.genre === 'rappel' && !m.sonne
      ? (autreJour ? new Date(m.fin).toLocaleDateString('fr-CA', { weekday: 'short' }) + ' ' : '') +
        new Date(m.fin).toLocaleTimeString('fr-CA', { hour: '2-digit', minute: '2-digit' })
      : (m.sonne ? 'Terminé' : texteRestant(m.fin - Date.now()));
    el.innerHTML = `<span>${icone}</span>${m.libelle ? '<span class="nom"></span>' : ''}<span class="temps">${temps}</span><button title="Enlever">✕</button>`;
    if (m.libelle) el.querySelector('.nom').textContent = m.libelle;
    el.querySelector('button').onclick = () => enleverMinuteur(m.id);
    zone.appendChild(el);
  }
}
function bip() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const t0 = audioCtx.currentTime;
    for (let i = 0; i < 6; i++) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = i % 2 ? 1320 : 990;
      const t = t0 + Math.floor(i / 2) * 0.55 + (i % 2) * 0.16;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      o.connect(g).connect(audioCtx.destination);
      o.start(t); o.stop(t + 0.16);
    }
  } catch {}
}
function sonnerMinuteur(m) {
  m.sonne = true;
  sauverMinuteurs();
  dessinerMinuteurs();
  journal('minuteur.fini', { libelle: m.libelle, genre: m.genre });
  bip();
  const texte = m.genre === 'rappel'
    ? `Rappel : ${m.libelle || 'c\'est l\'heure'}.`
    : `Le minuteur${m.libelle ? ' pour ' + m.libelle : ''} est fini.`;
  setTimeout(() => {
    if (lectureEnCours || etat === 'reflexion') direPhrase(texte, 'attente');
    else parler(texte);
  }, 1800);
  setTimeout(() => enleverMinuteur(m.id), 60000); // la pastille orange reste une minute
}
setInterval(() => {
  if (window.jarvisRetire) return;
  const maintenant = Date.now();
  for (const m of minuteurs) if (!m.sonne && m.fin <= maintenant) sonnerMinuteur(m);
  for (const el of $('minuteurs').querySelectorAll('.minuteur')) {
    const m = minuteurs.find((x) => x.id === el.dataset.id);
    if (m && !m.sonne && m.genre !== 'rappel') el.querySelector('.temps').textContent = texteRestant(m.fin - maintenant);
  }
}, 250);
dessinerMinuteurs();

// Ce que Jarvis demande de faire (musique, minuteur, rappel)
function executerAction(ev) {
  journal('action', { genre: ev.genre, commande: ev.commande, requete: ev.requete, nb: (ev.liste || []).length });
  if (ev.genre === 'youtube') jouerYoutube(ev);
  else if (ev.genre === 'lecteur') commandeLecteur(ev.commande);
  else if (ev.genre === 'minuteur') {
    if (ev.stop) {
      const dernier = [...minuteurs].reverse().find((m) => m.genre === 'minuteur');
      if (dernier) enleverMinuteur(dernier.id);
    } else if (ev.secondes > 0) ajouterMinuteur(Date.now() + ev.secondes * 1000, ev.libelle, 'minuteur');
  } else if (ev.genre === 'rappel' && ev.heure) {
    const [h, mi] = ev.heure.split(':').map(Number);
    const d = ev.date ? new Date(`${ev.date}T00:00:00`) : new Date();
    d.setHours(h, mi, 0, 0);
    if (!ev.date && d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
    ajouterMinuteur(d.getTime(), ev.texte, 'rappel');
  } else if (ev.genre === 'annuler' && ev.id) {
    enleverMinuteur(ev.id);
  } else if (ev.genre === 'memoire' && ev.texte) {
    montrerEntendu(ev.oubli ? `🗑️ Oublié : ${ev.texte}` : `📌 Retenu : ${ev.texte}`);
  } else if (ev.genre === 'calendrier') {
    ouvrirCalendrier(ev);
    if (ev.titre) montrerEntendu(`📅 ${ev.titre} : ${quandCourt(ev)}`);
  } else if (ev.genre === 'ordi' && ev.texte) {
    montrerEntendu(ev.texte);
  } else if (ev.genre === 'app') {
    actionApp(ev);
  } else if (ev.genre === 'reglages' && ev.reglages) { // « parle moins vite », « change de voix » : dès la phrase suivante
    const voixAvant = cfg.voixBob;
    Object.assign(cfg, ev.reglages);
    if (cfg.voixBob !== voixAvant) choisirVoix();
    if (sortie && !volumeBaisse) sortie.gain.gain.setTargetAtTime(forceVoix(), audioCtx.currentTime, 0.05);
  }
}

// ---------------------------------------------------------------
// Écran (diagrammes, documents)
// ---------------------------------------------------------------
let ecranVisible = false;
let versionEcran = 0;
let ecranInitialise = false;
let fichierAffiche = '';
let listeCanvas = [];

function titreDe(f) { return f.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '); }

let ongletSpecial = null; // { cle, titre } : une conversation ou la mémoire ouverte dans le canvas
function afficherDansCanvas(fichier, version, url = null, titre = null) {
  fichierAffiche = fichier;
  ongletSpecial = url ? { cle: fichier, titre } : null;
  $('ecranCadre').src = url || ('/ecran/' + encodeURIComponent(fichier) + '?v=' + (version || Date.now()));
  $('ecran').hidden = false;
  ecranVisible = true;
  document.body.classList.add('avec-ecran');
  dessinerOnglets();
}
function dessinerOnglets() {
  const zone = $('onglets');
  zone.innerHTML = '';
  let liste = listeCanvas.length ? listeCanvas.slice() : (fichierAffiche && !ongletSpecial ? [{ fichier: fichierAffiche }] : []);
  if (ongletSpecial) liste = [{ fichier: ongletSpecial.cle, titre: ongletSpecial.titre, special: true }, ...liste];
  for (const it of liste) {
    const b = document.createElement('button');
    b.className = 'onglet' + (it.fichier === fichierAffiche ? ' actif' : '');
    b.textContent = it.titre || titreDe(it.fichier);
    if (it.special) { b.onclick = () => {}; zone.appendChild(b); continue; }
    b.title = it.fichier;
    b.onclick = () => afficherDansCanvas(it.fichier, it.date);
    zone.appendChild(b);
  }
}
// Le serveur dit ce que Jarvis veut montrer ; un nouveau contenu ouvre le canvas tout seul
function majEcran(a) {
  if (!a) return;
  listeCanvas = a.liste || [];
  // Au démarrage, un canvas d'une session précédente ne se rouvre pas tout seul (il reste dans les onglets / le bouton)
  if (!ecranInitialise) {
    ecranInitialise = true;
    if (a.fichier && Date.now() - a.version > 120000) { versionEcran = a.version; return; }
  }
  if (a.fichier && a.version !== versionEcran) {
    versionEcran = a.version;
    afficherDansCanvas(a.fichier, a.version);
  } else if (ecranVisible) {
    dessinerOnglets();
  }
}
function cacherEcran() {
  $('ecran').hidden = true;
  ecranVisible = false;
  document.body.classList.remove('avec-ecran', 'canvas-plein');
}
setInterval(async () => {
  try { majEcran(await (await fetch('/api/ecran')).json()); } catch {}
}, 2000);
$('btnFermerEcran').onclick = () => cacherEcran();
$('btnAgrandir').onclick = () => document.body.classList.toggle('canvas-plein');

// Glisser la séparation pour élargir ou rétrécir le canvas
(() => {
  const racine = document.documentElement;
  try { const l = localStorage.getItem('bob-largeur-canvas'); if (l) racine.style.setProperty('--largeur-canvas', l); } catch {}
  $('poignee').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    document.body.classList.add('redimension');
    const bouger = (ev) => {
      const vw = Math.min(80, Math.max(30, ((window.innerWidth - ev.clientX) / window.innerWidth) * 100));
      racine.style.setProperty('--largeur-canvas', vw.toFixed(1) + 'vw');
    };
    const lacher = () => {
      document.body.classList.remove('redimension');
      window.removeEventListener('pointermove', bouger);
      window.removeEventListener('pointerup', lacher);
      try { localStorage.setItem('bob-largeur-canvas', racine.style.getPropertyValue('--largeur-canvas')); } catch {}
    };
    window.addEventListener('pointermove', bouger);
    window.addEventListener('pointerup', lacher);
  });
})();

// ---------------------------------------------------------------
// Historique des conversations et mémoire
// ---------------------------------------------------------------
async function ouvrirHistorique() {
  const zone = $('listeConversations');
  zone.innerHTML = '<div class="vide">Chargement…</div>';
  $('voileHistorique').hidden = false;
  let liste = [];
  try { liste = (await (await fetch('/api/conversations')).json()).conversations || []; } catch {}
  zone.innerHTML = liste.length ? '' : '<div class="vide">Aucune conversation encore. Elles apparaîtront ici après ta première conversation avec Jarvis.</div>';
  for (const c of liste) {
    const ligne = document.createElement('div');
    ligne.className = 'conv';
    ligne.innerHTML = `<div class="conv-texte"><div class="conv-titre"></div><div class="conv-date"></div></div>
      <button class="secondaire voir">Voir</button><button class="primaire reprendre">Reprendre</button>`;
    ligne.querySelector('.conv-titre').textContent = c.titre;
    ligne.querySelector('.conv-date').textContent = c.date;
    ligne.querySelector('.voir').onclick = () => {
      $('voileHistorique').hidden = true;
      afficherDansCanvas('conv:' + c.fichier, 0, '/conversations/' + encodeURIComponent(c.fichier), '💬 ' + c.titre.slice(0, 30));
    };
    ligne.querySelector('.reprendre').onclick = async () => {
      $('voileHistorique').hidden = true;
      const r = await (await fetch('/api/conversations/reprendre', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fichier: c.fichier })
      })).json();
      if (!r.ok) return avertir('Impossible de reprendre cette conversation.');
      if (etat === 'off') await activer();
      if (etat === 'veille' || etat === 'muet') ouvrirConversation();
      afficherLui(`On reprend : « ${r.titre} »`);
    };
    zone.appendChild(ligne);
  }
}
$('btnHistorique').onclick = ouvrirHistorique;
$('btnFermerHistorique').onclick = () => ($('voileHistorique').hidden = true);
$('btnMemoire').onclick = () => {
  $('voileHistorique').hidden = true;
  afficherDansCanvas('memoire', 0, '/memoire?v=' + Date.now(), '🧠 Mémoire de Jarvis');
};
// Le canvas rouvre ce qu'il montrait, sinon le dernier document de Jarvis
async function ouvrirCanvas() {
  try {
    const a = await (await fetch('/api/ecran')).json();
    listeCanvas = a.liste || [];
    const f = fichierAffiche || a.fichier || (listeCanvas[0] && listeCanvas[0].fichier);
    if (f) afficherDansCanvas(f);
    else avertir('Le canvas est vide. Demande à Jarvis de te montrer quelque chose.');
  } catch {}
}
$('btnCanvas').onclick = () => (ecranVisible ? cacherEcran() : ouvrirCanvas());

// ---------------------------------------------------------------
// Calendrier (calendrier.html, ouvert dans le canvas)
// ---------------------------------------------------------------
const jourTexte = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function ouvrirCalendrier({ vue = '', date = '', id = '' } = {}) {
  const p = new URLSearchParams();
  if (vue) p.set('vue', vue);
  if (date) p.set('date', date);
  if (id) p.set('id', id);
  afficherDansCanvas('calendrier', 0, '/calendrier.html?' + p, '📅 Calendrier');
  majProchain();
}
$('btnCalendrier').onclick = () => (ecranVisible && fichierAffiche === 'calendrier' ? cacherEcran() : ouvrirCalendrier());
$('prochain').onclick = () => ouvrirCalendrier({ vue: 'liste' });

// ---------------------------------------------------------------
// Jarvis contrôle son app à la voix. Les parties et leurs noms sont dans commandes-app.js ;
// ici, ce que fait chaque action. Une partie ajoutée là-bas a besoin de ses actions ici.
// ---------------------------------------------------------------
const pageDuCanvas = () => { try { return $('ecranCadre').contentWindow; } catch { return null; } };
function defilerCanvas(vers) {
  const w = pageDuCanvas();
  if (!w) return;
  const el = w.document.scrollingElement || w.document.documentElement;
  const haut = vers === 'debut' ? 0 : vers === 'fin' ? el.scrollHeight : el.scrollTop + (vers === 'bas' ? 1 : -1) * w.innerHeight * 0.8;
  w.scrollTo({ top: haut, behavior: 'smooth' });
}
function changerOnglet(pas) {
  const ids = listeCanvas.map((it) => it.fichier);
  if (!ids.length) return;
  const i = ids.indexOf(fichierAffiche);
  const f = ids[(i + pas + ids.length) % ids.length];
  afficherDansCanvas(f, (listeCanvas.find((it) => it.fichier === f) || {}).date);
}
// Le calendrier déjà ouvert change de mois avec ses propres boutons ; fermé, il s'ouvre sur le bon mois
function moisCalendrier(pas) {
  if (ecranVisible && fichierAffiche === 'calendrier') {
    const bouton = pageDuCanvas() && pageDuCanvas().document.getElementById(pas > 0 ? 'suivant' : pas < 0 ? 'precedent' : 'aujourdhui');
    if (bouton) return bouton.click();
  }
  const d = new Date();
  d.setDate(1); d.setMonth(d.getMonth() + pas);
  ouvrirCalendrier({ vue: 'mois', date: pas ? jourTexte(d) : '' });
}
const ouvertDansCanvas = (f) => ecranVisible && fichierAffiche === f;
const PARTIES_APP = {
  canvas: {
    ouvrir: () => { if (!ecranVisible) ouvrirCanvas(); },
    fermer: cacherEcran,
    agrandir: async () => { if (!ecranVisible) await ouvrirCanvas(); document.body.classList.add('canvas-plein'); },
    reduire: () => document.body.classList.remove('canvas-plein'),
    descendre: () => defilerCanvas('bas'),
    monter: () => defilerCanvas('haut'),
    debut: () => defilerCanvas('debut'),
    fin: () => defilerCanvas('fin'),
    'onglet suivant': () => changerOnglet(1),
    'onglet precedent': () => changerOnglet(-1),
    onglet: (ev) => {
      const it = listeCanvas.find((x) => titreDe(x.fichier) === ev.cible) || listeCanvas.find((x) => normaliser(titreDe(x.fichier)).includes(normaliser(ev.cible || '')));
      if (it) afficherDansCanvas(it.fichier, it.date);
    },
  },
  calendrier: {
    ouvrir: () => { if (!ouvertDansCanvas('calendrier')) ouvrirCalendrier(); },
    fermer: () => { if (ouvertDansCanvas('calendrier')) cacherEcran(); },
    agrandir: () => { if (!ouvertDansCanvas('calendrier')) ouvrirCalendrier(); document.body.classList.add('canvas-plein'); },
    reduire: () => document.body.classList.remove('canvas-plein'),
    'mois suivant': () => moisCalendrier(1),
    'mois precedent': () => moisCalendrier(-1),
    'aujourd hui': () => moisCalendrier(0),
  },
  historique: { ouvrir: ouvrirHistorique, fermer: () => ($('voileHistorique').hidden = true) },
  memoire: { ouvrir: () => $('btnMemoire').click(), fermer: () => { if (ouvertDansCanvas('memoire')) cacherEcran(); } },
  reglages: { ouvrir: () => { if ($('voile').hidden) $('btnReglages').click(); }, fermer: () => ($('voile').hidden = true) },
  clavier: { ouvrir: () => { $('formTexte').hidden = false; $('champTexte').focus(); }, fermer: () => ($('formTexte').hidden = true) },
  video: { fermer: arreterLecteur, agrandir: () => $('lecteur').classList.add('grand'), reduire: () => $('lecteur').classList.remove('grand', 'plein'),
    'plein ecran': () => commandeLecteur('plein ecran') },
  tout: { fermer: () => { for (const id of ['reglages', 'historique', 'clavier', 'canvas']) PARTIES_APP[id].fermer(); $('lecteur').classList.remove('grand'); } },
};
function actionApp(ev) {
  const faire = PARTIES_APP[ev.partie] && PARTIES_APP[ev.partie][ev.action];
  journal('app', { partie: ev.partie, action: ev.action, cible: ev.cible, connu: !!faire });
  if (faire) faire(ev);
}
// Ce qui est ouvert à l'écran, envoyé avec chaque demande : Jarvis sait ce que « ça » veut dire
function etatApp() {
  const ouvert = [];
  if (!$('voile').hidden) ouvert.push('reglages');
  if (!$('voileHistorique').hidden) ouvert.push('historique');
  if (!$('formTexte').hidden) ouvert.push('clavier');
  if (ecranVisible) ouvert.push('canvas'); // le calendrier et la mémoire s'ouvrent dans le canvas
  if (ecranVisible && ['calendrier', 'memoire'].includes(fichierAffiche)) ouvert.push(fichierAffiche);
  if (musiqueActive()) ouvert.push('video');
  const grand = [];
  if (ecranVisible && document.body.classList.contains('canvas-plein')) grand.push('canvas');
  if (musiqueActive() && $('lecteur').classList.contains('grand')) grand.push('video');
  const affiche = ecranVisible ? (ongletSpecial ? ongletSpecial.titre : titreDe(fichierAffiche)) : '';
  return { ouvert, grand, affiche, onglets: listeCanvas.map((it) => titreDe(it.fichier)) };
}

// « Aujourd'hui 14 h », « Demain », « Jeudi 9 h 30 »
function quandCourt(e) {
  const d = new Date(e.date + 'T12:00:00');
  const n = Math.round((new Date(e.date + 'T00:00:00') - new Date(jourTexte(new Date()) + 'T00:00:00')) / 864e5);
  const jour = n === 0 ? "Aujourd'hui" : n === 1 ? 'Demain'
    : d.toLocaleDateString('fr-CA', n < 7 ? { weekday: 'long' } : { weekday: 'long', day: 'numeric', month: 'long' });
  const [h, m] = (e.heure || '').split(':');
  return (jour.charAt(0).toUpperCase() + jour.slice(1)) + (e.heure ? ` ${+h} h${m === '00' ? '' : ' ' + m}` : '');
}

// Sous la date en haut : le prochain événement de la semaine
async function majProchain() {
  const maintenant = new Date();
  const dans7 = new Date(maintenant.getFullYear(), maintenant.getMonth(), maintenant.getDate() + 7);
  try {
    const r = await (await fetch(`/api/calendrier?du=${jourTexte(maintenant)}&au=${jourTexte(dans7)}`)).json();
    const now = jourTexte(maintenant) + ' ' + maintenant.toTimeString().slice(0, 5);
    // Un événement de toute la journée reste affiché jusqu'au soir ; un rendez-vous, jusqu'à sa fin
    const e = (r.evenements || []).find((x) => `${x.date} ${x.fin || x.heure || '23:59'}` >= now);
    $('prochain').hidden = !e;
    if (e) $('prochain').textContent = `${quandCourt(e)} · ${e.titre}`;
  } catch (err) {
    console.warn('[calendrier] prochain événement :', err);
  }
}
majProchain();
setInterval(majProchain, 60000);

// ---------------------------------------------------------------
// Boutons
// ---------------------------------------------------------------
// Un double-clic sur « Activer Jarvis » lançait tout deux fois : deux écoutes du micro, et chaque phrase
// partait en double (la 2e annulait la 1re et redemandait avec la phrase répétée)
let activation = null;
function activer() {
  activation = activation || activerJarvis().finally(() => { activation = null; });
  return activation;
}
async function activerJarvis() {
  if (!Reco && !whisperDispo) {
    avertir('Ce navigateur ne fait pas la reconnaissance vocale. Ouvre Jarvis dans Google Chrome (ou Edge).');
    return;
  }
  try {
    await ouvrirMicro();
  } catch {
    avertir('Impossible d\'ouvrir le micro. Autorise-le dans Chrome.');
    return;
  }
  modeWhisper = false;
  if (whisperDispo && cfg.reconnaissance !== 'navigateur') modeWhisper = await ouvrirCapture();
  if (!modeWhisper && !reco) creerReco();
  choisirVoix();
  preparerSortie();
  if (cfg.reveilVocal) await chargerReveil();
  if (cfg.reveilVocal) changerEtat('veille');
  else ouvrirConversation();
}

// Deux boutons clairs, qui changent selon ce que Jarvis fait
const ICONES = {
  power: '<path d="M12 3v8"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/>',
  micro: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
  microCoupe: '<path d="M3 3l18 18"/><path d="M9 9v2a3 3 0 0 0 5.1 2.1M15 10V6a3 3 0 0 0-5.7-1.3"/><path d="M18.5 11a6.5 6.5 0 0 1-1.2 3.8M5.5 11a6.5 6.5 0 0 0 10.3 5.3M12 17.5V21"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/>',
  fin: '<path d="M6 6l12 12M18 6L6 18"/>',
};
function bouton(id, b) {
  const el = $(id);
  if (!b) { el.hidden = true; el.onclick = null; return; }
  el.hidden = false;
  el.className = 'bouton' + (b.style ? ' ' + b.style : '');
  el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONES[b.icone]}</svg><span>${b.texte}</span>`;
  el.onclick = b.action;
}
const arreterBob = () => { speculation = null; annulerQuestion(); passerEnEcoute(); };
const terminer = () => fermerConversation('bouton Terminer');
// En veille : Jarvis n'écoute plus du tout, même pas « Hey Jarvis »
function couperMicro() {
  vadSeuil.parle = false;
  changerEtat('muet');
}
function majBoutons() {
  const B = {
    activer: { icone: 'power', texte: 'Activer Jarvis', style: 'primaire', action: () => activer() },
    parler: { icone: 'micro', texte: 'Parler à Jarvis', style: 'primaire', action: () => ouvrirConversation() },
    couper: { icone: 'microCoupe', texte: 'Couper le micro', action: couperMicro },
    arreter: { icone: 'stop', texte: 'Arrêter Jarvis', style: 'primaire', action: arreterBob },
    terminer: { icone: 'fin', texte: 'Terminer la conversation', style: 'danger', action: terminer },
    rallumer: { icone: 'micro', texte: 'Rallumer le micro', style: 'primaire', action: () => changerEtat('veille') },
    // Pendant la conversation : on coupe seulement le micro, Jarvis continue sa réponse
    micro: microCoupe
      ? { icone: 'micro', texte: 'Rallumer le micro', style: 'coupe', action: () => basculerMicro(false) }
      : { icone: 'microCoupe', texte: 'Couper le micro', action: () => basculerMicro(true) },
  };
  const choix = {
    off: [B.activer],
    veille: [B.parler, B.couper],
    ecoute: [B.terminer, B.micro],
    reflexion: [B.arreter, B.terminer, B.micro],
    parle: [B.arreter, B.terminer, B.micro],
    muet: [B.rallumer],
  }[etat] || [];
  bouton('btnA', choix[0]);
  bouton('btnB', choix[1]);
  bouton('btnC', choix[2]);
}
$('btnClavier').onclick = () => {
  const f = $('formTexte');
  f.hidden = !f.hidden;
  if (!f.hidden) $('champTexte').focus();
};
$('champTexte').onkeydown = (e) => { if (e.key === 'Escape') $('formTexte').hidden = true; };
$('formTexte').onsubmit = (e) => {
  e.preventDefault();
  const t = $('champTexte').value.trim();
  if (!t) return;
  $('champTexte').value = '';
  $('formTexte').hidden = true;
  if (etat === 'off' || etat === 'veille') ouvrirConversation();
  if (estPhraseFin(t)) return fermerConversation('phrase de fin (clavier)');
  preparerSortie();
  poserQuestion(t);
};

function avertir(msg) {
  const a = $('avertissement');
  a.textContent = msg;
  a.hidden = false;
  clearTimeout(avertir.t);
  avertir.t = setTimeout(() => (a.hidden = true), 8000);
}

// ---------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------
function remplirVoix() {
  const sel = $('choixVoix');
  const voix = listerVoix();
  sel.innerHTML = '<option value="">Automatique (français canadien)</option>' +
    voix.map((v) => `<option value="${v.name.replace(/"/g, '&quot;')}">${v.name} — ${v.lang}</option>`).join('');
  sel.value = cfg.voix || '';
}
$('btnReglages').onclick = () => {
  const f = $('formReglages');
  remplirVoix();
  for (const k of ['nom', 'ville', 'pauseSec', 'phraseReveil', 'phraseFin', 'voixBob', 'cerveau', 'modeleClaude', 'modeVitesse', 'reconnaissance', 'sttModele', 'silenceFinMs', 'vocabulaire', 'langueEcoute', 'vitesseVoix', 'fermetureAutoSec']) {
    f.elements[k].value = cfg[k];
  }
  f.elements.voix.value = cfg.voix || '';
  f.elements.reveilVocal.checked = !!cfg.reveilVocal;
  f.elements.dossiers.value = (cfg.dossiers || []).join('\n');
  // N'afficher que ce qui existe sur cet ordi (ex. pas de Claude chez papa)
  fetch('/api/etat').then((x) => x.json()).then((e) => {
    const form = $('formReglages');
    form.classList.toggle('sans-claude', !e.claude);
    form.classList.toggle('sans-whisper', !e.whisper);
    $('choixCerveau').hidden = !e.claude || !e.codex; // un choix seulement s'il a les deux
    $('choixEcoute').hidden = !e.whisper;
  }).catch(() => {});
  $('voile').hidden = false;
};
$('btnAnnuler').onclick = () => ($('voile').hidden = true);
$('btnTesterVoix').onclick = async () => {
  const f = $('formReglages');
  if (!audioCtx) { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }
  if (audioCtx.state === 'suspended') await audioCtx.resume();
  const ancienne = cfg.voix;
  cfg.voix = f.elements.voix.value;
  choisirVoix();
  const reglages = { voixBob: f.elements.voixBob.value, vitesseVoix: Number(f.elements.vitesseVoix.value) || 1 };
  preparerSortie();
  erreurVoix = '';
  await parler('37 fois 22, ça donne 814. Une planche de 8 pieds, c\'est 2 mètres 44.', { reglages });
  // Diagnostic : quelle voix a vraiment parlé
  const fr = listerVoix().filter((v) => /^fr/i.test(v.lang)).map((v) => v.name.replace(/^Microsoft /, '')).slice(0, 6).join(', ');
  $('diagVoix').textContent = !voixLocaleDispo ? `Voix d'Antoine : pas encore prête. Voix utilisée : ${voixChoisie ? voixChoisie.name : 'défaut du navigateur'}.`
    : erreurVoix ? `Voix d'Antoine : ÉCHEC (${erreurVoix}). Voix utilisée à la place : ${voixChoisie ? voixChoisie.name : 'défaut du navigateur'}. Voix d'Edge : ${fr || 'aucune en français'}.`
    : 'Voix d\'Antoine : OK.';
  cfg.voix = ancienne;
  choisirVoix();
};
$('formReglages').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  const corps = {
    nom: f.elements.nom.value.trim(),
    ville: f.elements.ville.value.trim(),
    pauseSec: Number(f.elements.pauseSec.value) || 3,
    phraseReveil: f.elements.phraseReveil.value.trim(),
    phraseFin: f.elements.phraseFin.value.trim(),
    voix: f.elements.voix.value,
    voixBob: f.elements.voixBob.value,
    cerveau: f.elements.cerveau.value,
    modeleClaude: f.elements.modeleClaude.value,
    modeVitesse: f.elements.modeVitesse.value,
    reconnaissance: f.elements.reconnaissance.value,
    sttModele: f.elements.sttModele.value,
    silenceFinMs: Number(f.elements.silenceFinMs.value) || 700,
    vocabulaire: f.elements.vocabulaire.value.trim(),
    reveilVocal: f.elements.reveilVocal.checked,
    langueEcoute: f.elements.langueEcoute.value,
    vitesseVoix: Number(f.elements.vitesseVoix.value) || 1,
    fermetureAutoSec: Number(f.elements.fermetureAutoSec.value) || 0,
    dossiers: f.elements.dossiers.value.split('\n').map((s) => s.trim()).filter(Boolean),
  };
  const r = await fetch('/api/config', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps)
  });
  const ancienneEcoute = cfg.reconnaissance;
  cfg = await r.json();
  if (cfg.reconnaissance !== ancienneEcoute) return location.reload(); // changer d'écoute demande de recharger
  $('nom').textContent = cfg.nom || '';
  choisirVoix();
  $('voile').hidden = true;
  if (cfg.reveilVocal && etat !== 'off') await chargerReveil(); // « Hey Jarvis » activé dans les réglages
  changerEtat(etat); // rafraîchir les textes
  verifierCredits(); // « Qui répond ? » a peut-être changé
};

// ---------------------------------------------------------------
// Vague vocale (canvas) — rubans colorés superposés
// ---------------------------------------------------------------
const orbe = { niveau: 0, flash: 0 }; // niveau sonore lissé + éclat au réveil

const RUBANS = [
  { couleur: [25, 211, 255],  amp: 1.00, larg: 0.34, freq: 2.2, vit: 1.6, derive: 0.9, graine: 0.0 },
  { couleur: [44, 107, 255],  amp: 0.85, larg: 0.42, freq: 1.7, vit: -1.2, derive: 0.6, graine: 1.7 },
  { couleur: [138, 60, 255],  amp: 0.95, larg: 0.30, freq: 2.6, vit: 1.9, derive: 1.1, graine: 3.1 },
  { couleur: [255, 79, 216],  amp: 0.75, larg: 0.26, freq: 3.0, vit: -2.1, derive: 1.3, graine: 4.4 },
  { couleur: [46, 240, 200],  amp: 0.60, larg: 0.22, freq: 2.0, vit: 1.3, derive: 0.8, graine: 5.6 },
];

const vague = { canvas: $('vague'), ctx: $('vague').getContext('2d'), amp: 0.02, alpha: 0.4, temps: 0 };

function ajusterCanvas(c) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const r = c.getBoundingClientRect();
  if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) {
    c.width = Math.round(r.width * dpr);
    c.height = Math.round(r.height * dpr);
  }
  return dpr;
}

function dessinerVague(dt, temps) {
  const { canvas, ctx } = vague;
  const dpr = ajusterCanvas(canvas);
  const W = canvas.width, H = canvas.height, cy = H / 2;

  // niveau selon l'état
  let cible = 0.02, alpha = 0.9, vitesse = 1;
  if (etat === 'off')       { cible = 0.015; alpha = 0.35; vitesse = 0.3; }
  if (etat === 'veille')    { cible = 0.04 + niveauMicro * 0.35; alpha = 0.7; vitesse = 0.6; }
  if (etat === 'ecoute')    { cible = 0.10 + niveauMicro * 1.1; alpha = 1; vitesse = 1.2; }
  if (etat === 'reflexion' && !sourceCourante) { cible = 0.22 + 0.08 * Math.sin(temps * 2.5); alpha = 0.95; vitesse = 2.6; }
  if (etat === 'parle' || (etat === 'reflexion' && sourceCourante)) {
    const sortie = niveauSortie();
    if (sortie >= 0) {
      cible = 0.12 + sortie * 1.1;
    } else {
      parleNiveau *= 0.985;
      cible = 0.25 + Math.max(0.3, parleNiveau) * 0.6 * (0.55 + 0.45 * Math.abs(Math.sin(temps * 8.7) * Math.sin(temps * 4.9)));
    }
    alpha = 1; vitesse = 1.8;
  }
  cible = Math.min(0.95, cible + orbe.flash * 0.5);
  orbe.flash = Math.max(0, orbe.flash - dt * 1.4);
  vague.amp += (cible - vague.amp) * Math.min(1, dt * 9);
  vague.alpha += (alpha - vague.alpha) * Math.min(1, dt * 4);
  vague.temps += dt * vitesse;
  orbe.niveau = vague.amp;

  ctx.clearRect(0, 0, W, H);
  const t = vague.temps;
  const A = (H / 2) * 0.92 * vague.amp;
  const pas = Math.max(2, Math.round(3 * dpr));

  // ligne centrale
  const ligne = ctx.createLinearGradient(0, 0, W, 0);
  ligne.addColorStop(0, 'rgba(120,170,255,0)');
  ligne.addColorStop(0.5, `rgba(170,200,255,${0.55 * vague.alpha})`);
  ligne.addColorStop(1, 'rgba(120,170,255,0)');
  ctx.fillStyle = ligne;
  ctx.fillRect(0, cy - dpr * 0.75, W, dpr * 1.5);

  ctx.globalCompositeOperation = 'lighter';
  for (const r of RUBANS) {
    const centre = Math.sin(t * 0.35 * r.derive + r.graine) * 0.45;   // le ruban se promène
    const respire = 0.75 + 0.25 * Math.sin(t * 0.9 + r.graine * 2);
    const haut = [], bas = [];
    for (let x = 0; x <= W; x += pas) {
      const nx = (x - W / 2) / (W / 2);                                  // -1 … 1
      const bords = Math.pow(Math.max(0, 1 - nx * nx), 2);               // s'éteint aux bords
      const enveloppe = Math.exp(-Math.pow((nx - centre) / r.larg, 2)) * bords;
      const y = A * r.amp * respire * enveloppe * Math.abs(Math.sin(r.freq * Math.PI * nx + t * r.vit + r.graine));
      haut.push([x, cy - y]);
      bas.push([x, cy + y]);
    }
    const [cr, cg, cb] = r.couleur;
    const grad = ctx.createLinearGradient(0, cy - A, 0, cy + A);
    grad.addColorStop(0, `rgba(${cr},${cg},${cb},${0.15 * vague.alpha})`);
    grad.addColorStop(0.5, `rgba(${cr},${cg},${cb},${0.6 * vague.alpha})`);
    grad.addColorStop(1, `rgba(${cr},${cg},${cb},${0.15 * vague.alpha})`);
    ctx.beginPath();
    ctx.moveTo(haut[0][0], haut[0][1]);
    for (const [x, y] of haut) ctx.lineTo(x, y);
    for (let i = bas.length - 1; i >= 0; i--) ctx.lineTo(bas[i][0], bas[i][1]);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    // contour lumineux
    ctx.beginPath();
    ctx.moveTo(haut[0][0], haut[0][1]);
    for (const [x, y] of haut) ctx.lineTo(x, y);
    ctx.strokeStyle = `rgba(${cr},${cg},${cb},${0.5 * vague.alpha})`;
    ctx.lineWidth = dpr;
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
}

let dernier = performance.now();
function boucle(tms) {
  const dt = Math.min(0.05, (tms - dernier) / 1000);
  dernier = tms;
  niveauMicro = lireNiveauMicro();
  surveillerInterruption(dt);
  dessinerVague(dt, tms / 1000);
  requestAnimationFrame(boucle);
}

// ---------------------------------------------------------------
// Démarrage
// ---------------------------------------------------------------
(async function demarrer() {
  try {
    await chargerConfig();
  } catch {
    cfg = { nom: '', phraseReveil: 'bonjour jarvis', phraseFin: 'merci', langue: 'fr-CA', vitesseVoix: 1, fermetureAutoSec: 120, dossiers: [] };
    avertir('Le serveur de Jarvis ne répond pas. Lance « node server.js ».');
  }
  changerEtat('off');
  requestAnimationFrame(boucle);
  new EventSource('/api/fenetre'); // tant que cette fenêtre est ouverte, le moteur garde Whisper chargé
  try {
    const e = await (await fetch('/api/etat')).json();
    voixLocaleDispo = !!e.voixLocale;
    whisperDispo = !!e.whisper;
    if (e.whisperCalculMs) continu.calculMs = Math.max(400, Math.round(e.whisperCalculMs * 1.5)); // vitesse mesurée au démarrage
    // La belle voix démarre quelques secondes après le moteur : on revérifie jusqu'à ce qu'elle soit prête
    if (!e.voixLocale) {
      let essais = 0;
      const verifierVoix = setInterval(async () => {
        essais++;
        try {
          const x = await (await fetch('/api/etat')).json();
          if (x.voixLocale) { voixLocaleDispo = true; clearInterval(verifierVoix); journal('voix.prete', { apres: essais * 2 }); return; }
        } catch {}
        if (essais >= 30) {
          clearInterval(verifierVoix);
          avertir('La voix québécoise n\'est pas installée : relance INSTALLER.bat dans le dossier JARVIS.');
        }
      }, 2000);
    }
    if (!e.codex && !e.claude) avertir('Ni ChatGPT (Codex) ni Claude n\'est installé : relance INSTALLER.bat dans le dossier JARVIS.');
  } catch {}
  if (!Reco && !whisperDispo) avertir('Ouvre Jarvis dans Google Chrome (ou Edge) pour la reconnaissance vocale.');
  // Whisper peut prendre un moment à se charger (et à se télécharger la 1re fois)
  const attenteWhisper = setInterval(async () => {
    if (cfg.reconnaissance === 'navigateur') return;
    try {
      const e = await (await fetch('/api/etat')).json();
      if (!e.whisper) return;
      whisperDispo = true;
      if (e.whisperCalculMs) continu.calculMs = Math.max(400, Math.round(e.whisperCalculMs * 1.5));
      clearInterval(attenteWhisper);
      if (etat !== 'off' && !modeWhisper && await ouvrirCapture()) {
        modeWhisper = true;
        arreterReco();
      }
    } catch {}
  }, 3000);
})();

// ---------------------------------------------------------------
// Une seule fenêtre Jarvis à la fois : si on l'ouvre encore, l'ancienne
// se retire (sinon deux micros écouteraient et répondraient en double).
// ---------------------------------------------------------------
(function uneSeuleFenetre() {
  if (!('BroadcastChannel' in window)) return;
  const canal = new BroadcastChannel('jarvis-fenetre');
  const moi = String(Date.now()) + Math.random();
  canal.onmessage = (e) => {
    if (!e.data || e.data.nouvelle === moi) return;
    journal('fenetre.remplacee', {});
    try { annulerQuestion(); } catch {}
    try { arreterReco(); recoDoitTourner = false; } catch {}
    try { if (micVad) micVad.pause(); } catch {}
    try { if (fluxMicro) fluxMicro.getTracks().forEach((t) => t.stop()); } catch {}
    try { arreterLecteur(); } catch {}
    etat = 'off';
    window.jarvisRetire = true; // plus de minuteurs, de musique ni de son dans cette fenêtre
    const voile = document.createElement('div');
    voile.style.cssText = 'position:fixed;inset:0;z-index:99;display:flex;align-items:center;justify-content:center;' +
      'font:22px -apple-system,Segoe UI,sans-serif;color:#c9d3ff;background:#030716;text-align:center;padding:40px';
    voile.innerHTML = 'Jarvis est ouvert dans une autre fenêtre.<br>Tu peux fermer celle-ci.';
    document.body.appendChild(voile);
    try { window.close(); } catch {}
  };
  canal.postMessage({ nouvelle: moi });
})();


// Réponse longue : elle défile dans sa boîte (molette / doigt) ; un fondu en bas montre qu'il en reste.
function majDebordeReponse() {
  const b = $('ligneBob');
  const deborde = b.scrollHeight > b.clientHeight + 4;
  b.classList.toggle('deborde', deborde);
  b.classList.toggle('au-bout', !deborde || b.scrollTop + b.clientHeight >= b.scrollHeight - 4);
}
$('ligneBob').addEventListener('scroll', majDebordeReponse, { passive: true });
addEventListener('resize', majDebordeReponse);
// Question longue : coupée à 2 lignes, un clic l'affiche au complet.
$('ligneLui').addEventListener('click', () => $('ligneLui').classList.toggle('ouverte'));

// ---------------------------------------------------------------
// Crédits ChatGPT : pastille quand il en reste peu (et détail dans les Réglages). Rien quand ChatGPT ne sert pas.
// ---------------------------------------------------------------
// Jauge en haut à gauche : ce qu'il reste au cerveau qui répond, en mots simples. Pas de pourcentage :
// « 90 % » se lit aussi bien « il en reste 90 % » que « 90 % est utilisé ». Des deux limites (5 heures et
// semaine), on montre celle qui bloquera en premier ; l'heure où ça revient, seulement quand il en reste peu.
const NOMS_CERVEAUX = { chatgpt: 'ChatGPT', claude: 'Claude' };
function quandCaRevient(secondes) {
  const d = new Date(secondes * 1000);
  const h = d.getHours(), m = d.getMinutes();
  const heure = (h === 0 ? 'minuit' : h === 12 ? 'midi' : `${h} h`) + (m ? ' ' + String(m).padStart(2, '0') : '');
  const jours = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
  if (jours <= 0) return `à ${heure}`;
  if (jours === 1) return h < 5 ? `cette nuit à ${heure}` : `demain à ${heure}`;
  return `${d.toLocaleDateString('fr-CA', { weekday: 'long' })} à ${heure}`;
}
async function verifierCredits() {
  const r = await fetch('/api/credits').then((x) => x.json()).catch(() => null);
  const el = $('reserve');
  const fenetres = r && r.ok ? [r.limites.primary, r.limites.secondary].filter((f) => f && f.usedPercent != null) : [];
  if (!fenetres.length) { el.hidden = true; return; } // pas encore connu (Claude le dit à sa première réponse)
  const pire = fenetres.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a));
  const reste = Math.max(0, 100 - pire.usedPercent);
  const [mots, niveau] = reste >= 60 ? ['il t\'en reste beaucoup', 'plein']
    : reste >= 35 ? ['il t\'en reste la moitié', 'plein']
    : reste >= 15 ? ['il t\'en reste un peu', 'bas']
    : reste > 0 ? ['il t\'en reste presque plus', 'bas'] : ['il t\'en reste plus', 'vide'];
  $('reserveTexte').textContent = `${NOMS_CERVEAUX[r.cerveau] || 'Jarvis'} : ${mots}`;
  $('reserveQuand').textContent = reste < 35 && pire.resetsAt ? `Ça revient ${quandCaRevient(pire.resetsAt)}` : '';
  el.querySelectorAll('.reserve-pile i').forEach((barre, i) => barre.classList.toggle('pleine', i < Math.ceil(reste / 20)));
  el.dataset.niveau = niveau;
  el.hidden = false;
}
setTimeout(verifierCredits, 8000);
setInterval(verifierCredits, 5 * 60 * 1000);

// ---------------------------------------------------------------
// Nouvelle version de Jarvis pendant qu'il roule : quand il est tranquille depuis 10 minutes (en veille, rien qui joue,
// aucun minuteur qui sonne bientôt, personne qui touche l'écran), le serveur s'arrête, se met à jour et repart.
// La page se recharge alors toute seule avec la nouvelle version.
// ---------------------------------------------------------------
['pointerdown', 'keydown'].forEach((t) => addEventListener(t, () => { derniereActivite = Date.now(); }, true));
let versionPage = null;
let majDepuis = 0; // moment où l'installation a été demandée (0 : aucune)
function jarvisTranquille() {
  return ['veille', 'off', 'muet'].includes(etat) && !musiqueActive() && Date.now() - derniereActivite > 10 * 60000
    && !minuteurs.some((m) => m.sonne || m.fin - Date.now() < 5 * 60000);
}
async function verifierVersion() {
  if (window.jarvisRetire) return;
  const m = await fetch('/api/mise-a-jour').then((r) => r.json()).catch(() => null);
  if (majDepuis && Date.now() - majDepuis > 15 * 60000) majDepuis = 0; // jamais revenu : on réessaiera plus tard
  if (m && versionPage === null) versionPage = m.version;
  if (m && m.version !== versionPage) { // le serveur roule déjà la nouvelle version
    if (majDepuis || jarvisTranquille()) { journal('maj.rechargement', { de: versionPage, a: m.version }); location.reload(); }
  } else if (m && m.disponible && !majDepuis && jarvisTranquille()) {
    majDepuis = Date.now();
    journal('maj.debut', { version: versionPage });
    montrerEntendu('⬇️ Jarvis se met à jour…', true);
    fetch('/api/mise-a-jour', { method: 'POST' }).catch(() => {});
  }
  setTimeout(verifierVersion, majDepuis ? 5000 : 5 * 60000); // pendant la mise à jour : on guette son retour
}
verifierVersion();
