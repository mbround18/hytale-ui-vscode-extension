#!/usr/bin/env bash
set -euo pipefail

read -r -p "Windows username (e.g., bob): " win_user
win_user="${win_user## }"
win_user="${win_user%% }"

src="/mnt/c/Users/${win_user}/AppData/Roaming/Hytale"
dest="examples"

mkdir -p "$dest"
find "$src" -type f -name "*.ui" -print0 | while IFS= read -r -d '' f; do
  rel="${f#$src/}"
  mkdir -p "$dest/$(dirname "$rel")"
  cp -a "$f" "$dest/$rel"
done