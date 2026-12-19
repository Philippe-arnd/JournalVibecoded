#!/bin/sh
# Rolling updates: Coolify stops the old container once the new one is healthy, but Traefik
# keeps routing here until Docker reports it dead (~2s refresh). nginx closes its listeners at
# once on SIGQUIT/SIGTERM, which drops those requests (502). So on the stop signal keep nginx
# serving for SHUTDOWN_DRAIN_SECONDS, then ask it to quit gracefully (finish open requests).
/docker-entrypoint.sh nginx -g 'daemon off;' &
pid=$!
drain() {
    echo "stop signal: serving ${SHUTDOWN_DRAIN_SECONDS:-8}s more, then quitting"
    sleep "${SHUTDOWN_DRAIN_SECONDS:-8}"
    kill -QUIT "$pid" 2>/dev/null
}
trap drain TERM QUIT INT
# The first wait returns when a signal arrives (after its trap ran); the second waits for nginx.
wait "$pid"
wait "$pid"
