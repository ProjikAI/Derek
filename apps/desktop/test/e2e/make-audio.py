"""Turn a fixture transcript into two aligned 16 kHz WAV tracks with espeak-ng:
call.wav (everyone except "Me") and mic.wav ("Me"). Usage: make-audio.py TRANSCRIPT OUTDIR [MAX_SECONDS]"""
import array, os, re, subprocess, sys, wave

src, out = sys.argv[1], sys.argv[2]
limit = float(sys.argv[3]) if len(sys.argv) > 3 else 170
SR = 16000
os.makedirs(out, exist_ok=True)
tmp = os.path.join(out, "line.wav")


def say(text, voice):
    subprocess.run(["espeak-ng", "-v", voice, "-s", "165", "-w", tmp, text], check=True)
    w = wave.open(tmp)
    sr = w.getframerate()
    a = array.array("h", w.readframes(w.getnframes()))
    n = int(len(a) * SR / sr)
    return array.array("h", (a[min(int(i * sr / SR), len(a) - 1)] for i in range(n)))


tracks = {"call": array.array("h"), "mic": array.array("h")}
t = 1.0
for line in open(src):
    m = re.match(r"\[(\d+):(\d+)\] ([^:]+): (.*)", line.strip())
    if not m:
        continue
    mm, ss, who, text = m.groups()
    ts = int(mm) * 60 + int(ss)
    if ts > limit:
        break
    me = who.strip() == "Me"
    pcm = say(text, "en-gb+m3" if me else "en-us+f3")
    start = max(ts + 1.0, t)
    for a in tracks.values():
        need = int(start * SR) - len(a)
        if need > 0:
            a.extend([0] * need)
    tracks["mic" if me else "call"].extend(pcm)
    t = start + len(pcm) / SR + 0.9
end = int((t + 3) * SR)
for name, a in tracks.items():
    a.extend([0] * (end - len(a)))
    w = wave.open(os.path.join(out, f"{name}.wav"), "wb")
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(a.tobytes())
    w.close()
os.remove(tmp)
print(f"{round(t)} s of audio in {out}")
