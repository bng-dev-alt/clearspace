#!/usr/bin/env bash
# Portfolio MINI: publication check for public files before they are pushed or deployed. Prints file:line of every hit, exits 1 on any.
#   scripts/publication-check.sh <files...>                     # text files are grepped, binaries (images, video) through `strings`
#   PUBLICATION_DENY='a,b' scripts/publication-check.sh ...     # extra private strings (account names, project refs) -- passed in the
#                                                                # environment so this public script never contains them
# Patterns: secret / token shapes and e-mail addresses outside reserved test domains. Text rendered INSIDE images is not visible here:
# screenshots still need a manual review.
set -uo pipefail
[ $# -gt 0 ] || { echo "usage: $0 <files...>"; exit 2; }
SECRETS='sk_(live|test)_[0-9A-Za-z]{8,}|xox[abprs]-[0-9A-Za-z-]{10,}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.|-----BEGIN [A-Z ]*PRIVATE KEY|service_role[^_a-z]|SUPABASE_SERVICE_ROLE_KEY=|[0-9]{8,10}:AA[0-9A-Za-z_-]{30,}|Bearer [A-Za-z0-9._-]{20,}'
EMAIL='[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}'
ALLOWED_EMAIL='@([A-Za-z0-9-]+\.)*(test|invalid|example|localhost)$|@example\.(com|org|net|test)$|@([A-Za-z0-9-]+\.)*[A-Za-z0-9-]+\.example$|noreply@anthropic\.com$'
hits=0
report() { echo "HIT $1"; hits=$((hits + 1)); }
for f in "$@"; do
  [ -f "$f" ] || continue
  if file -b --mime "$f" | grep -q 'charset=binary'; then txt=$(strings -n 6 "$f"); else txt=$(cat "$f"); fi
  while IFS= read -r l; do report "$f: secret-shaped: ${l:0:120}"; done < <(printf '%s\n' "$txt" | grep -nEo "$SECRETS")
  while IFS= read -r m; do printf '%s' "$m" | grep -qE "$ALLOWED_EMAIL" || report "$f: e-mail outside test domains: $m"; done < <(printf '%s\n' "$txt" | grep -Eo "$EMAIL" | sort -u)
  deny=(); IFS=',' read -ra deny <<< "${PUBLICATION_DENY:-}"
  for d in ${deny[@]+"${deny[@]}"}; do [ -n "$d" ] && printf '%s\n' "$txt" | grep -qiF -- "$d" && report "$f: private string #$(( $(printf '%s\n' "${deny[@]}" | grep -nxF -- "$d" | cut -d: -f1) ))"; done
done
echo "publication check: $# file(s), $hits hit(s)"
[ "$hits" = 0 ]
