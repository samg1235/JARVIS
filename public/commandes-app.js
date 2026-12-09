// Ce que Jarvis contrôle dans sa propre app : ouvrir, fermer ou agrandir le canvas, le calendrier, l'historique…
// Pour ajouter une partie : une entrée dans PARTIES (ses noms et ce qu'elle sait faire), puis ce qu'elle fait
// dans app.js (PARTIES_APP). Le serveur s'en sert pour comprendre la demande tout de suite, et les cerveaux
// apprennent la marque [APP: partie | action] avec aideApp() : rien d'autre à écrire.
// Le texte reçu est déjà normalisé : minuscules, sans accents, seulement des lettres, des chiffres et des espaces.
(function (racine) {
  // nom : ce que c'est, pour les cerveaux. noms : comment on l'appelle à la voix. actions : ce qu'elle sait faire.
  const PARTIES = [
    { id: 'canvas', nom: 'le canvas, le panneau à droite où Jarvis montre les plans et les documents',
      noms: ['canvas', 'canva', 'canevas', 'ecran', 'panneau'],
      actions: ['ouvrir', 'fermer', 'agrandir', 'reduire', 'descendre', 'monter', 'debut', 'fin', 'onglet suivant', 'onglet precedent', 'onglet'] },
    { id: 'calendrier', nom: 'le calendrier (il s\'ouvre dans le canvas)',
      noms: ['calendrier', 'agenda', 'horaire'],
      actions: ['ouvrir', 'fermer', 'agrandir', 'reduire', 'mois suivant', 'mois precedent', 'aujourd hui'] },
    { id: 'historique', nom: 'l\'historique des conversations',
      noms: ['historique', 'conversations', 'anciennes conversations', 'vieilles conversations'],
      actions: ['ouvrir', 'fermer'] },
    { id: 'memoire', nom: 'ce que Jarvis se rappelle (s\'ouvre dans le canvas)',
      noms: ['memoire', 'ta memoire', 'souvenirs', 'tes souvenirs', 'ce que tu te rappelles', 'ce que tu sais sur moi'],
      actions: ['ouvrir', 'fermer'] },
    { id: 'reglages', nom: 'les réglages',
      noms: ['reglages', 'parametres', 'options', 'configuration'],
      actions: ['ouvrir', 'fermer'] },
    { id: 'clavier', nom: 'la zone pour écrire à Jarvis au clavier',
      noms: ['clavier', 'zone de texte', 'boite de texte', 'zone pour ecrire'],
      actions: ['ouvrir', 'fermer'] },
    { id: 'video', nom: 'le lecteur de musique et de vidéos (fermer arrête la musique)',
      noms: ['video', 'lecteur', 'player'],
      actions: ['fermer', 'agrandir', 'reduire', 'plein ecran'] },
    { id: 'tout', nom: 'tout ce qui est ouvert dans l\'app (sauf la musique)',
      noms: ['tout', 'toute', 'tous les panneaux'],
      actions: ['fermer'] },
  ];
  const DANS_LE_CANVAS = ['canvas', 'calendrier', 'memoire'];

  // Les phrases qui ne nomment pas la partie : elle va de soi. siOuvert : seulement si le canvas est ouvert
  const PHRASES = [
    { partie: 'canvas', action: 'descendre', siOuvert: true, re: /^(?:descends?|defile|scroll|va plus bas|plus bas|page suivante)(?: un peu| encore| plus| vers le bas)?$/ },
    { partie: 'canvas', action: 'monter', siOuvert: true, re: /^(?:remonte|va plus haut|plus haut|page precedente|defile vers le haut)(?: un peu| encore)?$/ },
    { partie: 'canvas', action: 'fin', siOuvert: true, re: /^(?:va |descends? )?(?:tout )?en bas(?: de la page)?$/ },
    { partie: 'canvas', action: 'debut', siOuvert: true, re: /^(?:va |remonte )?(?:tout )?en haut(?: de la page)?$/ },
    { partie: 'canvas', action: 'onglet suivant', re: /^(?:(?:va a|passe a|montre|montre moi) )?(?:l )?(?:onglet suivant|prochain onglet)$/ },
    { partie: 'canvas', action: 'onglet precedent', re: /^(?:(?:va a|reviens a|retourne a|montre|montre moi) )?(?:l )?(?:onglet precedent|onglet d avant)$/ },
    { partie: 'calendrier', action: 'mois suivant', re: /^(?:(?:montre|montre moi|va a|va au|passe au|affiche) )?(?:le )?mois (?:prochain|suivant|d apres)$/ },
    { partie: 'calendrier', action: 'mois precedent', re: /^(?:(?:montre|montre moi|va a|va au|reviens au|retourne au|affiche) )?(?:le )?mois (?:passe|precedent|dernier|d avant)$/ },
    { partie: 'calendrier', action: 'aujourd hui', re: /^(?:reviens|retourne|va) (?:a|sur) aujourd hui$/ },
  ];

  const POLI = /\b(hey|ok|jarvis|s il te plait|s il vous plait|stp|svp|merci)\b/g;
  const DEMANDE = '^(?:(?:peux tu|tu peux|pourrais tu|veux tu) )?(?:m |me )?';
  const VERBES = [
    { action: 'ouvrir', re: new RegExp(DEMANDE + '(?:ouvre|ouvres|ouvrir|rouvre|montre|montres|montrer|affiche|affiches|afficher|mets|remets|va dans|va sur|va a|va au|retourne a|retourne au|retourne dans|reviens a|reviens au|reviens sur|je veux voir|fais moi voir)(?: moi)? (.+)$') },
    { action: 'fermer', re: new RegExp(DEMANDE + '(?:ferme|fermes|fermer|cache|caches|cacher|enleve|enleves|enlever|ote|tasse|tasses|retire|quitte|sors de)(?: moi)? (.+)$') },
    { action: 'agrandir', re: new RegExp(DEMANDE + '(?:agrandis|agrandir|agrandit|grossis|elargis|maximise)(?: moi)? (.+)$') },
    { action: 'reduire', re: new RegExp(DEMANDE + '(?:reduis|reduire|reduit|rapetisse|retrecis)(?: moi)? (.+)$') },
  ];
  const TAILLE_GRANDE = / (?:en grand|en plein ecran|plein ecran|plus grand|en gros)$/;
  const TAILLE_PETITE = / (?:en petit|plus petit|normal|comme avant|a sa place)$/;
  const ARTICLE = /^(?:le|la|les|l|mon|ma|mes|ton|ta|tes|ce|cet|cette|son|sa|ses) /;
  const DE_JARVIS = / (?:de jarvis|de l app|dans l app|a l ecran|sur l ecran)$/;

  const partie = (id) => PARTIES.find((p) => p.id === id);
  const sait = (id, action) => !!(partie(id) && partie(id).actions.includes(action));
  // La partie nommée (« le canvas », « tes réglages ») ; null si ce n'est pas une partie de l'app
  function partieNommee(reste) {
    const nom = reste.replace(DE_JARVIS, '').replace(ARTICLE, '').trim();
    const p = PARTIES.find((x) => x.noms.includes(nom) || x.noms.includes(reste));
    return p ? p.id : null;
  }
  // Un onglet du canvas nommé par ses mots : « le plan du cabanon » → l'onglet « plan cabanon »
  function ongletNomme(reste, onglets) {
    const mots = (s) => s.split(' ').filter((m) => m.length > 2 && !/^(les|des|une|pour|avec|dans|sur|mon|mes|ton|tes|son|ses|cet|cette|onglet)$/.test(m));
    const cherches = mots(reste.replace(ARTICLE, ''));
    if (!cherches.length) return null;
    let meilleur = null, score = 0;
    for (const titre of onglets || []) {
      const dans = mots(titre);
      const trouves = cherches.filter((m) => dans.some((d) => d.startsWith(m.replace(/s$/, '')) || m.startsWith(d.replace(/s$/, '')))).length;
      const s = trouves / cherches.length;
      if (s > score) { score = s; meilleur = titre; }
    }
    return score >= 0.75 ? meilleur : null;
  }
  // « Ça » : ce qu'on voit par-dessus le reste. Réduire : ce qui est en grand.
  function enAvant(action, ouvert, grand) {
    const ordre = action === 'reduire' ? grand
      : action === 'fermer' ? ['reglages', 'historique', 'clavier', 'calendrier', 'memoire', 'canvas']
        : ['calendrier', 'memoire', 'canvas', 'video'];
    return ordre.find((id) => ouvert.includes(id) && sait(id, action)) || null;
  }

  // etat (donné par la page) : { ouvert: ['canvas', 'video', …], grand: ['canvas'], onglets: ['plan cabanon', …] }
  // Renvoie { partie, action, cible? } ou null. « Ferme ça » n'est pas ici : il peut viser une autre fenêtre de l'ordi.
  function commandeApp(texteNormal, etat = {}) {
    const t = texteNormal.replace(POLI, ' ').replace(/\s+/g, ' ').trim();
    const ouvert = Array.isArray(etat.ouvert) ? etat.ouvert : [];
    if (!t || t.split(' ').length > 10) return null;
    for (const p of PHRASES) {
      if (p.re.test(t) && (!p.siOuvert || DANS_LE_CANVAS.some((id) => ouvert.includes(id)))) return { partie: p.partie, action: p.action };
    }
    for (const v of VERBES) {
      const m = t.match(v.re);
      if (!m) continue;
      let action = v.action, reste = m[1];
      if (action === 'ouvrir' && TAILLE_GRANDE.test(reste)) { action = 'agrandir'; reste = reste.replace(TAILLE_GRANDE, ''); }
      else if (action === 'ouvrir' && TAILLE_PETITE.test(reste)) { action = 'reduire'; reste = reste.replace(TAILLE_PETITE, ''); }
      if (/^(?:ca|cela)$/.test(reste)) {
        if (/^(?:ferme|fermes|fermer|quitte)\b/.test(t.replace(new RegExp(DEMANDE), ''))) return null; // une fenêtre de l'ordi, peut-être
        const id = enAvant(action, ouvert, Array.isArray(etat.grand) ? etat.grand : []);
        return id ? { partie: id, action } : null;
      }
      const id = partieNommee(reste);
      if (id && sait(id, action)) return { partie: id, action };
      // « Mets du rock » n'est pas un onglet : seulement « montre », « ouvre », « va à »…
      if (!id && action === 'ouvrir' && !/^(?:mets|remets)\b/.test(t.replace(new RegExp(DEMANDE), ''))) {
        const titre = ongletNomme(reste.replace(/^(?:l )?onglet (?:du |de la |de l |des |de )?/, ''), etat.onglets);
        if (titre) return { partie: 'canvas', action: 'onglet', cible: titre };
      }
      return null;
    }
    return null;
  }

  // [APP: canvas | fermer] ou [APP: canvas | onglet | plan cabanon], tel que les cerveaux l'écrivent
  // Les cerveaux oublient parfois la barre ou inversent : [APP: canvas fermer], [APP: fermer | canvas]
  const VERBE_ACTION = { ferme: 'fermer', ouvre: 'ouvrir', agrandis: 'agrandir', reduis: 'reduire', descends: 'descendre', remonte: 'monter' };
  function marqueApp(contenuNormal) {
    const morceaux = contenuNormal.split('|').map((x) => x.replace(/[^a-z0-9]+/g, ' ').trim());
    const cible = morceaux.slice(2).join(' ').trim();
    const mots = morceaux.slice(0, 2).join(' ').replace(/\b(le|la|les|l)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const p = PARTIES.find((x) => (' ' + mots + ' ').includes(' ' + x.id + ' ')) || PARTIES.find((x) => x.noms.some((n) => (' ' + mots + ' ').includes(' ' + n + ' ')));
    if (!p) return null;
    const reste = (' ' + mots + ' ').replace(' ' + p.id + ' ', ' ').trim();
    const action = p.actions.find((x) => x === reste) || p.actions.slice().sort((a, b) => b.length - a.length).find((x) => (' ' + reste + ' ').includes(' ' + x + ' '))
      || VERBE_ACTION[reste.split(' ')[0]];
    return action && p.actions.includes(action) ? { partie: p.id, action, cible } : null;
  }

  // Ce que les cerveaux apprennent : chaque partie, ce qu'elle sait faire, et la marque à écrire
  function aideApp() {
    return [
      'L\'APP DE JARVIS (ce qu\'il voit à l\'écran) : tu la contrôles avec [APP: partie | action]. Les parties et leurs actions :',
      ...PARTIES.map((p) => `- ${p.id} : ${p.nom}. Actions : ${p.actions.join(', ')}.`),
      'Pour montrer un onglet du canvas par son nom : [APP: canvas | onglet | le nom de l\'onglet].',
      'Ce qui est ouvert en ce moment est donné dans le message (« À l\'écran de Jarvis, ouvert en ce moment : … »).',
      'Ex. « Ferme le canvas » → [APP: canvas | fermer]. « Mets le calendrier en grand » → [APP: calendrier | agrandir].',
    ].join('\n');
  }

  // « Ferme ça » quand Jarvis est devant : la partie de l'app par-dessus les autres (null : rien d'ouvert)
  const partieEnAvant = (etat = {}) => enAvant('fermer', Array.isArray(etat.ouvert) ? etat.ouvert : [], []);

  const PARTIES_IDS = PARTIES.map((p) => p.id);
  const exporte = { commandeApp, marqueApp, aideApp, partieEnAvant, PARTIES_IDS };
  if (typeof module === 'object' && module.exports) module.exports = exporte;
  else racine.CommandesApp = exporte;
})(this);
