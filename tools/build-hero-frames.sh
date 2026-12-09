#!/bin/bash
# Builds the home-page scroll hero's frames (images/hero/frames/) from its two
# source videos. Run it again whenever the hero videos change.
#
#   bash tools/build-hero-frames.sh [flow.mp4] [gemini.mp4]
#
# Defaults to amsa-hero/assets/hero-flow.mp4 and hero-gemini.mp4. Needs ffmpeg.
#
# Each output file is one frame of a source video, named by its frame number
# (24 frames a second), at the video's own size, as WebP (quality 75, ~13 KB):
#   flow-000 .. flow-073   hero-flow.mp4,   0 s to 3.05 s  (act 1: the liquid spikes)
#   gem-072  .. gem-239    hero-gemini.mp4, 3.0 s to the end (act 2: chevrons, colour)
# scripts/hero.js knows these ranges (FLOW / GEM). If a new video is a different
# length, change the ranges in both places.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FLOW="${1:-$ROOT/amsa-hero/assets/hero-flow.mp4}"
GEM="${2:-$ROOT/amsa-hero/assets/hero-gemini.mp4}"
OUT="$ROOT/images/hero/frames"
QUALITY=75

for f in "$FLOW" "$GEM"; do
    [ -f "$f" ] || { echo "Missing source video: $f" >&2; exit 1; }
done
command -v ffmpeg >/dev/null || { echo "ffmpeg is not installed" >&2; exit 1; }

rm -rf "$OUT"
mkdir -p "$OUT"
# select= keeps exact source frames (no re-timing); -fps_mode passthrough stops
# ffmpeg duplicating or dropping any; -start_number makes file N = frame N.
ffmpeg -v error -i "$FLOW" -vf "select='between(n\,0\,73)'" -fps_mode passthrough \
    -c:v libwebp -quality "$QUALITY" -start_number 0 "$OUT/flow-%03d.webp"
ffmpeg -v error -i "$GEM" -vf "select='between(n\,72\,239)'" -fps_mode passthrough \
    -c:v libwebp -quality "$QUALITY" -start_number 72 "$OUT/gem-%03d.webp"

count=$(ls "$OUT" | wc -l)
size=$(du -sh "$OUT" | cut -f1)
echo "Built $count frames ($size) in images/hero/frames/"
[ "$count" -eq 242 ] || { echo "Expected 242 frames (74 + 168)" >&2; exit 1; }
