// « Hey Jarvis » : détection du mot de réveil (openWakeWord, open source, modèle hey_jarvis).
// Même calcul que la version Python de référence :
//   son 16 kHz → mel-spectrogramme → empreintes (96 valeurs / 80 ms) → modèle hey_jarvis → score 0..1
// Tout se passe sur l'ordinateur : rien n'est envoyé sur Internet tant qu'on ne dit pas « Hey Jarvis ».
(function (global) {
  const TAILLE = 1280;          // 80 ms à 16 kHz
  const CHEVAUCHEMENT = 480;    // 160 × 3 échantillons, comme la référence
  const MEL_MAX = 970;
  const EMPREINTES_MAX = 120;

  class DetecteurReveil {
    constructor(ort) { this.ort = ort; this.pret = false; }

    async charger(urls) {
      const ort = this.ort;
      const opt = { executionProviders: [typeof window !== 'undefined' ? 'wasm' : 'cpu'] }; // wasm dans la page, cpu dans Node
      this.mel = await ort.InferenceSession.create(urls.mel, opt);
      this.emb = await ort.InferenceSession.create(urls.empreinte, opt);
      this.mod = await ort.InferenceSession.create(urls.modele, opt);
      await this.reinitialiser();
      this.pret = true;
    }

    async reinitialiser() {
      // Empreintes de départ : celles d'un silence (la référence part de 10 s de silence)
      const silence = await this.melDe(new Int16Array(16000));
      this.empreinteSilence = await this.empreinte(silence.slice(0, 76));
      this.recommencer();
    }

    // Oublie ce qu'il a entendu. Sinon, en revenant en veille, il garde la fin du « Hey Jarvis » d'avant
    // et se réveille tout seul dès le premier bloc.
    recommencer() {
      this.brut = new Int16Array(0);
      this.melBuf = [];
      for (let i = 0; i < 76; i++) this.melBuf.push(new Float32Array(32).fill(1));
      this.empreintes = [];
      for (let i = 0; i < 16; i++) this.empreintes.push(this.empreinteSilence);
      this.nbPredictions = 0;
    }

    async melDe(int16) {
      const ort = this.ort;
      const x = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i++) x[i] = int16[i];
      const sortie = await this.mel.run({ [this.mel.inputNames[0]]: new ort.Tensor('float32', x, [1, x.length]) });
      const t = sortie[this.mel.outputNames[0]];
      const nb = t.data.length / 32;
      const lignes = [];
      for (let f = 0; f < nb; f++) {
        const l = new Float32Array(32);
        for (let k = 0; k < 32; k++) l[k] = t.data[f * 32 + k] / 10 + 2;
        lignes.push(l);
      }
      return lignes;
    }

    async empreinte(fenetre) {
      const ort = this.ort;
      const d = new Float32Array(76 * 32);
      for (let f = 0; f < 76; f++) d.set(fenetre[f], f * 32);
      const s = await this.emb.run({ [this.emb.inputNames[0]]: new ort.Tensor('float32', d, [1, 76, 32, 1]) });
      return Float32Array.from(s[this.emb.outputNames[0]].data);
    }

    // Un bloc de 1280 échantillons int16 (80 ms) → score de « Hey Jarvis » (0 à 1)
    async bloc(int16) {
      const ort = this.ort;
      const tout = new Int16Array(this.brut.length + int16.length);
      tout.set(this.brut); tout.set(int16, this.brut.length);
      this.brut = tout.slice(-(TAILLE + CHEVAUCHEMENT));
      const nouvelles = await this.melDe(tout.slice(-(int16.length + CHEVAUCHEMENT)));
      this.melBuf.push(...nouvelles);
      if (this.melBuf.length > MEL_MAX) this.melBuf.splice(0, this.melBuf.length - MEL_MAX);
      this.empreintes.push(await this.empreinte(this.melBuf.slice(-76)));
      if (this.empreintes.length > EMPREINTES_MAX) this.empreintes.splice(0, this.empreintes.length - EMPREINTES_MAX);
      const d = new Float32Array(16 * 96);
      this.empreintes.slice(-16).forEach((e, i) => d.set(e, i * 96));
      const s = await this.mod.run({ [this.mod.inputNames[0]]: new ort.Tensor('float32', d, [1, 16, 96]) });
      const score = s[this.mod.outputNames[0]].data[0];
      this.nbPredictions++;
      return this.nbPredictions <= 5 ? 0 : score; // la référence ignore les 5 premières
    }
  }

  if (typeof module !== 'undefined') module.exports = { DetecteurReveil };
  else global.DetecteurReveil = DetecteurReveil;
})(typeof window !== 'undefined' ? window : globalThis);
