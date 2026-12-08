# Jarvis — voix
# Processus lancé par server.js. Lit une requête JSON par ligne sur stdin,
# écrit un fichier audio, répond une ligne JSON sur stdout.
# Les voix en ligne (edge-tts) se préparent en parallèle : la phrase suivante
# est prête pendant que la première joue.
import json
import sys

# Windows lit l'entrée avec un vieil alphabet (cp1252) : « ça » devenait « Ã§a ». On force l'UTF-8.
for _flux in (sys.stdin, sys.stdout, sys.stderr):
    try:
        _flux.reconfigure(encoding="utf-8")
    except Exception:
        pass
import threading
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# Piper : voix hors ligne. edge-tts : voix neuronales de Microsoft (québécoises), besoin d'Internet.
try:
    from piper_tts import PiperVoice, SynthesisConfig
    from piper_tts.download_voices import download_voice
except ImportError:
    try:  # anciennes versions de piper-tts
        from piper import PiperVoice, SynthesisConfig
        from piper.download_voices import download_voice
    except ImportError:
        PiperVoice = None
try:
    import edge_tts
except ImportError:
    edge_tts = None

DOSSIER_VOIX = Path(sys.argv[1] if len(sys.argv) > 1 else "voix")
DOSSIER_VOIX.mkdir(parents=True, exist_ok=True)
voix_chargees = {}
verrou_piper = threading.Lock()
verrou_sortie = threading.Lock()


def repondre(obj):
    with verrou_sortie:
        sys.stdout.write(json.dumps(obj) + "\n")
        sys.stdout.flush()


def parler_edge(texte, voix, vitesse, sortie):
    if edge_tts is None:
        raise RuntimeError("edge-tts n'est pas installé")
    pourcent = int(round((vitesse - 1.0) * 100))
    edge_tts.Communicate(texte, voix, rate=f"{pourcent:+d}%").save_sync(sortie)


def charger(nom):
    if nom in voix_chargees:
        return voix_chargees[nom]
    modele = DOSSIER_VOIX / f"{nom}.onnx"
    if not modele.exists():
        download_voice(nom, DOSSIER_VOIX)
    voix = PiperVoice.load(str(modele))
    voix_chargees[nom] = voix
    return voix


def traiter(req):
    try:
        vitesse = float(req.get("vitesse") or 1.0)
        if req.get("moteur") == "edge":
            parler_edge(req["texte"], req.get("voix") or "fr-CA-AntoineNeural", vitesse, req["sortie"])
        else:
            if PiperVoice is None:
                raise RuntimeError("Piper n'est pas installé")
            with verrou_piper:
                voix = charger(req.get("voix") or "fr_FR-tom-medium")
                config = SynthesisConfig(
                    speaker_id=req.get("locuteur"),
                    length_scale=1.0 / max(0.5, min(2.0, vitesse)),
                )
                with wave.open(req["sortie"], "wb") as f:
                    voix.synthesize_wav(req["texte"], f, syn_config=config)
        repondre({"id": req.get("id"), "ok": True})
    except Exception as e:  # on répond toujours, sinon le serveur attend
        repondre({"id": req.get("id"), "ok": False, "erreur": str(e)})


repondre({"pret": True})
travailleurs = ThreadPoolExecutor(max_workers=4)

for ligne in sys.stdin:
    ligne = ligne.strip()
    if not ligne:
        continue
    try:
        req = json.loads(ligne)
    except Exception:
        continue
    travailleurs.submit(traiter, req)
