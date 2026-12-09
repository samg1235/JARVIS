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
const PORT = 4321;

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

async function demander(texte, minuteurs) {
  const debut = Date.now();
  const r = await requete('/api/demander', { texte, minuteurs, examen: true });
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

  // Plusieurs choses à la fois
  { cat: 'Double', etapes: ['Mets un rappel à 16 h pour fermer la porte de garage pis donne-moi la météo.'], verif: ([r]) => {
    if (!r.actions.some((a) => a.genre === 'rappel' && a.heure === '16:00')) return 'rappel oublié';
    return /degr|°|nuag|soleil|neige|pluie|temp|\d/i.test(r.reponse) ? '' : 'météo oubliée'; } },
  { cat: 'Double', etapes: ["Mets un minuteur de 10 minutes et dis-moi c'est combien 3/8 en millimètres."], verif: ([r]) => {
    if (!r.actions.some((a) => a.genre === 'minuteur' && a.secondes === 600)) return 'minuteur oublié';
    return proche(r.reponse, 9.5, 0.1) ? '' : 'conversion oubliée'; } },

  // Style et jasette
  { cat: 'Style', etapes: ['Ça va ?'], verif: ([r]) => nbPhrases(r.reponse) <= 2 && r.reponse.length < 120 ? '' : 'trop long pour « Ça va ? »' },
  { cat: 'Style', etapes: ['Quelle mèche pour un avant-trou de vis numéro 8 dans du pin ?'], verif: ([r]) => /\/64|\/32|sur 64|sur 32|mm|millim/i.test(r.reponse) ? '' : 'pas de grosseur de mèche' },
  { cat: 'Style', etapes: ['Explique-moi en deux phrases comment purger des freins.'], verif: ([r]) => nbPhrases(r.reponse) <= 4 ? '' : 'trop long' },

  // Transcription imparfaite (le micro se trompe)
  { cat: 'Micro', etapes: ['combien de milli mètres dans trois pousses et quart'], verif: ([r]) => proche(r.reponse, 82.55, 0.1) ? '' : 'n\'a pas deviné « pouces »' },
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
    for (const e of t.etapes) {
      const r = await demander(e, minuteurs.slice());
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
