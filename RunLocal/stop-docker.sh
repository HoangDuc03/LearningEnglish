#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REMOVE_VOLUMES="false"
REMOVE_IMAGES="false"

for arg in "$@"; do
  case "$arg" in
    --volumes|-v) REMOVE_VOLUMES="true" ;;
    --rmi|--all)
      REMOVE_VOLUMES="true"
      REMOVE_IMAGES="true"
      ;;
    *)
      echo "Unknown option: $arg"
      echo "Usage: $0 [--volumes|-v] [--rmi|--all]"
      exit 1
      ;;
  esac
done

DOWN_ARGS=("down" "--remove-orphans")
if [ "$REMOVE_VOLUMES" = "true" ]; then
  DOWN_ARGS+=("--volumes")
fi
if [ "$REMOVE_IMAGES" = "true" ]; then
  DOWN_ARGS+=("--rmi" "local")
fi

echo "Stopping and removing EnglishAi Docker stack..."
docker compose -f "$ROOT_DIR/docker-compose.yml" --profile mock "${DOWN_ARGS[@]}"
echo "Stack stopped and removed."
