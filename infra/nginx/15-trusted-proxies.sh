#!/bin/sh
set -efu

# This file is generated only at container startup, never on redirect requests.
# Public bindings default to no proxy trust; loopback defaults to the Docker host.
bind_address=${GATEWAY_BIND_ADDRESS:-127.0.0.1}
if [ "${TRUSTED_PROXY_CIDRS+x}" != x ]; then
    case "$bind_address" in
        127.0.0.1|::1) TRUSTED_PROXY_CIDRS=docker-host ;;
        *) TRUSTED_PROXY_CIDRS= ;;
    esac
fi
target=/etc/nginx/trusted-proxies.conf
: > "$target"
for proxy in $(printf '%s' "${TRUSTED_PROXY_CIDRS:-}" | tr ',' ' '); do
    if [ "$proxy" = docker-host ]; then
        # Host proxy trust is valid only for a loopback-published origin.
        case "$bind_address" in
            127.0.0.1|::1) ;;
            *) echo "docker-host trust requires a loopback gateway binding" >&2; exit 1 ;;
        esac
        proxy=$(ip -4 route show default | awk 'NR == 1 { print $3 }')
        [ -n "$proxy" ] || { echo 'Cannot determine Docker host address' >&2; exit 1; }
    fi
    case "$proxy" in
        ''|*[!0-9a-fA-F:./]*|*/0)
            echo 'Invalid or unrestricted TRUSTED_PROXY_CIDRS entry' >&2
            exit 1
            ;;
    esac
    printf 'set_real_ip_from %s;\n' "$proxy" >> "$target"
done
