FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src

COPY src/backend/EnglishAi.Domain/EnglishAi.Domain.csproj src/backend/EnglishAi.Domain/
COPY src/backend/EnglishAi.Application/EnglishAi.Application.csproj src/backend/EnglishAi.Application/
COPY src/backend/EnglishAi.Infrastructure/EnglishAi.Infrastructure.csproj src/backend/EnglishAi.Infrastructure/
COPY src/backend/EnglishAi.Api/EnglishAi.Api.csproj src/backend/EnglishAi.Api/

RUN dotnet restore src/backend/EnglishAi.Api/EnglishAi.Api.csproj

COPY src/backend/ src/backend/
RUN dotnet publish src/backend/EnglishAi.Api/EnglishAi.Api.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:8.0-alpine AS runtime
WORKDIR /app

RUN apk add --no-cache curl \
    && addgroup -g 10001 -S appgroup \
    && adduser -u 10001 -S appuser -G appgroup \
    && mkdir -p /app/data/audio /app/dataprotection-keys \
    && chown -R appuser:appgroup /app

COPY --from=build --chown=appuser:appgroup /app/publish ./

ENV ASPNETCORE_URLS=http://+:8080
ENV DATA_PROTECTION_KEYS_DIR=/app/dataprotection-keys
EXPOSE 8080

USER appuser

HEALTHCHECK --interval=10s --timeout=5s --retries=5 \
  CMD curl -fsS http://127.0.0.1:8080/health/ready || exit 1

ENTRYPOINT ["dotnet", "EnglishAi.Api.dll"]
