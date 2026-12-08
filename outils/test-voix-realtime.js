// Test : le mode voix « temps réel » de ChatGPT (expérimental, dans Codex) marche-t-il avec ce compte ?
// Lance :  node outils/test-voix-realtime.js
// Résultat : un message clair + outils/test-voix-realtime.wav (la voix entendue) + outils/test-voix-realtime.txt
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const IS_WIN = process.platform === 'win32';
const RAPPORT = path.join(__dirname, 'test-voix-realtime.txt');
const SON = path.join(__dirname, 'test-voix-realtime.wav');
const lignes = [];
const dire = (t) => { console.log('  ' + t); lignes.push(t); };

const p = spawn('codex', ['app-server'], { cwd: path.join(__dirname, '..'), shell: IS_WIN, windowsHide: true });
let id = 0, tampon = '';
const attente = new Map();
const notifs = [];
const ecouteurs = [];
p.stdout.on('data', (d) => {
  tampon += d;
  let i;
  while ((i = tampon.indexOf('\n')) >= 0) {
    const l = tampon.slice(0, i); tampon = tampon.slice(i + 1);
    let m; try { m = JSON.parse(l); } catch { continue; }
    if (m.id !== undefined && m.method) { p.stdin.write(JSON.stringify({ id: m.id, result: { decision: 'decline' } }) + '\n'); continue; }
    if (m.id !== undefined) { const f = attente.get(m.id); if (f) { attente.delete(m.id); f(m); } continue; }
    notifs.push(m); ecouteurs.forEach((f) => f(m));
  }
});
p.on('error', (e) => { dire('Codex introuvable : ' + e.message); fin(1); });
const appel = (method, params, delai = 20000) => new Promise((ok) => {
  const n = ++id; const t = setTimeout(() => { attente.delete(n); ok({ error: { message: 'délai dépassé' } }); }, delai);
  attente.set(n, (r) => { clearTimeout(t); ok(r); });
  p.stdin.write(JSON.stringify(params === undefined ? { method, id: n } : { method, id: n, params }) + '\n');
});
const attendreNotif = (test, delai) => new Promise((ok) => {
  const t = setTimeout(() => ok(null), delai);
  ecouteurs.push((m) => { if (test(m)) { clearTimeout(t); ok(m); } });
});
function fin(code) {
  fs.writeFileSync(RAPPORT, lignes.join('\n') + '\n\nNotifications reçues :\n' +
    [...new Set(notifs.map((n) => n.method))].join('\n'), 'utf8');
  try { p.kill(); } catch {}
  setTimeout(() => process.exit(code), 300);
}

(async () => {
  console.log('\n  Test du mode voix temps réel de ChatGPT…\n');
  const init = await appel('initialize', { clientInfo: { name: 'jarvis-test', title: 'Jarvis', version: '1' }, capabilities: { experimentalApi: true } });
  if (init.error) { dire('Démarrage impossible : ' + init.error.message); return fin(1); }
  p.stdin.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n');

  const voix = await appel('thread/realtime/listVoices', {});
  dire('Voix offertes : ' + (voix.error ? '(erreur : ' + voix.error.message + ')' : JSON.stringify(voix.result).slice(0, 300)));

  const fil = await appel('thread/start', { cwd: path.join(__dirname, '..'), ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only' });
  if (fil.error || !fil.result) { dire('Session impossible : ' + (fil.error && fil.error.message)); return fin(1); }
  const threadId = fil.result.thread.id;

  const demarre = attendreNotif((m) => /^thread\/realtime\/(started|error|closed)$/.test(m.method), 20000);
  const r = await appel('thread/realtime/start', {
    threadId, outputModality: 'audio', transport: { type: 'websocket' },
    prompt: 'Tu es Jarvis, l\'assistant vocal d\'un garage au Québec. Réponds en français québécois, en une ou deux phrases courtes.',
  });
  if (r.error) { dire('✗ Le mode voix temps réel est refusé : ' + r.error.message); return fin(1); }
  const n = await demarre;
  if (!n) { dire('✗ Aucune réponse du mode voix après 20 secondes.'); return fin(1); }
  if (n.method !== 'thread/realtime/started') { dire('✗ Mode voix refusé : ' + JSON.stringify(n.params).slice(0, 300)); return fin(1); }
  dire(`✓ Mode voix démarré (version ${n.params.version}).`);

  // On lui parle (en texte) et on écoute ce qu'il répond (en voix)
  const morceaux = []; let rate = 24000, canaux = 1, premier = null, texte = '';
  const t0 = Date.now();
  ecouteurs.push((m) => {
    if (m.method === 'thread/realtime/outputAudio/delta' && m.params && m.params.audio) {
      if (!premier) premier = Date.now();
      rate = m.params.audio.sampleRate || rate; canaux = m.params.audio.numChannels || canaux;
      morceaux.push(Buffer.from(m.params.audio.data, 'base64'));
    }
    if (/transcript\/delta$/.test(m.method) && m.params && m.params.delta && (m.params.role || 'assistant') !== 'user') texte += m.params.delta;
  });
  const env = await appel('thread/realtime/appendText', { threadId, text: 'Salut Jarvis! Présente-toi en une phrase, puis dis-moi combien font trois pouces en millimètres.' });
  if (env.error) dire('Envoi du texte refusé : ' + env.error.message);
  await attendreNotif((m) => m.method === 'thread/realtime/transcript/done' || m.method === 'thread/realtime/error', 30000);
  await new Promise((ok) => setTimeout(ok, 1500));

  const pcm = Buffer.concat(morceaux);
  if (!pcm.length) {
    dire('✗ Le mode voix a démarré mais n\'a renvoyé aucun son.');
    const err = notifs.find((x) => x.method === 'thread/realtime/error');
    if (err) dire('  Erreur : ' + JSON.stringify(err.params).slice(0, 300));
    return fin(1);
  }
  const entete = Buffer.alloc(44);
  entete.write('RIFF', 0); entete.writeUInt32LE(36 + pcm.length, 4); entete.write('WAVE', 8); entete.write('fmt ', 12);
  entete.writeUInt32LE(16, 16); entete.writeUInt16LE(1, 20); entete.writeUInt16LE(canaux, 22); entete.writeUInt32LE(rate, 24);
  entete.writeUInt32LE(rate * canaux * 2, 28); entete.writeUInt16LE(canaux * 2, 32); entete.writeUInt16LE(16, 34);
  entete.write('data', 36); entete.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(SON, Buffer.concat([entete, pcm]));
  dire(`✓ ÇA MARCHE : ${(pcm.length / 2 / rate / canaux).toFixed(1)} s de voix reçues, premier son après ${((premier - t0) / 1000).toFixed(1)} s.`);
  if (texte) dire('  Il a dit : ' + texte.trim());
  dire('  Écoute : ' + SON);
  await appel('thread/realtime/stop', { threadId }, 5000);
  if (process.platform === 'darwin') spawn('afplay', [SON], { stdio: 'ignore' });
  fin(0);
})();
