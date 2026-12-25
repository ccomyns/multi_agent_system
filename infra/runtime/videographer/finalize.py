"""Validate the film in an unprivileged process and derive browser assets."""
from pathlib import Path
from urllib.parse import urlsplit
import html
import json
import math
import subprocess
import sys
import tempfile


def require(condition, message):
    if not condition:
        raise ValueError(message)


def text(value, limit):
    require(isinstance(value, str) and 0 < len(value.strip()) <= limit, f"Expected text up to {limit} characters")
    return " ".join(value.split())


def timestamp(ms):
    seconds, ms = divmod(ms, 1000)
    minutes, seconds = divmod(seconds, 60)
    return f"00:{minutes:02}:{seconds:02}.{ms:03}"


def metadata(data, seconds):
    title = text(data["title"], 120)
    sources = data.get("sources", [])
    require(isinstance(sources, list) and len(sources) <= 20, "Use up to 20 sources")
    credits = []
    for item in sources:
        url = text(item["url"], 600)
        require(urlsplit(url).scheme == "https" and urlsplit(url).hostname, "Use HTTPS sources")
        credits.append(dict(url=url, credit=text(item["credit"], 300)))
    cues = data["captions"]
    require(isinstance(cues, list) and 1 <= len(cues) <= 120, "Provide timed captions")
    lines, previous = ["WEBVTT", ""], 0
    for cue in cues:
        times = [cue[k] for k in ("start", "end")]
        require(all(type(t) in (int, float) and math.isfinite(t) for t in times), "Use seconds")
        start, end = [round(t * 1000) for t in times]
        require(previous <= start < end <= seconds * 1000, "Caption timing overlaps or exceeds duration")
        previous = end
        lines.extend([f"{timestamp(start)} --> {timestamp(end)}", html.escape(text(cue["text"], 220)), ""])
    return {"title": title, "seconds": seconds, "sources": credits}, "\n".join(lines) + "\n"


def probe(path):
    return json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file", "-select_streams", "v:0",
        "-show_entries", "stream=width,height,duration,codec_name,nb_frames", "-of", "json", path,
    ]))["streams"][0]


def finalize(seconds, editing=False):
    require(5 <= seconds <= 180, "Invalid requested duration")
    for name, limit in [("render.mp4", 500_000_000), ("video.json", 96000)]:
        path = Path(name)
        require(path.is_file() and not path.is_symlink() and path.stat().st_size <= limit, f"Invalid {name}")
    data = json.loads(Path("video.json").read_text())
    stream = probe("render.mp4")
    duration = float(stream["duration"])
    require(1 <= duration <= 360, "Invalid render duration")
    # Keep extra footage and hold the last frame for any trailing captions.
    seconds = math.ceil(max(0 if editing else seconds, duration, data["captions"][-1]["end"]))
    require(seconds <= 360, "Excessive caption duration")
    info, captions = metadata(data, seconds)
    require(len(captions.encode()) <= 64000 and len(json.dumps(info).encode()) <= 48000, "Reduce metadata")
    require(stream["width"] >= 1280 and stream["width"] * 9 == stream["height"] * 16, "Render 16:9 at 720p or better")
    ffmpeg = ["ffmpeg", "-nostdin", "-y", "-v", "error", "-xerror", "-protocol_whitelist", "file"]
    subprocess.run(ffmpeg + ["-i", "render.mp4", "-map", "0:v:0", "-sn", "-dn", "-map_metadata", "-1",
                             "-map_chapters", "-1", "-vf", f"scale=1280:720,setsar=1,fps=30,tpad=stop_mode=clone:stop_duration={seconds}", "-t", str(seconds),
                             "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "19",
                             "-maxrate", "8M", "-bufsize", "12M", "-pix_fmt", "yuv420p",
                             "-movflags", "+faststart", "film.mp4"], check=True)
    encoded = probe("film.mp4")
    require(abs(int(encoded["nb_frames"]) - seconds * 30) <= 8, "Incomplete video")
    subprocess.run(ffmpeg + ["-ss", str(min(seconds / 5, 2)), "-i", "film.mp4", "-frames:v", "1",
                             "-vf", "scale=800:450", "-q:v", "3", "poster.jpg"], check=True)
    require(Path("poster.jpg").stat().st_size > 0, "Missing poster")
    Path("captions.vtt").write_text(captions)
    Path("result.json").write_text(json.dumps(info))


def voice_timeline(cues, folder, track):
    # 48 mono samples per millisecond. Count decoded samples, including any
    # encoder padding the decoder retains, instead of estimating MP3 duration.
    shift = 0
    stretches = []
    captions = []
    for index, cue in enumerate(cues):
        pcm = subprocess.check_output([
            "ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file",
            "-f", "mp3", "-i", folder / f"{index}.mp3", "-ac", "1", "-ar", "48000",
            "-f", "s16le", "pipe:1",
        ])
        require(pcm, "Empty narration clip")
        duration = math.ceil(len(pcm) / 96)
        start, end = (round(cue[k] * 1000) for k in ("start", "end"))
        at = start + shift
        track.seek(at * 96)
        track.write(pcm)
        captions.append(dict(text=cue["text"], start=at / 1000, end=(at + duration) / 1000))
        extra = duration - (end - start)
        if extra > 0:
            # Ramp the delay over this cue only. All later frames and cues
            # move together, retaining the original gaps between scenes.
            stretches.append(f"{extra}*clip((PTS*TB*1000-{start})/{end-start},0,1)")
            shift += extra
    return captions, stretches, shift


def mix(seconds, folder):
    cues = json.loads((folder / "timing.json").read_text())
    info = json.loads(Path("result.json").read_text())
    output = Path("voiced")
    output.mkdir(exist_ok=True)
    film = output / "film.mp4"
    with tempfile.TemporaryDirectory() as tmp:
        raw = Path(tmp) / "voice.pcm"
        with raw.open("wb") as track:
            captions, stretches, shift = voice_timeline(cues, folder, track)
            seconds = info["seconds"] + math.ceil(shift / 1000)
            track.truncate(seconds * 48000 * 2)
        args = ["ffmpeg", "-nostdin", "-y", "-v", "error", "-protocol_whitelist", "file",
                "-i", "film.mp4", "-f", "s16le", "-ar", "48000", "-ac", "1", "-i", raw,
                "-map", "0:v:0", "-map", "1:a:0"]
        if stretches:
            delay = "+".join(stretches)
            args.extend(["-vf", f"setpts='PTS+({delay})/(1000*TB)',fps=30,"
                         f"tpad=stop_mode=clone:stop_duration={seconds}",
                         "-c:v", "libx264", "-threads", "2", "-preset", "veryfast",
                         "-crf", "19", "-maxrate", "6M", "-bufsize", "12M"])
        else:
            args.extend(["-c:v", "copy"])
        subprocess.run(args + ["-t", str(seconds), "-c:a", "aac", "-b:a", "128k",
                               "-movflags", "+faststart", film], check=True)
    audio = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=codec_name,duration",
        "-of", "json", film,
    ]))["streams"][0]
    require(audio["codec_name"] == "aac" and abs(float(audio["duration"]) - seconds) < 0.1, "Invalid narration")
    require(abs(float(probe(film)["duration"]) - seconds) < 0.1, "Invalid retimed video")
    require(film.stat().st_size <= 250_000_000, "Narrated video too large")
    info, vtt = metadata(dict(info, captions=captions), seconds)
    (output / "captions.vtt").write_text(vtt)
    (output / "result.json").write_text(json.dumps(info))


def reuse_narration():
    previous = Path("previous")
    info = Path("result.json").read_bytes()
    seconds = json.loads(info)["seconds"]
    require(json.loads((previous / "result.json").read_bytes())["seconds"] == seconds,
            "Duration changed")
    output = Path("voiced")
    output.mkdir(exist_ok=True)
    film = output / "film.mp4"
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file",
                    "-i", "film.mp4", "-protocol_whitelist", "file", "-i", previous / "film.mp4",
                    "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", "-movflags", "+faststart", film],
                   check=True)
    require(film.stat().st_size <= 250_000_000, "Narrated video too large")
    (output / "result.json").write_bytes(info)
    (output / "captions.vtt").write_bytes((previous / "captions.vtt").read_bytes())


if __name__ == "__main__":
    if sys.argv[2:3] == ["--mix"]:
        mix(int(sys.argv[1]), Path(sys.argv[3]))
    elif sys.argv[2:3] == ["--reuse"]:
        reuse_narration()
    else:
        finalize(int(sys.argv[1]), editing=sys.argv[2:3] == ["--edit"])
