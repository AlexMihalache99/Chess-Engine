# Putting the engine on Lichess

Two ways to connect the engine to Lichess. Both use the same bot account and token.

| Option                           | What runs                                                               | Choose it when                                                                 |
| -------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **A. lichess-bot** (recommended) | The official Python bridge starts the engine as `node dist/uci/main.js` | You want the most widely used, well-tested client with many features           |
| **B. native client**             | `src/lichess/` (TypeScript), also starts the engine as a UCI process    | You want no Python and a small image, and you are happy to maintain the client |

## 1. Create the bot account

1. Use a **new** account. Do not use your personal account.
   - Open a private browser window and register at https://lichess.org/signup with a new
     username and a new e-mail address. The username becomes the bot's public name.
2. **Do not play any game with it.** Games against the computer count too. An account that has
   played a game can never become a BOT account.
3. Know what the upgrade means: it is **irreversible**, and the account can **only play as a
   bot** afterwards. That is why a separate account is required. If a bot account is ever
   spoiled, you create another one.

## 2. Create the API token

1. Logged in as the new account, open https://lichess.org/account/oauth/token and click "+".
2. Enter a description (for example "engine bot") and tick **"Play games with the bot API"**
   (scope `bot:play`). Nothing else is needed.
3. Click Submit and **copy the token immediately**. Lichess shows it only once.
4. Keep it secret. Anyone with the token can act as the bot. Never commit it, paste it into
   chats or put it in config files. Revoke it on the same page if it leaks.

Keep it in an environment variable, typed without echo so it does not enter the shell history:

```bash
read -rs LICHESS_BOT_TOKEN && export LICHESS_BOT_TOKEN
```

For Docker or a server, put it in a file that only you can read:

```bash
cp .env.example .env && chmod 600 .env     # then paste the token after LICHESS_BOT_TOKEN=
```

`.env` is in `.gitignore`. Check that the token works:

```bash
curl https://lichess.org/api/account -H "Authorization: Bearer $LICHESS_BOT_TOKEN"
```

The answer is a JSON document with the account's `id` and no `"title"` yet.

## 3. Upgrade the account to a BOT account

**This cannot be undone.** Only do it with the new, unused account.

```bash
curl -d '' https://lichess.org/api/bot/account/upgrade -H "Authorization: Bearer $LICHESS_BOT_TOKEN"
```

Expected answer: `{"ok":true}`. Repeat the check above: the account now has `"title":"BOT"`.
(With the native client: `npm run build && npm run lichess -- upgrade --yes`. lichess-bot can
also do it with its `-u` option.)

## 4. Option A: lichess-bot

### Try it on your computer first

```bash
git clone https://github.com/lichess-bot-devs/lichess-bot.git ~/lichess-bot
cd ~/lichess-bot
python3 -m venv venv && source venv/bin/activate
python3 -m pip install -r requirements.txt

cd ~/path/to/ChessEngine && npm run build         # creates dist/uci/main.js
cp deploy/lichess-bot/config.yml ~/lichess-bot/config.yml
```

Edit `~/lichess-bot/config.yml` and replace the Docker paths:

- `engine.dir` -> `/full/path/to/ChessEngine/dist/uci`
- `engine.working_dir` -> `/full/path/to/ChessEngine`
- `BookFile` -> the full path of your `book.bin` (or set `OwnBook: false`). Generate it with `npm run convert-book -- src/book/book.txt src/book/book.bin`.

Run it (the token comes from the environment):

```bash
cd ~/lichess-bot && source venv/bin/activate && python3 lichess-bot.py -v
```

### How the Node engine is launched

lichess-bot starts the engine as a program. Because this engine is a Node script, the config
uses the `interpreter` setting:

```yaml
engine:
  dir: '/opt/engine/dist/uci'
  name: 'main.js'
  interpreter: 'node'
```

which means `node /opt/engine/dist/uci/main.js`. `node` must be on the `PATH` of the user that
runs lichess-bot (in Docker it is).

### The settings that matter

| Setting                       | Value                                                     | Why                                                                              |
| ----------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `ponder`                      | `false`                                                   | The engine does not ponder                                                       |
| `uci_options`                 | `Move Overhead`, `Hash`, `Threads`, `OwnBook`, `BookFile` | Only list options the engine has; the others make lichess-bot fail               |
| `move_overhead`               | `300`                                                     | lichess-bot's own safety margin, **in addition to** the engine's `Move Overhead` |
| `challenge.time_controls`     | bullet, blitz, rapid                                      | Bots may not play ultraBullet                                                    |
| `challenge.modes`             | `casual` first                                            | Add `rated` after the test games (section 9)                                     |
| `challenge.concurrency`       | `1`                                                       | One game at a time until you have watched it run                                 |
| `quit_after_all_games_finish` | `true`                                                    | Ctrl-C and `docker stop` finish running games first                              |
| `draw_or_resign`              | resign off, draws on                                      | Draws are offered at 0.00 for 10 moves with at most 10 pieces                    |

## 5. Option B: native client

```bash
npm run build
export LICHESS_BOT_TOKEN=...                      # see section 2
npm run lichess -- whoami                         # prints the account and its title
npm run lichess -- run --config deploy/native/config.json --verbose
```

`npm run lichess` is `node dist/lichess/main.js` (add the script, see the package.json lines
in the Phase 6 message). The configuration is a JSON file, every key is optional:

| Key                                            | Default                          | Meaning                                                                        |
| ---------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------ |
| `engine.command`, `engine.args`                | this Node and `dist/uci/main.js` | How the engine is started                                                      |
| `engine.options`                               | `Hash 64`, `Move Overhead 200`   | UCI options sent at startup (merged with your entries)                         |
| `challenge.concurrency`                        | `1`                              | Games at the same time                                                         |
| `challenge.variants`                           | `["standard"]`                   | Also `fromPosition` is supported                                               |
| `challenge.speeds`                             | bullet, blitz, rapid, classical  |                                                                                |
| `challenge.modes`                              | `casual`, `rated`                | The template starts with casual only                                           |
| `challenge.minBaseSec`, `maxBaseSec`           | `0`, `1800`                      | Initial time bounds in seconds                                                 |
| `challenge.minIncrementSec`, `maxIncrementSec` | `0`, `20`                        |                                                                                |
| `challenge.maxGamesPerUser`                    | `2`                              |                                                                                |
| `challenge.blockList`, `allowList`             | empty                            | User names                                                                     |
| `game.abortTimeSec`                            | `30`                             | Abort a game that has no first move after this long                            |
| `game.greeting.hello`, `goodbye`               | short greetings                  | `{me}` and `{opponent}` are replaced                                           |
| `game.resign`                                  | off                              | Resign after `moves` moves at or below `scoreCp`                               |
| `game.draw`                                    | offer and accept                 | At `scoreCp` or closer to 0 for `moves` moves, with at most `maxPieces` pieces |

What it does: it keeps the event stream open and reconnects with exponential backoff, answers
challenges according to the config, plays every game in its own session with its own engine
process, handles chat commands (`!help`, `!name`, `!eval`), draw offers and an opponent who
leaves (it claims the win when allowed), and sends **any legal move** if the engine ever fails,
so an engine problem does not lose on time. After HTTP 429 it pauses all requests for one
minute, and it never sends two requests at the same time.

Stopping: Ctrl-C (or `SIGTERM`) stops accepting challenges and finishes the running games. A
second signal quits at once.

## 6. Docker

```bash
cp .env.example .env && chmod 600 .env            # paste the token

# Generate the binary book (if you have not already generated it).
npm run convert-book -- src/book/book.txt src/book/book.bin

# Place it in the shared Docker deployment directory.
mkdir -p data
cp src/book/book.bin data/book.bin

docker compose --profile bridge up -d --build     # Option A
# or
docker compose --profile native up -d --build     # Option B

docker compose --profile bridge logs -f bridge    # follow the log (use "native" for option B)
```

- The image is multi-stage: the engine is compiled in a Node image, and only `dist/` is copied
  into the final image (about 150 MB for the bridge, less for the native one).
- The container restarts automatically (`restart: unless-stopped`), also after a reboot of the
  server, as long as the Docker service starts at boot.
- `init: true` runs a small init process so that no engine process is left behind.
- Never run the same token on two machines at once (for example your laptop and the server).

## 7. A VPS

Any small Linux server works: Hetzner Cloud, DigitalOcean, or Oracle Cloud's free ARM tier
(both base images support ARM). Choose **at least 2 vCPUs and 2 GB RAM** and Ubuntu 24.04 LTS.
Prefer dedicated or "regular performance" CPUs: heavily shared CPUs cause time forfeits.

```bash
# on your computer: create an SSH key if you have none, give the public key to the provider
ssh-keygen -t ed25519

# first login (as root or the provider's default user)
adduser --disabled-password --gecos "" chessbot
usermod -aG sudo chessbot
mkdir -p /home/chessbot/.ssh && cp ~/.ssh/authorized_keys /home/chessbot/.ssh/
chown -R chessbot:chessbot /home/chessbot/.ssh
# (give the sudo user a password with `passwd chessbot`, or configure passwordless sudo)

# harden SSH: in /etc/ssh/sshd_config set  PermitRootLogin no  and  PasswordAuthentication no
systemctl restart ssh

# firewall: the bot only makes outgoing connections, so only SSH comes in
ufw allow OpenSSH && ufw enable
apt-get update && apt-get -y upgrade && apt-get -y install unattended-upgrades
```

Install Docker (follow the official instructions for Ubuntu at https://docs.docker.com/engine/install/ubuntu/),
then as the `chessbot` user:

```bash
sudo usermod -aG docker chessbot            # log out and in again
git clone <your repository url> ~/ChessEngine && cd ~/ChessEngine
cp .env.example .env && chmod 600 .env && nano .env      # paste the token

# On your LOCAL computer, transfer the binary to the VPS:
# scp data/book.bin chessbot@<VPS_IP>:~/book.bin

# Back on the VPS, as the chessbot user:
mkdir -p data
mv ~/book.bin data/book.bin

docker compose --profile bridge up -d --build
docker compose --profile bridge logs -f bridge
```

Logs: `docker compose --profile bridge logs --tail 200 -f bridge`. Restart: `docker compose
--profile bridge restart bridge`. Status and restart count: `docker compose --profile bridge ps`.

## 8. systemd instead of Docker

```bash
sudo apt-get install -y python3-venv git curl
# Node 22 from NodeSource or nvm; `node --version` must work for the service user
sudo useradd --system --create-home --shell /usr/sbin/nologin chessbot
sudo mkdir -p /opt/chess-engine /opt/lichess-bot /etc/chess-bot
sudo chown -R chessbot:chessbot /opt/chess-engine /opt/lichess-bot

# the engine
sudo -u chessbot git clone <your repository url> /opt/chess-engine
cd /opt/chess-engine && sudo -u chessbot npm ci && sudo -u chessbot npm run build

# Option A only: lichess-bot
sudo -u chessbot git clone https://github.com/lichess-bot-devs/lichess-bot.git /opt/lichess-bot
cd /opt/lichess-bot && sudo -u chessbot python3 -m venv venv
sudo -u chessbot ./venv/bin/pip install -r requirements.txt
sudo cp /opt/chess-engine/deploy/lichess-bot/config.yml /etc/chess-bot/config.yml
# Copy the binary to /opt/chess-engine/book.bin, then set:
# BookFile: '/opt/chess-engine/book.bin'
# Also edit /etc/chess-bot/config.yml: /opt/engine -> /opt/chess-engine,
# /config -> /etc/chess-bot

# the token
echo 'LICHESS_BOT_TOKEN=PASTE_HERE' | sudo tee /etc/chess-bot/env >/dev/null
sudo chmod 600 /etc/chess-bot/env

sudo cp /opt/chess-engine/deploy/systemd/chess-bot.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now chess-bot
journalctl -u chess-bot -f
```

For Option B use `chess-bot-native.service` and copy `deploy/native/config.json` to
`/etc/chess-bot/config.json`. `Restart=always` brings the bot back after a crash or reboot.

## 9. Updating without losing games

Lichess keeps a game running while the bot is disconnected, and a new connection receives all
games in progress again, so a restart never kills a game by itself; it only costs clock time. To
avoid even that, update gracefully:

```bash
deploy/scripts/update.sh                  # Docker: builds first, then waits for running games
# systemd:
cd /opt/chess-engine && sudo -u chessbot git pull --ff-only && sudo -u chessbot npm ci && sudo -u chessbot npm run build
sudo systemctl restart chess-bot          # stops gracefully (up to 15 minutes), then starts
```

## 10. Go-live checklist

1. The bot account is new, was never used for a game, and the token has only `bot:play`.
2. `curl .../api/account` shows `"title":"BOT"`.
3. The engine passes its tests (`npm test`) and CI is green.
4. Start the bot and open its profile (`https://lichess.org/@/<botname>`): it shows as online.
5. **Casual games first.** From your personal account, challenge the bot (button on the
   profile page): one game each at 1+0, 3+2 and 10+0. Check in the log that moves are
   accepted, the greeting is sent, and no game ends on time.
6. **Time handling:** play a bullet game and a blitz game to the end. If any game is lost on
   time, raise `Move Overhead` (100 to 200 ms) and lichess-bot's `move_overhead`, check the CPU
   of the server (steal time, other processes) and lower `concurrency`.
7. Let bots challenge it for a day (casual). Read the log for `rejected`, `engine failure`
   and `illegal` lines. There should be none.
8. **Rated games:** after about 20 clean casual games add `rated` to `modes`
   (`challenge.modes` in YAML or JSON) and restart. Rated results change the rating, so only
   do this once the bot is stable.
9. **Listing:** a bot is listed on https://lichess.org/player/bots while it is online; nothing
   to apply for. Join the Lichess Bots team (https://lichess.org/team/lichess-bots), and fill in
   the profile bio: what the engine is, the source link and credits for anything you use that
   is not yours (opening data, other engines).
10. Optional: allow more games (`concurrency`) and longer time controls, one change at a time.

## 11. Lichess bot rules in short

- Only **bot accounts** can use the Bot API, and a bot account can only play as a bot. Do not
  play human games with it. The upgrade is irreversible.
- Bots play **challenge games only** (no pools, no tournaments through the API), and **never
  ultraBullet**.
- Follow the Lichess terms of service: no sandbagging, no constant aborting, no boosting. Test
  with **casual** games.
- Engine assistance is allowed for bots, but the engine should be your own or properly
  credited, and it should try to win rated games.
- Keep the token secret; you are responsible for everything the account does.
- Rate limits: one request at a time. After HTTP 429 wait at least a minute (the client does
  this); do not run two clients with one token.

## 12. Monitoring and troubleshooting

Quick checks:

```bash
docker compose --profile bridge ps                       # up? how often restarted?
docker compose --profile bridge logs --tail 100 bridge
curl -s "https://lichess.org/api/users/status?ids=<botname>"       # {"online":true,...}
```

| Symptom                                          | Likely cause                                                  | What to do                                                                                                                                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP 401, "No such token"                        | Token missing, mistyped or revoked                            | Check `.env`, make a new token                                                                                                                                                              |
| HTTP 403 or an error about scopes                | Token lacks `bot:play`                                        | Create a token with that scope                                                                                                                                                              |
| An error saying the endpoint is for Bot accounts | Account not upgraded                                          | Do section 3                                                                                                                                                                                |
| Upgrade refused                                  | The account has played a game                                 | Create a new account (section 1)                                                                                                                                                            |
| Many `429` lines                                 | Too many requests, or two clients with one token              | Stop the extra client; the bot waits a minute by itself; lower `concurrency`                                                                                                                |
| Games lost on time                               | Overhead too small, CPU shared or overloaded                  | Raise `Move Overhead` and `move_overhead`; fewer parallel games; a better CPU plan; check `top` for steal time                                                                              |
| `move ... was rejected` / illegal move           | Engine bug or the position went out of sync                   | Reproduce with `position ... moves ...` and `go`; the client plays a fallback legal move; report the move list                                                                              |
| `event stream error` now and then                | Normal network hiccup                                         | The bot reconnects with backoff and continues games                                                                                                                                         |
| Reconnect loop every few seconds                 | Network or token problem, or a firewall                       | Read the error text before the loop; test `curl` from the same machine                                                                                                                      |
| Bot online but no games                          | `modes`, `time_controls` or `max_base` exclude the challenges | Look for "declining challenge" lines (native) or the lichess-bot decline messages                                                                                                           |
| Container restarts repeatedly                    | Missing `.env`, wrong config path or token                    | `docker compose logs`; fix and `up -d` again                                                                                                                                                |
| Many `node ... uci/main.js` processes            | An engine process was orphaned (crash without cleanup)        | Docker: `init: true` is set; systemd: the whole cgroup is killed on stop; otherwise `pkill -f uci/main.js`                                                                                  |
| Book not used                                    | Wrong `BookFile` path or missing binary                       | Docker: ensure `data/book.bin` exists on the host and is mounted at `/book`; `BookFile` must be `/book/book.bin`. Bare metal: use the absolute path to `book.bin`. `OwnBook` must be `true` |
| High memory                                      | `Hash` times `concurrency` too large                          | Lower `Hash` (64 MB per game is plenty)                                                                                                                                                     |
| Games aborted at the start                       | `abort_time` / `abortTimeSec` too short                       | Raise it (30 s is the default)                                                                                                                                                              |
