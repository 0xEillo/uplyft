#!/bin/zsh
# Renders every slide in compose.html at both App Store iPhone sizes.
#   out/6.9/  1320x2868  (APP_IPHONE_67, used for 6.9" and scaled down for 6.7"/6.5")
#   out/6.5/  1284x2778  (APP_IPHONE_65)
# Order and headlines live in ORDER inside compose.html.
set -e
D=${0:A:h}
SLIDES=(home log chat plan next strength levels exercises)
i=1
for s in $SLIDES; do
  n=$(printf "%02d" $i)
  $D/render.sh $s 1320 2868 $D/out/6.9/$n-$s.png
  $D/render.sh $s 1284 2778 $D/out/6.5/$n-$s.png
  echo "rendered $n-$s"
  i=$((i+1))
done
