// Les commandes de musique et de vidéo qui ne nomment pas le lecteur : « change de toune », « remets celle d'avant »,
// « mets ça en aléatoire », « recule de 10 secondes », « ralentis », « plein écran ». La page s'en sert pour son lecteur,
// le serveur pour Spotify ou un autre lecteur de l'ordi.
// Le texte reçu est déjà normalisé : minuscules, sans accents, seulement des lettres, des chiffres et des espaces.
// Les phrases sont complètes (^…$) : « change pour du country » n'est pas « change de toune ».
(function (racine) {
  const SUIVANTE = [
    /^(?:(?:mets|met|passe a|joue)(?: moi| en| nous)? )?(?:la )?(?:suivante|prochaine)(?: (?:toune|chanson))?$/,
    /^(?:mets|met|joue)(?: moi| en| nous)? (?:une )?autre(?: (?:toune|chanson))?$|^une autre (?:toune|chanson)$/,
    /^(?:(?:peux tu|tu peux) )?(?:change|changes|changer|passe|passer|skip|next|saute)(?: (?:ca|la|de toune|de chanson|la toune|la chanson|cette toune|cette chanson))?$/,
    /^(?:la )?(?:toune|chanson|video) suivante$|^(?:la )?prochaine video$|^(?:mets|met|passe a|joue)(?: moi)? (?:la |une )?(?:video suivante|prochaine video|autre video)$/,
    /^(?:change|changes|changer|passe) (?:de|la) video$/,
  ];
  const PRECEDENTE = [
    /^(?:(?:remets|remet|mets|met|joue|rejoue|reviens a|retourne a|repasse)(?: moi)? )?(?:(?:celle|la toune|la chanson|la) )?(?:d avant|precedente|derniere)$/,
    /^(?:la )?(?:toune|chanson|video) (?:precedente|d avant)$|^(?:remets|reviens a|retourne a)(?: la)? video d avant$/,
  ];
  const ALEATOIRE = [
    /^(?:(?:mets|met|joue|passe)(?: moi| les| la)? )?(?:(?:ca|la musique|les tounes|la liste|tout ca|tout) )?(?:en |au |sur )?(?:mode )?(?:aleatoire|shuffle|hasard)$/,
    /^melange(?: ca| les tounes| la musique| la liste)?$/,
  ];
  const DANS_L_ORDRE = [
    /^(?:enleve|arrete|stop|pas|plus|sors|desactive)(?: de)? (?:l |le mode |le )?(?:aleatoire|shuffle)$/,
    /^(?:(?:remets|mets|joue)(?: les tounes| ca| la musique)? )?dans l ordre$/,
  ];
  const dit = (listes, t) => listes.some((r) => r.test(t));

  // Pour une vidéo : avancer, reculer, aller à un moment, la vitesse, le plein écran
  const NOMBRES = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
    onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16, 'dix sept': 17, 'dix huit': 18, 'dix neuf': 19,
    vingt: 20, 'vingt cinq': 25, trente: 30, quarante: 40, 'quarante cinq': 45, cinquante: 50, soixante: 60 };
  const ORDINAUX = { premiere: 1, deuxieme: 2, troisieme: 3, quatrieme: 4, cinquieme: 5, sixieme: 6, septieme: 7, huitieme: 8,
    neuvieme: 9, dixieme: 10, onzieme: 11, douzieme: 12, quinzieme: 15, vingtieme: 20, trentieme: 30 };
  const NB = '(\\d+|' + Object.keys(NOMBRES).sort((a, b) => b.length - a.length).join('|') + ')';
  const RE_PARTIE = new RegExp(`^${NB} (heures?|h|minutes?|min|secondes?|sec|s)(?: |$)`);
  const RE_NOMBRE = new RegExp(`^${NB}$`);
  const RE_MINUTE_N = new RegExp(`^minute ${NB}$`);
  const nombre = (s) => (/^\d+$/.test(s) ? +s : NOMBRES[s]);
  // « 30 secondes », « une minute et demie », « 2 minutes 30 », « 1 h 20 », « 5:30 » (arrive en « 5 30 ») → des secondes.
  // Un nombre sans unité compte en secondes seulement si nuEnSecondes (« avance de 30 »).
  function duree(s, nuEnSecondes) {
    let m = s.match(/^(\d{1,3}) (\d\d)$/);
    if (m) return +m[1] * 60 + +m[2];
    let total = 0, unite = 0, reste = s;
    while (reste) {
      if ((m = reste.match(RE_PARTIE))) {
        const u = /^h/.test(m[2]) ? 3600 : /^m/.test(m[2]) ? 60 : 1;
        if (unite && u >= unite) return null;
        total += nombre(m[1]) * u; unite = u;
        reste = reste.slice(m[0].length).replace(/^et /, '');
      } else if (unite > 1 && /^demie?$/.test(reste)) { total += unite / 2; reste = ''; }
      else if ((m = reste.match(RE_NOMBRE)) && (unite > 1 || (!unite && nuEnSecondes))) { total += nombre(m[1]) * (unite ? unite / 60 : 1); reste = ''; }
      else return null;
    }
    return total || null;
  }
  // « 10 secondes », « dix secondes », « une minute », « un peu » → des secondes ; '' → 10 ; pas une durée → null
  function secondes(s) {
    s = (' ' + s + ' ').replace(/ (?:de|d|encore|plus loin|en arriere|en avant)(?= )/g, ' ').trim();
    if (!s || /^(?:un peu|un petit peu|un bout|un brin)$/.test(s)) return 10;
    return duree(s, true);
  }
  // Un moment de la vidéo : « 5 minutes », « 2 minutes 30 », « 5:30 », « la minute 5 », « la cinquième minute », « la 5e minute »
  function momentDit(s) {
    s = s.trim().replace(/^la /, '');
    let m;
    if ((m = s.match(RE_MINUTE_N))) return nombre(m[1]) * 60;
    if ((m = s.match(/^(\d+)(?:e|eme|ieme|er|ere) minute$/))) return +m[1] * 60;
    if ((m = s.match(/^([a-z]+) minute$/)) && ORDINAUX[m[1]]) return ORDINAUX[m[1]] * 60;
    return duree(s, false);
  }
  // Dans une demande de vidéo, où la commencer : « … pis avance-la à la cinquième minute » → 300 ; rien de dit → null.
  // « Il y a 5 minutes » n'en est pas un, ni une heure de la journée (« je pars à 5 h »).
  function debutDemande(t) {
    const mots = t.split(' ');
    for (let i = 0; i < mots.length; i++) {
      if (mots[i] !== 'a' || mots[i - 1] === 'y') continue;
      const j = mots[i + 1] === 'partir' && mots[i + 2] === 'de' ? i + 3 : i + 1;
      for (let n = Math.min(6, mots.length - j); n >= 1; n--) {
        const bout = mots.slice(j, j + n).join(' ');
        if (/\b(?:h|heures?)\b/.test(bout)) continue;
        const s = momentDit(bout);
        if (s) return s;
      }
    }
    return null;
  }
  const VERBE_ALLER = '(?:mets|met|mettre|avance|avancer|recule|reculer|va|vas|aller|saute|passe|amene|emmene|part|pars|partir|commence'
    + '|recommence|reprends|reprend|repars|retourne|reviens|remets|remet|remettre|ramene|ramener|place)';
  const RE_ALLER = new RegExp(`^(?:(?:la|le|l) )?${VERBE_ALLER}(?: (?:la video|la|le|l|ca|moi|nous))? (?:a|jusqu a|vers|rendu a|a partir de) (.+)$`);
  function commandeDeVideo(t) {
    let m;
    if ((m = t.match(/^aller (\d+)$/))) return `aller ${m[1]}`;
    // « Mets-la à 5 minutes », « avance jusqu'à la cinquième minute », « retourne à 2 minutes 30 »
    if ((m = t.match(RE_ALLER))) { const s = momentDit(m[1]); if (s) return `aller ${s}`; }
    if (/^(?:recule|reviens|retourne) en arriere$/.test(t)) return 'en arriere'; // la page choisit : vidéo → 10 s, musique → toune d'avant
    if ((m = t.match(/^(?:(?:la|le) )?(?:recule|reculer|reculez|rembobine|rewind)(?: (?:la video|la|le|ca))?(?: (.+))?$/))) { const s = secondes(m[1] || ''); return s ? `reculer ${s}` : null; }
    if ((m = t.match(/^(?:reviens|retourne|va) en arriere(?: (?:de |d )?(.+))?$/))) { if (!m[1]) return 'en arriere'; const s = secondes(m[1]); return s ? `reculer ${s}` : null; }
    if ((m = t.match(/^(?:(?:la|le) )?(?:avance|avancer|avancez|fast forward)(?: (?:la video|la|le|ca))?(?: (.+))?$/))) { const s = secondes(m[1] || ''); return s ? `avancer ${s}` : null; }
    if ((m = t.match(/^(?:saute|passe|va) (?:de |d )?(.+?)(?: plus loin| en avant)?$/)) && /seconde|minute/.test(m[1])) { const s = secondes(m[1]); return s ? `avancer ${s}` : null; }
    if (/^(?:recommence|recommencer)(?: (?:la video|ca|du debut|au debut))?$|^(?:retourne|reviens|repars|remets|reprends)(?: (?:la video|ca))? (?:au|du) debut$/.test(t)) return 'debut';
    if (/^(?:ralentis|ralenti|ralentir|ralentit)(?: (?:la video|ca|un peu|encore))?$|^(?:mets|met)(?: (?:la video|ca))? (?:au |plus )?(?:ralenti|lent)$|^(?:moins vite|plus lentement|plus lent)$/.test(t)) return 'plus lent';
    if (/^(?:accelere|accelerer|accelerez)(?: (?:la video|ca|un peu|encore))?$|^(?:mets|met)(?: (?:la video|ca))? plus vite$|^plus vite$/.test(t)) return 'plus vite';
    if (/^(?:(?:remets|mets|met)(?: (?:la video|ca))? )?(?:a |en )?(?:la )?vitesse normale$/.test(t)) return 'vitesse normale';
    if (/^(?:(?:mets|met)(?: (?:la video|ca|le|la))? )?(?:en )?plein ecran$|^(?:agrandis|agrandit)(?: (?:la video|ca))? (?:en )?plein ecran$/.test(t)) return 'plein ecran';
    if (/^(?:sors|sort|enleve|quitte|ferme|tasse)(?: (?:du|le))? plein ecran$|^(?:pas|plus) en plein ecran$/.test(t)) return 'quitter plein ecran';
    return null;
  }

  function commandeDeLecteur(texteNormal) {
    const t = texteNormal.replace(/\b(hey|ok|jarvis|s il te plait|s il vous plait|stp|svp)\b/g, ' ').replace(/\s+/g, ' ').trim()
      // « J'ai manqué un bout, retourne vers deux minutes » : il dit pourquoi avant de demander
      .replace(/^j ai (?:manque|rate|pas (?:compris|entendu|vu))(?: (?:un bout|ca|le bout|ce bout la))?(?: (?:pis|alors|fait que|donc))? /, '')
      .replace(/^(?:(?:est ce que )?(?:tu peux|peux tu|tu peux tu|pourrais tu|tu pourrais|veux tu|tu veux) |fais |fait )+/, '')
      .replace(/ (?:a peu pres|environ|a peu pres la)$/, ''); // « retourne vers deux minutes à peu près »
    const video = commandeDeVideo(t);
    if (video) return video;
    if (dit(PRECEDENTE, t)) return 'precedente';
    if (dit(SUIVANTE, t)) return 'suivante';
    if (dit(ALEATOIRE, t)) return 'aleatoire';
    if (dit(DANS_L_ORDRE, t)) return 'ordre';
    return null;
  }

  if (typeof module === 'object' && module.exports) module.exports = { commandeDeLecteur, momentDit, debutDemande };
  else racine.commandeDeLecteur = commandeDeLecteur;
})(this);
