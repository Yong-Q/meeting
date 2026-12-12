#!/usr/bin/env bash
set -euo pipefail
: "${LIVEKIT_URL:?请设置媒体信令 wss 地址}"
: "${LIVEKIT_API_KEY:?请设置压测用 LiveKit API key}"
: "${LIVEKIT_API_SECRET:?请设置压测用 API secret}"
export LIVEKIT_LEGACY_AUTH=1
lk perf load-test --room "sfu-check-$(date -u +%Y%m%dT%H%M%SZ)-$$" \
  --video-publishers 50 --audio-publishers 50 --subscribers 50 \
  --video-resolution medium --layout 3x3 --num-per-second 5 --duration "${DURATION:-2m}"
