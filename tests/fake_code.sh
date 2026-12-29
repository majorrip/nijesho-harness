#!/bin/sh
# Stands in for Claude Code: shows its folder and size, and repeats what is typed.
printf '\033[31mHELLO\033[0m %s args=%s\r\n' "$(basename "$PWD")" "$*"
stty size
while read -r line; do
  case "$line" in quit) exit 0;; crash) echo "it broke"; exit 3;; size) stty size;; *) echo "you said $line"; echo x > "made-$line.txt";; esac
done
