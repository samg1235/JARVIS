# Jarvis — transcription (Whisper, sur l'ordinateur)
# Processus lancé par server.js. Lit une requête JSON par ligne sur stdin
# ({"id", "fichier"}), transcrit le WAV (16 kHz mono), répond une ligne JSON :
# {"id", "ok", "texte", "confiance", "volume", "rejet"}.
# Mac (Apple Silicon) : mlx-whisper, très rapide. Ailleurs : faster-whisper.
import glob
import json
import os
import re
import sys

# Windows lit l'entrée avec un vieil alphabet (cp1252) : « ça » devenait « Ã§a ». On force l'UTF-8.
for _flux in (sys.stdin, sys.stdout, sys.stderr):
    try:
        _flux.reconfigure(encoding="utf-8")
    except Exception:
        pass
import time
import wave

import numpy as np

# « auto » : le gros modèle s'il y a une carte graphique (ou un Mac Apple Silicon), un plus petit sur le processeur seul
# (mesuré : large-v3-turbo prend ~6 s par phrase sur un bon processeur de portable, ~0,8 s sur une petite carte NVIDIA)
DEMANDE = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1] else "auto"
MODELE_CPU = "small"


def modele_pour(appareil):
    if DEMANDE != "auto":
        return DEMANDE
    return MODELE_CPU if appareil == "cpu" else "large-v3-turbo"


MODELE = modele_pour("apple")
INVITE = sys.argv[2] if len(sys.argv) > 2 else ""
# "auto" : Whisper détecte la langue de chaque phrase (français OU anglais) ; "fr" : toujours français
LANGUE = sys.argv[3] if len(sys.argv) > 3 and sys.argv[3] else "auto"

# Phrases que Whisper invente sur du bruit ou du silence (défaut connu en français)
INVENTIONS = re.compile(
    r"sous-titr|amara\.org|merci d'avoir regard|abonnez-vous|n'oubliez pas de vous abonner|"
    r"radio-canada|untertitel|subtitles by|thank you for watching|♪|"
    r"^\W*(merci( beaucoup)?|au revoir|bonne (soirée|journée)|à bientôt|\.\.\.)\W*$",
    re.IGNORECASE,
)
# Ces phrases-là sont crédibles seulement si le son est assez fort et clair
SUSPECTES = re.compile(r"^\W*(merci( beaucoup)?|au revoir|bonne (soirée|journée)|à bientôt|ok)\W*$", re.IGNORECASE)


def repondre(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def lire_wav(chemin):
    with wave.open(chemin, "rb") as f:
        brut = f.readframes(f.getnframes())
    return np.frombuffer(brut, dtype=np.int16).astype(np.float32) / 32768.0


def garder(seg):
    """Règle standard de Whisper : on jette seulement un segment à la fois « silencieux » ET peu sûr.
    (Un accent québécois baisse la confiance : il ne faut pas être plus sévère que ça.)"""
    ns, lp, cr = seg["no_speech_prob"], seg["avg_logprob"], seg["compression_ratio"]
    if ns > 0.6 and lp < -1.0:
        return False
    if cr > 2.4:
        return False
    return True


moteur = None
try:
    import mlx_whisper  # Mac Apple Silicon

    DEPOTS = {
        "large-v3-turbo": "mlx-community/whisper-large-v3-turbo",
        "medium": "mlx-community/whisper-medium-mlx",
        "small": "mlx-community/whisper-small-mlx",
    }
    depot = MODELE if "/" in MODELE else DEPOTS.get(MODELE, f"mlx-community/whisper-{MODELE}")

    def segments(audio, langue):
        r = mlx_whisper.transcribe(
            audio, path_or_hf_repo=depot, language=langue, temperature=0.0,
            condition_on_previous_text=False, initial_prompt=INVITE or None,
        )
        if langue is None and r.get("language") not in ("fr", "en"):
            return segments(audio, "fr")  # langue improbable (bruit) : on reprend en français
        return [{
            "text": s.get("text", ""),
            "no_speech_prob": float(s.get("no_speech_prob", 0)),
            "avg_logprob": float(s.get("avg_logprob", 0)),
            "compression_ratio": float(s.get("compression_ratio", 1)),
        } for s in r.get("segments", [])]

    moteur = "mlx-whisper"
except ImportError:
    try:
        # Windows : les bibliothèques NVIDIA installées par pip (si présentes) doivent être trouvables
        if sys.platform == "win32":
            import site
            for base in site.getsitepackages():
                for d in glob.glob(os.path.join(base, "nvidia", "*", "bin")):
                    os.environ["PATH"] = d + os.pathsep + os.environ.get("PATH", "")
                    try:
                        os.add_dll_directory(d)
                    except Exception:
                        pass
        import ctranslate2
        from faster_whisper import WhisperModel  # Windows / Linux

        # Processeur : la moitié des cœurs (entre 4 et 8), sinon Whisper laisse l'ordi à moitié vide
        FILS = max(4, min(8, (os.cpu_count() or 8) // 2))
        modele = None
        appareil = "cpu"

        def charger(app):
            global modele, appareil, MODELE
            MODELE = modele_pour(app)
            modele = WhisperModel(MODELE, device=app, compute_type="float16" if app == "cuda" else "int8", cpu_threads=FILS)
            appareil = app

        def segments(audio, langue):
            segs, info = modele.transcribe(
                audio, language=langue, beam_size=1, temperature=0.0,
                condition_on_previous_text=False, initial_prompt=INVITE or None,
            )
            if langue is None and info.language not in ("fr", "en"):
                return segments(audio, "fr")
            return [{
                "text": s.text, "no_speech_prob": float(s.no_speech_prob),
                "avg_logprob": float(s.avg_logprob), "compression_ratio": float(s.compression_ratio),
            } for s in segs]

        moteur = "faster-whisper"
    except ImportError:
        repondre({"pret": False, "erreur": "Ni mlx-whisper ni faster-whisper n'est installé"})
        sys.exit(1)


def transcrire(audio):
    volume = float(np.sqrt(np.mean(audio ** 2))) if len(audio) else 0.0
    segs = segments(audio, None if LANGUE == "auto" else LANGUE)
    gardes = [s for s in segs if garder(s)]
    # Une vraie phrase de 3 mots et plus n'est presque jamais inventée : on la garde
    tous = " ".join(s["text"].strip() for s in segs).strip()
    if not gardes and len(tous.split()) >= 3 and not INVENTIONS.search(tous):
        gardes = segs
    texte = " ".join(s["text"].strip() for s in gardes).strip()
    confiance = float(np.mean([s["avg_logprob"] for s in gardes])) if gardes else -9.0
    rejet = ""
    if segs and not gardes:
        rejet = "silence"
    elif INVENTIONS.search(texte) and not SUSPECTES.match(texte):
        rejet = "invention"
    elif SUSPECTES.match(texte) and (volume < 0.02 or confiance < -0.45):
        rejet = "invention"  # « Merci. » sur un son faible ou peu clair
    if rejet:
        return {"texte": "", "brut": texte, "confiance": confiance, "volume": volume, "rejet": rejet}
    return {"texte": texte, "confiance": confiance, "volume": volume, "rejet": ""}


# Charger le modèle tout de suite (premier lancement : téléchargement).
# faster-whisper : la carte graphique NVIDIA si elle marche, sinon le processeur.
try:
    if moteur == "faster-whisper":
        essais = (["cuda"] if ctranslate2.get_cuda_device_count() > 0 else []) + ["cpu"]
        for i, app in enumerate(essais):
            try:
                charger(app)
                transcrire(np.zeros(16000, dtype=np.float32))
                break
            except Exception:
                if i == len(essais) - 1:
                    raise
    else:
        appareil = "apple"
        transcrire(np.zeros(16000, dtype=np.float32))
    # Vitesse de cet ordi : une transcription « vide » (le minimum que coûte chaque transcription)
    t0 = time.time()
    transcrire(np.zeros(16000 * 3, dtype=np.float32))
    calcul_ms = round((time.time() - t0) * 1000)
except Exception as e:
    repondre({"pret": False, "erreur": str(e)})
    sys.exit(1)

repondre({"pret": True, "moteur": moteur, "modele": MODELE, "appareil": appareil, "calcul_ms": calcul_ms})

for ligne in sys.stdin:
    ligne = ligne.strip()
    if not ligne:
        continue
    req = {}
    try:
        req = json.loads(ligne)
        INVITE = req.get("invite") or INVITE  # le serveur l'envoie à jour (une nouvelle école, une nouvelle liste)
        audio = lire_wav(req["fichier"])
        t0 = time.time()
        r = transcrire(audio)
        repondre({"id": req.get("id"), "ok": True, "calcul": round(time.time() - t0, 2),
                  "audio": round(len(audio) / 16000, 1), **r})
    except Exception as e:
        repondre({"id": req.get("id"), "ok": False, "erreur": str(e)})
