#!/usr/bin/env bash
set -euo pipefail
out=target/wasm32v1-none/release
for package in ledgerhold fleet processor-v1 processor-v2 ledgerhold-inbound; do
  stellar contract build --locked --package "$package"
done
if [[ -n "${CARGO_TARGET_DIR:-}" ]]; then
  mkdir -p "$out"
  for name in ledgerhold fleet processor_v1 processor_v2 ledgerhold_inbound; do
    src="$CARGO_TARGET_DIR/wasm32v1-none/release/$name.wasm"
    if [[ ! "$src" -ef "$out/$name.wasm" ]]; then cp "$src" "$out/"; fi
  done
fi
for name in ledgerhold fleet processor_v1 processor_v2 ledgerhold_inbound; do test -s "$out/$name.wasm"; done
