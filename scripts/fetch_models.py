# language: Python 3, file: scripts/fetch_models.py
# TinyASR modellarini Hugging Face'dan yuklab, models/ papkasiga ochadi (Apache-2.0).
import gzip
import os
import sys
import urllib.request

BASE = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/"
FILES = ["uz.tzf.gz", "en-ru-uk.tzf.gz", "silero_vad.onnx.gz", "tinypar.tpar.gz", "tinylid.bin.gz"]


def main():
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "models")
    os.makedirs(out, exist_ok=True)
    for name in FILES:
        dst = os.path.normpath(os.path.join(out, name[:-3]))
        if os.path.exists(dst):
            print("bor:", dst)
            continue
        gz = dst + ".gz"
        print("yuklanmoqda:", name, flush=True)
        urllib.request.urlretrieve(BASE + name, gz)
        with gzip.open(gz, "rb") as src, open(dst, "wb") as f:
            f.write(src.read())
        os.remove(gz)
        print("tayyor:", dst, os.path.getsize(dst), flush=True)


if __name__ == "__main__":
    sys.exit(main())
