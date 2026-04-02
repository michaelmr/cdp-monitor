# cdp-monitor

Stream XHR/Fetch requests, responses, and console logs from a Chrome tab directly to your terminal via the Chrome DevTools Protocol (CDP).

## Requirements

- Node.js 16+
- Google Chrome (or Chromium)
- `npm install` (installs `chrome-remote-interface`)

Optional but recommended: `jq`, `gron`

## Install

### Global install (recommended)

```bash
git clone <repo> cdp-monitor
cd cdp-monitor
npm install
npm install -g .
```

After that, the `cdp-monitor` command is available anywhere:

```bash
cdp-monitor --target mplay --bodyFull
```

### Development (live reload)

```bash
npm link       # symlinks the repo — edits to index.js take effect immediately
npm unlink     # to remove
```

### Without installing

```bash
node /path/to/cdp-monitor/index.js [options]
```

## Setup

Start Chrome with remote debugging enabled. If you have the alias:

```bash
chrome-debug
# expands to:
# /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome \
#   --remote-debugging-port=9222 \
#   --user-data-dir=/tmp/chrome-debug-profile
```

The `--user-data-dir` flag creates an isolated profile so you don't need to close your regular Chrome session.

Verify Chrome is listening:

```bash
curl http://localhost:9222/json/version
```

## Usage

```
node index.js [options]
```

### Options

| Flag | Default | Description |
|------|---------|-------------|
| `--target <n\|pattern>` | interactive | Tab index (`0`, `1`…) or regex matched against the URL |
| `--host <host>` | `localhost` | Chrome remote debugging host |
| `--port <port>` | `9222` | Chrome remote debugging port |
| `--body <n>` | `100` | Truncate bodies to N chars inline. Use `0` for no truncation |
| `--bodyFull` | off | Print the full body on a second indented line |
| `--json` | off | Emit NDJSON (one JSON object per line) instead of human-readable output |
| `-h, --help` | | Show help |

### Tab selection

When multiple tabs are open and `--target` is not set, the tool prints a numbered list and prompts interactively:

```
Available tabs:
  [0] New Tab
      chrome://newtab/
  [1] Uncharted: Fuera del mapa | Mercado Play
      https://play.mercadolibre.com.co/ver/...

Select tab [0-1]:
```

You can skip the prompt with:

```bash
node index.js --target 1          # by index
node index.js --target mplay      # by URL regex
```

## Output

### Terminal mode (default)

```
HH:MM:SS #id → METHOD URL [body...]
HH:MM:SS #id ← STATUS URL NNms [body...]
HH:MM:SS [level] text
```

The `#id` links each request to its response — same number means same call, even when responses arrive out of order.

Status colors: `2xx` green · `3xx` cyan · `4xx` yellow · `5xx` red

### JSON mode (`--json`)

One JSON object per line (NDJSON). The tab selection prompt and status messages go to `stderr` so they don't pollute the pipe.

```jsonc
{ "type": "request",  "id": 12, "ts": "...", "method": "POST", "url": "...", "body": {...} }
{ "type": "response", "id": 12, "ts": "...", "status": 200, "url": "...", "ms": 121, "body": {...} }
{ "type": "log",               "ts": "...", "level": "error", "text": "..." }
```

`body` is omitted when empty. For responses, it is only captured for text-based MIME types (JSON, HTML, XML, form-encoded, JavaScript).

## Examples

```bash
# basic — attach interactively
node index.js

# specific tab, full bodies
node index.js --target 1 --bodyFull

# increase inline preview
node index.js --body 300

# only 4xx/5xx responses
node index.js --json | jq 'select(.type=="response" and .status>=400)'

# body of a specific endpoint
node index.js --json | jq 'select(.url | contains("keepwatching")) | .body'

# console errors only
node index.js --json | jq 'select(.type=="log" and .level=="error")'

# match request and response by id
node index.js --json | jq 'select(.id==12)'

# pipe to gron (one event at a time)
node index.js --json | while IFS= read -r line; do echo "$line" | gron; echo; done

# remote Chrome instance
node index.js --host 192.168.1.10 --port 9222
```
