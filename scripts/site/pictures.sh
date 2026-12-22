#!/bin/sh
# Turns what shots.spec.ts took (1360x850; pictures at 3x, film frames at 2x) into the files docs/index.html uses.
set -e
cd "$(dirname "$0")/../../docs/assets/site"
cut() { # raw name, output name, then x y width height in CSS pixels
  magick "raw/$1.png" -crop "$(($5 * 3))x$(($6 * 3))+$(($3 * 3))+$(($4 * 3))" +repage -quality 90 "$2.webp"
}
film() { # name: an MP4, and its first frame to show until it plays
  magick "raw/film/$1/0001.jpg" -quality 88 "$1-start.webp"
  ffmpeg -v error -y -f concat -i "raw/film/$1/frames.txt" -an -c:v libx264 -preset slow -crf 21 -tune animation \
    -vf "fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2:out_color_matrix=bt709:out_range=tv,format=yuv420p" \
    -colorspace bt709 -color_primaries bt709 -color_trc iec61966-2-1 -color_range tv -movflags +faststart "$1.mp4"
}
for theme in sage paper midnight plum; do
  (magick "raw/conversation-$theme.png" -quality 90 "conversation-$theme.webp"
  magick "raw/conversation-$theme.png" -resize 50% -quality 90 "conversation-$theme-2040.webp") &
done
magick raw/changes.png -quality 90 changes.webp
cut subagents subagents 220 48 1140 500
cut limit limit 396 500 788 320
cut edit-from-here edit-from-here 230 488 662 334
cut board board 220 48 1140 420
cut conversation-sage switch 990 0 290 47
magick raw/conversation-sage.png -resize 1200x -crop 1200x630+0+0 +repage og.png
# The live chart is the page the agent made; docs/index.html gives it the page's colours.
sed -e 's/__SCHEME__/light/;s/__BG__/#eef3e9/;s/__INK__/#263128/;s/__MUTED__/#536550/;s/__ACCENT__/#47672f/;s/__RED__/#943938/' ../../../scripts/site/latency.html > chart.html
wait
for name in conversation-sage conversation-paper conversation-midnight conversation-plum changes subagents limit edit-from-here board; do film "$name"; done
