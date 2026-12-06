#!/bin/zsh
set -eu

project_dir="/Users/ryan/Documents/Playground/Study_English"
docker_bin="/usr/local/bin/docker"

if ! "$docker_bin" info >/dev/null 2>&1; then
  /usr/bin/open -ga Docker
  for attempt in {1..60}; do
    if "$docker_bin" info >/dev/null 2>&1; then
      break
    fi
    /bin/sleep 2
  done
fi

if ! "$docker_bin" info >/dev/null 2>&1; then
  echo "Docker Desktop did not become ready" >&2
  exit 1
fi

"$docker_bin" compose \
  --env-file "$project_dir/.env.local" \
  -f "$project_dir/deploy/docker-compose.yml" \
  up -d postgres api
