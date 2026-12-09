// Les calculs d'atelier, exacts et tout de suite, sans cerveau : fractions de pouce, pieds et pouces,
// conversions, béton, peinture, bardeaux, feuilles de contreplaqué ou de gypse, taxes.
// calculAtelier(texte) reçoit la phrase transcrite et renvoie la phrase à dire. Il renvoie null si la phrase
// n'est pas un calcul compris au complet : le cerveau rapide s'en occupe alors.
'use strict';

const TAXES_QC = 0.14975;        // TPS 5 % + TVQ 9,975 %
const SAC_BETON_PI3 = 0.5;       // un sac de 30 kg donne environ un demi-pied cube (0,014 m³)
const COUVERTURE_GALLON = 400;   // un gallon de peinture (3,78 L) couvre environ 400 pieds carrés par couche
const GALLON_PEINTURE = 3.78, PINTE = 0.946;
const PAQUETS_PAR_CARRE = 3;     // bardeaux : 3 paquets couvrent 100 pieds carrés
const PERTE = 0.10;              // bardeaux et feuilles : 10 % de plus pour les coupes

// f : combien vaut une unité en unité de base (mm, m², litres, kg, N·m). f est un nombre, pas une fraction.
const UNITES = {
  po: { dim: 'long', f: 25.4, un: 'pouce', des: 'pouces', mots: ['pouce', 'pouces', 'po', 'pousse', 'pousses', 'inch', 'inches'] },
  pi: { dim: 'long', f: 304.8, un: 'pied', des: 'pieds', mots: ['pied', 'pieds', 'pi', 'ft', 'feet', 'foot'] },
  vg: { dim: 'long', f: 914.4, un: 'verge', des: 'verges', mots: ['verge', 'verges'] },
  mm: { dim: 'long', f: 1, un: 'millimètre', des: 'millimètres', mots: ['mm', 'millimetre', 'millimetres'] },
  cm: { dim: 'long', f: 10, un: 'centimètre', des: 'centimètres', mots: ['cm', 'centimetre', 'centimetres'] },
  m: { dim: 'long', f: 1000, un: 'mètre', des: 'mètres', mots: ['m', 'metre', 'metres'] },
  pi2: { dim: 'surf', f: 0.09290304, un: 'pied carré', des: 'pieds carrés', mots: ['pi2'] },
  m2: { dim: 'surf', f: 1, un: 'mètre carré', des: 'mètres carrés', mots: ['m2'] },
  pi3: { dim: 'vol', f: 28.316846592, un: 'pied cube', des: 'pieds cubes', mots: ['pi3'] },
  vg3: { dim: 'vol', f: 764.554857984, un: 'verge cube', des: 'verges cubes', mots: ['vg3'] },
  m3: { dim: 'vol', f: 1000, un: 'mètre cube', des: 'mètres cubes', mots: ['m3'] },
  l: { dim: 'vol', f: 1, un: 'litre', des: 'litres', mots: ['litre', 'litres'] },
  gal: { dim: 'vol', f: 3.785411784, un: 'gallon', des: 'gallons', mots: ['gallon', 'gallons'] },
  lb: { dim: 'masse', f: 0.45359237, un: 'livre', des: 'livres', mots: ['livre', 'livres', 'lb', 'lbs'] },
  kg: { dim: 'masse', f: 1, un: 'kilo', des: 'kilos', mots: ['kilo', 'kilos', 'kg', 'kilogramme', 'kilogrammes'] },
  oz: { dim: 'masse', f: 0.028349523125, un: 'once', des: 'onces', mots: ['once', 'onces', 'oz'] },
  g: { dim: 'masse', f: 0.001, un: 'gramme', des: 'grammes', mots: ['gramme', 'grammes'] },
  pilb: { dim: 'couple', f: 1.3558179483, un: 'pied-livre', des: 'pieds-livres', mots: ['pilb'] },
  nm: { dim: 'couple', f: 1, un: 'newton-mètre', des: 'newtons-mètres', mots: ['nm'] },
  degf: { dim: 'temp', un: 'degré Fahrenheit', des: 'degrés Fahrenheit', mots: ['degf'] },
  degc: { dim: 'temp', un: 'degré Celsius', des: 'degrés Celsius', mots: ['degc'] },
};
const UNITE_DU_MOT = {};
for (const [id, u] of Object.entries(UNITES)) for (const m of u.mots) UNITE_DU_MOT[m] = id;
const IMPERIAL = new Set(['po', 'pi', 'vg']);

// ---------------------------------------------------------------
// La phrase en mots simples : chiffres, fractions, unités d'un seul mot
// ---------------------------------------------------------------
const NOMBRES = { zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
  onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16 };
const DIZAINES = { vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60 };

// « trois cent vingt-deux » → 322 ; « cinq trois huitièmes » reste deux nombres (5 et 3/8)
function nombresEnChiffres(mots) {
  const sortie = [];
  let total = 0, courant = 0, dernier = null, dans = false;
  const finir = () => { if (dans) sortie.push(String(total + courant)); total = 0; courant = 0; dernier = null; dans = false; };
  for (let i = 0; i < mots.length; i++) {
    const m = mots[i];
    if (m in NOMBRES) {
      const v = NOMBRES[m];
      const apresDizaine = dernier === 'dizaine' && (v < 10 || [60, 80].includes(courant % 100));
      const dixSept = dernier === 'dix' && v >= 7 && v <= 9;
      if (dans && !(apresDizaine || dixSept || dernier === 'cent' || dernier === 'mille' || dernier === 'et')) finir();
      courant += v; dans = true;
      dernier = v === 10 ? 'dix' : 'unite';
    } else if (m in DIZAINES) {
      if (m.startsWith('vingt') && dernier === 'unite' && courant % 100 === 4) { courant += 76; dernier = 'dizaine'; continue; } // quatre-vingt
      if (dans && !(dernier === 'cent' || dernier === 'mille')) finir();
      courant += DIZAINES[m]; dans = true; dernier = 'dizaine';
    } else if ((m === 'cent' || m === 'cents') && (!dans || courant < 100)) {
      courant = (courant || 1) * 100; dans = true; dernier = 'cent';
    } else if (m === 'mille' && (!dans || courant < 1000)) {
      total += (courant || 1) * 1000; courant = 0; dans = true; dernier = 'mille';
    } else if (m === 'et' && dernier === 'dizaine' && /^(un|une|onze)$/.test(mots[i + 1] || '')) {
      dernier = 'et';
    } else {
      finir();
      sortie.push(m);
    }
  }
  finir();
  return sortie;
}

// Les dénominateurs dits en mots : « trois huitièmes », « et quart », « un demi »
const DENOMINATEURS = [
  [/\btrente deuxiemes?\b|\b32 ?(?:iemes?|e)\b/g, 32], [/\bsoixante quatriemes?\b|\b64 ?(?:iemes?|e)\b/g, 64],
  [/\bseiziemes?\b|\b16 ?(?:iemes?|e)\b/g, 16], [/\bhuitiemes?\b|\b8 ?(?:iemes?|e)\b/g, 8], [/\bquarts?\b/g, 4],
  [/\bdemie?s?\b/g, 2], [/\btiers\b/g, 3], [/\bcinquiemes?\b/g, 5], [/\bdixiemes?\b/g, 10], [/\bcentiemes?\b/g, 100],
];
const PUISSANCES_DE_DEUX = [2, 4, 8, 16, 32, 64];

function preparer(texte) {
  let t = ' ' + String(texte).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[’`]/g, "'").replace(/[×*]/g, ' x ')
    .replace(/½/g, ' 1/2').replace(/¼/g, ' 1/4').replace(/¾/g, ' 3/4').replace(/⅛/g, ' 1/8') + ' ';
  t = t.replace(/(\d),(\d)/g, '$1.$2')                         // 2,5 → 2.5
    .replace(/(\d)\s*(?:''|")/g, '$1 pouces ').replace(/(\d)\s*'/g, '$1 pieds ')
    .replace(/(\d)\s*%/g, '$1 pourcent ').replace(/\$/g, ' dollars ')
    .replace(/(\d)\s*\/\s*(\d)/g, '$1/$2')
    .replace(/(\d)\s*\+\s*(?=\d)/g, '$1 plus ').replace(/(\d)\s+-\s+(?=\d)/g, '$1 moins ').replace(/(\d)\s*x\s*(?=\d)/g, '$1 x ')
    .replace(/[^a-z0-9./' ]+/g, ' ').replace(/'/g, ' ').replace(/\.(?!\d)/g, ' ')
    .replace(/(\d)([a-z])/g, '$1 $2').replace(/\s+/g, ' ');
  // Unités de plusieurs mots → un seul mot
  t = t.replace(/ milli metres?/g, ' millimetres').replace(/ centi metres?/g, ' centimetres')
    .replace(/ (?:pieds?|pi) (?:carres?|ca)\b| pi2\b/g, ' pi2').replace(/ (?:metres?|m) carres?\b/g, ' m2')
    .replace(/ (?:pieds?|pi) cubes?\b/g, ' pi3').replace(/ verges? cubes?\b/g, ' vg3').replace(/ (?:metres?|m) cubes?\b/g, ' m3')
    .replace(/ (?:pieds? livres?|livres? pieds?|pi lb|ft lb|lb pi|lb ft)\b/g, ' pilb').replace(/ (?:newtons? metres?|n m)\b/g, ' nm')
    .replace(/ (?:degres? )?fahrenheit\b| degres? f\b/g, ' degf').replace(/ (?:degres? )?celsius\b| degres? c\b/g, ' degc')
    .replace(/ racine carree\b/g, ' racine').replace(/ au carre\b/g, ' carre').replace(/ au cube\b/g, ' cube')
    .replace(/ (?:divise|divises|diviser|divisee|partage|separe|coupe) (?:par|en)\b/g, ' divise')
    .replace(/ (?:multiplie|multiplier|multiplies) par\b/g, ' fois');
  // Pente du toit : « pente de 6 sur 12 », « 6/12 de pente »
  t = t.replace(/ pente (?:de )?(\d+(?:\.\d+)?|[a-z]+) ?(?:\/|sur|dans) ?(?:12|douze)\b/g, ' pente $1')
    .replace(/ (\d+(?:\.\d+)?) ?(?:\/|sur) ?12 de pente\b/g, ' pente $1');
  for (const [re, d] of DENOMINATEURS) t = t.replace(re, `§${d}`);
  let mots = nombresEnChiffres(t.trim().split(' ').filter(Boolean));
  t = ' ' + mots.join(' ') + ' ';
  // Fractions : « 3 §8 » → 3/8, « et §4 » → et 1/4, « 3 sur 8 » → 3/8 (dénominateur 2, 4, 8… et numérateur impair)
  t = t.replace(/ (\d+) §(\d+)/g, ' $1/$2').replace(/ §(\d+)/g, ' 1/$1')
    .replace(/ (\d+) sur (\d+)\b/g, (tout, a, b) => (PUISSANCES_DE_DEUX.includes(+b) && +a % 2 === 1 && +a < +b ? ` ${a}/${b}` : tout));
  let denom = 1;
  t = t.replace(/ (\d+)\/(\d+)\b/g, (tout, a, b) => {
    if (!+b) return tout;
    if (PUISSANCES_DE_DEUX.includes(+b)) denom = Math.max(denom, +b);
    return ` ${+a / +b}`;
  });
  // Nombres mixtes : « 5 et 0.375 » ou « 5 0.375 » → 5.375 (la fraction vient juste après)
  t = t.replace(/ (\d+) (?:et )?(0\.\d+)\b/g, (tout, a, b) => ` ${+a + +b}`);
  // « Divise 8 pieds en 5 (morceaux) » → « 8 pieds divise 5 »
  // « Je coupe une planche de 8 pieds en 3 morceaux égaux, ça fait combien chaque ? » aussi
  t = t.replace(/ (?:divise|divises|separe|partage|coupe|couper)(?: (?:une?|1|la|le|ma|mon|mes|les) [a-z]+(?: [a-z]+)? (?:de|d))? (.+?) (?:en|par) (\d+(?:\.\d+)?)(?: (?:parties|parts|morceaux|bouts|longueurs|pieces))?(?: egales?| egaux)?(?= )/, ' $1 divise $2 ');
  return { mots: t.trim().split(' ').filter(Boolean), denom };
}

// ---------------------------------------------------------------
// Les quantités : un nombre et son unité, « 5 pieds 3 pouces et quart » → une seule longueur
// ---------------------------------------------------------------
const estNombre = (m) => /^\d+(?:\.\d+)?$/.test(m);

// Remplace chaque quantité par un objet { q: { v, u, dim, imp, pieds } } : v en unité de base (ou nombre seul)
function grouper(mots) {
  const items = [];
  for (let i = 0; i < mots.length; i++) {
    if (!estNombre(mots[i])) { items.push(mots[i]); continue; }
    let v = +mots[i], u = UNITE_DU_MOT[mots[i + 1]] || null;
    if (u) i++;
    else if (mots[i + 1] === 'de' && UNITE_DU_MOT[mots[i + 2]]) { u = UNITE_DU_MOT[mots[i + 2]]; i += 2; } // « trois quarts de pouce »
    const q = { brut: v, u, dim: u ? UNITES[u].dim : null, v: u && UNITES[u].f ? v * UNITES[u].f : v,
      imp: IMPERIAL.has(u), pieds: u === 'pi' };
    // La suite de la même longueur : « 5 pieds 3 (pouces) », « 3 pouces et 0.25 », « 5 pieds et 3 pouces »
    while (q.dim === 'long') {
      let j = i + 1;
      if (mots[j] === 'et') j++;
      if (!estNombre(mots[j] || '')) break;
      const n = +mots[j], u2 = UNITE_DU_MOT[mots[j + 1]] || null;
      const derniere = q.derniere || u;
      if (u2 && UNITES[u2].dim === 'long' && UNITES[u2].f < UNITES[derniere].f) { q.v += n * UNITES[u2].f; q.derniere = u2; i = j + 1; if (u2 === 'pi') q.pieds = true; continue; }
      if (!u2 && n < 1) { q.v += n * UNITES[derniere].f; i = j; continue; } // « 5 pieds et demi », « 3 pouces et quart »
      if (!u2 && derniere === 'pi' && n < 12) { q.v += n * 25.4; q.derniere = 'po'; i = j; continue; } // « 5 pieds 6 »
      break;
    }
    items.push({ q });
  }
  return items;
}

// ---------------------------------------------------------------
// Dire un résultat
// ---------------------------------------------------------------
function nombre(n, decimales) {
  if (decimales === undefined) decimales = Math.abs(n) < 1 ? 3 : Math.abs(n) < 1000 ? 2 : 1;
  const r = Math.round(n * 10 ** decimales) / 10 ** decimales;
  let [e, d] = Math.abs(r).toFixed(decimales).split('.');
  d = (d || '').replace(/0+$/, '');
  e = e.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return (r < 0 ? 'moins ' : '') + e + (d ? ',' + d : '');
}
const arrondi = (n, decimales) => Math.abs(Math.round(n * 10 ** decimales) / 10 ** decimales - n) > 1e-9;
const unitePour = (u, n) => (Math.abs(n) >= 2 ? UNITES[u].des : UNITES[u].un);
function avecUnite(n, u, decimales) { return `${nombre(n, decimales)} ${unitePour(u, Math.round(n * 1000) / 1000)}`; }

const NOMS_DENOM = { 2: ['demi', 'demis'], 4: ['quart', 'quarts'], 8: ['huitième', 'huitièmes'], 16: ['seizième', 'seizièmes'],
  32: ['trente-deuxième', 'trente-deuxièmes'], 64: ['soixante-quatrième', 'soixante-quatrièmes'] };
function fractionDite(num, den) {
  while (num % 2 === 0 && den > 1) { num /= 2; den /= 2; }
  const [un, des] = NOMS_DENOM[den];
  return num === 1 ? (den === 2 ? 'demi' : `un ${un}`) : `${num === 3 && den === 4 ? 'trois' : num} ${des}`;
}
// 97.375 pouces → « 8 pieds 1 pouce et 3 huitièmes » ; exact : faux si la fraction est arrondie
function longueurImperiale(pouces, { avecPieds, denom = 16 }) {
  const signe = pouces < 0 ? 'moins ' : '';
  pouces = Math.abs(pouces);
  const total = Math.round(pouces * denom) / denom;
  const exact = Math.abs(total - pouces) < 1e-6;
  const pieds = avecPieds ? Math.floor(total / 12 + 1e-9) : 0;
  const reste = total - pieds * 12;
  const entier = Math.floor(reste + 1e-9);
  const num = Math.round((reste - entier) * denom);
  const morceaux = [];
  if (pieds) morceaux.push(`${pieds} ${pieds >= 2 ? 'pieds' : 'pied'}`);
  if (entier) morceaux.push(`${entier} ${entier >= 2 ? 'pouces' : 'pouce'}`);
  let texte = morceaux.join(' ');
  if (num) {
    const f = fractionDite(num, denom);
    if (entier) texte += f === 'demi' || f === 'un quart' || f === 'trois quarts' ? ` et ${f.replace('un quart', 'quart')}` : ` et ${f}`;
    else texte += `${texte ? ' et ' : ''}${f === 'demi' ? 'un demi' : f} de pouce`;
  }
  return { texte: signe + (texte || '0 pouce'), exact };
}
// Un nombre seul avec ses fractions : 8.125 → « 8 et un huitième »
function nombreMixte(n, denom) {
  const total = Math.round(n * denom) / denom;
  const entier = Math.floor(total + 1e-9), num = Math.round((total - entier) * denom);
  if (!num) return { texte: nombre(entier), exact: Math.abs(total - n) < 1e-6 };
  const f = fractionDite(num, denom);
  return { texte: entier ? `${entier} et ${f === 'demi' ? 'demi' : f}` : (f === 'demi' ? 'un demi' : f), exact: Math.abs(total - n) < 1e-6 };
}

// Une quantité calculée, dans l'unité voulue (ou celle de la question)
function direQuantite(q, cible, contexte) {
  if (!q.dim) {
    if (contexte.denom > 1 && !Number.isInteger(q.v)) {
      const m = nombreMixte(q.v, Math.min(64, Math.max(16, contexte.denom)));
      if (m.exact) return m.texte;
    }
    return (arrondi(q.v, 2) && Math.abs(q.v) >= 1 ? 'environ ' : '') + nombre(q.v);
  }
  if (q.dim === 'temp') {
    const c = q.u === 'degc' ? q.brut : (q.brut - 32) * 5 / 9;
    const vers = cible || (q.u === 'degc' ? 'degf' : 'degc');
    const v = vers === 'degc' ? c : c * 9 / 5 + 32;
    return `${nombre(v, 1)} ${unitePour(vers, v)}`;
  }
  let u = cible;
  if (!u) {
    if (q.dim === 'long') u = q.imp ? (q.pieds ? 'pi' : 'po') : (contexte.uniteMetrique || 'mm');
    else if (q.dim === 'surf') u = contexte.imperial ? 'pi2' : 'm2';
    else u = q.u || Object.keys(UNITES).find((k) => UNITES[k].dim === q.dim);
  }
  if (q.dim === 'long' && IMPERIAL.has(u) && u !== 'vg') {
    const denom = Math.min(64, Math.max(16, contexte.denom));
    const l = longueurImperiale(q.v / 25.4, { avecPieds: u === 'pi', denom });
    if (l.exact) return l.texte;
    // Du métrique vers les pouces : le chiffre exact, puis la mesure du ruban
    return u === 'po' ? `${avecUnite(q.v / 25.4, 'po', 2)}, environ ${l.texte}` : `environ ${l.texte}`;
  }
  const v = q.v / UNITES[u].f;
  return avecUnite(v, u);
}

// ---------------------------------------------------------------
// Les calculs : + − × ÷, pourcentages, racine, carré, conversions
// ---------------------------------------------------------------
// Les mots qui peuvent entourer un calcul sans rien changer à la réponse
const REMPLISSAGE = new Set(['combien', 'font', 'fait', 'ca', 'c', 'est', 'quoi', 'calcule', 'calcul', 'calcules', 'convertis', 'convertir',
  'conversion', 'converti', 'transforme', 'donne', 'moi', 'dis', 'le', 'la', 'les', 'l', 'egal', 'egale', 'egalent', 'total', 'resultat',
  'reponse', 'jarvis', 'hey', 'ok', 'stp', 'svp', 's', 'il', 'te', 'plait', 'vous', 'mettons', 'genre', 'que', 'qu', 'donnent', 'donne',
  'peux', 'tu', 'pourrais', 'me', 'faire', 'serait', 'ferait', 'fera', 'va', 'donner', 'j', 'ai', 'besoin', 'de', 'savoir', 'veux', 'je',
  'aurais', 'aimerais', 'connaitre', 'cela', 'alors', 'bon', 'bien', 'vite', 'rapidement', 'exactement', 'environ', 'a', 'peu', 'pres',
  'si', 'chaque', 'chacun', 'chacune', 'americain', 'americains', 'us']);

const OPERATEURS = { plus: '+', additionne: '+', moins: '-', fois: '*', x: '*', divise: '/', par: '*' };

function calculer(items, contexte) {
  let i = 0;
  const voir = () => items[i];
  const prendre = () => items[i++];
  const estQ = (x) => x && typeof x === 'object';
  const nb = (v) => ({ v, dim: null, brut: v });

  function facteur() {
    const x = voir();
    if (x === 'racine') { prendre(); if (voir() === 'de') prendre(); const a = facteur(); return a && !a.dim && a.v >= 0 ? nb(Math.sqrt(a.v)) : null; }
    if (x === 'moitie' || x === 'tiers' || x === 'quart' || x === 'double' || x === 'triple') {
      prendre(); if (voir() === 'de' || voir() === 'du') prendre();
      const a = facteur(); if (!a) return null;
      const k = { moitie: 1 / 2, tiers: 1 / 3, quart: 1 / 4, double: 2, triple: 3 }[x];
      return { ...a, v: a.v * k, brut: a.brut * k };
    }
    if (!estQ(x)) return null;
    prendre();
    let q = { ...x.q };
    if (voir() === 'carre') { prendre(); q = q.dim === 'long' ? { v: q.v * q.v / 1e6, dim: 'surf', imp: q.imp } : q.dim ? null : nb(q.v * q.v); }
    else if (voir() === 'cube') { prendre(); q = q.dim ? null : nb(q.v ** 3); }
    if (q && voir() === 'pourcent') { prendre(); q = { ...q, pct: true }; if (voir() === 'de' || voir() === 'du') { prendre(); const b = facteur(); if (!b) return null; return { ...b, v: b.v * q.v / 100, brut: b.brut * q.v / 100 }; } }
    return q;
  }
  function terme() {
    let a = facteur();
    while (a && (OPERATEURS[voir()] === '*' || OPERATEURS[voir()] === '/')) {
      const op = OPERATEURS[prendre()];
      const b = facteur();
      if (!b) return null;
      if (op === '*') {
        if (a.dim === 'long' && b.dim === 'long') a = { v: a.v * b.v / 1e6, dim: 'surf', imp: a.imp || b.imp };
        else if (a.dim === 'surf' && b.dim === 'long' || a.dim === 'long' && b.dim === 'surf') a = { v: a.v * b.v, dim: 'vol' }; // m² × mm = litres
        else if (a.dim && b.dim) return null;
        else a = a.dim ? { ...a, v: a.v * b.v } : { ...b, v: a.v * b.v };
      } else {
        if (!b.v) return null;
        if (a.dim && b.dim) { if (a.dim !== b.dim) return null; a = nb(a.v / b.v); }
        else if (b.dim) return null;
        else a = { ...a, v: a.v / b.v };
      }
    }
    return a;
  }
  function expression() {
    let a = terme();
    while (a && (voir() === 'plus' || voir() === 'moins' || voir() === 'additionne')) {
      const signe = OPERATEURS[prendre()] === '+' ? 1 : -1;
      const b = terme();
      if (!b) return null;
      if (b.pct && !a.dim) a = { ...a, v: a.v * (1 + signe * b.v / 100) };
      else if (b.pct) a = { ...a, v: a.v * (1 + signe * b.v / 100) };
      else if (a.dim === b.dim) a = { ...a, v: a.v + signe * b.v, imp: a.imp || b.imp, pieds: a.pieds || b.pieds };
      else if (!b.dim && a.dim === 'long' && a.imp) a = { ...a, v: a.v + signe * b.v * 25.4 }; // « 5 pieds 3 plus 2 » : en pouces
      else if (!a.dim && b.dim === 'long' && b.imp) a = { ...b, v: a.v * 25.4 + signe * b.v };
      else return null;
    }
    return a;
  }
  const r = expression();
  return r && i === items.length ? r : null;
}

function conversionOuCalcul(mots, denom) {
  // La cible : « … en millimètres », « combien de pouces dans … »
  let cible = null;
  let reste = mots.filter((m) => !REMPLISSAGE.has(m) || m === 'de' || m === 'la' || m === 'le' || m === 'a');
  const queue = reste.join(' ').match(/ (?:en|a|vers) (?:(pieds?) (?:et )?pouces?|([a-z0-9]+))$/);
  if (queue && (queue[1] || UNITE_DU_MOT[queue[2]])) {
    cible = queue[1] ? 'pi' : UNITE_DU_MOT[queue[2]]; // « en pieds et pouces » : la mesure du ruban
    reste = reste.slice(0, reste.length - queue[0].trim().split(' ').length);
  }
  const debut = mots.indexOf('combien');
  if (!cible && debut >= 0 && (mots[debut + 1] === 'de' || mots[debut + 1] === 'd') && UNITE_DU_MOT[mots[debut + 2]]) {
    // « combien de pouces dans 2 pieds », « 10 par 12, ça fait combien de pieds carrés »
    cible = UNITE_DU_MOT[mots[debut + 2]];
    reste = mots.slice(0, debut).concat(mots.slice(debut + 3))
      .filter((m) => !['dans', 'pour', 'en', 'y', 't', 'il', 'ca', 'fait', 'font', 'ya'].includes(m))
      .filter((m) => !REMPLISSAGE.has(m) || m === 'de' || m === 'la' || m === 'le');
  }
  reste = reste.filter((m, k) => !((m === 'de' || m === 'la' || m === 'le' || m === 'a') && (k === 0 || !['moitie', 'tiers', 'quart', 'double', 'triple', 'racine', 'pourcent'].includes(reste[k - 1]))));
  if (!reste.length) return null;
  const items = grouper(reste);
  if (!items.some((x) => typeof x === 'object')) return null;
  // Un nombre seul vers une longueur : « 3/8 en millimètres » (pouces), « 100 en pouces » (millimètres)
  if (cible && UNITES[cible].dim === 'long') for (const x of items) {
    if (typeof x === 'object' && !x.q.dim) Object.assign(x.q, IMPERIAL.has(cible) ? { dim: 'long', v: x.q.v, u: 'mm' } : { dim: 'long', v: x.q.v * 25.4, u: 'po', imp: true });
  }
  // « 10 par 12, combien de pieds carrés » : les nombres seuls sont des pieds (ou des mètres)
  if (cible && (UNITES[cible].dim === 'surf' || UNITES[cible].dim === 'vol')) for (const x of items) {
    const u = /^pi|^vg/.test(cible) ? 'pi' : 'm';
    if (typeof x === 'object' && !x.q.dim && items.filter((y) => typeof y === 'object').length > 1) Object.assign(x.q, { dim: 'long', v: x.q.v * UNITES[u].f, u, imp: u === 'pi' });
  }
  if (cible && UNITES[cible].dim === 'temp') for (const x of items) {
    if (typeof x === 'object' && !x.q.dim) Object.assign(x.q, { dim: 'temp', u: cible === 'degc' ? 'degf' : 'degc' });
  }
  const seule = items.length === 1;
  const r = calculer(items, {});
  if (!r) return null;
  if (cible && r.dim !== UNITES[cible].dim) return null;
  if (!cible && seule && !r.pct) return null; // juste un nombre : rien à calculer
  const metrique = reste.map((m) => UNITE_DU_MOT[m]).find((u) => u && UNITES[u].dim === 'long' && !IMPERIAL.has(u));
  const imperial = reste.some((m) => IMPERIAL.has(UNITE_DU_MOT[m]) || UNITE_DU_MOT[m] === 'pi2');
  return direQuantite(r, cible, { denom, uniteMetrique: metrique, imperial }) + '.';
}

// ---------------------------------------------------------------
// Les matériaux : béton, peinture, bardeaux, feuilles
// ---------------------------------------------------------------
// Les mesures d'une phrase : [{ v (mm si longueur), dim, u }] dans l'ordre, et les mots autour
function mesures(items) { return items.filter((x) => typeof x === 'object').map((x) => x.q); }
// Une longueur sans unité : en pieds (ou l'unité donnée à côté), ou en pouces pour une épaisseur
const enMm = (q, defaut) => (q.dim === 'long' ? q.v : q.v * UNITES[defaut].f);
const pi2 = (mm2) => mm2 / (304.8 * 304.8);

// « 10 par 12 (pieds) », « 3 x 4 mètres » : les deux côtés, avec l'unité de l'un pour l'autre
function rectangle(items, depart = 0) {
  for (let k = depart; k < items.length - 2; k++) {
    const a = items[k], b = items[k + 2];
    if (typeof a !== 'object' || typeof b !== 'object' || !['par', 'x', 'sur'].includes(items[k + 1])) continue;
    const unite = a.q.u && UNITES[a.q.u].dim === 'long' ? a.q.u : b.q.u && UNITES[b.q.u].dim === 'long' ? b.q.u : 'pi';
    return { l1: enMm(a.q, unite), l2: enMm(b.q, unite), unite, fin: k + 3 };
  }
  return null;
}
// La mesure qui suit (ou précède) un de ces mots : « de 4 pouces d'épais », « épaisseur de 4 »
function mesureAutourDe(items, mots) {
  for (let k = 0; k < items.length; k++) {
    if (typeof items[k] !== 'string' || !mots.includes(items[k])) continue;
    for (const d of [-1, -2, 1, 2]) { const x = items[k + d]; if (x && typeof x === 'object') return x.q; }
  }
  return null;
}
const compte = (items, mots) => {
  for (let k = 0; k < items.length - 1; k++) {
    const x = items[k];
    if (typeof x === 'object' && !x.q.dim && Number.isInteger(x.q.v) && mots.includes(items[k + 1])) return x.q.v;
  }
  return 1;
};
const sacs = (litres) => Math.ceil(litres / (SAC_BETON_PI3 * UNITES.pi3.f) - 1e-9);

function beton(items, mots) {
  const piliers = ['sonotube', 'sonotubes', 'tube', 'tubes', 'pilier', 'piliers', 'pieu', 'pieux', 'trou', 'trous', 'colonne', 'colonnes', 'pilotis'];
  let litres;
  if (mots.some((m) => piliers.includes(m))) {
    const n = compte(items, piliers);
    const toutes = mesures(items).filter((q) => q.dim === 'long' || (!q.dim && !(Number.isInteger(q.v) && q.v === n && n > 1)));
    let diam = mesureAutourDe(items, ['diametre', 'large', 'largeur']);
    let prof = mesureAutourDe(items, ['profond', 'profondeur', 'creux', 'haut', 'hauteur', 'long', 'longueur', 'creuse']);
    if ((!diam || !prof) && toutes.length >= 2) {
      const [a, b] = toutes.slice(-2);
      diam = diam || (prof === a ? b : a); prof = prof || (diam === a ? b : a);
    }
    if (!diam || !prof || diam === prof) return null;
    const d = enMm(diam, 'po'), h = enMm(prof, 'pi');
    litres = n * Math.PI * (d / 2) ** 2 * h / 1e6;
  } else {
    const r = rectangle(items);
    if (!r) return null;
    let ep = mesureAutourDe(items.slice(r.fin), ['epais', 'epaisseur', 'profond', 'profondeur', 'creux']);
    if (!ep) { const apres = mesures(items.slice(r.fin)); ep = apres[0]; }
    if (!ep) return null;
    litres = compte(items, ['dalle', 'dalles', 'base', 'bases', 'patio', 'patios', 'semelle', 'semelles']) * r.l1 * r.l2 * enMm(ep, 'po') / 1e6;
  }
  if (!(litres > 0)) return null;
  const m3 = litres / 1000, vg3 = litres / UNITES.vg3.f, n = sacs(litres);
  const conseil = vg3 >= 1 ? ' Avec autant, le béton prêt-mélangé est plus simple.' : '';
  return `Ça prend ${avecUnite(m3, 'm3')} de béton, ou ${avecUnite(vg3, 'vg3')} : environ ${n} ${n >= 2 ? 'sacs' : 'sac'} de 30 kilos.${conseil}`;
}

// Une pièce : ses murs (périmètre × hauteur), plus le plafond si on le demande
function surfaceMurs(items, mots) {
  const r = rectangle(items);
  const directe = mesures(items).find((q) => q.dim === 'surf');
  if (directe && !r) return { pi2: directe.v / UNITES.pi2.f, texte: '' };
  if (!r) return null;
  const piece = mots.some((m) => /^(piece|pieces|chambre|chambres|salon|cuisine|salle|bureau|garage|sous|corridor|couloir|entree)$/.test(m));
  const murs = compte(items, ['mur', 'murs']);
  const hauteur = mesureAutourDe(items.slice(r.fin), ['haut', 'hauteur', 'murs']);
  if (piece) {
    const h = hauteur ? enMm(hauteur, r.unite) : (r.unite === 'm' || r.unite === 'cm' ? 2400 : 8 * 304.8);
    let s = 2 * (r.l1 + r.l2) * h;
    const plafond = / (?:avec|et|plus|incluant) (?:le )?plafond\b| plafond (?:aussi|compris|inclus)\b/.test(' ' + mots.join(' '));
    if (plafond) s += r.l1 * r.l2;
    return { pi2: pi2(s), texte: plafond ? ' avec le plafond' : '' };
  }
  return { pi2: pi2(r.l1 * r.l2) * murs, texte: '' };
}
function peinture(items, mots) {
  const s = surfaceMurs(items, mots);
  if (!s) return null;
  const couches = mots.includes('couche') || mots.includes('couches') ? compte(items, ['couche', 'couches']) : 2;
  const litres = s.pi2 * couches / COUVERTURE_GALLON * GALLON_PEINTURE;
  let gallons = Math.floor(litres / GALLON_PEINTURE + 1e-9), pintes = Math.ceil((litres - gallons * GALLON_PEINTURE) / PINTE - 1e-9);
  if (pintes >= 3) { gallons++; pintes = 0; }
  const achat = [gallons && `${gallons} ${gallons >= 2 ? 'gallons' : 'gallon'}`, pintes && `${pintes} ${pintes >= 2 ? 'pintes' : 'pinte'}`].filter(Boolean).join(' et ');
  return `Pour ${couches} ${couches >= 2 ? 'couches' : 'couche'} sur ${avecUnite(s.pi2, 'pi2', 0)}${s.texte}, ça prend environ ${avecUnite(litres, 'l', 1)} : ${achat}.`;
}
function bardeaux(items, mots) {
  const r = rectangle(items);
  const directe = mesures(items).find((q) => q.dim === 'surf');
  let s = r ? pi2(r.l1 * r.l2) : directe ? directe.v / UNITES.pi2.f : null;
  if (!s) return null;
  const k = mots.indexOf('pente');
  const pente = k >= 0 && estNombre(mots[k + 1] || '') ? +mots[k + 1] : null;
  if (pente) s *= Math.sqrt(1 + (pente / 12) ** 2);
  const paquets = Math.ceil(s * (1 + PERTE) / 100 * PAQUETS_PAR_CARRE - 1e-9);
  const toit = pente ? `Avec une pente de ${nombre(pente)} sur 12, le toit fait ${avecUnite(s, 'pi2', 0)}` : `Pour ${avecUnite(s, 'pi2', 0)} de toit`;
  return `${toit} : ${paquets} paquets de bardeaux, 10 % de perte compris.`;
}
function feuilles(items, mots) {
  // La grandeur des feuilles (« de 4 par 8 ») n'est pas la surface à couvrir
  let feuille = 32;
  const k = items.findIndex((x, j) => (x === 'feuille' || x === 'feuilles' || x === 'panneau' || x === 'panneaux'));
  if (k >= 0) {
    // « feuilles (de gypse) de 4 par 8 », juste après le mot, avant « pour … »
    const r = rectangle(items, k + 1);
    const avant = r && items.slice(k + 1, r.fin - 3);
    if (r && avant.length <= 4 && !avant.includes('pour') && r.l1 <= 5 * 304.8 && r.l2 <= 12 * 304.8) {
      feuille = pi2(r.l1 * r.l2); items = items.slice(0, k + 1).concat(items.slice(r.fin));
    }
  }
  const s = surfaceMurs(items, mots);
  if (!s) return null;
  const n = Math.ceil(s.pi2 * (1 + PERTE) / feuille - 1e-9);
  const taille = feuille === 32 ? '4 par 8' : `de ${nombre(feuille)} pieds carrés`;
  return `Pour ${avecUnite(s.pi2, 'pi2', 0)}${s.texte}, ça prend ${n} feuilles ${feuille === 32 ? 'de ' + taille : taille}, 10 % de perte compris.`;
}

// ---------------------------------------------------------------
// Les taxes du Québec
// ---------------------------------------------------------------
function taxes(mots) {
  const t = ' ' + mots.join(' ') + ' ';
  if (!/ taxes? /.test(t)) return null;
  const montant = mots.find(estNombre);
  if (!montant) return null;
  const v = +montant;
  const dollars = (n) => `${nombre(n, 2).replace(/,(\d)$/, ',$10')} dollars`;
  if (/ (?:avant|sans) (?:les )?taxes /.test(t) && / (?:taxes incluses|avec (?:les )?taxes|taxes comprises) /.test(t)) return `${dollars(v / (1 + TAXES_QC))} avant les taxes.`;
  if (/ (?:avec|plus) (?:les )?taxes /.test(t)) return `${dollars(v * (1 + TAXES_QC))} avec les taxes.`;
  if (/ (?:les |des )?taxes (?:sur|de|pour) /.test(t)) return `${dollars(v * TAXES_QC)} de taxes.`;
  return null;
}

// ---------------------------------------------------------------
// Ce qui n'est jamais un calcul, même avec des chiffres
// ---------------------------------------------------------------
const PAS_UN_CALCUL = /\b(minuteur|minuterie|chrono|timer|rappel|rappelle|alarme|reveil|calendrier|agenda|rendez|musique|toune|chanson|video|volume|son|meteo|temperature|nouvelles|liste|heure|heures|minutes?|secondes?|jours?|semaines?|mois|ans?|annees?|ouvre|ferme|mets|met|joue)\b/;

function calculAtelier(texte) {
  const brut = String(texte || '');
  if (!/\d|\b(un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|quinze|vingt|trente|quarante|cinquante|soixante|cent|mille)\b/i.test(brut)) return null;
  const { mots, denom } = preparer(brut);
  if (!mots.length || mots.length > 40) return null;
  const phrase = ' ' + mots.join(' ') + ' ';
  const items = grouper(mots);
  if (/ (beton|ciment) /.test(phrase)) return beton(items, mots);
  if (/ (peinture|peinturer|peindre|peinture) /.test(phrase)) return peinture(items, mots);
  if (/ (bardeaux?|bardeau) /.test(phrase)) return bardeaux(items, mots);
  if (/ (feuilles?|panneaux?) /.test(phrase) && / (contreplaque|plywood|gypse|placo|osb|agglomere|veneer|mdf|aspenite|preste) /.test(phrase) ||
      / (contreplaque|plywood|gypse|osb|aspenite) /.test(phrase) && / combien /.test(phrase)) return feuilles(items, mots);
  if (/ taxes? /.test(phrase)) return taxes(mots);
  if (/ diagonale /.test(phrase)) {
    const r = rectangle(items);
    if (!r) return null;
    return direQuantite({ v: Math.hypot(r.l1, r.l2), dim: 'long', imp: IMPERIAL.has(r.unite), pieds: r.unite === 'pi' || r.l1 >= 304.8 },
      null, { denom: Math.max(16, denom), uniteMetrique: IMPERIAL.has(r.unite) ? null : r.unite }) + '.';
  }
  if (PAS_UN_CALCUL.test(mots.join(' '))) return null;
  return conversionOuCalcul(mots, denom);
}

module.exports = { calculAtelier };
