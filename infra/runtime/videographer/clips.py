"""Search metadata first. Download only explicitly attributed CC BY video streams."""
import json
import re
import subprocess
import sys


def allowed(info):
    license_name = (info.get("license") or "").strip().lower()
    return license_name in {"creative commons attribution license (reuse allowed)",
                            "creative commons attribution", "cc by", "cc by 4.0", "cc by 3.0"}


def run(*args):
    return subprocess.check_output(["yt-dlp", "--ignore-config", "--js-runtimes", "node",
                                    "--socket-timeout", "15", "--retries", "1", *args], text=True)


def lookup(video_id):
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        raise ValueError("Expected a YouTube video ID")
    return json.loads(run("-J", "--no-playlist", "--", "https://www.youtube.com/watch?v=" + video_id))


def main(mode, value):
    if mode == "search":
        matches = run("--flat-playlist", "--print", "id", "--", "ytsearch8:" + value)
        for key in matches.splitlines():
            try:
                info = lookup(key)
                if allowed(info):
                    print(json.dumps({k: info.get(k) for k in ["id", "title", "channel", "webpage_url", "license"]}))
            except (ValueError, subprocess.CalledProcessError):
                continue
    elif mode == "fetch":
        info = lookup(value)
        if not allowed(info):
            raise ValueError("No explicit CC BY license")
        print(run("--no-playlist", "--max-filesize", "80M", "--match-filter",
                  "license = " + json.dumps(info["license"]), "-f", "bestvideo[height<=1080][acodec=none]",
                  "-o", value + ".%(ext)s", "--", info["webpage_url"]))
    else:
        raise ValueError("Expected search QUERY or fetch ID")


if __name__ == "__main__":
    main(*sys.argv[1:])
