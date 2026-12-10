#!/home/yamin/Development/jarvis/.venv/bin/python
import json
import os
import subprocess
import sys
import tempfile
import wave
import numpy as np
from faster_whisper import WhisperModel

def transcribe_file(in_path: str):
    wav_path = in_path + ".wav"
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", in_path, "-ar", "16000", "-ac", "1", "-f", "wav", wav_path],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
        )
        with wave.open(wav_path, "rb") as wf:
            audio = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
        model = WhisperModel("small", device="cpu", compute_type="int8")
        segs, info = model.transcribe(audio, beam_size=3, task="transcribe")
        text = " ".join(s.text for s in segs).strip()
        print(json.dumps({
            "ok": True,
            "language": getattr(info, "language", "unknown"),
            "text": text,
        }))
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}))
        sys.exit(1)
    finally:
        if os.path.exists(wav_path):
            try:
                os.remove(wav_path)
            except OSError:
                pass

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "Missing audio file path"}))
        sys.exit(1)
    transcribe_file(sys.argv[1])
