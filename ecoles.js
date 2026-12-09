// Le carnet des écoles : où il est allé travailler, jour par jour.
// « Aujourd'hui je suis allé à Eurêka », « hier à l'école Sainte-Marie de 8 h à midi »,
// puis « où je suis allé hier ? », « quand je suis allé à Eurêka la dernière fois ? ».
// Gardé dans bob/ecoles.json, jamais publié. commandeEcole() comprend la phrase ; creerCarnet() garde les visites.
'use strict';
const fs = require('fs');

// Même longueur que le texte : sert à chercher sans accents et à couper le texte original aux mêmes endroits
const sansAccents = (s) => [...s].map((c) => c.normalize('NFD').charAt(0)).join('').toLowerCase();
const deux = (n) => String(n).padStart(2, '0');
const texteDate = (d) => `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
const dateDe = (t) => { const [a, m, j] = t.split('-').map(Number); return new Date(a, m - 1, j); };
const decaler = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const jourSeul = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const majuscule = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MOIS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const MOIS_DITS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

// « L'école Eurêka », « Eureka » et « école eurêka » : la même école
function cle(nom) {
  const t = sansAccents(nom).replace(/['’-]/g, ' ').replace(/\bst\b/g, 'saint').replace(/\bste\b/g, 'sainte').replace(/\s+/g, ' ').trim();
  return t.replace(/\b(?:l|la|le|les|de|du|des|d|ecole|ecoles|primaire|secondaire)\b/g, ' ').replace(/\s+/g, ' ').trim() || t;
}
const MOT_ECOLE = /\b(?:ecole|polyvalente|college|cegep|academie|seminaire|pavillon|primaire|secondaire|centre de services|commission scolaire)\b/;
// « Je suis allé chez Canac », « à la pêche » : pas une école (le cerveau répond comme d'habitude)
const PAS_UNE_ECOLE = /^(?:la |le |les |l |au |aux )?(?:job|jobine|travail|ouvrage|bureau|shop|garage|maison|chalet|lit|dehors|toilettes?|salle de bain|peche|chasse|messe|eglise|hockey|golf|gym|arena|cinema|resto|restaurant|epicerie|depanneur|pharmacie|banque|caisse|poste|hopital|clinique|dentiste|docteur|medecin|magasin|centre d achat|centre d achats|canac|rona|home depot|reno depot|bmr|patrick morin|walmart|costco|ikea|canadian tire|princess auto|iga|metro|maxi|provigo|super c|jean coutu|uniprix|familiprix|tim|tim hortons|mcdo|mcdonald|subway|ville|marche|spa|plage|lac|camping|bois|foret|recherche|veille|bout|court|retraite|jeun|l aise|plat)\b/;

// ---------------------------------------------------------------
// Les jours et les heures dits à la voix. t : texte sans accents, tirets et apostrophes changés en espaces.
// ---------------------------------------------------------------
const RE_JOUR = new RegExp(String.raw`\b(?:(avant hier)|hier|aujourd hui|ce matin|a matin|ce midi|cet apres midi|cet aprem|tantot|ce soir|a soir|(${JOURS.join('|')})(?: (passe|dernier))?|le (\d{1,2}|premier|1er)(?! ?h\b| heures?)(?: (${MOIS.join('|')}))?)\b`);
// Le jour dont il parle (le plus récent qui a ce nom), ou null
function jourDit(t, auj) {
  const m = RE_JOUR.exec(t);
  if (!m) return null;
  if (m[1]) return decaler(auj, -2);
  if (/^hier/.test(m[0])) return decaler(auj, -1);
  if (m[2]) {
    let n = (auj.getDay() - JOURS.indexOf(m[2]) + 7) % 7;
    if (m[3] && n === 0) n = 7; // « mercredi passé », dit un mercredi
    return decaler(auj, -n);
  }
  if (m[4]) {
    const jour = /^\d+$/.test(m[4]) ? +m[4] : 1;
    let mois = m[5] ? MOIS.indexOf(m[5]) : auj.getMonth();
    let d = new Date(auj.getFullYear(), mois, jour);
    if (d > auj) d = m[5] ? new Date(auj.getFullYear() - 1, mois, jour) : new Date(auj.getFullYear(), mois - 1, jour);
    return d.getDate() === jour ? d : null;
  }
  return auj;
}
function momentDit(t) {
  if (/\b(?:ce matin|a matin|le matin|hier matin|en avant midi|l avant midi|avant midi|la matinee)\b/.test(t)) return 'matin';
  if (/\b(?:cet apres midi|cet aprem|l apres midi|en apres midi|hier apres midi|apres midi)\b/.test(t)) return 'après-midi';
  if (/\b(?:toute la journee|la journee au complet|la journee de temps)\b/.test(t)) return 'journée';
  if (/\b(?:ce soir|a soir|hier soir|le soir|en soiree)\b/.test(t)) return 'soir';
  return '';
}
const NOMBRES = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, midi: 12 };
const H = String.raw`(\d{1,2}|une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|midi)(?: ?(?:h|heures?)(?: ?(\d{2}|et demie?|et quart))?)?`;
const RE_HEURES = new RegExp(String.raw`\b(?:de|entre) ${H} (?:a|et|jusqu a) ${H}`);
// « de 8 h à midi » → { debut: '08:00', fin: '12:00' } ; « de 1 h à 3 h » : l'après-midi (on travaille le jour)
function heuresDites(t) {
  const m = RE_HEURES.exec(t);
  if (!m) return null;
  const lire = (h, min) => [/^\d+$/.test(h) ? +h : NOMBRES[h], !min ? 0 : /demi/.test(min) ? 30 : /quart/.test(min) ? 15 : +min];
  let [h1, m1] = lire(m[1], m[2]);
  let [h2, m2] = lire(m[3], m[4]);
  if (m[1] !== 'midi' && h1 >= 1 && h1 <= 6) h1 += 12;
  if (h2 < 12 && (h2 * 60 + m2 <= h1 * 60 + m1)) h2 += 12;
  if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59 || h2 * 60 + m2 <= h1 * 60 + m1) return null;
  return { debut: `${deux(h1)}:${deux(m1)}`, fin: `${deux(h2)}:${deux(m2)}` };
}

// ---------------------------------------------------------------
// Comprendre la phrase
// ---------------------------------------------------------------
// « j'ai fait l'école Eurêka » : l'école sans préposition
const PREPOSITION = String.raw`(?:a l ecole|a la polyvalente|a l academie|au college|au cegep|l ecole|la polyvalente|l academie|le college|le cegep|a la|a l|aux|au|a|chez|dans)`;
const TYPES = { ecole: 'École', polyvalente: 'Polyvalente', academie: 'Académie', college: 'Collège', cegep: 'Cégep' };
// « je suis allé à », « j'ai été à », « j'étais à », « je suis passé à », « j'ai travaillé à »…
const ALLER = String.raw`(?:(?:je suis|j suis|chu|on est|je me suis rendue?|on s est rendus?) (?:alle|allee|alles|allees|passe|passee|passes|rendu|rendue|rendus|alle travailler|allee travailler|alle faire une job|allee faire une job|alle faire un tour|allee faire un tour)|(?:j ai|on a) (?:ete|travaille|passe la journee|passe l avant midi|passe l apres midi|passe la matinee|ete faire une job|fait une job)|(?:j etais|on etait))`;
const RE_NOTER = new RegExp(String.raw`\b(${ALLER}|je suis|j suis) (?=${PREPOSITION} )`, 'd');
const RE_FAIT = new RegExp(String.raw`\b(?:j ai|on a) fait (?=(?:l ecole|la polyvalente|le college|le cegep|l academie) )`, 'd');
// Où finit le nom de l'école
const FIN_NOM = new RegExp(String.raw` (?:de|entre) (?:\d|une?\b|deux\b|trois\b|quatre\b|cinq\b|six\b|sept\b|huit\b|neuf\b|dix\b|onze\b|douze\b|midi\b)| (?:ce|cet|hier|le|l|en|a|la) (?:matin|apres midi|avant midi|aprem|soir|matinee)\b| (?:aujourd hui|avant hier|hier|tantot|toute la journee|la journee)\b| (?:${JOURS.join('|')})\b| le \d| pour | mais |,| (?:pis|puis|ensuite|apres ca) | et (?=j ai |on a |c etait |pour )| (?:j ai|on a|j etais|c etait|il y avait|y avait) |$`);
// Une autre école dans la même phrase : « … pis cet après-midi à Sainte-Marie »
const RE_SUITE = new RegExp(String.raw`(?:,? (?:pis|puis|ensuite|apres ca|et apres|et ensuite|et)|,)(?= (?:(?:ce|cet|l|en|a) (?:matin|apres midi|avant midi|aprem)\s)?(?:je suis alle\w* |j ai ete |j etais )?${PREPOSITION} )`, 'g');

// Renvoie { action, … } ou null. action : noter, ou, derniere, combien, montrer, enlever
// connues : les écoles déjà dans le carnet (un nom sans le mot « école » est reconnu)
function commandeEcole(texte, maintenant = new Date(), connues = []) {
  const auj = jourSeul(maintenant);
  const question = /\?\s*$/.test(String(texte || ''));
  const doux = String(texte || '').replace(/[’`]/g, "'").replace(/[\u{10000}-\u{10FFFF}]/gu, ' ')
    .replace(/(\d)\s*h\s*(\d{2})\b/gi, '$1 h $2').replace(/(\d)h\b/gi, '$1 h')
    .replace(/[?!.;:«»"()]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:(?:hey|ok|jarvis|bon|alors|ben|fait que|faque),?\s+)+/i, '')
    .replace(/,?\s+(?:s'il te pla[iî]t|stp|svp|jarvis|merci)$/i, '');
  // Les apostrophes et les tirets deviennent des espaces : même longueur, pour couper les noms dans doux
  const t = sansAccents(doux).replace(/['-]/g, ' ');
  const cles = connues.map(cle);
  const estConnue = (nom) => cles.includes(cle(nom));
  const nomDans = (debut, fin) => doux.slice(debut, fin).replace(/^[\s,'-]+|[\s,'-]+$/g, '');
  const periode = (reste) => periodeDite(reste, auj);
  let m;

  // --- Les questions ---
  if ((m = /^(?:ou (?:est ce que |que |qu )?(?:je suis|j suis|chu) (?:alle|allee|passe)|ou (?:est ce que )?(?:j etais|j ai ete|j ai travaille)|(?:j etais|j ai ete|j ai travaille|je suis alle|je suis allee) ou|c est quoi mes ecoles|(?:c est )?quoi mes ecoles|quelles? ecoles? (?:j ai faites?|j ai fait|que j ai faites?|je suis alle|j ai visitees?|j ai eues?)|c est quoi les ecoles (?:que j ai faites?|ou je suis alle))(?: (.+))?$/.exec(t)))
    return { action: 'ou', ...(periode(m[1] || '') || periode('cette semaine')) };
  if ((m = /^(?:c est )?quand (?:est ce que |que )?(?:je suis alle|je suis allee|j ai ete|j etais|je suis passe|j ai travaille) (?:a l ecole |a la |a l |aux |au |a |chez )?(.+?)(?: (?:la|pour la) derniere fois)?$/d.exec(t))
    || (m = /^(?:c est quand )?la derniere fois (?:que |qu )?(?:je suis alle|je suis allee|j ai ete|j etais|je suis passe|j ai travaille) (?:a l ecole |a la |a l |aux |au |a |chez )?(.+?)(?: c etait quand| c est quand)?$/d.exec(t)))
    return { action: 'derniere', ecole: nomDans(...m.indices[1]) };
  if ((m = /^combien (?:de fois|de jours)(?: est ce que| que| qu)? (?:je suis alle|je suis allee|j ai ete|j etais|je suis passe|j ai travaille) (?:a l ecole |a la |a l |aux |au |a |chez )?(.+?)(?: (cette semaine|la semaine (?:passee|derniere)|ce mois ci|ce mois|le mois (?:passe|dernier)|cette annee|depuis le debut de l annee))?$/d.exec(t)))
    return { action: 'combien', ecole: nomDans(...m.indices[1]), ...(periode(m[2] || '') || { du: null, au: texteDate(auj), dit: '' }) };
  if ((m = /^combien d ecoles (?:j ai faites?|j ai fait|j ai visitees?)(?: (.+))?$/.exec(t)))
    return { action: 'ou', compter: true, ...(periode(m[1] || '') || periode('cette semaine')) };
  if ((m = /^(?:montre|affiche|ouvre|sors)(?: moi)? (?:mes ecoles|mon carnet(?: des ecoles| d ecoles)?|le carnet(?: des ecoles)?|mes visites|ou je suis alle|la liste des ecoles|ma liste des ecoles)(?: (.+))?$/.exec(t)))
    return { action: 'montrer', ...(periode(m[1] || '') || periode('ce mois ci')) };
  if ((m = /^est ce que (?:je suis alle|je suis allee|j ai ete|j etais|je suis passe) (?:a l ecole |a la |a l |aux |au |a |chez )?(.+?) (aujourd hui|hier|avant hier|ce matin|cet apres midi|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: passe| dernier)?|le \d{1,2}(?: \w+)?|cette semaine|la semaine (?:passee|derniere)|ce mois ci|ce mois)$/d.exec(t)))
    return { action: 'ou', verifier: nomDans(...m.indices[1]), ...periode(m[2]) };

  // --- Enlever (une erreur, un changement) ---
  if (/^(?:efface|enleve|annule|retire|ote) la derniere (?:ecole|visite)(?: (?:que j ai notee?|du carnet|de mon carnet))?$/.test(t)) return { action: 'enlever', derniere: true };
  if ((m = /^(?:efface|enleve|retire|ote|supprime)(?: l ecole| la visite (?:a|au|a l ecole))? (.+?) (?:de mon carnet|du carnet|de mes ecoles|(?:d |de |du )?(aujourd hui|hier|avant hier|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: passe| dernier)?|le \d{1,2}(?: \w+)?))$/d.exec(t)))
    return { action: 'enlever', ecole: nomDans(...m.indices[1]), date: m[2] ? texteDate(jourDit(m[2], auj) || auj) : null };

  // --- Noter : « aujourd'hui je suis allé à Eurêka » ---
  if (question || /^(?:ou|quand|combien|est ce que|pourquoi|comment|quel|quelle|quelles|c est quand)\b/.test(t)) return null;
  m = RE_NOTER.exec(t) || RE_FAIT.exec(t);
  if (!m) return null;
  const present = /^(?:je suis|j suis)$/.test(m[1] || '');
  const debut = m.indices[0][1];
  const reste = t.slice(debut);
  const date = jourDit(t, auj) || auj;
  const avant = t.slice(0, m.indices[0][0]);
  // Les morceaux : une école chacun ; un morceau sans école (« pis j'ai réparé la porte ») est une note
  const coupes = [0];
  for (const s of reste.matchAll(RE_SUITE)) coupes.push(s.index, s.index + s[0].length);
  coupes.push(reste.length);
  const visites = [];
  for (let k = 0; k < coupes.length; k += 2) {
    const morceau = reste.slice(coupes[k], coupes[k + 1]);
    const decalage = debut + coupes[k];
    const p = new RegExp(String.raw`^\s*(?:(?:ce|cet|l|en|a) (?:matin|apres midi|avant midi|aprem)\s)?(?:je suis alle\w* |j ai ete |j etais )?(${PREPOSITION}) `, 'd').exec(morceau);
    if (!p) {
      const note = noteDans(morceau, doux, decalage);
      if (note && visites.length) visites[visites.length - 1].note = [visites[visites.length - 1].note, note].filter(Boolean).join(', ');
      continue;
    }
    const apres = morceau.slice(p.indices[0][1]);
    const finNom = Math.max(0, FIN_NOM.exec(' ' + apres).index - 1); // l'espace ajoutée : un nom vide finit tout de suite
    const prep = p[1];
    let nom = nomDans(decalage + p.indices[0][1], decalage + p.indices[0][1] + finNom);
    // « Je suis allé à l'école » : laquelle ? Le cerveau demandera
    if (!nom || /^(?:l')?(?:ecole|polyvalente|academie|college|cegep)$/.test(sansAccents(nom))) return null;
    const type = /(ecole|polyvalente|academie|college|cegep)$/.exec(prep);
    if (type) nom = `${TYPES[type[1]]} ${nom}`;
    nom = majuscule(nom.replace(/\s+/g, ' ').trim());
    if (nom.split(' ').length > 6) return null;
    const ecole = MOT_ECOLE.test(sansAccents(`${prep} ${nom}`)) || estConnue(nom);
    if (!ecole && (prep === 'chez' || PAS_UNE_ECOLE.test(sansAccents(nom).replace(/['-]/g, ' ')))) return null;
    if (!ecole && present && !RE_JOUR.test(t)) return null; // « je suis à jeun » n'est pas une visite
    const v = { date: texteDate(date), ecole: nom };
    const heures = heuresDites(morceau);
    const moment = momentDit(morceau) || (k === 0 ? momentDit(avant) : '');
    if (heures) Object.assign(v, heures);
    else if (moment) v.moment = moment;
    const note = noteDans(apres.slice(finNom), doux, decalage + p.indices[0][1] + finNom);
    if (note) v.note = note;
    visites.push(v);
  }
  return visites.length ? { action: 'noter', visites } : null;
}
// « … pour réparer le chauffage », « … j'ai changé une serrure » : ce qu'il a fait, en court
function noteDans(t, doux, decalage) {
  const m = /(?:^|\s)(?:pour|j ai|on a)\s+(.+)$/d.exec(t);
  if (!m) return '';
  return doux.slice(decalage + m.indices[1][0], decalage + m.indices[1][1])
    .replace(/\s+(?:de \d.*|aujourd'hui|hier|ce matin|cet après-midi)$/i, '').replace(/^[\s,]+|[\s,]+$/g, '').slice(0, 120);
}

// « cette semaine », « hier », « le mois passé » → { du, au, dit } (dates AAAA-MM-JJ), ou null
function periodeDite(t, auj) {
  t = t.replace(/['-]/g, ' ').replace(/^(?:a |en |pour |dans |durant |pendant |de |du |d )/, '').trim();
  if (!t) return null;
  const lundi = decaler(auj, -((auj.getDay() + 6) % 7));
  const p = (du, au, dit) => ({ du: texteDate(du), au: texteDate(au), dit });
  if (/^(?:cette semaine|la semaine|semaine|depuis lundi)$/.test(t)) return p(lundi, auj, 'cette semaine');
  if (/^(?:la semaine (?:passee|derniere|d avant)|semaine passee|semaine derniere)$/.test(t)) return p(decaler(lundi, -7), decaler(lundi, -1), 'la semaine passée');
  if (/^(?:ce mois ci|ce mois|le mois|mois|depuis le debut du mois)$/.test(t)) return p(new Date(auj.getFullYear(), auj.getMonth(), 1), auj, 'ce mois-ci');
  if (/^(?:le mois (?:passe|dernier)|mois passe|mois dernier)$/.test(t)) return p(new Date(auj.getFullYear(), auj.getMonth() - 1, 1), new Date(auj.getFullYear(), auj.getMonth(), 0), 'le mois passé');
  if (/^(?:cette annee|depuis le debut de l annee|l annee)$/.test(t)) return p(new Date(auj.getFullYear(), 0, 1), auj, 'cette année');
  const mois = new RegExp(`^(?:au mois d |au mois de |le mois d |le mois de )?(${MOIS.join('|')})$`).exec(t);
  if (mois) {
    const n = MOIS.indexOf(mois[1]);
    const an = n > auj.getMonth() ? auj.getFullYear() - 1 : auj.getFullYear();
    return p(new Date(an, n, 1), new Date(an, n + 1, 0), `en ${MOIS_DITS[n]}`);
  }
  if (!RE_JOUR.test(t) || t.split(' ').length > 4) return null;
  const d = jourDit(t, auj);
  return d ? p(d, d, jourEnMots(texteDate(d), auj)) : null;
}

// ---------------------------------------------------------------
// Le carnet gardé : fichier null = en mémoire seulement (l'examen ne laisse aucune trace)
// Une visite : { date: 'AAAA-MM-JJ', ecole, debut?: 'HH:MM', fin?: 'HH:MM', moment?, note?, ajoute }
// ---------------------------------------------------------------
function creerCarnet(fichier) {
  let memoire = { visites: [] };
  const lire = () => {
    if (!fichier) return memoire;
    let texte;
    try { texte = fs.readFileSync(fichier, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return { visites: [] }; throw e; }
    try { const d = JSON.parse(texte); if (Array.isArray(d.visites)) return d; } catch {}
    // Fichier abîmé : on le garde de côté au lieu de l'écraser, et on repart à neuf
    const copie = `${fichier}.abime-${Date.now()}`;
    fs.copyFileSync(fichier, copie);
    console.log(`[ecoles] ${fichier} illisible, gardé dans ${copie}`);
    return { visites: [] };
  };
  const ecrire = (d) => {
    d.visites.sort((a, b) => a.date.localeCompare(b.date) || String(a.debut || '').localeCompare(String(b.debut || '')));
    if (!fichier) { memoire = d; return; }
    fs.writeFileSync(fichier + '.tmp', JSON.stringify(d, null, 1), 'utf8');
    fs.renameSync(fichier + '.tmp', fichier);
  };
  // Les écoles déjà vues, avec le nom écrit la première fois
  const ecoles = (d) => {
    const vues = new Map();
    for (const v of d.visites) if (!vues.has(cle(v.ecole))) vues.set(cle(v.ecole), v.ecole);
    return [...vues.values()];
  };
  return {
    toutes: () => lire().visites,
    ecoles: () => ecoles(lire()),
    // Le nom déjà connu (« Eureka » dit, « Eurêka » gardé)
    nomConnu: (nom) => ecoles(lire()).find((e) => cle(e) === cle(nom)) || null,
    noter(visites) {
      const d = lire();
      const notees = [];
      for (const v of visites) {
        const nom = ecoles(d).find((e) => cle(e) === cle(v.ecole)) || v.ecole;
        const deja = d.visites.find((x) => x.date === v.date && cle(x.ecole) === cle(nom));
        if (deja) { // la même visite redite : on garde ce qu'il ajoute (les heures, une note)
          for (const k of ['debut', 'fin', 'moment']) if (v[k]) deja[k] = v[k];
          if (v.note && !String(deja.note || '').includes(v.note)) deja.note = [deja.note, v.note].filter(Boolean).join(', ');
          notees.push(deja);
        } else {
          const nouvelle = { ...v, ecole: nom, ajoute: new Date().toISOString() };
          d.visites.push(nouvelle);
          notees.push(nouvelle);
        }
      }
      ecrire(d);
      return notees;
    },
    // date null : la visite la plus récente de cette école
    enlever(nom, date) {
      const d = lire();
      const memes = d.visites.filter((x) => cle(x.ecole) === cle(nom) && (!date || x.date === date));
      const cible = date ? memes : memes.slice(-1);
      if (!cible.length) return [];
      d.visites = d.visites.filter((x) => !cible.includes(x));
      ecrire(d);
      return cible;
    },
    enleverDerniere() {
      const d = lire();
      if (!d.visites.length) return [];
      const derniere = d.visites.reduce((a, b) => (String(b.ajoute) > String(a.ajoute) ? b : a));
      d.visites = d.visites.filter((x) => x !== derniere);
      ecrire(d);
      return [derniere];
    },
    entre: (du, au) => lire().visites.filter((v) => (!du || v.date >= du) && (!au || v.date <= au)),
    version() {
      if (!fichier) return 0;
      try { return Math.round(fs.statSync(fichier).mtimeMs); } catch { return 0; }
    },
  };
}

// ---------------------------------------------------------------
// Les mots pour le dire
// ---------------------------------------------------------------
// « aujourd'hui », « hier », « lundi », « mardi le 8 décembre »
function jourEnMots(date, auj) {
  const d = dateDe(date);
  const n = Math.round((jourSeul(auj) - d) / 864e5);
  if (n === 0) return 'aujourd\'hui';
  if (n === 1) return 'hier';
  if (n > 0 && n < 7) return JOURS[d.getDay()];
  return `${JOURS[d.getDay()]} le ${d.getDate() === 1 ? '1er' : d.getDate()} ${MOIS_DITS[d.getMonth()]}${d.getFullYear() !== auj.getFullYear() ? ' ' + d.getFullYear() : ''}`;
}
// « à Eurêka », « à l'école Sainte-Marie », « à la polyvalente… », « au collège… »
function aLEcole(nom) {
  const p = sansAccents(nom);
  const bas = nom.charAt(0).toLowerCase() + nom.slice(1);
  if (/^(?:ecole|academie|institut)\b/.test(p)) return `à l'${bas}`;
  if (/^polyvalente\b/.test(p)) return `à la ${bas}`;
  if (/^(?:college|cegep|seminaire|pavillon|centre)\b/.test(p)) return `au ${bas}`;
  return `à ${nom}`;
}
const heureEnMots = (h) => { const [a, b] = h.split(':').map(Number); return a === 12 && !b ? 'midi' : `${a} h${b ? ' ' + deux(b) : ''}`; };
function quandDansLaJournee(v) {
  if (v.debut && v.fin) return `de ${heureEnMots(v.debut)} à ${heureEnMots(v.fin)}`;
  return { matin: 'le matin', 'après-midi': 'l\'après-midi', journée: 'toute la journée', soir: 'le soir' }[v.moment] || '';
}
function enumerer(mots) {
  return mots.length <= 1 ? mots.join('') : `${mots.slice(0, -1).join(', ')} et ${mots[mots.length - 1]}`;
}
// « à Eurêka de 8 h à midi et à Sainte-Marie »
const visitesEnMots = (vs) => enumerer(vs.map((v) => [aLEcole(v.ecole), quandDansLaJournee(v)].filter(Boolean).join(' ')));
const fois = (n) => (n === 1 ? 'une fois' : `${n} fois`);

// Le carnet pour les cerveaux
function resumeCarnet(carnet, auj = new Date()) {
  const vs = carnet.entre(texteDate(decaler(jourSeul(auj), -45)), null).slice(-40);
  const toutes = carnet.ecoles();
  if (!toutes.length) return '';
  const jour = (v) => `${v.date} (${JOURS[dateDe(v.date).getDay()]})`;
  const detail = (v) => [quandDansLaJournee(v), v.note].filter(Boolean).join(', ');
  return 'Son carnet des écoles (où il est allé travailler ; tu le changes avec [ECOLE: …]). Écoles connues : '
    + toutes.join(', ') + '. Les 45 derniers jours : '
    + (vs.length ? vs.map((v) => `${jour(v)} : ${v.ecole}${detail(v) ? ` (${detail(v)})` : ''}`).join(' ; ') : 'rien') + '.';
}

// Une période du carnet en page pour le canvas, la plus récente en haut
function carnetEnPage(vs, titre, auj = new Date()) {
  const parJour = new Map();
  for (const v of [...vs].reverse()) {
    if (!parJour.has(v.date)) parJour.set(v.date, []);
    parJour.get(v.date).unshift(v);
  }
  const lignes = [`# ${titre}`, ''];
  if (!vs.length) lignes.push('_Rien de noté pour l\'instant._', '');
  for (const [date, jour] of parJour) {
    const d = dateDe(date);
    lignes.push(`## ${majuscule(JOURS[d.getDay()])} ${d.getDate() === 1 ? '1er' : d.getDate()} ${MOIS_DITS[d.getMonth()]}${d.getFullYear() !== auj.getFullYear() ? ' ' + d.getFullYear() : ''}`);
    for (const v of jour) lignes.push(`- **${v.ecole}**${[quandDansLaJournee(v), v.note].filter(Boolean).map((x) => ` · ${x}`).join('')}`);
    lignes.push('');
  }
  if (vs.length) {
    const compte = new Map();
    for (const v of vs) compte.set(v.ecole, (compte.get(v.ecole) || 0) + 1);
    const total = [...compte].sort((a, b) => b[1] - a[1]).map(([e, n]) => `${e} : ${n} fois`).join(' · ');
    lignes.push(`**${vs.length} visite${vs.length > 1 ? 's' : ''}** · ${total}`, '');
  }
  return lignes.join('\n');
}

module.exports = {
  commandeEcole, creerCarnet, resumeCarnet, carnetEnPage, jourEnMots, aLEcole, visitesEnMots, quandDansLaJournee,
  enumerer, fois, cle, texteDate, dateDe, majuscule,
};
