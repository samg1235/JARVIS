// Vérifie que Claude répond et peut écrire dans le canvas de Jarvis (mêmes réglages que server.js).
// Code de sortie : 0 = OK, 2 = Claude n'est pas connecté (ou pas installé), 1 = autre problème.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const IS_WIN = process.platform === 'win32';
const ROOT = path.join(__dirname, '..');
const WS = path.join(ROOT, 'bob');
const RAPPORT = path.join(__dirname, 'dernier-test.txt');
fs.mkdirSync(path.join(WS, 'ecran'), { recursive: true });

// Windows : le vrai programme (node …\cli.js ou claude.exe) plutôt que cmd.exe, si on le trouve
function commandeClaude() {
  if (!IS_WIN) return { cmd: 'claude', avant: [], shell: false };
  const racines = [path.join(process.env.APPDATA || '', 'npm', 'node_modules'), path.join(path.dirname(process.execPath), 'node_modules')];
  for (const r of racines) {
    for (const rel of ['@anthropic-ai/claude-code/cli.js', '@anthropic-ai/claude-code/bin/claude.exe']) {
      const f = path.join(r, rel);
      if (fs.existsSync(f)) return f.endsWith('.js') ? { cmd: process.execPath, avant: [f], shell: false } : { cmd: f, avant: [], shell: false };
    }
  }
  return { cmd: 'claude', avant: [], shell: true };
}

function essai() {
  return new Promise((resolve) => {
    const cible = path.join(WS, 'ecran', 'test-jarvis.txt');
    try { fs.unlinkSync(cible); } catch {}
    const c = commandeClaude();
    const args = [...c.avant, '-p', '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config',
      '--disable-slash-commands', '--model', 'haiku', '--permission-mode', 'acceptEdits', '--allowedTools', 'Write'];
    let sortie = '', p;
    const debut = Date.now();
    try { p = spawn(c.cmd, args, { cwd: WS, windowsHide: true, shell: c.shell }); }
    catch (e) { return resolve({ ecrit: false, sortie: String(e), absent: true }); }
    const fin = setTimeout(() => {
      if (IS_WIN) spawn('taskkill', ['/pid', String(p.pid), '/T', '/F']); else p.kill();
    }, 180000);
    p.stdout.on('data', (d) => (sortie += d));
    p.stderr.on('data', (d) => (sortie += d));
    p.on('error', (e) => { sortie += String(e); });
    p.stdin.on('error', () => {});
    p.stdin.end('Crée le fichier ecran/test-jarvis.txt qui contient seulement le mot OK. Ensuite réponds seulement : OK');
    p.on('close', (code) => {
      clearTimeout(fin);
      const ecrit = fs.existsSync(cible);
      try { fs.unlinkSync(cible); } catch {}
      resolve({ ecrit, code, sortie, secondes: Math.round((Date.now() - debut) / 1000) });
    });
  });
}

(async () => {
  const lignes = [`Test du ${new Date().toLocaleString('fr-CA')}`];
  const dire = (t) => { console.log('   ' + t); lignes.push(t); };
  const r = await essai();
  lignes.push(r.sortie.slice(-1500));
  let code = 0;
  if (r.ecrit) dire(`OK : Claude repond et peut dessiner dans le canvas (${r.secondes} s).`);
  else if (r.absent || /not recognized|introuvable|ENOENT|n'est pas reconnu/i.test(r.sortie)) { dire('Claude n\'est pas installe.'); code = 2; }
  else if (/log ?in|not logged|unauthori|401|credential|authentication|oauth|invalid api key/i.test(r.sortie)) { dire('Claude n\'est pas connecte.'); code = 2; }
  else if (/limit|quota|429|credit balance/i.test(r.sortie)) { dire('La limite de Claude est atteinte pour l\'instant. Reessaie plus tard.'); code = 1; }
  else if (/git-bash|git bash/i.test(r.sortie)) { dire('Claude a besoin de Git pour Windows. Relance INSTALLER.bat.'); code = 1; }
  else { dire('Claude ne repond pas comme prevu. Details dans outils\\dernier-test.txt'); code = 1; }
  fs.writeFileSync(RAPPORT, lignes.join('\n'), 'utf8');
  process.exit(code);
})();
