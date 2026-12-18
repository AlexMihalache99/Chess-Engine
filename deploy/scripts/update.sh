#!/usr/bin/env bash
#
# Updates the Docker deployment without cutting running games short.
#   deploy/scripts/update.sh                 (bridge, the default)
#   PROFILE=native deploy/scripts/update.sh
#
# 1. pulls the new code and builds the new image while the old bot keeps playing,
# 2. stops the old container gracefully: it declines new challenges and finishes its games
#    (at most GRACE seconds, default 15 minutes),
# 3. starts the new container. Lichess keeps a game running while the bot is away and re-sends
#    it on reconnect, so even a game that was cut off resumes.

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."

PROFILE=${PROFILE:-bridge}
GRACE=${GRACE:-900}

git pull --ff-only
docker compose --profile "$PROFILE" build

echo "stopping gracefully (waiting up to ${GRACE}s for running games) ..."
docker compose --profile "$PROFILE" stop -t "$GRACE" "$PROFILE"
docker compose --profile "$PROFILE" up -d "$PROFILE"
docker compose --profile "$PROFILE" ps