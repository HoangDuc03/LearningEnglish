#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

BACKEND_PORT="${BACKEND_PORT:-8080}"
FRONTEND_PORT="${FRONTEND_PORT:-3000}"
MOCK_AI_PORT="${MOCK_AI_PORT:-8081}"
WITH_MOCK_AI="${WITH_MOCK_AI:-false}"

for arg in "$@"; do
  case "$arg" in
    --with-mock) WITH_MOCK_AI="true" ;;
    *)
      echo "Unknown option: $arg"
      echo "Usage: $0 [--with-mock]"
      exit 1
      ;;
  esac
done

PIDS=()
cleanup() {
  echo ""
  echo "Stopping local services..."
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
}
trap cleanup EXIT INT TERM

if [ -f "$ROOT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT_DIR/.env"
  set +a
fi

export ASPNETCORE_URLS="${ASPNETCORE_URLS:-http://localhost:${BACKEND_PORT}}"
export ASPNETCORE_ENVIRONMENT="${ASPNETCORE_ENVIRONMENT:-Development}"
export ConnectionStrings__DefaultConnection="${ConnectionStrings__DefaultConnection:-Host=localhost;Port=5432;Database=englishai;Username=postgres;Password=postgres}"
export AI_ALLOW_PRIVATE_URLS="${AI_ALLOW_PRIVATE_URLS:-false}"
export AI_ALLOWED_INTERNAL_HOSTS="${AI_ALLOWED_INTERNAL_HOSTS:-mock-ai,host.docker.internal,localhost}"
export EDGE_TTS_ENABLED="${EDGE_TTS_ENABLED:-true}"
export VITE_API_PROXY_TARGET="http://localhost:${BACKEND_PORT}"

if [ "$WITH_MOCK_AI" = "true" ]; then
  echo "Starting Mock AI server on port ${MOCK_AI_PORT}..."
  PORT="$MOCK_AI_PORT" node "$ROOT_DIR/docker/mock-ai/server.js" &
  PIDS+=($!)
fi

echo "Starting ASP.NET Core 8 Backend API on ${ASPNETCORE_URLS}..."
dotnet run --project "$ROOT_DIR/src/backend/EnglishAi.Api/EnglishAi.Api.csproj" &
PIDS+=($!)

echo "Starting React Frontend on http://localhost:${FRONTEND_PORT}..."
(
  cd "$ROOT_DIR/src/frontend"
  npm run dev -- --port "$FRONTEND_PORT"
) &
PIDS+=($!)

echo ""
echo "Local stack started:"
echo "  Frontend: http://localhost:${FRONTEND_PORT}"
echo "  Backend:  ${ASPNETCORE_URLS}"
echo "  Swagger:  ${ASPNETCORE_URLS}/swagger"
if [ "$WITH_MOCK_AI" = "true" ]; then
  echo "  Mock AI:  http://localhost:${MOCK_AI_PORT}/v1"
fi
echo "Press Ctrl+C to stop all services."

wait
