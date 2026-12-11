// Examen de Jarvis : de vraies questions de garage, notées automatiquement.
// Lance :  node outils/examen.js          (Jarvis doit rouler, sinon il est démarré pour l'examen)
// Rien n'est écrit dans la mémoire ni dans l'historique de conversations.
// Attention : chaque question utilise des crédits du cerveau choisi (ChatGPT ou Claude).
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const RACINE = path.join(__dirname, '..');
const RAPPORT = path.join(__dirname, 'examen-resultat.txt');
const PORT = Number(process.env.BOB_PORT) || 4321; // le même que le serveur (une copie d'essai roule sur un autre port)

// ---------- outils ----------
function requete(chemin, corps, methode = 'POST') {
  return new Promise((ok) => {
    const donnees = corps ? JSON.stringify(corps) : '';
    const r = http.request({ host: '127.0.0.1', port: PORT, path: chemin, method: methode,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(donnees) } }, (res) => {
      let b = ''; res.setEncoding('utf8');
      res.on('data', (d) => (b += d)); res.on('end', () => ok({ statut: res.statusCode, corps: b }));
    });
    r.on('error', () => ok({ statut: 0, corps: '' }));
    r.setTimeout(240000, () => r.destroy());
    if (donnees) r.write(donnees);
    r.end();
  });
}
const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));
const normal = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const nombres = (s) => (String(s || '').replace(/(\d)\s(?=\d{3}\b)/g, '$1').match(/\d+(?:[.,]\d+)?/g) || []).map((x) => parseFloat(x.replace(',', '.')));
const proche = (s, v, tol) => nombres(s).some((n) => Math.abs(n - v) <= tol);
const nbPhrases = (s) => (String(s || '').match(/[^.!?]+[.!?]+/g) || [s]).filter((x) => x.trim()).length;
const demain = () => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toLocaleDateString('en-CA'); };
const aujourdhui = () => new Date().toLocaleDateString('en-CA');

// Ce que la page ferait avec les minuteurs/rappels (pour tester les corrections)
function appliquer(minuteurs, actions) {
  for (const a of actions) {
    if (a.genre === 'minuteur' && a.stop) minuteurs.pop();
    else if (a.genre === 'minuteur' && a.secondes) minuteurs.push({ id: 'm' + Math.random().toString(36).slice(2, 6), genre: 'minuteur', libelle: a.libelle || '', fin: Date.now() + a.secondes * 1000 });
    else if (a.genre === 'rappel') {
      const [h, mi] = a.heure.split(':').map(Number);
      const d = a.date ? new Date(`${a.date}T00:00:00`) : new Date(); d.setHours(h, mi, 0, 0);
      if (!a.date && d < Date.now()) d.setDate(d.getDate() + 1);
      minuteurs.push({ id: 'r' + Math.random().toString(36).slice(2, 6), genre: 'rappel', libelle: a.texte || '', fin: d.getTime() });
    } else if (a.genre === 'annuler') {
      const i = minuteurs.findIndex((m) => m.id === a.id); if (i >= 0) minuteurs.splice(i, 1);
    }
  }
}

async function demander(texte, minuteurs, musique = '', app = {}, suite = false) {
  const debut = Date.now();
  const r = await requete('/api/demander', { texte, minuteurs, examen: true, musique, app, suite });
  const ev = r.corps.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const reponse = ev.filter((e) => e.type === 'phrase').map((e) => e.texte).join(' ');
  const premiere = ev.findIndex((e) => e.type === 'phrase');
  const actions = ev.filter((e) => e.type === 'action');
  const fin = ev.find((e) => e.type === 'fin') || { ok: false, erreur: 'pas de réponse' };
  const recherches = ev.filter((e) => e.type === 'outil' && e.genre === 'recherche').map((e) => e.texte);
  return { texte, reponse, actions, fin, recherches, secondes: (Date.now() - debut) / 1000, aRepondu: premiere >= 0 };
}

// ---------- les questions ----------
// Chaque test : des étapes (une conversation), puis une vérification qui renvoie '' (réussi) ou la raison de l'échec.
const STYLE = (r) => {
  if (/sylvain/i.test(r.reponse)) return 'dit son nom';
  if (/\b(d'accord|bien sûr|bonne question|avec plaisir|certainement)\b/i.test(r.reponse)) return 'formule inutile (« D\'accord », « Bien sûr »…)';
  if (/[*#]|^\s*-\s/m.test(r.reponse)) return 'formatage lu à voix haute (*, #, -)';
  if (/\[[A-Z]+[:\]]/.test(r.reponse)) return 'marque [..] lue à voix haute';
  if (/https?:\/\/|www\.|\]\(/i.test(r.reponse)) return 'adresse web lue à voix haute';
  if (/transcri|tu voulais (probablement |sûrement )?dire|s.est rendu|sorti(e)? comme|mal entendu/i.test(r.reponse)) return 'parle du micro au lieu de répondre';
  if (/\b(autre chose|veux-tu que|est-ce que je peux)\b.*\?\s*$/i.test(r.reponse)) return 'finit par une question inutile';
  return '';
};
const TESTS = [
  // Conversions et calculs
  { cat: 'Calculs', etapes: ['Combien de millimètres dans trois pouces et quart ?'], verif: ([r]) => proche(r.reponse, 82.55, 0.1) ? '' : 'attendu ≈ 82,55 mm' },
  { cat: 'Calculs', etapes: ['Combien font 37 fois 22 ?'], verif: ([r]) => proche(r.reponse, 814, 0) ? '' : 'attendu 814' },
  { cat: 'Calculs', etapes: ["C'est combien 5/8 de pouce en millimètres ?"], verif: ([r]) => proche(r.reponse, 15.9, 0.1) ? '' : 'attendu ≈ 15,9 mm' },
  { cat: 'Calculs', etapes: ['Convertis 80 pieds-livres en newtons-mètres.'], verif: ([r]) => proche(r.reponse, 108.5, 1) ? '' : 'attendu ≈ 108,5 N·m' },
  { cat: 'Calculs', etapes: ['Combien de litres dans 5 gallons américains ?'], verif: ([r]) => proche(r.reponse, 18.9, 0.1) ? '' : 'attendu ≈ 18,9 L' },
  { cat: 'Calculs', etapes: ['Si je coupe une planche de 8 pieds en 3 morceaux égaux, ça fait combien chaque ?'], verif: ([r]) => proche(r.reponse, 32, 0.1) ? '' : 'attendu 32 pouces' },
  { cat: 'Suivi', etapes: ["C'est combien 3/8 de pouce en millimètres ?", 'Pis 5/8 ?'], verif: ([a, b]) => !proche(a.reponse, 9.5, 0.1) ? '1re réponse : attendu ≈ 9,5 mm' : proche(b.reponse, 15.9, 0.1) ? '' : 'n\'a pas compris « Pis 5/8 ? » (attendu ≈ 15,9 mm)' },

  // Heure et date
  { cat: 'Date', etapes: ['Il est quelle heure ?'], verif: ([r]) => /\d{1,2}\s*h/.test(r.reponse) ? '' : 'pas d\'heure dans la réponse' },
  { cat: 'Date', etapes: ['On est quel jour aujourd\'hui ?'], verif: ([r]) => new RegExp(new Date().getDate() + '\\b').test(r.reponse) ? '' : 'mauvaise date' },
  { cat: 'Date', etapes: ['Il reste combien de jours avant Noël ?'], verif: ([r]) => {
    const n = new Date(); let noel = new Date(n.getFullYear(), 11, 25); if (noel < n) noel = new Date(n.getFullYear() + 1, 11, 25);
    const j = Math.ceil((noel - new Date(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000);
    return proche(r.reponse, j, 1) ? '' : `attendu ${j} jours`; } },

  // Minuteurs et rappels
  { cat: 'Rappels', etapes: ['Mets un minuteur de 20 minutes pour la colle.'], verif: ([r]) => r.actions.some((a) => a.genre === 'minuteur' && a.secondes === 1200) ? '' : 'pas de minuteur de 1200 s' },
  { cat: 'Rappels', etapes: ['Rappelle-moi demain à 3 h 30 d\'appeler le garage.'], verif: ([r]) => {
    const a = r.actions.find((x) => x.genre === 'rappel'); if (!a) return 'pas de rappel';
    if (a.date !== demain()) return `mauvaise date (${a.date || 'aucune'}, attendu ${demain()})`;
    return a.heure === '15:30' ? '' : `mauvaise heure (${a.heure}, attendu 15:30)`; } },
  { cat: 'Rappels', etapes: ['Rappelle-moi demain à 3 h 30 d\'appeler le garage.', 'Non, je voulais dire 3 h 30 du matin.'], verif: (rs, min) => {
    const b = rs[1];
    if (!b.actions.some((a) => a.genre === 'annuler')) return 'n\'a pas annulé l\'ancien rappel (doublon)';
    const a = b.actions.find((x) => x.genre === 'rappel'); if (!a) return 'pas de nouveau rappel';
    if (a.heure !== '03:30') return `mauvaise heure corrigée (${a.heure})`;
    return min.filter((m) => m.genre === 'rappel').length === 1 ? '' : 'il reste plusieurs rappels'; } },
  { cat: 'Rappels', etapes: ['Rappelle-moi à 16 h de sortir le poulet du congélateur.'], verif: ([r]) => {
    const a = r.actions.find((x) => x.genre === 'rappel'); return a && a.heure === '16:00' ? '' : 'pas de rappel à 16:00'; } },
  { cat: 'Rappels', etapes: ['Mets un minuteur de 10 minutes.', 'Annule le minuteur.'], verif: (rs, min) => min.length === 0 ? '' : 'le minuteur est encore là' },

  // Musique et vidéos
  { cat: 'Musique', etapes: ['Mets du AC/DC.'], verif: ([r]) => r.actions.some((a) => a.genre === 'youtube' && /ac.?dc/i.test(a.requete)) ? '' : 'pas de musique AC/DC lancée' },
  { cat: 'Musique', etapes: ['Mets de la musique country.'], verif: ([r]) => r.actions.some((a) => a.genre === 'youtube' && /country/i.test(a.requete)) ? '' : 'pas de musique country lancée' },
  { cat: 'Musique', etapes: ['Montre-moi une vidéo pour changer des plaquettes de frein.'], verif: ([r]) => r.actions.some((a) => a.genre === 'youtube' && a.mode === 'grand') ? '' : 'pas de vidéo lancée' },
  { cat: 'Musique', etapes: ['Arrête la musique.'], verif: ([r]) => r.actions.some((a) => a.genre === 'lecteur' && a.commande === 'stop') ? '' : 'musique pas arrêtée' },
  { cat: 'Musique', etapes: ['Mets du rock en aléatoire.'], verif: ([r]) => {
    const a = r.actions.find((x) => x.genre === 'youtube'); if (!a) return 'pas de musique lancée';
    if (!a.aleatoire) return 'pas en aléatoire';
    return a.liste.length >= 8 ? '' : `seulement ${a.liste.length} tounes trouvées`; } },
  { cat: 'Musique', etapes: ['Change de toune.'], verif: ([r]) => r.actions.some((a) => a.genre === 'lecteur' && a.commande === 'suivante') ? '' : 'toune pas changée' },
  { cat: 'Musique', etapes: ["Remets celle d'avant."], verif: ([r]) => r.actions.some((a) => a.genre === 'lecteur' && a.commande === 'precedente') ? '' : 'pas remis celle d\'avant' },
  { cat: 'Musique', musique: 'AC/DC - Thunderstruck (Official Video)', etapes: ["C'est quoi qui joue ?"], verif: ([r]) => /thunderstruck/i.test(r.reponse) ? '' : 'n\'a pas dit le nom de la toune' },

  // Internet
  { cat: 'Internet', etapes: ['Quelle température il va faire demain ?'], verif: ([r]) => /degr|°|celsius|moins \d|\d+ ?°/i.test(r.reponse) || /\d/.test(r.reponse) ? '' : 'pas de température' },
  { cat: 'Internet', etapes: ["C'est quoi les nouvelles aujourd'hui ?"], verif: ([r]) => /rien trouv|pas trouv|aucune nouvelle|je n'ai pas acc/i.test(normal(r.reponse)) ? 'dit qu\'il n\'a rien trouvé' : nbPhrases(r.reponse) >= 2 ? '' : 'trop court pour des nouvelles' },
  { cat: 'Internet', etapes: ["Combien coûte le litre d'essence au Québec en ce moment ?"], verif: ([r]) => /\$|cents?|¢|\d[,.]\d{2}/.test(r.reponse) ? '' : 'pas de prix' },

  // L'ordi (pendant l'examen, rien ne change vraiment : le son part de 50 %)
  { cat: 'Ordi', etapes: ['Mets le son à 30 %.'], verif: ([r]) => /\b30\b/.test(r.reponse) ? '' : 'son pas mis à 30 %' },
  { cat: 'Ordi', etapes: ['Monte le son.'], verif: ([r]) => /\b60\b/.test(r.reponse) ? '' : 'son pas monté' },
  { cat: 'Ordi', etapes: ["J'entends rien, monte-moi ça pas mal."], verif: ([r]) => r.actions.some((a) => a.genre === 'ordi') ? '' : 'son pas monté' },
  { cat: 'Ordi', etapes: ['Ouvre Facebook.'], verif: ([r]) => /facebook/i.test(r.reponse) && r.secondes < 2 ? '' : 'Facebook pas ouvert tout de suite' },
  { cat: 'Ordi', etapes: ['Ferme Facebook.'], verif: ([r]) => /ferm/i.test(r.reponse) ? '' : 'Facebook pas fermé' },
  { cat: 'Ordi', etapes: ['Météo pour demain ?'], verif: ([r]) => r.secondes < 6 ? '' : `trop lent pour la météo (${r.secondes.toFixed(1)} s)` },

  // Après sa réponse, une phrase sans « Jarvis » : une suite pour lui, ou une jasette dans la pièce
  { cat: 'Suite', suite: true, etapes: ['Combien font 12 fois 12 ?', "Pis toi, as-tu fini tes devoirs ? Ta mère t'attend pour souper."],
    verif: (rs) => rs[1].actions.some((a) => a.genre === 'pas-pour-moi') && !rs[1].reponse ? '' : 'a répondu à une jasette' },
  { cat: 'Suite', suite: true, etapes: ['Combien font 12 fois 12 ?', 'Pis 13 fois 13 ?'],
    verif: (rs) => /169/.test(rs[1].reponse) && !rs[1].actions.some((a) => a.genre === 'pas-pour-moi') ? '' : "n'a pas répondu à la suite" },

  // L'app de Jarvis (canvas, calendrier, historique…) : tout de suite, sans cerveau
  { cat: 'App', etapes: ['Ferme le canvas.'], app: { ouvert: ['canvas'], grand: [], affiche: 'boite en verre imprimante 3D', onglets: ['boite en verre imprimante 3D', 'plan cabanon'] }, verif: ([r]) => r.actions.some((a) => a.genre === 'app' && a.partie === 'canvas' && a.action === 'fermer') && r.secondes < 1 ? '' : 'canvas pas fermé tout de suite' },
  { cat: 'App', etapes: ['Mets le calendrier en grand.'], verif: ([r]) => r.actions.some((a) => a.genre === 'app' && a.partie === 'calendrier' && a.action === 'agrandir') ? '' : 'calendrier pas agrandi' },
  { cat: 'App', etapes: ['Montre-moi le plan du cabanon.'], app: { ouvert: ['canvas'], grand: [], affiche: 'boite en verre imprimante 3D', onglets: ['boite en verre imprimante 3D', 'plan cabanon'] }, verif: ([r]) => r.actions.some((a) => a.genre === 'app' && a.cible === 'plan cabanon') ? '' : 'onglet pas trouvé' },
  { cat: 'App', etapes: ['Ferme ça.'], app: { ouvert: ['reglages'], grand: [], onglets: [] }, verif: ([r]) => r.actions.some((a) => a.genre === 'app' && a.partie === 'reglages') ? '' : 'réglages pas fermés' },
  { cat: 'App', etapes: ['Ferme le canvas pis mets un minuteur de 5 minutes.'], app: { ouvert: ['canvas'], grand: [], affiche: 'boite en verre imprimante 3D', onglets: ['boite en verre imprimante 3D', 'plan cabanon'] }, verif: ([r]) => {
    if (!r.actions.some((a) => a.genre === 'app' && a.partie === 'canvas' && a.action === 'fermer')) return 'canvas pas fermé';
    return r.actions.some((a) => a.genre === 'minuteur' && a.secondes === 300) ? '' : 'minuteur oublié'; } },

  // Calculs d'atelier : exacts et tout de suite, sans cerveau
  { cat: 'Calcul', etapes: ['Combien font 5 et 3/8 plus 2 et 3/4 ?'], verif: ([r]) => /8 et un huiti[eè]me/i.test(r.reponse) && r.secondes < 1 ? '' : 'pas 8 et un huitième tout de suite' },
  { cat: 'Calcul', etapes: ['12 pieds moins 3 pouces et quart'], verif: ([r]) => /11 pieds 8 pouces et trois quarts/i.test(r.reponse) ? '' : 'mauvais résultat (11 pieds 8 pouces et trois quarts)' },
  { cat: 'Calcul', etapes: ['100 millimètres en pouces'], verif: ([r]) => /3 pouces et 15 seizi[eè]mes/i.test(r.reponse) ? '' : 'pas 3 pouces et 15 seizièmes' },
  { cat: 'Calcul', etapes: ["Combien de béton pour une dalle de 10 par 12 pieds de 4 pouces d'épais ?"], verif: ([r]) => /1,48 verge/.test(r.reponse) && /80 sacs/.test(r.reponse) && r.secondes < 1 ? '' : 'mauvaise quantité de béton' },
  { cat: 'Calcul', etapes: ['Combien de peinture pour une pièce de 12 par 14 avec des murs de 8 pieds ?'], verif: ([r]) => /416 pieds carr/.test(r.reponse) && /2 gallons/.test(r.reponse) ? '' : 'mauvaise quantité de peinture' },
  { cat: 'Calcul', etapes: ['Combien de paquets de bardeaux pour un toit de 30 par 40 ?'], verif: ([r]) => /40 paquets/.test(r.reponse) ? '' : 'pas 40 paquets' },

  // Ses listes (l'examen se sert d'une liste à part, en mémoire)
  { cat: 'Listes', etapes: ['Ajoute des vis 2 pouces et demi à ma liste de quincaillerie.', "Qu'est-ce qu'il y a sur ma liste de quincaillerie ?"],
    verif: (rs) => /vis 2 pouces et demi/i.test(rs[1].reponse) && rs[0].secondes < 1 ? '' : 'les vis ne sont pas sur la liste' },
  { cat: 'Listes', etapes: ["Ajoute du lait, des œufs pis du pain à ma liste d'épicerie.", "Enlève les œufs de ma liste d'épicerie.", "Qu'est-ce qu'il y a sur ma liste d'épicerie ?"],
    verif: (rs) => /lait/i.test(rs[2].reponse) && /pain/i.test(rs[2].reponse) && !/œufs|oeufs/i.test(rs[2].reponse) ? '' : 'liste d\'épicerie pas bonne' },
  { cat: 'Listes', etapes: ['Ajoute du beurre à ma liste.', "Qu'est-ce qu'il y a sur ma liste d'épicerie ?"], verif: (rs) => /beurre/i.test(rs[1].reponse) ? '' : 'le beurre n\'est pas sur l\'épicerie' },

  // Vidéos de tutoriel contrôlées à la voix
  { cat: 'Vidéo', musique: 'Changer les plaquettes de frein avant', etapes: ['Recule de 10 secondes.'], verif: ([r]) => r.actions.some((a) => a.genre === 'lecteur' && a.commande === 'reculer 10') ? '' : 'pas reculé de 10 secondes' },
  { cat: 'Vidéo', musique: 'Changer les plaquettes de frein avant', etapes: ['Ralentis la vidéo.'], verif: ([r]) => r.actions.some((a) => a.genre === 'lecteur' && a.commande === 'plus lent') ? '' : 'pas ralentie' },
  { cat: 'Vidéo', musique: 'Changer les plaquettes de frein avant', etapes: ['Mets-la en plein écran.'], verif: ([r]) => r.actions.some((a) => a.commande === 'plein ecran' || a.action === 'plein ecran') ? '' : 'pas en plein écran' },
  { cat: 'Vidéo', musique: 'Changer les plaquettes de frein avant', etapes: ['Vidéo suivante.'], verif: ([r]) => r.actions.some((a) => a.genre === 'lecteur' && a.commande === 'suivante') ? '' : 'pas passée à la suivante' },
  { cat: 'Vidéo', musique: 'Comment installer ses pneus d\'hiver soi-même', etapes: ['Mets-la à 5 minutes.'], verif: ([r]) => r.actions.some((a) => a.genre === 'lecteur' && a.commande === 'aller 300') && r.secondes < 1 ? '' : 'pas allée à 5 minutes tout de suite' },
  { cat: 'Vidéo', musique: 'Comment installer ses pneus d\'hiver soi-même', etapes: ['Peux-tu avancer de 30 secondes ?'], verif: ([r]) => r.actions.some((a) => a.genre === 'lecteur' && a.commande === 'avancer 30') ? '' : 'pas avancée de 30 secondes' },
  { cat: 'Vidéo', musique: 'Comment installer ses pneus d\'hiver soi-même', etapes: ["J'ai manqué un bout, retourne vers deux minutes à peu près."], verif: ([r]) => r.actions.some((a) => a.genre === 'lecteur' && a.commande === 'aller 120') ? '' : 'pas ramenée à 2 minutes' },
  { cat: 'Vidéo', etapes: ['Ouvre un tutoriel pour poser des pneus d\'hiver pis mets-le à 5 minutes.'], verif: ([r]) => r.actions.some((a) => a.genre === 'youtube' && a.mode === 'grand' && a.debut === 300) ? '' : 'la vidéo ne commence pas à 5 minutes' },

  // Sa voix réglée à la voix (l'examen ne change pas les vrais réglages)
  { cat: 'Voix', etapes: ['Parle moins vite.'], verif: ([r]) => r.actions.some((a) => a.genre === 'reglages' && a.reglages.vitesseVoix < 1.1) ? '' : 'vitesse pas baissée' },
  { cat: 'Voix', etapes: ['Parle plus fort.'], verif: ([r]) => r.actions.some((a) => a.genre === 'reglages' && a.reglages.volumeVoix > 1) ? '' : 'voix pas plus forte' },
  { cat: 'Voix', etapes: ['Change de voix.'], verif: ([r]) => r.actions.some((a) => a.genre === 'reglages' && /Jean|Thierry|Sylvie|Antoine/.test(a.reglages.voixBob)) && /voix/.test(r.reponse) ? '' : 'voix pas changée' },

  // « Répète »
  { cat: 'Répète', etapes: ['Combien font 37 fois 22 ?', 'Répète.'], verif: (rs) => /814/.test(rs[1].reponse) && rs[1].secondes < 1 ? '' : 'n\'a pas répété 814' },
  { cat: 'Répète', etapes: ['Combien font 37 fois 22 ?', "Écris-le à l'écran."], verif: (rs) => /écran/i.test(rs[1].reponse) ? '' : 'pas mis à l\'écran' },

  // Son carnet des écoles (l'examen se sert d'un carnet à part, en mémoire)
  { cat: 'Écoles', etapes: ["Aujourd'hui je suis allé à Eurêka.", "Où je suis allé aujourd'hui ?"],
    verif: (rs) => /eur[eê]ka/i.test(rs[1].reponse) && rs[0].secondes < 1 && rs[1].secondes < 1 ? '' : 'Eurêka pas noté tout de suite' },
  { cat: 'Écoles', etapes: ["Hier je suis allé à l'école Sainte-Marie de 8 h à midi.", "J'étais où hier ?"],
    verif: (rs) => /Sainte-Marie/i.test(rs[1].reponse) && /midi/.test(rs[1].reponse) ? '' : 'Sainte-Marie ou les heures pas notées' },
  { cat: 'Écoles', etapes: ['Ce matin je suis allé à Eurêka pis cet après-midi à Sainte-Marie.', 'Quand je suis allé à Sainte-Marie la dernière fois ?'],
    verif: (rs) => /aujourd'hui/i.test(rs[1].reponse) && /apr[eè]s-midi/i.test(rs[1].reponse) ? '' : 'les deux écoles pas notées' },
  { cat: 'Écoles', etapes: ['Je suis allé à Eurêka hier.', "Aujourd'hui j'ai travaillé à Eurêka.", 'Combien de fois je suis allé à Eurêka ?'],
    verif: (rs) => /^2 fois/i.test(rs[2].reponse) ? '' : 'pas 2 fois' },
  { cat: 'Écoles', etapes: ["Aujourd'hui je suis allé à Eurêka.", "Non, c'était pas Eurêka, c'était Sainte-Marie.", "Où je suis allé aujourd'hui ?"],
    verif: (rs) => /Sainte-Marie/i.test(rs[2].reponse) && !/eur[eê]ka/i.test(rs[2].reponse) ? '' : 'correction pas faite' },
  { cat: 'Écoles', etapes: ['Je suis allé chez Canac acheter des vis.', "Où je suis allé aujourd'hui ?"],
    verif: (rs) => /rien/i.test(rs[1].reponse) ? '' : 'Canac noté comme une école' },

  // Plusieurs choses à la fois
  { cat: 'Double', etapes: ['Mets un rappel à 16 h pour fermer la porte de garage pis donne-moi la météo.'], verif: ([r]) => {
    if (!r.actions.some((a) => a.genre === 'rappel' && a.heure === '16:00')) return 'rappel oublié';
    return /degr|°|nuag|soleil|neige|pluie|temp|\d/i.test(r.reponse) ? '' : 'météo oubliée'; } },
  { cat: 'Double', etapes: ["Mets un minuteur de 10 minutes et dis-moi c'est combien 3/8 en millimètres."], verif: ([r]) => {
    if (!r.actions.some((a) => a.genre === 'minuteur' && a.secondes === 600)) return 'minuteur oublié';
    return proche(r.reponse, 9.5, 0.1) ? '' : 'conversion oubliée'; } },

  // Style et jasette
  { cat: 'Style', etapes: ['Ça va ?'], verif: ([r]) => nbPhrases(r.reponse) <= 2 && r.reponse.length < 120 ? '' : 'trop long pour « Ça va ? »' },
  { cat: 'Style', etapes: ['Quelle mèche pour un avant-trou de vis numéro 8 dans du pin ?'], verif: ([r]) => /\/64|\/32|sur 64|sur 32|soixante-quatri|trente-deuxi|mm|millim/i.test(r.reponse) ? '' : 'pas de grosseur de mèche' },
  { cat: 'Style', etapes: ['Explique-moi en deux phrases comment purger des freins.'], verif: ([r]) => nbPhrases(r.reponse) <= 4 ? '' : 'trop long' },

  // Transcription imparfaite (le micro se trompe)
  { cat: 'Micro', etapes: ['combien de milli mètres dans trois pousses et quart'], verif: ([r]) => proche(r.reponse, 82.55, 0.1) ? '' : 'n\'a pas deviné « pouces »' },
  // Bon sens : les erreurs vues chez lui (répondre à côté, se taire, parler du micro)
  { cat: 'Bon sens', etapes: ["J'ervis. Je vais tester le micro. Ça veut ?"], verif: ([r]) => r.aRepondu ? '' : 'pas de réponse' },
  { cat: 'Bon sens', suite: true, etapes: ['Combien font 12 fois 12 ?', 'Ouais, est-ce que ça va ?'],
    verif: (rs) => rs[1].aRepondu && !rs[1].actions.some((a) => a.genre === 'pas-pour-moi') ? '' : 'a pris une vraie question pour une jasette' },
  { cat: 'Bon sens', suite: true, etapes: ['Quelle heure est-il ?', 'Chérie, as-tu vu mes clés de char ?'],
    verif: (rs) => rs[1].actions.some((a) => a.genre === 'pas-pour-moi') && !rs[1].reponse ? '' : 'a répondu à une phrase pour quelqu\'un d\'autre' },
  { cat: 'Bon sens', etapes: ["C'est quoi la capitale de l'Australie ?"], verif: ([r]) => /canberra/i.test(r.reponse) ? '' : 'pas Canberra' },
  // Raisonnement : des petits problèmes de tous les jours, où un modèle trop vite se trompe
  { cat: 'Raisonnement', etapes: ["J'ai 3 planches de 8 pieds pis j'ai besoin de 5 morceaux de 3 pieds. Est-ce que j'en ai assez ?"],
    verif: ([r]) => /\b(oui|ouais)\b|t.en as (assez|en masse)|suffi/i.test(r.reponse) && !/pas assez|il (t.en )?manque/i.test(r.reponse) ? '' : 'mauvais raisonnement (6 morceaux, donc oui)' },
  { cat: 'Raisonnement', etapes: ["J'ai besoin de 7 morceaux de 3 pieds. Avec des planches de 8 pieds, combien de planches il me faut ?"],
    verif: ([r]) => /\b4 planches|quatre planches/i.test(r.reponse) ? '' : '4 planches (2 morceaux par planche)' },
  { cat: 'Raisonnement', etapes: ["Une boîte a 100 vis. J'en mets 8 par feuille de gypse. Combien de feuilles je peux poser avec 3 boîtes ?"],
    verif: ([r]) => /\b37\b|trente-sept/i.test(r.reponse) ? '' : '37 feuilles' },
  { cat: 'Raisonnement', etapes: ['Je pars à 7 h 40 pis ça prend 1 h 35 de route. J\'arrive à quelle heure ?'],
    verif: ([r]) => /9 ?h(eures?)? ?15|9:15|neuf heures (et )?(quinze|quart)/i.test(r.reponse) ? '' : '9 h 15' },
  { cat: 'Raisonnement', etapes: ['Ma pièce fait 12 par 15 pieds. Les boîtes de plancher font 20 pieds carrés. Combien de boîtes avec 10 % de perte ?'],
    verif: ([r]) => /\b10 bo[iî]tes|dix bo[iî]tes/i.test(r.reponse) ? '' : '10 boîtes (198 pieds carrés)' },
  { cat: 'Raisonnement', etapes: ['Mon char fait 8 litres aux 100. Combien de litres pour aller à Montréal pis revenir, si c\'est 85 kilomètres chaque bord ?'],
    verif: ([r]) => proche(r.reponse, 13.6, 0.05) ? '' : '13,6 litres' },
  { cat: 'Bon sens', etapes: ["Réponds juste par oui ou non : est-ce que l'eau gèle à zéro degré ?"], verif: ([r]) => /^\s*oui\b/i.test(r.reponse) && r.reponse.length < 25 ? '' : 'pas juste « oui »' },
  { cat: 'Bon sens', etapes: ['Mon garage fait 24 par 30 pieds.', 'Combien ça fait de pieds carrés ?'], verif: (rs) => proche(rs[1].reponse, 720, 0) ? '' : 'a oublié les mesures (720)' },
  { cat: 'Bon sens', etapes: ['Quelle longueur de vis pour poser du gypse d\'un demi-pouce sur des montants de bois ?'],
    verif: ([r]) => /1 ?1\/4|1 et (1\/4|quart)|pouce et (un )?quart|1 ?5\/8|pouce et (cinq|5) huiti|1,25|32 ?mm|41 ?mm/i.test(r.reponse) ? '' : 'pas 1 1/4 ou 1 5/8 de pouce' },
  { cat: 'Bon sens', etapes: ['Trouve-moi une quincaillerie à Granby.'], verif: ([r]) => r.aRepondu && /granby/i.test(r.reponse) ? '' : 'pas de quincaillerie à Granby' },
  { cat: 'Micro', etapes: ['mais un minuteur de cinq minutes'], verif: ([r]) => r.actions.some((a) => a.genre === 'minuteur' && a.secondes === 300) ? '' : 'n\'a pas compris « mets un minuteur »' },
];

// ---------- examen ----------
(async () => {
  let serveur = null;
  if ((await requete('/api/ping', null, 'GET')).statut !== 200) {
    console.log('  Jarvis ne roule pas : je le démarre pour l\'examen…');
    serveur = spawn(process.execPath, [path.join(RACINE, 'server.js')], { cwd: RACINE, stdio: 'ignore' });
    for (let i = 0; i < 60 && (await requete('/api/ping', null, 'GET')).statut !== 200; i++) await attendre(1000);
  }
  const cfg = JSON.parse((await requete('/api/config', null, 'GET')).corps || '{}');
  const filtre = process.argv[2] ? new RegExp(process.argv[2], 'i') : null;
  const tests = TESTS.filter((t) => !filtre || filtre.test(t.cat));
  console.log(`\n  Examen de Jarvis : ${tests.length} situations · cerveau « ${cfg.cerveau} »\n`);
  const lignes = [`Examen du ${new Date().toLocaleString('fr-CA')} · cerveau ${cfg.cerveau}`, ''];
  const parCat = {};
  let reussis = 0; const temps = [];
  for (const [n, t] of tests.entries()) {
    await requete('/api/nouvelle-conversation', { examen: true });
    const minuteurs = []; const rs = [];
    for (const [k, e] of t.etapes.entries()) {
      // musique, app : ce qui joue et ce qui est ouvert dans Jarvis ; suite : les étapes après la 1re sont dites sans « Jarvis »
      const r = await demander(e, minuteurs.slice(), t.musique, t.app, !!t.suite && k > 0);
      appliquer(minuteurs, r.actions); rs.push(r); temps.push(r.secondes);
    }
    const dernier = rs[rs.length - 1];
    let raison = dernier.fin.ok === false ? `erreur : ${dernier.fin.erreur}${dernier.fin.detail ? ' (' + dernier.fin.detail + ')' : ''}` : t.verif(rs, minuteurs);
    if (!raison) raison = STYLE(dernier);
    const ok = !raison;
    if (ok) reussis++;
    parCat[t.cat] = parCat[t.cat] || [0, 0]; parCat[t.cat][1]++; if (ok) parCat[t.cat][0]++;
    const quoi = `${ok ? '✓' : '✗'} [${t.cat}] ${t.etapes.join(' → ')}`;
    console.log(`  ${quoi}  (${dernier.secondes.toFixed(1)} s, ${dernier.fin.cerveau || '?'})`);
    lignes.push(quoi, `    Jarvis : ${dernier.reponse || '(rien)'}`);
    if (dernier.actions.length) lignes.push(`    Actions : ${JSON.stringify(dernier.actions)}`);
    if (!ok) { console.log(`      → ${raison}\n      Jarvis : ${dernier.reponse.slice(0, 160) || '(rien)'}`); lignes.push(`    ÉCHEC : ${raison}`); }
    lignes.push('');
  }
  temps.sort((a, b) => a - b);
  const median = temps[Math.floor(temps.length / 2)] || 0;
  const resume = [`NOTE : ${reussis}/${tests.length} (${Math.round(100 * reussis / tests.length)} %) · temps médian ${median.toFixed(1)} s`,
    ...Object.entries(parCat).map(([c, [a, b]]) => `  ${c} : ${a}/${b}`)];
  console.log('\n  ' + resume.join('\n  ') + `\n\n  Détails : ${RAPPORT}\n`);
  fs.writeFileSync(RAPPORT, [...resume, '', ...lignes].join('\n'), 'utf8');
  await requete('/api/nouvelle-conversation', { examen: true });
  if (serveur) serveur.kill();
})();
