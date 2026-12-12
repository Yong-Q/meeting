#!/usr/bin/env python3
"""Generate an isolated single-host configuration with a TLS certificate supplied by the operator."""
import argparse
import ipaddress
from pathlib import Path
import os
import re
import secrets
import ssl
import subprocess


def dns_name(value):
    labels = value.split(".")
    if len(labels) < 2 or len(value) > 253 or any(
        not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", part) for part in labels
    ):
        raise argparse.ArgumentTypeError("请输入完整的小写 DNS 名称")
    return value


def main():
    parser = argparse.ArgumentParser(description="为 Linux 单机会议服务生成局域网或公网配置")
    parser.add_argument("--domain", required=True, type=dns_name, help="应用域名，如 meet.example.org")
    parser.add_argument("--node-ip", required=True, type=ipaddress.IPv4Address, help="客户端可达的服务器 IPv4 地址")
    parser.add_argument("--cert", required=True, type=Path, help="完整 PEM 证书链，覆盖应用、rtc 和 turn 三个域名")
    parser.add_argument("--key", required=True, type=Path, help="证书私钥")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parent)
    args = parser.parse_args()
    os.umask(0o077)
    app = args.domain
    rtc = "rtc." + app
    turn = "turn." + app
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(args.cert, args.key)
    for name in (app, rtc, turn):
        # openssl verify returns nonzero for expired, mismatched, or premature leaf certificates.
        subprocess.run(["openssl", "verify", "-partial_chain", "-trusted", str(args.cert),
                        "-verify_hostname", name, str(args.cert)], check=True, stdout=subprocess.DEVNULL)
    root = args.output.resolve()
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    instance = root / "instance"
    if instance.exists() or (root / ".env").exists():
        parser.error("目标已含 instance 或 .env，请选用新的输出目录以保留现有结果")
    instance.mkdir(mode=0o700)
    (instance / "tls").mkdir(mode=0o700)
    bundle = args.cert.read_bytes().strip() + b"\n" + args.key.read_bytes().strip() + b"\n"
    (instance / "tls" / "bundle.pem").write_bytes(bundle)
    api_key = secrets.token_hex(10)
    secret = secrets.token_hex(32)
    creation = secrets.token_urlsafe(24)
    (root / ".env").write_text(f"APP_DOMAIN={app}\nRTC_DOMAIN={rtc}\n"
                               f"LIVEKIT_API_KEY={api_key}\nLIVEKIT_API_SECRET={secret}\n"
                               f"CREATE_ROOM_KEY={creation}\n")
    (instance / "livekit.yaml").write_text(f"""port: 7880
bind_addresses: [127.0.0.1]
keys:
  "{api_key}": "{secret}"
rtc:
  node_ip: {args.node_ip}
  use_external_ip: false
  udp_port: 7882
  tcp_port: 7881
room:
  max_participants: 0
token_revocation:
  enabled: true
turn:
  enabled: true
  domain: {turn}
  tls_port: 5349
  relay_range_start: 35000
  relay_range_end: 35999
  external_tls: true
  proxy_protocol: true
  proxy_protocol_trusted_cidrs: [127.0.0.0/8]
  allow_restricted_peer_cidrs: ["{args.node_ip}/32"]
logging:
  level: info
""")
    (instance / "haproxy.cfg").write_text(f"""global
    maxconn 8192
    user haproxy
    group haproxy
    ssl-default-bind-options ssl-min-ver TLSv1.2

defaults
    mode tcp
    timeout connect 5s
    timeout client 10m
    timeout server 10m
    timeout tunnel 10m

frontend public_tls
    bind :443 ssl crt /etc/meeting/tls/bundle.pem
    tcp-request content reject unless {{ ssl_fc_sni -i {app} {rtc} {turn} }}
    use_backend relay if {{ ssl_fc_sni -i {turn} }}
    default_backend https_in

backend relay
    server livekit 127.0.0.1:5349 send-proxy-v2

backend https_in
    server local 127.0.0.1:18081 send-proxy-v2

frontend websites
    mode http
    bind 127.0.0.1:18081 accept-proxy
    http-request set-header X-Forwarded-Proto https
    http-request set-header X-Forwarded-For %[src]
    http-request deny unless {{ hdr(host),field(1,:) -i {app} {rtc} }}
    use_backend media_signaling if {{ hdr(host),field(1,:) -i {rtc} }}
    default_backend application

backend media_signaling
    mode http
    server media 127.0.0.1:7880

backend application
    mode http
    server app 127.0.0.1:8090
""")
    print(f"配置已生成于 {root}，应用入口 https://{app}。主持人创建口令保存在 .env 的 CREATE_ROOM_KEY。")


if __name__ == "__main__":
    main()
