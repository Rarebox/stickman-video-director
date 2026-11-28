#!/bin/bash
cd "$(dirname "$0")"
PORT=${DIRECTOR_PORT:-4310}
echo "Director Console başlatılıyor: http://127.0.0.1:$PORT"
( sleep 1; open "http://127.0.0.1:$PORT" ) >/dev/null 2>&1 &
exec node director-console/server.mjs
