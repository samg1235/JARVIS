// Petit module audio : envoie le son du micro (16 kHz) par paquets à la page, pour le mot de réveil
class CaptureReveil extends AudioWorkletProcessor {
  process(entrees) {
    const canal = entrees[0] && entrees[0][0];
    if (canal) this.port.postMessage(canal.slice(0));
    return true;
  }
}
registerProcessor('capture-reveil', CaptureReveil);
