# Jarvis — test automatique (pendant que Jarvis roule : node server.js)
# Lance :  .venv/bin/python autotest.py
# Fait dire des phrases à une voix de synthèse, ajoute du bruit, envoie le tout à Whisper
# et mesure : précision, temps de transcription, sons inventés, temps de réponse de Jarvis.
# Résultat : affiché ici + bob/.bob/autotest.txt
import io
import json
import time
import urllib.request
import wave
from pathlib import Path

import numpy as np

RACINE = Path(__file__).parent
SERVEUR = "http://127.0.0.1:4321"
RAPPORT = RACINE / "bob" / ".bob" / "autotest.txt"
lignes = []


def note(t=""):
    print(t)
    lignes.append(t)


def vers_wav16k(audio, sr):
    if sr != 16000:
        n = int(len(audio) * 16000 / sr)
        audio = np.interp(np.linspace(0, len(audio) - 1, n), np.arange(len(audio)), audio)
    audio = np.clip(audio, -1, 1)
    b = io.BytesIO()
    with wave.open(b, "wb") as f:
        f.setnchannels(1); f.setsampwidth(2); f.setframerate(16000)
        f.writeframes((audio * 32767).astype(np.int16).tobytes())
    return b.getvalue()


def transcrire(wav):
    req = urllib.request.Request(SERVEUR + "/api/transcrire", data=wav, headers={"Content-Type": "audio/wav"})
    t = time.time()
    r = json.loads(urllib.request.urlopen(req, timeout=60).read())
    return r, time.time() - t


def mots(t):
    import re
    import unicodedata
    t = unicodedata.normalize("NFD", t.lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return re.findall(r"[a-z0-9]+", t)


def erreur_mots(ref, hyp):
    a, b = mots(ref), mots(hyp)
    d = list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        prec, d[0] = d[0], i
        for j in range(1, len(b) + 1):
            prec, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prec + (a[i - 1] != b[j - 1]))
    return d[len(b)] / max(1, len(a))


# ---------- Voix de synthèse (Piper, installée avec la voix de Jarvis) ----------
try:
    from piper_tts import PiperVoice, SynthesisConfig
except ImportError:
    from piper import PiperVoice, SynthesisConfig

voix = {}
for nom in ["fr_FR-tom-medium", "fr_FR-siwis-medium"]:
    m = RACINE / "voix" / f"{nom}.onnx"
    if m.exists():
        voix[nom] = PiperVoice.load(str(m))


def synthese(texte, nom):
    b = io.BytesIO()
    with wave.open(b, "wb") as f:
        voix[nom].synthesize_wav(texte, f, syn_config=SynthesisConfig(length_scale=1.0))
    b.seek(0)
    with wave.open(b, "rb") as f:
        sr = f.getframerate()
        a = np.frombuffer(f.readframes(f.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    pause = np.zeros(int(sr * 0.3), dtype=np.float32)
    return np.concatenate([pause, a * 0.5, pause]), sr


PHRASES = [
    "Bonjour Jarvis, je voudrais tester à quel point le mode transcribe fonctionne.",
    "Combien de temps pour changer les plaquettes de frein?",
    "Non, c'est pas ça.",
    "Convertis trois pouces et quart en millimètres.",
    "Montre-moi le plan de la boîte en verre pour l'imprimante 3D.",
    "Merci.",
]

rng = np.random.default_rng(1)
note(f"=== Test de Jarvis — {time.strftime('%Y-%m-%d %H:%M')} ===")
try:
    etat = json.loads(urllib.request.urlopen(SERVEUR + "/api/etat", timeout=10).read())
except Exception:
    note("Jarvis ne roule pas. Lance d'abord : node server.js")
    raise SystemExit(1)
note(f"Whisper : {etat.get('whisperInfo') or 'PAS PRÊT'} | cerveau rapide : {etat.get('rapide')} | voix : {etat.get('voixLocale')}")
if not etat.get("whisper"):
    note("Whisper n'est pas prêt : test arrêté.")
    raise SystemExit(1)

# ---------- 1. Précision ----------
note("\n--- 1. Précision (voix de synthèse, sans et avec bruit de garage) ---")
erreurs, temps = [], []
for nom in voix:
    for phrase in PHRASES:
        audio, sr = synthese(phrase, nom)
        for bruit in [0.0, 0.02]:
            a = audio + (rng.normal(0, bruit, len(audio)).astype(np.float32) if bruit else 0)
            r, dt = transcrire(vers_wav16k(a, sr))
            e = erreur_mots(phrase, r.get("texte", ""))
            erreurs.append(e); temps.append(dt)
            etiquette = "bruit" if bruit else "propre"
            note(f"[{nom[6:10]} {etiquette:6}] {int((1 - e) * 100):3d}% {dt:4.2f}s  « {r.get('texte', '')} »" +
                 (f"  (rejeté : {r.get('rejet')} « {r.get('brut', '')} »)" if r.get("rejet") else ""))
note(f"=> Mots justes en moyenne : {int((1 - np.mean(erreurs)) * 100)}% | transcription moyenne : {np.mean(temps):.2f}s")

# ---------- 2. Inventions sur du bruit ----------
note("\n--- 2. Bruits seuls (Whisper ne doit RIEN écrire) ---")
sr = 16000
bruits = {
    "silence 1 s": np.zeros(sr, dtype=np.float32),
    "souffle faible 2 s": rng.normal(0, 0.01, 2 * sr).astype(np.float32),
    "souffle fort 2 s": rng.normal(0, 0.06, 2 * sr).astype(np.float32),
    "ronron 60 Hz 2 s": (0.08 * np.sin(2 * np.pi * 60 * np.arange(2 * sr) / sr)).astype(np.float32),
}
coups = np.zeros(2 * sr, dtype=np.float32)
for k in range(4):
    i = int((0.2 + 0.45 * k) * sr)
    coups[i:i + 800] = rng.normal(0, 0.5, 800) * np.exp(-np.arange(800) / 120)
bruits["coups de marteau"] = coups
inventions = 0
for nom, a in bruits.items():
    r, dt = transcrire(vers_wav16k(a, sr))
    ok = not r.get("texte")
    inventions += 0 if ok else 1
    note(f"{'OK ' if ok else 'PROBLÈME'}  {nom:20} → « {r.get('texte', '')} »" +
         (f" (rejeté : {r.get('rejet')} « {r.get('brut', '')} »)" if r.get("rejet") else ""))
note(f"=> Sons inventés : {inventions} sur {len(bruits)}")

# ---------- 3. Vitesse de réponse ----------
note("\n--- 3. Vitesse de réponse de Jarvis (question simple) ---")
for q in ["Combien font 37 fois 22?", "Ça va?"]:
    req = urllib.request.Request(SERVEUR + "/api/demander", data=json.dumps({"texte": q}).encode(),
                                 headers={"Content-Type": "application/json"})
    t = time.time(); premier = None; fin = {}
    with urllib.request.urlopen(req, timeout=120) as rep:
        for ligne in rep:
            ev = json.loads(ligne)
            if ev["type"] in ("phrase", "attente") and premier is None:
                premier = time.time() - t
            if ev["type"] == "fin":
                fin = ev
    note(f"« {q} » → 1re phrase en {premier or 0:.2f}s, fin en {time.time() - t:.2f}s ({fin.get('cerveau')} {fin.get('mode')}, ok={fin.get('ok')} {fin.get('erreur', '')})")
urllib.request.urlopen(urllib.request.Request(SERVEUR + "/api/nouvelle-conversation", data=b"{}", method="POST"), timeout=10)

RAPPORT.parent.mkdir(parents=True, exist_ok=True)
RAPPORT.write_text("\n".join(lignes), encoding="utf-8")
note(f"\nRapport enregistré : {RAPPORT}")
