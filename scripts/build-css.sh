#!/bin/sh
# Run from the repository root after changing Tailwind utility classes.
set -eu
npx --yes tailwindcss@3.4.17 -i scripts/tools.css --content './{index,*-notes,typing-test,photo-resizer,sarkari-result}.html' -o assets/tools.css --minify
