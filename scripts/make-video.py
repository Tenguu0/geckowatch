#!/usr/bin/env python3
"""GeckoWatch demo video builder (Long Tail hackathon, AI Agents track).

Renders title/problem/how-it-works cards with PIL, a terminal still from a
real agent cycle, then assembles every scene into a 1280x720 30fps mp4 with
ffmpeg (pan over screenshots, fade transitions, on-screen captions).

Usage: python3 scripts/make-video.py
Output: docs/demo.mp4  (target ~100-120s, under the 3-minute limit)
"""
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
W, H = 1280, 720
BG = (15, 23, 42)
CARD = (30, 41, 59)
GREEN = (34, 197, 94)
RED = (248, 113, 113)
TEXT = (226, 232, 240)
MUTED = (148, 163, 184)
ACCENT = (125, 211, 252)

FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"


def font(path, size):
    return ImageFont.truetype(path, size)


def centered(draw, y, text, fnt, fill, max_w=W - 160):
    # naive word wrap
    words, lines, cur = text.split(), [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if draw.textlength(trial, font=fnt) <= max_w:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    for line in lines:
        draw.text(((W - draw.textlength(line, font=fnt)) / 2, y), line, font=fnt, fill=fill)
        y += int(fnt.size * 1.35)
    return y


def card(name, lines, accent=GREEN):
    """lines: list of (text, size, color, bold)"""
    im = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W, 10], fill=accent)
    d.rectangle([0, H - 10, W, H], fill=accent)
    y = 170
    for text, size, color, bold in lines:
        fnt = font(FONT_BOLD if bold else FONT_REG, size)
        y = centered(d, y, text, fnt, color)
        y += 18
    im.save(DOCS / name)
    print("card:", name)


def terminal_still():
    """Render the latest real cycle (data/state.json) as a terminal still."""
    state = json.loads((ROOT / "data" / "state.json").read_text())
    snap = state["snapshot"]
    rows = [
        "$ node scripts/smoke.mjs Ed9W...a2Zv",
        "",
        f"wallet   {snap['wallet']}",
        f"total    ${snap['totalUsd']:.2f}  (24h {snap['totalChange24h']:+.1f}%)",
        f"SOL      {snap['solBalance']:.4f} SOL @ ${snap['solPriceUsd']:.2f}  ({snap['solChange24h']:+.1f}% 24h)",
        "",
        "alerts:",
    ]
    for a in state["alerts"]:
        rows.append(f"  [{a['severity'].upper()}] {a['title']}")
    rows += [
        "",
        f"brief    {state['brief']['title']}",
        f"sections {', '.join(s['heading'] for s in state['brief']['sections'])}",
        f"sources  {len(state['brief']['citations'])} citations",
        "",
        "done. no keys. no signing. real data.",
    ]
    im = Image.new("RGB", (W, H), (10, 14, 24))
    d = ImageDraw.Draw(im)
    fnt = font(FONT_MONO, 26)
    y = 60
    for line in rows:
        d.text((70, y), line[:95], font=fnt, fill=TEXT if not line.startswith("$") else GREEN)
        y += 38
    im.save(DOCS / "terminal.png")
    print("card: terminal.png")


def run(cmd):
    print("+", " ".join(cmd))
    subprocess.run(cmd, check=True, cwd=ROOT)


def segment(img, dur, out, pan=None, caption=None):
    """One still -> mp4 segment. pan: ('down', px_total) vertical pan."""
    vf = ["scale=1280:720:force_original_aspect_ratio=increase"]
    if pan:
        _, total = pan
        vf.append(f"crop=1280:720:0:'min({total},(in_h-720)*t/{dur})'")
    else:
        vf.append("crop=1280:720")
    vf.append("format=yuv420p")
    if caption:
        safe = caption.replace(":", "\\:").replace("'", "")
        vf.append(
            f"drawtext=fontfile={FONT_BOLD}:text='{safe}':fontsize=30:"
            "fontcolor=white:box=1:boxcolor=0x000000AA:boxborderw=16:"
            "x=(w-text_w)/2:y=h-70:expansion=none"
        )
    run([
        "ffmpeg", "-y", "-v", "error", "-loop", "1", "-t", str(dur), "-i", str(img),
        "-vf", ",".join(vf), "-r", "30", "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-an", str(out),
    ])


def main():
    DOCS.mkdir(exist_ok=True)
    card("title.png", [
        ("GeckoWatch", 92, GREEN, True),
        ("An autonomous watchdog for your Solana wallet", 40, TEXT, False),
        ("It watches on its own. It flags what matters.", 32, MUTED, False),
        ("Every number traceable to its source.", 32, MUTED, False),
        ("Long Tail Hackathon · AI Agents track", 28, ACCENT, False),
    ])
    card("problem.png", [
        ("SOL fell 14.9% in 24 hours.", 58, RED, True),
        ("Who noticed? Who explained why?", 36, TEXT, False),
        ("GeckoWatch did — on its own.", 36, GREEN, True),
    ])
    card("how.png", [
        ("How it works", 56, TEXT, True),
        ("Solana RPC (read-only)  →  CoinGecko API  →  Policy engine", 30, TEXT, False),
        ("→  Alerts + a grounded brief, every 15 minutes", 30, TEXT, False),
        ("No API key needed · No funds moved · No private key, ever", 28, GREEN, False),
    ])
    card("closing.png", [
        ("GeckoWatch", 72, GREEN, True),
        ("github.com/Tenguu0/geckowatch", 36, TEXT, False),
        ("Data by CoinGecko API", 30, ACCENT, False),
        ("Long Tail Hackathon · AI Agents track · Built Dec 2026", 26, MUTED, False),
    ])
    terminal_still()

    segs = DOCS / "segments"
    segs.mkdir(exist_ok=True)
    jobs = [
        ("title.png", 6, "s0.mp4", None, None),
        ("problem.png", 8, "s1.mp4", None, None),
        ("screenshot-dashboard.png", 28, "s2.mp4", ("down", 680), "Paste any wallet. The agent watches it every 15 minutes."),
        ("screenshot-brief.png", 24, "s3.mp4", ("down", 630), "Alerts, and why it moved — every number cited."),
        ("terminal.png", 18, "s4.mp4", None, "One command. Real data. No keys."),
        ("how.png", 10, "s5.mp4", None, None),
        ("closing.png", 8, "s6.mp4", None, None),
    ]
    for img, dur, out, pan, cap in jobs:
        segment(DOCS / img, dur, segs / out, pan, cap)

    concat = DOCS / "concat.txt"
    concat.write_text("".join(f"file '{segs / out}'\n" for _, _, out, _, _ in jobs))
    run([
        "ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0",
        "-i", str(concat), "-c", "copy", str(DOCS / "demo-raw.mp4"),
    ])
    # fade in/out at the ends
    total = sum(d for _, d, _, _, _ in jobs)
    run([
        "ffmpeg", "-y", "-v", "error", "-i", str(DOCS / "demo-raw.mp4"),
        "-vf", f"fade=t=in:st=0:d=1,fade=t=out:st={total - 1}:d=1,format=yuv420p",
        "-c:v", "libx264", "-an", str(DOCS / "demo.mp4"),
    ])
    print("DONE:", DOCS / "demo.mp4", f"({total}s)")
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration,size",
         "-of", "default=noprint_wrappers=1", str(DOCS / "demo.mp4")],
        capture_output=True, text=True, check=True,
    )
    print(probe.stdout)


if __name__ == "__main__":
    sys.exit(main())
