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

  // Pour une vidéo : avancer, reculer, la vitesse, le plein écran
  const NOMBRES = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, quinze: 15,
    vingt: 20, trente: 30, quarante: 40, 'quarante cinq': 45, cinquante: 50, soixante: 60 };
  // « 10 secondes », « dix secondes », « une minute », « un peu » → des secondes ; '' → 10 ; pas une durée → null
  function secondes(s) {
    s = (' ' + s + ' ').replace(/ (?:de|d|encore|plus loin|en arriere|en avant)(?= )/g, ' ').trim();
    if (!s || /^(?:un peu|un petit peu|un bout|un brin)$/.test(s)) return 10;
    const m = s.match(/^(\d+|quarante cinq|[a-z]+)(?: (secondes?|minutes?|sec|min))?$/);
    if (!m) return null;
    const n = /^\d+$/.test(m[1]) ? +m[1] : NOMBRES[m[1]];
    if (!n) return null;
    return /^min/.test(m[2] || '') ? n * 60 : n;
  }
  function commandeDeVideo(t) {
    let m;
    if (/^(?:recule|reviens|retourne) en arriere$/.test(t)) return 'en arriere'; // la page choisit : vidéo → 10 s, musique → toune d'avant
    if ((m = t.match(/^(?:recule|reculer|reculez|rembobine|rewind)(?: (?:la video|ca))?(?: (.+))?$/))) { const s = secondes(m[1] || ''); return s ? `reculer ${s}` : null; }
    if ((m = t.match(/^(?:reviens|retourne|va) en arriere(?: (?:de |d )?(.+))?$/))) { if (!m[1]) return 'en arriere'; const s = secondes(m[1]); return s ? `reculer ${s}` : null; }
    if ((m = t.match(/^(?:avance|avancer|avancez|fast forward)(?: (?:la video|ca))?(?: (.+))?$/))) { const s = secondes(m[1] || ''); return s ? `avancer ${s}` : null; }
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
    const t = texteNormal.replace(/\b(hey|ok|jarvis|s il te plait|s il vous plait|stp|svp)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const video = commandeDeVideo(t);
    if (video) return video;
    if (dit(PRECEDENTE, t)) return 'precedente';
    if (dit(SUIVANTE, t)) return 'suivante';
    if (dit(ALEATOIRE, t)) return 'aleatoire';
    if (dit(DANS_L_ORDRE, t)) return 'ordre';
    return null;
  }

  if (typeof module === 'object' && module.exports) module.exports = { commandeDeLecteur };
  else racine.commandeDeLecteur = commandeDeLecteur;
})(this);
