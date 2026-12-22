#!/bin/sh
# sheet.sh OUT COLUMNS files... : contact sheet with a 32 px row (doubled) under it
out=$1; cols=$2; shift 2; F=/System/Library/Fonts/Helvetica.ttc; T=$(mktemp -d)
magick montage -font $F -label '' "$@" -resize 300x300 -tile ${cols}x -geometry +6+6 -background '#cfd4da' $T/a.png
magick montage -font $F -label '' "$@" -resize 32x32 -tile x1 -geometry +8+8 -background '#cfd4da' $T/b.png
magick $T/a.png \( $T/b.png -filter point -resize 200% \) -background '#cfd4da' -gravity center -append $out
