// Bob — capture du micro pour Whisper : ramène le son à 16 kHz et l'envoie par paquets de 20 ms
class CaptureBob extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.phase = 0;
    this.somme = 0;
    this.compte = 0;
    this.paquet = new Float32Array(320);
    this.n = 0;
  }
  process(entrees) {
    const canal = entrees[0] && entrees[0][0];
    if (!canal) return true;
    for (let i = 0; i < canal.length; i++) {
      this.somme += canal[i];
      this.compte++;
      this.phase += 1;
      if (this.phase >= this.ratio) {
        this.phase -= this.ratio;
        this.paquet[this.n++] = this.somme / this.compte;
        this.somme = 0;
        this.compte = 0;
        if (this.n === this.paquet.length) {
          this.port.postMessage(this.paquet);
          this.paquet = new Float32Array(320);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('capture-bob', CaptureBob);
