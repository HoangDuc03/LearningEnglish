#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
TAR_FILE="${TAR_FILE:-$SCRIPT_DIR/dist/englishai-images.tar}"
USE_MOCK="false"
NO_LOAD="false"

for arg in "$@"; do
  case "$arg" in
    --mock) USE_MOCK="true" ;;
    --no-load) NO_LOAD="true" ;;
    *)
      echo "Unknown option: $arg"
      echo "Usage: $0 [--mock] [--no-load]"
      exit 1
      ;;
  esac
done

if [ ! -f "$ROOT_DIR/.env" ] && [ -f "$ROOT_DIR/.env.example" ]; then
  echo "Creating .env from .env.example ..."
  cp "$ROOT_DIR/.env.example" "$ROOT_DIR/.env"
fi

if [ "$NO_LOAD" != "true" ] && [ -f "$TAR_FILE" ]; then
  echo "Loading Docker images from $TAR_FILE ..."
  docker load -i "$TAR_FILE"
  UP_ARGS=("up" "-d" "--no-build")
else
  echo "No .tar archive loaded; building/using local images..."
  UP_ARGS=("up" "-d" "--build")
fi

if [ "$USE_MOCK" = "true" ]; then
  docker compose -f "$ROOT_DIR/docker-compose.yml" --profile mock "${UP_ARGS[@]}"
else
  docker compose -f "$ROOT_DIR/docker-compose.yml" "${UP_ARGS[@]}"
fi

echo ""
echo "Deployment complete:"
docker compose -f "$ROOT_DIR/docker-compose.yml" ps
echo ""
echo "Web UI:    http://localhost:${FRONTEND_PORT:-3000}"
echo "Swagger:   http://localhost:${FRONTEND_PORT:-3000}/swagger"
echo "Readiness: http://localhost:${FRONTEND_PORT:-3000}/health/ready"
