// Les listes de Jarvis (épicerie, quincaillerie, Canac…), dites à la voix :
// « ajoute des vis 2 pouces et demi à ma liste de quincaillerie », « qu'est-ce qu'il y a sur ma liste d'épicerie ? ».
// Gardées dans bob/listes.json, jamais publié. commandeListe() comprend la phrase ; creerListes() garde les listes.
'use strict';
const fs = require('fs');

// Même longueur que le texte : sert à chercher sans accents et à couper le texte original aux mêmes endroits
const sansAccents = (s) => [...s].map((c) => c.normalize('NFD').charAt(0)).join('').toLowerCase();
const cle = (nom) => sansAccents(nom).replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/['’]/g, ' ').replace(/\b(ma|la|mon|ta|liste|de|d|du|des|pour|a|au|aux|chez|le|les|l)\b/g, ' ')
  .replace(/\s+/g, ' ').trim().replace(/s$/, '');
// Les autres noms d'une même liste
const MEME_LISTE = { commission: 'epicerie', course: 'epicerie', marche: 'epicerie', bouffe: 'epicerie', quincaille: 'quincaillerie' };
const cleListe = (nom) => MEME_LISTE[cle(nom)] || cle(nom);

const ARTICLE = /^(?:du|de la|de l'|des|un|une|le|la|les|l'|d'|quelques|encore|aussi)\s+/i;
// « du lait, des œufs pis du pain » → 3 choses ; « 2 pouces et demi » reste une seule
function choses(texte) {
  return texte.split(/\s*,\s*|\s+(?:pis|puis|ainsi que|avec)\s+|\s+et\s+(?!demie?\b|quart\b|trois quarts\b|\d+\/|\d+ (?:quarts?|huiti[eè]mes?|seizi[eè]mes?)\b)/i)
    .map((x) => x.replace(ARTICLE, '').replace(/^(?:aussi|encore)\s+/i, '').trim())
    .filter(Boolean)
    .map((x) => x.charAt(0).toUpperCase() + x.slice(1));
}
const LISTE = "(?:ma|la|mon|notre|ta) liste(?: (.+))?";
const NOM = (s) => (s || '').replace(/^(?:d'|de |du |des |pour |à |a |au |aux |chez )/i, '').trim();
// « … à ma liste pis mets un minuteur » : une 2e demande, pas un nom de liste (le cerveau fait les deux)
const AUTRE_DEMANDE = /\b(pis|puis|ensuite|apres|et (?:mets|ajoute|dis|donne|fais|ouvre|ferme|rappelle))\b/i;

// Renvoie { action, nom, choses } ou null. action : ajouter, lire, enlever, vider, montrer, toutes
function commandeListe(texte) {
  const doux = String(texte || '').replace(/[’`]/g, "'").replace(/-(?=(?:moi|toi|tu|le|la|les|y|en|nous|vous|ce|il|on|je)\b)/gi, ' ')
    .replace(/[?!.;:«»"]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:(?:hey|ok|jarvis|bon|alors),?\s+)+/i, '').replace(/\s+(?:s'il te pla[iî]t|s'il vous pla[iî]t|stp|svp|jarvis|merci)$/i, '')
    .replace(/^(?:peux tu|tu peux|pourrais tu|veux tu)\s+(?:me\s+|m')?/i, '');
  const plat = sansAccents(doux);
  if (!/\blistes?\b/.test(plat)) return null;
  const coupe = (m, k) => (m.indices[k] ? doux.slice(m.indices[k][0], m.indices[k][1]) : '');
  const r = lireCommande(doux, plat, coupe);
  return r && r.nom && (AUTRE_DEMANDE.test(r.nom) || r.nom.split(' ').length > 4) ? null : r;
}
function lireCommande(doux, plat, coupe) {
  let m;
  if ((m = new RegExp(`^(?:quelles? listes?|c'est quoi mes listes|j'ai quelles listes|mes listes|quelles sont mes listes)(?: (?:j'ai|que j'ai|est ce que j'ai))?$`, 'd').exec(plat)))
    return { action: 'toutes' };
  if ((m = new RegExp(`^(?:vide|vider|videz|efface|effacer|supprime|recommence|nettoie|enleve tout(?: ce qu'il y a)?(?: sur| de| dans)?|efface tout(?: sur| de| dans)?)(?: moi)? (?:toute )?${LISTE}$`, 'd').exec(plat)))
    return { action: 'vider', nom: NOM(coupe(m, 1)) };
  if ((m = new RegExp(`^(?:montre|affiche|ouvre|mets)(?: moi)? ${LISTE}(?: (?:a|sur|dans) l'ecran| dans le canvas| a l'ecran)?$`, 'd').exec(plat)))
    return { action: 'montrer', nom: NOM(coupe(m, 1).replace(/ (?:a|sur|dans) l'ecran$| dans le canvas$/i, '')) };
  if ((m = new RegExp(`^(?:qu'est ce qu'il y a|qu'est ce que j'ai|qu'est ce qu'on a|qu'est ce qui (?:est|reste)|c'est quoi|y a quoi|il y a quoi|quoi|lis|lis moi|dis moi|donne moi|rappelle moi|redis moi|relis moi)(?: (?:moi|encore))?(?: (?:sur|dans|de))? ${LISTE}$|^${LISTE}$`, 'd').exec(plat)))
    return { action: 'lire', nom: NOM(coupe(m, 1) || coupe(m, 2)) };
  if ((m = new RegExp(`^(?:ajoute|ajouter|ajoutes|rajoute|rajouter|mets|met|mettre|remets|ecris|inscris|note|prends en note)(?: moi)? (.+?) (?:a|sur|dans) ${LISTE}$`, 'd').exec(plat)))
    return { action: 'ajouter', nom: NOM(coupe(m, 2)), choses: choses(coupe(m, 1)) };
  if ((m = new RegExp(`^(?:enleve|enlever|enleves|retire|retirer|ote|raye|rayer|efface|effacer|supprime|tasse|biffe)(?: moi)? (.+?) (?:de|sur|dans|de sur) ${LISTE}$`, 'd').exec(plat)))
    return { action: 'enlever', nom: NOM(coupe(m, 2)), choses: choses(coupe(m, 1)) };
  return null;
}

// ---------------------------------------------------------------
// Les listes gardées : fichier null = en mémoire seulement (l'examen ne laisse aucune trace)
// ---------------------------------------------------------------
function creerListes(fichier) {
  let memoire = { listes: [] };
  const lire = () => {
    if (!fichier) return memoire;
    let texte;
    try { texte = fs.readFileSync(fichier, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { listes: [] }; throw e; }
    try { const d = JSON.parse(texte); if (Array.isArray(d.listes)) return d; } catch {}
    // Fichier abîmé : on le garde de côté au lieu de l'écraser, et on repart à neuf
    const copie = `${fichier}.abime-${Date.now()}`;
    fs.copyFileSync(fichier, copie);
    console.log(`[listes] ${fichier} illisible, gardé dans ${copie}`);
    return { listes: [] };
  };
  const ecrire = (d) => { if (fichier) fs.writeFileSync(fichier, JSON.stringify(d, null, 2), 'utf8'); else memoire = d; };
  // La liste nommée ; sans nom, la seule qui existe. creer : la fait si elle n'existe pas.
  function trouver(d, nom, creer) {
    if (!nom) return d.listes.length === 1 ? d.listes[0] : null;
    let l = d.listes.find((x) => cleListe(x.nom) === cleListe(nom));
    if (!l && creer) { l = { nom, choses: [] }; d.listes.push(l); }
    return l || null;
  }
  const pareil = (a, b) => cle(a) === cle(b) || cle(a).replace(/s\b/g, '') === cle(b).replace(/s\b/g, '');
  return {
    toutes: () => lire().listes,
    trouver: (nom) => trouver(lire(), nom, false),
    ajouter(nom, quoi) {
      const d = lire(), l = trouver(d, nom, true);
      if (!l) return null;
      const deja = [], ajoutees = [];
      for (const c of quoi) {
        if (l.choses.some((x) => pareil(x.texte, c))) deja.push(c);
        else { l.choses.push({ texte: c, ajoute: new Date().toISOString().slice(0, 10) }); ajoutees.push(c); }
      }
      ecrire(d);
      return { liste: l, deja, ajoutees };
    },
    enlever(nom, quoi) {
      const d = lire(), l = trouver(d, nom, false);
      if (!l) return null;
      const enlevees = [], absentes = [];
      for (const c of quoi) {
        // « enlève les vis » trouve « Vis 2 pouces et demi » s'il n'y en a qu'une
        const exactes = l.choses.filter((x) => pareil(x.texte, c));
        const proches = exactes.length ? exactes : l.choses.filter((x) => cle(x.texte).includes(cle(c).replace(/s$/, '')));
        if (proches.length === 1) { l.choses = l.choses.filter((x) => x !== proches[0]); enlevees.push(proches[0].texte); }
        else absentes.push(c);
      }
      ecrire(d);
      return { liste: l, enlevees, absentes };
    },
    vider(nom) {
      const d = lire(), l = trouver(d, nom, false);
      if (!l) return null;
      l.choses = [];
      ecrire(d);
      return { liste: l };
    },
  };
}

// « ta liste d'épicerie », « ta liste de quincaillerie »
const listeDite = (nom) => `ta liste ${/^[aeiouyhéèêàâîôœ]/i.test(nom) ? "d'" : 'de '}${nom}`;
function enumerer(mots) {
  const m = mots.map((x) => x.charAt(0).toLowerCase() + x.slice(1));
  return m.length <= 1 ? m.join('') : `${m.slice(0, -1).join(', ')} et ${m[m.length - 1]}`;
}

// Les listes en une phrase pour les cerveaux
function resumeListes(store) {
  const l = store.toutes();
  if (!l.length) return '';
  return 'Ses listes (tu les changes avec [LISTE: …]) : ' + l.map((x) => `${x.nom} : ${x.choses.length ? x.choses.slice(0, 30).map((c) => c.texte).join(', ') : '(vide)'}`).join(' ; ') + '.';
}

// Une liste en page pour le canvas
function listeEnPage(liste) {
  const titre = `Liste ${/^[aeiouyhéèêàâîôœ]/i.test(liste.nom) ? "d'" : 'de '}${liste.nom}`;
  return `# ${titre}\n\n${liste.choses.length ? liste.choses.map((c) => `- ${c.texte}`).join('\n') : '_Vide pour l\'instant._'}\n`;
}

module.exports = { commandeListe, creerListes, listeDite, enumerer, resumeListes, listeEnPage, cleListe };
