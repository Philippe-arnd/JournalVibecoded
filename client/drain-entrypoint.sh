#!/bin/sh
# Rolling updates: the platform stops the old container once the new one is healthy, but the proxy
# keeps routing here until it sees it gone (~2s for Traefik). nginx closes its listeners at
# once on SIGQUIT/SIGTERM, which drops those requests (502). So on the stop signal keep nginx
# serving for SHUTDOWN_DRAIN_SECONDS, then ask it to quit gracefully (finish open requests).
/docker-entrypoint.sh nginx -g 'daemon off;' &
pid=$!
draining=
drain() {
    draining=1
    echo "stop signal: serving ${SHUTDOWN_DRAIN_SECONDS:-8}s more, then quitting"
    sleep "${SHUTDOWN_DRAIN_SECONDS:-8}"
    kill -QUIT "$pid" 2>/dev/null
}
trap drain TERM QUIT INT
# The first wait returns when a signal arrives (after its trap ran) or when nginx exits on its
# own; only after a signal is there an nginx left to wait for. Exit with nginx's status.
wait "$pid"
rc=$?
if [ -n "$draining" ]; then
    wait "$pid"
    rc=$?
fi
exit "$rc"
