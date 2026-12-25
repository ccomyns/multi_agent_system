"""Validate the film in an unprivileged process and derive browser assets."""
from pathlib import Path
from urllib.parse import urlsplit
import html
import json
import math
import subprocess
import sys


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


def finalize(seconds):
    require(5 <= seconds <= 180, "Invalid requested duration")
    for name, limit in [("render.mp4", 500_000_000), ("video.json", 96000)]:
        path = Path(name)
        require(path.is_file() and not path.is_symlink() and path.stat().st_size <= limit, f"Invalid {name}")
    info, captions = metadata(json.loads(Path("video.json").read_text()), seconds)
    require(len(captions.encode()) <= 64000 and len(json.dumps(info).encode()) <= 48000, "Reduce metadata")
    stream = probe("render.mp4")
    require(stream["width"] >= 1280 and stream["width"] * 9 == stream["height"] * 16, "Render 16:9 at 720p or better")
    require(abs(float(stream["duration"]) - seconds) < 0.25, "Render exactly the requested duration")
    ffmpeg = ["ffmpeg", "-nostdin", "-y", "-v", "error", "-xerror", "-protocol_whitelist", "file"]
    subprocess.run(ffmpeg + ["-i", "render.mp4", "-map", "0:v:0", "-an", "-sn", "-dn", "-map_metadata", "-1",
                             "-map_chapters", "-1", "-vf", "scale=1280:720,setsar=1,fps=30", "-t", str(seconds),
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


if __name__ == "__main__":
    finalize(int(sys.argv[1]))
