#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
OUT_DIR="${OUT_DIR:-$SCRIPT_DIR/dist}"
TAR_FILE="${TAR_FILE:-$OUT_DIR/englishai-images.tar}"
INCLUDE_POSTGRES="${INCLUDE_POSTGRES:-true}"

mkdir -p "$OUT_DIR"

echo "Building Docker images from $ROOT_DIR ..."
docker compose -f "$ROOT_DIR/docker-compose.yml" --profile mock build

IMAGES=(
  "web-backend:latest"
  "web-frontend:latest"
  "web-mock-ai:latest"
)

# Resolve actual image names created by docker compose in case project name differs
COMPOSE_IMAGES=()
while IFS= read -r img; do
  if [ -n "$img" ]; then
    COMPOSE_IMAGES+=("$img")
  fi
done < <(docker compose -f "$ROOT_DIR/docker-compose.yml" --profile mock config --images | sort -u)

SAVE_IMAGES=()
for img in "${COMPOSE_IMAGES[@]}"; do
  if [ "$img" = "postgres:16-alpine" ]; then
    if [ "$INCLUDE_POSTGRES" = "true" ]; then
      docker pull "$img"
      SAVE_IMAGES+=("$img")
    fi
  else
    SAVE_IMAGES+=("$img")
  fi
done

if [ "${#SAVE_IMAGES[@]}" -eq 0 ]; then
  SAVE_IMAGES=("${IMAGES[@]}")
fi

echo "Saving images to $TAR_FILE ..."
printf '  - %s\n' "${SAVE_IMAGES[@]}"
docker save -o "$TAR_FILE" "${SAVE_IMAGES[@]}"

echo "Done! Archive created at: $TAR_FILE"
ls -lh "$TAR_FILE"
