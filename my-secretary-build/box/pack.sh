#!/usr/bin/env bash
# Makes the exec folder for box.sh: run.mjs, calls, args and the STEP to run. usage: pack.sh <step> <outdir>
set -eu; H=$(cd "$(dirname "$0")/.." && pwd); O=${2:?outdir}; rm -rf "$O"; mkdir -p "$O"
cp "$H/run.mjs" "$O/"; cp -r "$H/calls" "$O/"; mkdir -p "$O/args"; cp "$H"/args/*.json "$O/args/"; echo "${1:?step}" > "$O/STEP"
du -sh "$O"
