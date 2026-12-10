// Vérifie que ChatGPT (Codex) répond et peut écrire dans le canvas de Jarvis.
// Si le bac à sable de Windows bloque l'écriture, passe en mode « complet ».
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const IS_WIN = process.platform === 'win32';
const ROOT = path.join(__dirname, '..');
const WS = path.join(ROOT, 'bob');
const CONFIG = path.join(ROOT, 'config.json');
const RAPPORT = path.join(__dirname, 'dernier-test.txt');
fs.mkdirSync(path.join(WS, 'ecran'), { recursive: true });

function essai(mode) {
  return new Promise((resolve) => {
    const cible = path.join(WS, 'ecran', 'test-jarvis.txt');
    try { fs.unlinkSync(cible); } catch {}
    const args = ['exec', '--json', '--skip-git-repo-check', '--ephemeral',
      '-c', 'approval_policy="never"',
      '-c', `sandbox_mode="${mode === 'complet' ? 'danger-full-access' : 'workspace-write'}"`,
      '-c', 'model_reasoning_effort="low"'];
    if (IS_WIN && mode !== 'complet') args.push('-c', 'windows.sandbox="unelevated"');
    args.push('-');
    let sortie = '', p;
    const debut = Date.now();
    // Windows : le vrai programme (node …\codex.js) plutôt que cmd.exe, si on le trouve
    const js = path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    const direct = IS_WIN && fs.existsSync(js);
    try { p = direct ? spawn(process.execPath, [js, ...args], { cwd: WS, windowsHide: true }) : spawn('codex', args, { cwd: WS, shell: IS_WIN, windowsHide: true }); }
    catch (e) { return resolve({ ecrit: false, repond: false, sortie: String(e) }); }
    const fin = setTimeout(() => {
      if (IS_WIN) spawn('taskkill', ['/pid', String(p.pid), '/T', '/F']); else p.kill();
    }, 180000);
    p.stdout.on('data', (d) => (sortie += d));
    p.stderr.on('data', (d) => (sortie += d));
    p.on('error', (e) => { sortie += String(e); });
    p.stdin.on('error', () => {});
    p.stdin.end('Crée le fichier ecran/test-jarvis.txt qui contient seulement le mot OK. Ensuite réponds seulement : OK');
    p.on('close', () => {
      clearTimeout(fin);
      const ecrit = fs.existsSync(cible);
      try { fs.unlinkSync(cible); } catch {}
      resolve({ ecrit, repond: /agent_message/.test(sortie), sortie, secondes: Math.round((Date.now() - debut) / 1000) });
    });
  });
}

function reglage(valeur) {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch {}
  cfg.sandboxWindows = valeur;
  fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2), 'utf8');
}

(async () => {
  const lignes = [`Test du ${new Date().toLocaleString('fr-CA')}`];
  const dire = (t) => { console.log('   ' + t); lignes.push(t); };
  let r = await essai('normal');
  lignes.push('--- essai normal ---', r.sortie.slice(-1500));
  if (r.ecrit) {
    reglage('normal');
    dire(`OK : ChatGPT repond et peut dessiner dans le canvas (${r.secondes} s).`);
  } else if (!r.repond) {
    if (/login|auth|401|unauthorized/i.test(r.sortie)) dire('ChatGPT n\'est pas connecte. Tape :  codex login');
    else if (/limit|quota|429/i.test(r.sortie)) dire('La limite ChatGPT est atteinte pour l\'instant. Reessaie plus tard.');
    else dire('ChatGPT ne repond pas. Details dans outils\\dernier-test.txt');
  } else {
    dire('ChatGPT repond, mais le bac a sable de Windows bloque le canvas. Deuxieme essai...');
    r = await essai('complet');
    lignes.push('--- essai complet ---', r.sortie.slice(-1500));
    if (r.ecrit) { reglage('complet'); dire(`OK en mode complet : le canvas fonctionne (${r.secondes} s).`); }
    else dire('Le canvas ne fonctionne pas encore. Jarvis repondra quand meme. Details dans outils\\dernier-test.txt');
  }
  fs.writeFileSync(RAPPORT, lignes.join('\n'), 'utf8');
})();
