#!/bin/bash
set -euo pipefail
commit=39021c5372df3d311c9968583c60331e03ab097b
here=$(cd "$(dirname "$0")" && pwd)
work=${1:-$(mktemp -d)}
[ -d "$work/.git" ] || git clone --filter=blob:none --no-checkout https://github.com/dkaraush/tinyasr "$work"
cd "$work"
git sparse-checkout set --no-cone '/*' '!/models'
git checkout -f "$commit"
git apply "$here/tinyasr.patch"
rustup target add wasm32-unknown-unknown
rustup toolchain install nightly --component rust-src --target wasm32-unknown-unknown
web/build.sh
cp web/tinyasr*.wasm "$here/../public/asr/"
