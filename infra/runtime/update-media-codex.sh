# Embedded by Terraform after the verified runtime is unpacked, before credentials are loaded.
codex_update_failed() {
  "$PY" -c 'from runner import Run; import sys; Run().finish(reason=sys.argv[1])' "$1"
  exit 1
}

export PATH="/usr/local/bin:$PATH"
codex_npm() {
  timeout 180 npm --registry=https://registry.npmjs.org --prefer-online --fetch-retries=2 "$@"
}

latest=$(codex_npm view @openai/codex@latest version) ||
  codex_update_failed "Could not check the latest Codex CLI version on npm."
[[ "$latest" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
  codex_update_failed "npm returned an invalid Codex CLI version."

# Check the exact executable used by both runners. Pin the install to the version just resolved.
if [[ "$(timeout 15 /usr/local/bin/codex --version)" != "codex-cli $latest" ]]; then
  codex_npm install --global --prefix /usr/local --ignore-scripts --include=optional \
    --no-fund --no-audit "@openai/codex@$latest" ||
    codex_update_failed "Could not install Codex CLI $latest."
fi
[[ "$(timeout 15 /usr/local/bin/codex --version)" == "codex-cli $latest" ]] ||
  codex_update_failed "Codex CLI $latest failed its startup check."
"$PY" -c 'from runner import Run; import sys; Run().phase("Codex CLI " + sys.argv[1] + " ready")' "$latest"
