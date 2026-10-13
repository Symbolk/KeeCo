#!/usr/bin/env bash
set -euo pipefail

# Install the local reverse proxy into Homebrew nginx.
# 8080 → KeeCo (127.0.0.1:4310). 8081 → community (community.conf).

usage() {
  printf 'Usage: %s [--bind IPV4] [--ssl-cert PATH] [--ssl-key PATH]\n' "$(basename "$0")" >&2
  exit 2
}

bind_ipv4=""
ssl_cert=""
ssl_key=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --bind)
      [[ $# -ge 2 ]] || usage
      bind_ipv4="$2"
      shift 2
      ;;
    --ssl-cert)
      [[ $# -ge 2 ]] || usage
      ssl_cert="$2"
      shift 2
      ;;
    --ssl-key)
      [[ $# -ge 2 ]] || usage
      ssl_key="$2"
      shift 2
      ;;
    -h | --help)
      usage
      ;;
    *)
      usage
      ;;
  esac
done

if ! command -v brew >/dev/null 2>&1; then
  echo "Homebrew is required to configure local Nginx." >&2
  exit 1
fi

if [[ -n "${bind_ipv4}" && ! "${bind_ipv4}" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "--bind must be an IPv4 address." >&2
  exit 1
fi

if [[ -n "${ssl_cert}" || -n "${ssl_key}" ]]; then
  if [[ -z "${bind_ipv4}" ]]; then
    echo "--ssl-cert requires --bind." >&2
    exit 1
  fi
  if [[ -z "${ssl_cert}" || -z "${ssl_key}" ]]; then
    echo "--ssl-cert and --ssl-key must be supplied together." >&2
    exit 1
  fi
  if [[ ! -f "${ssl_cert}" || ! -f "${ssl_key}" ]]; then
    echo "SSL certificate or key is missing." >&2
    exit 1
  fi
fi

brew_prefix="$(brew --prefix)"
nginx_binary="${brew_prefix}/opt/nginx/bin/nginx"
nginx_config="${brew_prefix}/etc/nginx/nginx.conf"
nginx_backup="${nginx_config}.homebrew-default"
generated_config="${nginx_config}.keeco"
script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repository_root="$(cd "${script_directory}/.." && pwd)"
project_config="${repository_root}/deploy/edge/nginx.local-dev.conf"

if [[ ! -x "${nginx_binary}" ]]; then
  echo "Nginx is not installed. Run: brew install nginx" >&2
  exit 1
fi

if [[ ! -f "${project_config}" ]]; then
  echo "Missing ${project_config}" >&2
  exit 1
fi

community_config="${brew_prefix}/etc/nginx/community.conf"
if [[ ! -f "${community_config}" ]]; then
  echo "Missing ${community_config} (8081 → community)." >&2
  exit 1
fi

if [[ -L "${nginx_config}" ]]; then
  current_target="$(readlink "${nginx_config}")"
  case "${current_target}" in
    "${generated_config}" | "${project_config}" | nginx.conf.keeco | */nginx.conf.keeco) ;;
    *)
      echo "Refusing to replace unmanaged Nginx symlink: ${nginx_config} -> ${current_target}" >&2
      exit 1
      ;;
  esac
elif [[ -e "${nginx_config}" && ! -e "${nginx_backup}" ]]; then
  mv "${nginx_config}" "${nginx_backup}"
elif [[ -e "${nginx_config}" ]]; then
  echo "Refusing to replace ${nginx_config}: backup already exists at ${nginx_backup}." >&2
  exit 1
fi

generated_temp="$(mktemp "${generated_config}.XXXXXX")"
trap 'rm -f "${generated_temp}"' EXIT
node --input-type=module - "${project_config}" "${generated_temp}" "${bind_ipv4}" "${ssl_cert}" "${ssl_key}" "${repository_root}" <<'NODE'
import { readFileSync, writeFileSync } from 'node:fs';

const [, , templatePath, outputPath, bindIpv4, sslCert, sslKey, repositoryRoot] = process.argv;
const escapedRepositoryRoot = repositoryRoot.replace(/[\\"$]/g, '\\$&');
let lan = '';
let ssl = '';
if (bindIpv4) {
  lan = `listen ${bindIpv4}:8080;`;
  if (sslCert && sslKey) {
    lan += `\n        listen ${bindIpv4}:8443 ssl;`;
    ssl =
      `ssl_certificate     ${sslCert};\n` +
      `        ssl_certificate_key ${sslKey};\n` +
      `        ssl_protocols TLSv1.2 TLSv1.3;`;
  }
}

const rendered = readFileSync(templatePath, 'utf8')
  .replaceAll('__OPTIONAL_LAN_LISTENERS__', lan)
  .replaceAll('__OPTIONAL_SSL_CERTS__', ssl)
  .replaceAll('__WORKSPACE_ROOT__', escapedRepositoryRoot);

if (rendered.includes('__OPTIONAL_')) {
  throw new Error('Failed to render optional listeners');
}
if (/(tongminglaic|linkeedeck|28080|5173)/i.test(rendered)) {
  throw new Error('Rendered Nginx config still mentions a retired LinKeeDeck upstream');
}
if (!rendered.includes('community.conf')) {
  throw new Error('Rendered Nginx config dropped the 8081 community include');
}
writeFileSync(outputPath, rendered);
NODE

"${nginx_binary}" -t -c "${generated_temp}"
mv "${generated_temp}" "${generated_config}"
trap - EXIT

ln -sfn "${generated_config}" "${nginx_config}"
"${nginx_binary}" -t -c "${nginx_config}"
brew services restart nginx

echo "KeeCo local URL:      http://localhost:8080 -> 127.0.0.1:4310"
echo "community local URL:  http://localhost:8081"
if [[ -n "${bind_ipv4}" ]]; then
  echo "KeeCo private URL:     http://${bind_ipv4}:8080 -> 127.0.0.1:4310"
  echo "community private URL: http://${bind_ipv4}:8081"
  if [[ -n "${ssl_cert}" ]]; then
    echo "KeeCo private TLS:     https://${bind_ipv4}:8443 -> 127.0.0.1:4310"
  fi
fi
