#!/usr/bin/env node
'use strict';

const CDP = require('chrome-remote-interface');
const readline = require('readline');

process.stdout.on('error', (err) => { if (err.code === 'EPIPE') process.stdout.write = () => {}; });

// --- flags ---
const args = process.argv.slice(2);
const flags = { host: 'localhost', port: 9222, target: null, body: 100, bodyFull: false, json: false };
for (let i = 0; i < args.length; i++) {
  if      (args[i] === '--target')   flags.target = args[++i];
  else if (args[i] === '--host')     flags.host = args[++i];
  else if (args[i] === '--port')     flags.port = parseInt(args[++i], 10);
  else if (args[i] === '--body')     flags.body = parseInt(args[++i], 10);
  else if (args[i] === '--bodyFull') flags.bodyFull = true;
  else if (args[i] === '--json')     flags.json = true;
  else if (args[i] === '--help' || args[i] === '-h') { printHelp(); process.exit(0); }
}

function printHelp() {
  const b = (s) => `\x1b[1m${s}\x1b[0m`;
  const d = (s) => `\x1b[2m${s}\x1b[0m`;
  const g = (s) => `\x1b[32m${s}\x1b[0m`;
  const y = (s) => `\x1b[33m${s}\x1b[0m`;
  const bl = (s) => `\x1b[34m${s}\x1b[0m`;
  const cy = (s) => `\x1b[36m${s}\x1b[0m`;

  console.log(`
${b('cdp-monitor')} — Stream XHR/Fetch requests, responses, and console logs from Chrome via CDP.

${b('USAGE')}
  node index.js [options]

${b('OPTIONS')}
  ${b('--target')} ${y('<n|pattern>')}   Tab to attach to.
                       ${d('n')}         Index from the list shown at startup  ${d('(e.g. --target 1)')}
                       ${d('pattern')}   Regex matched against the tab URL     ${d('(e.g. --target mplay)')}
                       If omitted and multiple tabs are open, an interactive prompt appears.

  ${b('--host')} ${y('<host>')}          Chrome remote debugging host  ${d('(default: localhost)')}
  ${b('--port')} ${y('<port>')}          Chrome remote debugging port  ${d('(default: 9222)')}

  ${b('--body')} ${y('<n>')}             Truncate request/response bodies to N characters inline.
                       ${d('default: 100')}  |  use ${b('0')} to disable truncation entirely.

  ${b('--bodyFull')}            Print the full body on a second indented line instead of inline.
                       Works for JSON (pretty-printed), HTML, XML, and plain text as-is.

  ${b('--json')}                Emit one JSON object per line (NDJSON) to stdout.
                       Useful for piping to ${b('jq')}. Tab selection prompt goes to stderr.

  ${b('-h, --help')}            Show this help.

${b('OUTPUT FORMAT')} ${d('(default terminal mode)')}
  ${d('HH:MM:SS')} ${d('#id')} ${bl('→')} METHOD URL ${d('body...')}      ${d('← request')}
  ${d('HH:MM:SS')} ${d('#id')} ${g('←')} STATUS URL ${d('NNms body...')}  ${d('← response (same #id as its request)')}
  ${d('HH:MM:SS')} ${d('[level]')} text                      ${d('← console log')}

  ${d('#id')} links each request to its corresponding response — useful when calls are interleaved.

  Status colors: ${g('2xx')}  ${cy('3xx')}  ${y('4xx')}  \x1b[31m5xx\x1b[0m

${b('JSON FIELDS')} ${d('(--json mode)')}
  ${d('{ type, id, ts, method, url, body? }')}          ${d('← request')}
  ${d('{ type, id, ts, status, url, ms, body? }')}      ${d('← response')}
  ${d('{ type, ts, level, text }')}                     ${d('← log')}

${b('SETUP')}
  Start Chrome with remote debugging enabled:
    ${d('chrome-debug')}   ${d('# alias: opens Chrome with --remote-debugging-port=9222 --user-data-dir=/tmp/chrome-debug-profile')}

  Verify Chrome is listening:
    ${d('curl http://localhost:9222/json/version')}

${b('EXAMPLES')}
  ${d('# attach interactively when multiple tabs are open')}
  node index.js

  ${d('# attach to tab 1 directly')}
  node index.js --target 1

  ${d('# attach to any tab whose URL contains "mplay"')}
  node index.js --target mplay

  ${d('# show full bodies (pretty-printed JSON, raw HTML/XML)')}
  node index.js --bodyFull

  ${d('# increase inline body preview to 300 chars')}
  node index.js --body 300

  ${d('# filter only 4xx/5xx responses in real time')}
  node index.js --json | jq 'select(.type=="response" and .status>=400)'

  ${d('# watch a specific endpoint body')}
  node index.js --json | jq 'select(.url | contains("keepwatching")) | .body'

  ${d('# show only console errors')}
  node index.js --json | jq 'select(.type=="log" and .level=="error")'

  ${d('# pipe to gron (one event at a time)')}
  node index.js --json | while IFS= read -r line; do echo "$line" | gron; echo; done
`);
}

const AJAX_TYPES = new Set(['XHR', 'Fetch']);
const TEXT_MIME = /^(text\/|application\/(json|x-www-form-urlencoded|xml|javascript))/;

// --- colors ---
const c = {
  R: '\x1b[0m', DIM: '\x1b[2m', BOLD: '\x1b[1m',
  RED: '\x1b[31m', GREEN: '\x1b[32m', YELLOW: '\x1b[33m', BLUE: '\x1b[34m', CYAN: '\x1b[36m'
};

function ts() { return new Date().toISOString(); }

function statusColor(code) {
  if (code >= 500) return c.RED;
  if (code >= 400) return c.YELLOW;
  if (code >= 300) return c.CYAN;
  return c.GREEN;
}

function truncate(str) {
  if (!str) return '';
  const s = str.trim();
  return s.length > flags.body ? s.slice(0, flags.body) + '…' : s;
}

function parseBody(raw) {
  try { return JSON.parse(raw); }
  catch { return raw.trim(); }
}

function formatBodyFull(body) {
  const str = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
  return str.split('\n').map(l => `  ${c.DIM}${l}${c.R}`).join('\n');
}

// --- output ---
function emit(event) {
  if (flags.json) {
    process.stdout.write(JSON.stringify(event) + '\n');
  } else {
    printHuman(event);
  }
}

function printHuman(e) {
  const time = `${c.DIM}${e.ts.slice(11, 19)}${c.R}`;

  if (e.type === 'request') {
    let bodyLine = '';
    if (e.body) {
      const inline = truncate(JSON.stringify(e.body));
      bodyLine = flags.bodyFull
        ? `\n${formatBodyFull(e.body)}`
        : ` ${c.DIM}${inline}${c.R}`;
    }
    const id = `${c.DIM}#${e.id}${c.R}`;
    console.log(`${time} ${id} ${c.BLUE}${c.BOLD}→${c.R} ${e.method} ${e.url}${bodyLine}`);

  } else if (e.type === 'response') {
    const sc = statusColor(e.status);
    let bodyLine = '';
    if (e.body) {
      const inline = truncate(JSON.stringify(e.body));
      bodyLine = flags.bodyFull
        ? `\n${formatBodyFull(e.body)}`
        : ` ${c.DIM}${inline}${c.R}`;
    }
    const id = `${c.DIM}#${e.id}${c.R}`;
    console.log(`${time} ${id} ${sc}${c.BOLD}←${c.R} ${sc}${e.status}${c.R} ${e.url} ${c.DIM}${e.ms}ms${c.R}${bodyLine}`);

  } else if (e.type === 'log') {
    const color = e.level === 'error' ? c.RED : e.level === 'warn' ? c.YELLOW : c.DIM;
    console.log(`${time} ${color}[${e.level}]${c.R} ${e.text}`);
  }
}

// --- target selection ---
async function pickTarget(pageTargets) {
  if (flags.target !== null) {
    const idx = parseInt(flags.target, 10);
    if (!isNaN(idx)) return pageTargets[idx] ?? pageTargets[0];
    const re = new RegExp(flags.target, 'i');
    return pageTargets.find(t => re.test(t.url)) ?? pageTargets[0];
  }

  if (pageTargets.length === 1) return pageTargets[0];

  process.stderr.write(`\nAvailable tabs:\n`);
  pageTargets.forEach((t, i) => {
    process.stderr.write(`  [${i}] ${t.title || t.url}\n      ${c.DIM}${t.url}${c.R}\n`);
  });
  process.stderr.write(`\nSelect tab [0-${pageTargets.length - 1}]: `);

  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    rl.once('line', (line) => {
      rl.close();
      const idx = parseInt(line.trim(), 10);
      resolve(pageTargets[isNaN(idx) ? 0 : idx] ?? pageTargets[0]);
    });
  });
}

// --- main ---
async function main() {
  let targets;
  try {
    targets = await CDP.List({ host: flags.host, port: flags.port });
  } catch {
    process.stderr.write(`Cannot connect to Chrome at ${flags.host}:${flags.port}\nRun: chrome-debug\n`);
    process.exit(1);
  }

  const pageTargets = targets.filter(t =>
    t.type === 'page' &&
    !t.url.startsWith('devtools://') &&
    !t.url.startsWith('chrome-extension://')
  );

  if (pageTargets.length === 0) {
    process.stderr.write(`No page targets found. Open a tab in Chrome.\n`);
    process.exit(1);
  }

  const target = await pickTarget(pageTargets);
  const client = await CDP({ host: flags.host, port: flags.port, target: target.id });
  const { Network, Runtime } = client;

  await Network.enable();
  await Runtime.enable();

  const pending = new Map();
  let seq = 0;

  process.stderr.write(`${c.GREEN}${c.BOLD}cdp-monitor${c.R} → ${target.url}\n\n`);

  Network.requestWillBeSent((p) => {
    if (!AJAX_TYPES.has(p.type)) return;
    const id = ++seq;
    pending.set(p.requestId, { t: p.timestamp, id });
    const body = p.request.postData ? parseBody(p.request.postData) : undefined;
    emit({ type: 'request', id, ts: ts(), method: p.request.method, url: p.request.url, ...(body !== undefined && { body }) });
  });

  Network.responseReceived(async (p) => {
    if (!AJAX_TYPES.has(p.type)) return;
    const req = pending.get(p.requestId);
    const ms = req ? Math.round((p.timestamp - req.t) * 1000) : null;
    const mime = p.response.mimeType || '';

    let body;
    if (TEXT_MIME.test(mime)) {
      try {
        const r = await Network.getResponseBody({ requestId: p.requestId });
        const raw = r.base64Encoded ? Buffer.from(r.body, 'base64').toString() : r.body;
        if (raw && raw.trim()) body = parseBody(raw);
      } catch {}
    }

    emit({ type: 'response', id: req?.id ?? null, ts: ts(), status: p.response.status, url: p.response.url, ms, ...(body !== undefined && { body }) });
    pending.delete(p.requestId);
  });

  Runtime.consoleAPICalled((p) => {
    const text = p.args.map(a => a.value ?? a.description ?? '').join(' ');
    emit({ type: 'log', ts: ts(), level: p.type, text });
  });

  process.on('SIGINT', async () => { await client.close(); process.exit(0); });
  client.on('disconnect', () => { process.stderr.write(`\nChrome disconnected\n`); process.exit(1); });
}

main();
