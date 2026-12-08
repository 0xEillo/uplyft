#!/bin/zsh
# usage: render.sh <slide> <w> <h> <out.png>
CH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
D=${0:A:h}
"$CH" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --allow-file-access-from-files \
  --virtual-time-budget=3000 --window-size=$2,$3 --screenshot=$4 "file://$D/compose.html#$1" >/dev/null 2>&1
