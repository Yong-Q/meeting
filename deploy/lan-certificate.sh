#!/usr/bin/env bash
# Create a private LAN CA and one leaf certificate covering the three service names.
set -euo pipefail
umask 077
domain=${1:?请传入局域网 DNS 名称，例如 meet.office.test}
target=${2:?请传入一个全新的证书目录}
if ! [[ "$domain" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ && "$domain" == *.* ]]; then
  echo '请使用小写 DNS 名称' >&2
  exit 1
fi
mkdir -- "$target"
cd -- "$target"
openssl genrsa -aes256 -out ca.key 3072
# Keep certificate extensions independent of the host's default v3_ca section.
cat > ca.cnf <<'EOF_CONFIG'
[req]
distinguished_name = dn
x509_extensions = authority
[dn]
[authority]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
EOF_CONFIG
openssl req -x509 -new -key ca.key -sha256 -days 3650 -out ca.crt \
  -config ca.cnf -subj "/CN=Meeting LAN CA"
openssl req -new -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=$domain"
cat > leaf.ext <<EOF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:$domain,DNS:rtc.$domain,DNS:turn.$domain
EOF
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -days 365 -sha256 -extfile leaf.ext -out server.crt
openssl verify -CAfile ca.crt -verify_hostname "$domain" server.crt
echo '客户端安装 ca.crt。服务器使用 server.crt 与 server.key。请将 ca.key 离线保管。'
