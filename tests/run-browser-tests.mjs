// Drives headless Chrome over the DevTools protocol (Node 22+ has WebSocket
// built in, so there are no dependencies), opens tests/test-fixes.html and
// waits in REAL time for the summary. Called by tests/run-browser-tests.sh.
//
// Why not `chrome --virtual-time-budget --dump-dom`: under virtual time,
// requestAnimationFrame stops firing in iframes after the first one or two, so
// the tests that load real pages in an iframe (site header, home hero) hang and
// the page never finishes.
//
// usage: node tests/run-browser-tests.mjs <url> [chromePath]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe'] = process.argv.slice(2);
const TIMEOUT_MS = 300000;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const profile = mkdtempSync(join(tmpdir(), 'amsa-tests-'));   // fresh profile: no stale cached modules
const chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run',
    `--user-data-dir=${profile}`, '--remote-debugging-port=0', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });

let exitCode = 1;
try {
    // Chrome prints "DevTools listening on ws://..." on stderr once it is ready.
    const browserWs = await new Promise((resolve, reject) => {
        let buf = '';
        const timer = setTimeout(() => reject(new Error('Chrome did not start')), 30000);
        chrome.stderr.on('data', (d) => {
            buf += d;
            const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
            if (m) { clearTimeout(timer); resolve(m[1]); }
        });
        chrome.on('exit', () => reject(new Error('Chrome exited before it was ready')));
    });
    const port = new URL(browserWs).port;
    const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const ws = new WebSocket(pages.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

    let nextId = 0;
    const waiting = new Map();
    ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
    };
    const send = (method, params = {}) => new Promise(r => {
        const id = ++nextId; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) =>
        (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.result?.value;

    await send('Page.navigate', { url });
    const started = Date.now();
    let report = null;
    while (Date.now() - started < TIMEOUT_MS) {
        await sleep(1000);
        report = await evaluate(`(() => {
            const s = document.querySelector('.summary');
            if (!s) return null;
            return {
                summary: s.textContent,
                failures: [...document.querySelectorAll('.test.fail')].map(t => ({
                    name: t.querySelector('.test-name')?.textContent || '?',
                    error: (t.querySelector('.test-error')?.textContent || '').trim().slice(0, 500),
                })),
            };
        })()`);
        if (report) break;
    }
    ws.close();

    if (!report) {
        console.log(`NO SUMMARY: the page did not finish within ${TIMEOUT_MS / 1000}s`);
    } else {
        console.log(report.summary);
        for (const f of report.failures) {
            console.log('FAIL', f.name);
            if (f.error) console.log('    ', f.error);
        }
        exitCode = report.failures.length === 0 && /passed/.test(report.summary) && !report.summary.includes('/') ? 0 : 1;
    }
} catch (e) {
    console.log('Runner error:', e.message);
} finally {
    chrome.kill();
    await sleep(500);
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold a lock */ }
}
process.exit(exitCode);
