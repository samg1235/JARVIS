// Calendrier de Jarvis : il s'utilise à l'écran, et Jarvis le remplit à la voix.
// Tout est gardé par le serveur dans bob/calendrier.json ; cette page affiche et envoie les changements.
// Adresse : calendrier.html?vue=mois|liste&date=AAAA-MM-JJ&id=… (id : l'événement à faire briller)

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

const deuxChiffres = (n) => String(n).padStart(2, '0');
const texteDate = (d) => `${d.getFullYear()}-${deuxChiffres(d.getMonth() + 1)}-${deuxChiffres(d.getDate())}`;
const dateDe = (t) => { const [a, m, j] = t.split('-').map(Number); return new Date(a, m - 1, j); };
const decaler = (d, jours) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + jours);
const estDate = (t) => /^\d{4}-\d{2}-\d{2}$/.test(t || '') && !isNaN(dateDe(t));
const aujourdhui = () => texteDate(new Date());
const heureTexte = (h) => { const [hh, mm] = h.split(':'); return `${+hh} h${mm === '00' ? '' : ' ' + mm}`; };
const quandTexte = (e) => (e.heure ? heureTexte(e.heure) + (e.fin ? ' à ' + heureTexte(e.fin) : '') : 'Toute la journée');
const REVIENT = { semaine: 'Chaque semaine', mois: 'Chaque mois', annee: 'Chaque année' };

function el(balise, classe = '', texte = '') {
  const e = document.createElement(balise);
  if (classe) e.className = classe;
  if (texte) e.textContent = texte;
  return e;
}

let vue = ['mois', 'liste'].includes(params.get('vue')) ? params.get('vue') : (localStorage.getItem('calendrier-vue') || 'mois');
let jourChoisi = estDate(params.get('date')) ? params.get('date') : '';
let mois = (() => { const d = jourChoisi ? dateDe(jourChoisi) : new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })();
let aFaireBriller = params.get('id') || ''; // ce que Jarvis vient d'ajouter
let version = null;
let evenements = [];
let visites = []; // le carnet des écoles : où il est allé, dit à Jarvis (pas modifiable ici)

// Les jours à demander au serveur pour ce qui est affiché
function plage() {
  if (vue === 'mois') {
    const du = decaler(mois, -mois.getDay()); // le dimanche avant le 1er, comme les calendriers d'ici
    return { du, au: decaler(du, 41) };       // toujours 6 semaines : la grille ne saute pas d'un mois à l'autre
  }
  const du = new Date();
  let au = decaler(du, 60);
  if (jourChoisi && dateDe(jourChoisi) > decaler(au, -7)) au = decaler(dateDe(jourChoisi), 14);
  if (au - du > 399 * 864e5) au = decaler(du, 399);
  return { du, au };
}

async function charger(redessiner = false, direction = '') {
  const { du, au } = plage();
  try {
    const r = await fetch(`/api/calendrier?du=${texteDate(du)}&au=${texteDate(au)}`);
    const j = await r.json();
    if (!j.ok) throw new Error(j.erreur || r.status);
    montrerErreur('');
    if (!redessiner && j.version === version) return;
    version = j.version;
    evenements = j.evenements;
    visites = j.visites || [];
    dessiner(direction);
  } catch (e) {
    console.warn('[calendrier]', e);
    montrerErreur('Le calendrier ne répond pas. Jarvis est-il ouvert ?');
  }
}
function montrerErreur(texte) {
  $('erreur').textContent = texte;
  $('erreur').hidden = !texte;
}

function parJour(liste = evenements) {
  const m = new Map();
  for (const e of liste) {
    if (!m.has(e.date)) m.set(e.date, []);
    m.get(e.date).push(e);
  }
  return m;
}
const MOMENTS = { matin: 'Le matin', 'après-midi': "L'après-midi", journée: 'Toute la journée', soir: 'Le soir' };
const quandVisite = (v) => (v.debut && v.fin ? `${heureTexte(v.debut)} à ${heureTexte(v.fin)}` : MOMENTS[v.moment] || 'Visite');

function dessiner(direction = '') {
  document.querySelectorAll('.vues button').forEach((b) => b.classList.toggle('actif', b.dataset.vue === vue));
  $('vueMois').hidden = vue !== 'mois';
  $('vueListe').hidden = vue !== 'liste';
  $('pas').hidden = vue !== 'mois';
  if (vue === 'mois') {
    const nom = mois.toLocaleDateString('fr-CA', { month: 'long' });
    $('titre').textContent = nom.charAt(0).toUpperCase() + nom.slice(1);
    $('annee').textContent = mois.getFullYear();
    dessinerMois(direction);
  } else {
    $('titre').textContent = 'À venir';
    $('annee').textContent = '';
    dessinerListe();
  }
  // Une seule fois : les rafraîchissements suivants ne la font pas rebriller
  if (aFaireBriller) setTimeout(() => { aFaireBriller = ''; }, 3000);
}

function dessinerMois(direction) {
  const grille = $('grille');
  grille.innerHTML = '';
  const { du } = plage();
  const auj = aujourdhui();
  const jours = parJour();
  const joursVisites = parJour(visites);
  for (let i = 0; i < 42; i++) {
    const d = decaler(du, i);
    const t = texteDate(d);
    const evs = jours.get(t) || [];
    const vis = joursVisites.get(t) || [];
    const b = el('button', 'jour');
    b.type = 'button';
    if (d.getMonth() !== mois.getMonth()) b.classList.add('dehors');
    if (d.getDay() === 0 || d.getDay() === 6) b.classList.add('fin');
    if (t === auj) b.classList.add('auj'); else if (t < auj) b.classList.add('passe');
    if (t === jourChoisi) b.classList.add('choisi');
    b.setAttribute('aria-label', d.toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' }) +
      (evs.length ? ` : ${evs.map((e) => e.titre).join(', ')}` : '') + (vis.length ? `. Allé à ${vis.map((v) => v.ecole).join(', ')}` : ''));
    b.append(el('span', 'num', String(d.getDate())));
    for (const e of evs) {
      const ligne = el('span', 'ev' + (e.heure ? '' : ' journee') + (e.id === aFaireBriller ? ' nouveau' : ''));
      if (e.heure) ligne.append(el('span', 'h', heureTexte(e.heure)));
      ligne.append(document.createTextNode(e.titre));
      b.append(ligne);
    }
    for (const v of vis) b.append(el('span', 'ev visite', v.ecole));
    if (evs.length || vis.length) {
      const plus = el('span', 'plus');
      plus.hidden = true;
      b.append(plus);
      const points = el('span', 'points');
      for (let k = 0; k < Math.min(evs.length, 4); k++) points.append(el('i'));
      for (let k = 0; k < Math.min(vis.length, 4 - Math.min(evs.length, 4)); k++) points.append(el('i', 'visite'));
      b.append(points);
    }
    b.onclick = () => ouvrirJour(t);
    grille.append(b);
  }
  ajusterCases();
  grille.classList.remove('vers-suivant', 'vers-precedent');
  if (direction) { void grille.offsetWidth; grille.classList.add('vers-' + direction); }
}

// La place dans une case dépend de la taille du canvas : on montre les rendez-vous au long s'ils entrent,
// sinon une ligne chacun, puis on cache les derniers derrière « + 1 autre » plutôt que de couper un texte
function ajusterCases() {
  for (const b of $('grille').children) {
    const evs = [...b.querySelectorAll('.ev')];
    const plus = b.querySelector('.plus');
    if (!evs.length) continue;
    b.classList.remove('serre');
    for (const e of evs) e.hidden = false;
    plus.hidden = true;
    const deborde = () => b.scrollHeight > b.clientHeight + 1;
    if (!deborde()) continue;
    b.classList.add('serre');
    for (let caches = 1; deborde() && caches < evs.length; caches++) {
      evs[evs.length - caches].hidden = true;
      plus.hidden = false;
      plus.textContent = `+ ${caches} autre${caches > 1 ? 's' : ''}`;
    }
  }
}
addEventListener('resize', () => { if (vue === 'mois') ajusterCases(); });

// « Aujourd'hui », « Demain », « Dans 5 jours » : plus parlant qu'une date pour ce qui s'en vient
function etiquette(t) {
  const n = Math.round((dateDe(t) - dateDe(aujourdhui())) / 864e5);
  return n === 0 ? "Aujourd'hui" : n === 1 ? 'Demain' : n < 14 ? `Dans ${n} jours` : '';
}

function ligneEvenement(e) {
  const b = el('button', 'ligne-ev' + (e.id === aFaireBriller ? ' nouveau' : ''));
  b.type = 'button';
  b.append(el('span', 'h' + (e.heure ? '' : ' journee'), quandTexte(e)));
  const t = el('span', 't', e.titre);
  if (e.repete) t.append(el('span', 'r', REVIENT[e.repete]));
  b.append(t);
  b.onclick = () => ouvrirForm(e);
  return b;
}

function dessinerListe() {
  const zone = $('vueListe');
  zone.innerHTML = '';
  const auj = aujourdhui();
  const jours = parJour();
  if (!jours.has(auj)) jours.set(auj, []); // aujourd'hui est toujours en haut, même vide
  for (const t of [...jours.keys()].sort()) {
    const d = dateDe(t);
    const bloc = el('section', 'jour-l' + (t === auj ? ' auj' : '') + (t === jourChoisi ? ' choisi' : ''));
    const quand = el('div');
    quand.append(el('div', 'etiquette', etiquette(t)));
    quand.append(el('div', 'date-l', d.toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric' })));
    quand.append(el('div', 'mois-l', d.toLocaleDateString('fr-CA', d.getFullYear() === new Date().getFullYear() ? { month: 'long' } : { month: 'long', year: 'numeric' })));
    const liste = el('div', 'evs');
    const evs = jours.get(t);
    if (evs.length) liste.append(...evs.map(ligneEvenement));
    else liste.append(el('div', 'rien', 'Rien de prévu'));
    bloc.append(quand, liste);
    zone.append(bloc);
  }
  const cible = zone.querySelector('.choisi');
  if (cible) cible.scrollIntoView({ block: 'start' });
}

// ---------- Feuilles ----------
function fermerFeuilles() {
  $('voileJour').hidden = true;
  $('voileForm').hidden = true;
}
document.querySelectorAll('[data-fermer]').forEach((b) => (b.onclick = fermerFeuilles));
document.querySelectorAll('.voile').forEach((v) => v.addEventListener('pointerdown', (e) => { if (e.target === v) fermerFeuilles(); }));

// Une visite du carnet des écoles : seulement affichée (il la corrige en le disant à Jarvis)
function ligneVisite(v) {
  const l = el('div', 'ligne-ev visite');
  l.append(el('span', 'h journee', quandVisite(v)));
  const t = el('span', 't', v.ecole);
  if (v.note) t.append(el('span', 'r', v.note));
  l.append(t);
  return l;
}

// Un jour vide ouvre tout de suite l'ajout ; un jour occupé montre ce qu'il y a
function ouvrirJour(t) {
  jourChoisi = t;
  dessinerMois('');
  const evs = parJour().get(t) || [];
  const vis = parJour(visites).get(t) || [];
  if (!evs.length && !vis.length) return ouvrirForm({ date: t });
  $('jourTitre').textContent = dateDe(t).toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });
  $('jourEvenements').replaceChildren(...evs.map(ligneEvenement),
    ...(vis.length ? [el('div', 'sous-titre', 'Carnet des écoles'), ...vis.map(ligneVisite)] : []));
  $('jourAjouter').onclick = () => ouvrirForm({ date: t });
  $('voileJour').hidden = false;
}

let enEdition = null;
function ouvrirForm(e) {
  enEdition = e.id ? e : null;
  const f = $('form');
  f.reset();
  $('formTitre').textContent = enEdition ? 'Modifier' : 'Ajouter';
  f.titre.value = e.titre || '';
  f.date.value = e.debut || e.date || aujourdhui(); // une répétition se modifie depuis sa première date
  f.heure.value = e.heure || '';
  f.fin.value = e.fin || '';
  f.querySelector(`input[name="repete"][value="${e.repete || ''}"]`).checked = true;
  majLibelleDate();
  $('formErreur').hidden = true;
  const eff = $('effacer');
  eff.hidden = !enEdition;
  eff.classList.remove('sur');
  eff.textContent = 'Effacer';
  $('voileJour').hidden = true;
  $('voileForm').hidden = false;
  f.titre.focus();
}
function majLibelleDate() {
  $('libelleDate').textContent = $('form').repete.value ? 'À partir du' : 'Jour';
}
$('form').addEventListener('change', (e) => { if (e.target.name === 'repete') majLibelleDate(); });

async function envoyer(adresse, corps) {
  const r = await fetch(adresse, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) });
  return r.json();
}

$('form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = ev.target;
  const corps = { titre: f.titre.value, date: f.date.value, heure: f.heure.value, fin: f.heure.value ? f.fin.value : '', repete: f.repete.value };
  if (corps.fin && corps.fin <= corps.heure) return erreurForm('La fin doit être après l\'heure du début.');
  try {
    const r = await envoyer(enEdition ? '/api/calendrier/changer' : '/api/calendrier/ajouter', enEdition ? { id: enEdition.id, ...corps } : corps);
    if (!r.ok) return erreurForm('Vérifie le quoi et le jour.');
    fermerFeuilles();
    montrer(r.evenement);
  } catch (e) {
    console.warn('[calendrier]', e);
    erreurForm('Pas enregistré : le calendrier ne répond pas.');
  }
});
function erreurForm(texte) {
  $('formErreur').textContent = texte;
  $('formErreur').hidden = false;
}

// Effacer demande un deuxième clic, pour ne rien perdre par erreur
$('effacer').onclick = async () => {
  const b = $('effacer');
  if (!b.classList.contains('sur')) {
    b.classList.add('sur');
    b.textContent = enEdition.repete ? 'Effacer toutes les fois ?' : 'Effacer pour vrai ?';
    setTimeout(() => { b.classList.remove('sur'); b.textContent = 'Effacer'; }, 4000);
    return;
  }
  try {
    const r = await envoyer('/api/calendrier/enlever', { id: enEdition.id });
    if (!r.ok) return erreurForm('Déjà effacé.');
    fermerFeuilles();
    charger(true);
  } catch (e) {
    console.warn('[calendrier]', e);
    erreurForm('Pas effacé : le calendrier ne répond pas.');
  }
};

// Après un ajout : aller à ce jour-là, et le faire briller
function montrer(e) {
  jourChoisi = e.date;
  aFaireBriller = e.id;
  const m = dateDe(e.date);
  mois = new Date(m.getFullYear(), m.getMonth(), 1);
  charger(true);
}

// ---------- Commandes ----------
document.querySelectorAll('.vues button').forEach((b) => (b.onclick = () => {
  vue = b.dataset.vue;
  localStorage.setItem('calendrier-vue', vue);
  charger(true);
}));
function changerMois(n) {
  mois = new Date(mois.getFullYear(), mois.getMonth() + n, 1);
  charger(true, n > 0 ? 'suivant' : 'precedent');
}
$('precedent').onclick = () => changerMois(-1);
$('suivant').onclick = () => changerMois(1);
$('aujourdhui').onclick = () => {
  const d = new Date();
  mois = new Date(d.getFullYear(), d.getMonth(), 1);
  jourChoisi = '';
  charger(true);
};
$('ajouter').onclick = () => ouvrirForm({ date: jourChoisi || aujourdhui() });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return fermerFeuilles();
  if (!$('voileForm').hidden || !$('voileJour').hidden || vue !== 'mois') return;
  if (e.key === 'ArrowLeft') changerMois(-1);
  if (e.key === 'ArrowRight') changerMois(1);
});

// En-tête des jours de la semaine, du dimanche au samedi
$('joursSemaine').append(...[0, 1, 2, 3, 4, 5, 6].map((i) =>
  el('span', '', new Date(2026, 1, i + 1).toLocaleDateString('fr-CA', { weekday: 'short' }).replace('.', ''))));

charger(true);
// Jarvis peut changer le calendrier pendant qu'il est à l'écran
setInterval(() => { if (!document.hidden) charger(); }, 3000);
