/**
 * `tool-monitor` — background monitors for files, command output, and WebSockets.
 *
 * Model-facing `monitor_start`, `monitor_read`, `monitor_stop`, and
 * `monitor_list` tools over a process-local monitor registry, plus a
 * dedicated `/tool-monitor/ws` WebSocket live-push surface for the Web
 * session-header list. Monitors live in this plugin's own registry (NOT
 * `ctx.jobs`), so they never surface in the generic background-job list; the
 * browser connects to the plugin's own WS endpoint (registered on the public
 * `webServer.registerUpgrade` seam) and receives a full `snapshot` frame on
 * every monitor change, while the output stays a back-and-forth
 * `monitor_read` / web `read`.
 *
 * Each monitor polls a file (or a background `ShellProcess`, or an outbound
 * `ws` client) and wakes its owning agent with a plugin `notice` whenever
 * triggering output arrives. An idle owner is woken immediately with a single
 * `followup`; while the owner is busy the notices are queued in this plugin and
 * flushed as ONE merged `followup` the moment the owner turns idle, so a busy
 * owner is never interrupted and no notice is dropped. There is deliberately no
 * wake-count limit: the queue is drained by an idle transition rather than by a
 * counter, so it cannot self-excite.
 * Monitors stop on duration expiry, `one_shot` first trigger, explicit
 * `monitor_stop`, owner disposal, or plugin unload; a terminated background
 * process is killed on the way out.
 *
 * @module @deepseek-ai/dsh-tool-monitor
 */
import { spawn } from 'node:child_process';
import z from '@deepseek-ai/schemastery';
import WebSocket, { WebSocketServer } from 'ws';
import { boundContextSummary, createUserMessage } from '@deepseek-ai/dsh-llm';
import { defineTool } from '@deepseek-ai/dsh-tools';

export const name = 'tool-monitor';
export const inject = ['tools', 'systemPrompt', 'fs', 'shell', 'std:timer', 'connection', 'webServer'];

export const Config = z.object({
    /** Poll/read interval applied when the caller omits `interval_ms`. */
    defaultIntervalMs: z.number().min(500).default(3000),
    /** Upper clamp for a caller-supplied `interval_ms`. */
    maxIntervalMs: z.number().min(500).default(600000),
    /** Tail retention bound for the buffered output, in characters. */
    defaultMaxChars: z.number().min(100).default(4000),
    /** Maximum simultaneously running monitors owned by one agent. */
    maxConcurrentPerOwner: z.number().min(1).max(64).default(8),
    /** Excerpt length carried in one wake notice, in characters. */
    noticeExcerptChars: z.number().min(100).default(2000)
});
/** Shared subset of a monitor record exposed to the model and the wire. */
const PUBLIC_MONITOR_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        monitor_id: {
            type: 'string',
            required: true
        },
        kind: {
            type: 'string',
            enum: ['file', 'command', 'ws'],
            required: true
        },
        label: {
            type: 'string',
            required: true
        },
        status: {
            type: 'string',
            enum: ['running', 'stopped', 'completed', 'failed'],
            required: true
        },
        startedAt: {
            type: 'integer',
            required: true
        },
        finishedAt: { type: 'integer' },
        stopReason: { type: 'string' },
        detail: { type: 'string' }
    }
};
/** A settled terminal status. */
function isTerminal(status) {
    return status !== 'running';
}
/** True for localhost, IPv6 loopback, or any IPv4 in 127/8 (mirrors the harness fence). */
function isLoopbackHostname(hostname) {
    if (hostname === 'localhost' || hostname === '[::1]') return true;
    const parts = String(hostname).split('.');
    return parts.length === 4 && parts[0] === '127' && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}
/** Present one monitor call in the conversation. */
function presentCall(title, kind, rawInput) {
    return {
        card: 'generic',
        title,
        kind,
        ...rawInput !== undefined ? { rawInput } : {}
    };
}
/** Clamp the poll interval into the configured bounds. */
function clampInterval(value, config) {
    return Math.min(Math.max(Math.trunc(value), 500), config.maxIntervalMs);
}
/** Bound an excerpt to the notice budget, keeping the tail. */
function excerptTail(text, maxChars) {
    if (text.length <= maxChars) return text;
    return `…${text.slice(-maxChars)}`;
}

export function apply(ctx, config) {
    const monitors = new Map();
    /**
     * Notices that could not be delivered because their owner was busy, keyed by
     * owner. Held here (NOT in the agent inbox) so a cancel/abort cannot discard
     * them and a pre-step batch claim cannot overtake them.
     */
    const pending = new WeakMap();
    const noticeLimit = Math.max(100, Math.trunc(config.noticeExcerptChars));
    let seq = 0;
    /** Per-session connected WS sockets for the dedicated live-push surface. */
    const clientsBySession = new Map();
    /** Disposer returned by `webServer.registerUpgrade` (released on teardown). */
    let disposeWsRoute;
    /** Disposer returned by `webServer.register` for the RPC route (released on teardown). */
    let disposeRpcRoute;
    /** Public projection; never leaks the owner handle or live internals. */
    function publicView(mon) {
        return {
            monitor_id: mon.id,
            kind: mon.kind,
            label: mon.label,
            status: mon.status,
            startedAt: mon.startedAt,
            ...mon.finishedAt !== undefined ? { finishedAt: mon.finishedAt } : {},
            ...mon.stopReason !== undefined ? { stopReason: mon.stopReason } : {},
            ...mon.detail !== undefined ? { detail: mon.detail } : {}
        };
    }
    /** One session's monitor views, newest-first. */
    function listFor(sessionId) {
        return [...monitors.values()]
            .filter((m) => m.ownerId === sessionId)
            .sort((a, b) => b.startedAt - a.startedAt)
            .slice(0, 25)
            .map(publicView);
    }
    /** Send a fresh snapshot to every socket subscribed to one session. */
    function broadcast(sessionId) {
        const clients = clientsBySession.get(sessionId);
        if (clients === undefined || clients.size === 0) return;
        const payload = JSON.stringify({ type: 'snapshot', sessionId, monitors: listFor(sessionId) });
        for (const ws of clients) {
            try {
                ws.send(payload);
            }
            catch { /* socket closing */ }
        }
    }
    /** Announce that one owner's monitor set changed (pushes the snapshot). */
    function notifyChanged(sessionId) {
        broadcast(sessionId);
    }
    /** Append output to the bounded tail buffer, tracking read-cursor loss. */
    function pushText(mon, delta) {
        if (delta.length === 0) return;
        mon.buffer += delta;
        if (mon.buffer.length > mon.maxChars) {
            const over = mon.buffer.length - mon.maxChars;
            mon.buffer = mon.buffer.slice(over);
            if (mon.readCursor < over) mon.unreadLoss = true;
            mon.readCursor = Math.max(0, mon.readCursor - over);
            mon.noticeCursor = Math.max(0, mon.noticeCursor - over);
            mon.historicLoss = true;
        }
    }
    /** Consume buffer delta since the last read (job_output-like semantics). */
    function readDelta(mon) {
        const text = mon.buffer.slice(mon.readCursor);
        mon.readCursor = mon.buffer.length;
        const lossy = mon.unreadLoss;
        mon.unreadLoss = false;
        return { text, lossy };
    }
    /** Release the timer and background process of one monitor. */
    function teardown(mon) {
        if (mon.timerDispose !== undefined) {
            try {
                mon.timerDispose();
            }
            catch { /* disposer best-effort */ }
            mon.timerDispose = undefined;
        }
        if (mon.deadlineDispose !== undefined) {
            try {
                mon.deadlineDispose();
            }
            catch { /* disposer best-effort */ }
            mon.deadlineDispose = undefined;
        }
        if (mon.proc !== undefined) {
            try {
                mon.proc.kill();
            }
            catch { /* process may already be gone */ }
            mon.proc = undefined;
        }
        if (mon.socket !== undefined) {
            try {
                mon.socket.terminate();
            }
            catch { /* socket may already be closed */ }
            mon.socket = undefined;
        }
    }
    /** Keep the retained closed monitors bounded. */
    function pruneClosed() {
        const closed = [...monitors.values()]
            .filter((m) => isTerminal(m.status))
            .sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
        const drop = Math.max(0, closed.length - 20);
        for (const m of closed.slice(0, drop)) monitors.delete(m.id);
    }
    /** Transition a running monitor to a manual/deliberate stop. */
    function stopMonitor(mon, reason) {
        if (!isTerminal(mon.status)) {
            mon.status = 'stopped';
            mon.stopReason = reason;
            mon.finishedAt = Date.now();
            teardown(mon);
            pruneClosed();
            notifyChanged(mon.ownerId);
        }
    }
    /** Transition a running monitor to a natural terminal state. */
    function markDone(mon, status, detail) {
        if (!isTerminal(mon.status)) {
            mon.status = status;
            mon.detail = detail;
            mon.finishedAt = Date.now();
            teardown(mon);
            pruneClosed();
            notifyChanged(mon.ownerId);
        }
    }
    /** Build the plugin `notice` UserMessage for one owner. */
    function noticeMessage(text, head) {
        return createUserMessage({
            content: [{ type: 'text', text }],
            source: {
                kind: 'plugin:tool-monitor',
                form: 'notice',
                summary: boundContextSummary(head)
            }
        });
    }
    /** The `monitor <id> (<kind>: <label>)` prefix shared by every notice line. */
    function monPrefix(mon) {
        return `monitor ${mon.id} (${mon.kind}: ${mon.label})`;
    }
    /** Trailing guidance shared by single and merged notices. */
    const NOTICE_FOOTER = 'Read the remains with monitor_read; stop any of them with monitor_stop.';
    /**
     * Deliver one notice to the owner. An idle owner is woken immediately;
     * a busy owner has the notice queued here and flushed as one merged
     * `followup` on the next idle transition. Nothing is ever dropped for
     * lack of wake budget — there is no budget.
     */
    function wakeOwner(mon, body, head) {
        const owner = mon.owner;
        if (owner === undefined) return;
        try {
            if (owner.status === 'idle') {
                owner.followup(noticeMessage(`${monPrefix(mon)} ${body}\n\n${NOTICE_FOOTER}`, head));
                return;
            }
            const queue = pending.get(owner);
            if (queue === undefined) pending.set(owner, [{ mon, body }]);
            else queue.push({ mon, body });
        }
        catch {
            // Owner disposed concurrently: drop the notice rather than crash the tick.
        }
    }
    /**
     * Merge one owner's queued notices into a single `followup`, grouped by
     * monitor. Called when that owner turns idle (and once more at disposal time
     * if the owner still has somewhere to send it).
     */
    function flushPending(owner) {
        const queue = pending.get(owner);
        if (queue === undefined || queue.length === 0) return;
        pending.delete(owner);
        const groups = new Map();
        for (const item of queue) {
            const existing = groups.get(item.mon.id);
            if (existing === undefined) groups.set(item.mon.id, { mon: item.mon, bodies: [item.body] });
            else existing.bodies.push(item.body);
        }
        const blocks = [];
        for (const { mon, bodies } of groups.values()) {
            const n = bodies.length;
            blocks.push(`${monPrefix(mon)} — ${n} notice${n === 1 ? '' : 's'} while this session was busy:\n`
                + bodies.map((b) => `• ${b.replace(/\n/g, '\n  ')}`).join('\n'));
        }
        const n = queue.length;
        const head = `${n} queued monitor notice${n === 1 ? '' : 's'} `
            + `from ${groups.size} monitor${groups.size === 1 ? '' : 's'}`;
        const text = `${head} (delivered now that this session went idle):\n\n`
            + `${blocks.join('\n\n')}\n\n${NOTICE_FOOTER}`;
        try {
            owner.followup(noticeMessage(text, head));
        }
        catch {
            // Owner disposed between the idle transition and the flush.
        }
    }
    /** Handle newly observed output: buffer it, test the trigger, wake on a trigger. */
    function emit(mon, delta, force = false, terminator = '') {
        pushText(mon, delta + terminator);
        if (mon.patternRe !== null && !force && !mon.patternRe.test(delta)) return;
        const excerpt = excerptTail(delta, noticeLimit);
        if (excerpt.length === 0) return;
        // Everything buffered so far has now been carried by a notice, so the
        // terminal notice repeats none of it. A truncated excerpt announces only its
        // tail; the unshown head stays readable through `monitor_read` (`[notice
        // truncated]` already points there) instead of wedging the terminal notice.
        mon.noticeCursor = mon.buffer.length;
        if (mon.oneShot) {
            stopMonitor(mon, 'one-shot');
            wakeOwner(mon, `stopped on first trigger (one-shot):\n${excerpt}`,
                `monitor ${mon.id} (${mon.kind}: ${mon.label}) stopped (one-shot)`);
            return;
        }
        wakeOwner(mon, `produced output:\n${excerpt}`
            + `${delta.length > excerpt.length ? '\n[notice truncated]' : ''}`,
        `monitor ${mon.id} (${mon.kind}: ${mon.label}) produced output`);
    }
    /** Status-bearing tail line for terminal notices. */
    function statusLine(mon) {
        let line = `[status: ${mon.status}`;
        if (mon.detail !== undefined) line += `, ${mon.detail}`;
        if (mon.stopReason !== undefined) line += `, stop: ${mon.stopReason}`;
        return `${line}]`;
    }
    /** One final wake for an expired/stopped/completed monitor. */
    function finalWake(mon, head) {
        // Peek, never consume: `monitor_read` must still return the whole unread
        // delta, otherwise output past the notice budget would be lost for good.
        const text = mon.buffer.slice(mon.noticeCursor);
        mon.noticeCursor = mon.buffer.length;
        const body = text.length > 0 ? `\n${excerptTail(text, noticeLimit)}` : '';
        wakeOwner(mon, `${statusLine(mon)}${body}`, head);
    }
    /** One poll tick behind a file-typed monitor. */
    async function fileTick(mon) {
        try {
            if (mon.target === undefined) {
                try {
                    mon.target = await ctx.fs.resolve(mon.path, { cwd: mon.cwd });
                }
                catch {
                    mon.detail = 'missing';
                    return;
                }
            }
            const info = await ctx.fs.stat(mon.target);
            if (info === undefined) {
                mon.detail = 'missing';
                return;
            }
            if (info.type !== 'file') {
                mon.detail = 'not a regular file';
                return;
            }
            if (mon.lastSize !== undefined && info.size !== undefined && info.size === mon.lastSize) return;
            const text = await ctx.fs.readText(mon.target);
            const length = text.length;
            const firstSeen = mon.lastTextLen === undefined;
            if (mon.lastTextLen !== undefined && length < mon.lastTextLen) {
                mon.lastTextLen = 0;
                emit(mon, `[monitor] ${mon.path} truncated or rotated; watching restarted\n`);
                if (isTerminal(mon.status)) return;
            }
            const delta = firstSeen ? '' : text.slice(mon.lastTextLen);
            mon.lastTextLen = length;
            mon.lastSize = info.size ?? length;
            mon.detail = undefined;
            if (firstSeen) {
                // The file appeared (or recovered) during the watch: its current
                // content is new output, not a baseline.
                if (text.length > 0) emit(mon, text);
            }
            else if (delta.length > 0) emit(mon, delta);
        }
        catch (error) {
            mon.detail = `read failed: ${String(error)}`;
        }
    }
    /** One poll tick behind a command-typed monitor. */
    function commandTick(mon) {
        const proc = mon.proc;
        if (proc === undefined) return;
        try {
            const read = proc.readOutput();
            if (read.delta.length > 0) {
                if (read.lossy) mon.detail = 'output truncated';
                emit(mon, read.delta);
            }
            if (isTerminal(mon.status)) return;
            if (proc.status !== 'running') {
                const detail = proc.exitCode === null
                    ? (proc.signal ?? 'terminated')
                    : `exit code ${proc.exitCode}`;
                markDone(mon, 'completed', detail);
                finalWake(mon, `monitor ${mon.id} (${mon.kind}: ${mon.label}) finished`);
            }
        }
        catch (error) {
            ctx.logger.warn(`tool-monitor: command tick failed for ${mon.id}: ${String(error)}`);
        }
    }
    /** Resolve one monitor for the calling agent, ownership-fenced. */
    function findMonitor(id, agent) {
        const mon = monitors.get(id);
        if (mon === undefined || agent === undefined || mon.ownerId !== agent.id) {
            throw new Error(`monitor ${JSON.stringify(id)} not found in this session`);
        }
        return mon;
    }
    /** Arm the poll loop and optional deadline for one monitor. */
    function arm(mon) {
        if (mon.kind === 'file' || mon.kind === 'command') {
            mon.timerDispose = ctx.interval(() => {
                try {
                    if (mon.kind === 'file') void fileTick(mon);
                    else commandTick(mon);
                }
                catch (error) {
                    ctx.logger.warn(`tool-monitor: tick failed for ${mon.id}: ${String(error)}`);
                }
            }, mon.intervalMs);
        }
        if (mon.durationMs !== 0) {
            mon.deadlineDispose = ctx.timeout(() => {
                if (!isTerminal(mon.status)) {
                    stopMonitor(mon, 'expired');
                    finalWake(mon, `monitor ${mon.id} (${mon.kind}: ${mon.label}) finished after duration`);
                }
            }, mon.durationMs);
        }
    }
    /** Seed a file monitor whose initial snapshot is requested. */
    function seedFile(mon) {
        return (async () => {
            try {
                mon.target = await ctx.fs.resolve(mon.path, { cwd: mon.cwd });
                const info = await ctx.fs.stat(mon.target);
                if (info === undefined || info.type !== 'file') return;
                const text = await ctx.fs.readText(mon.target);
                mon.lastTextLen = text.length;
                mon.lastSize = info.size ?? text.length;
                if (mon.initialSnapshot && text.length > 0) emit(mon, text);
            }
            catch {
                mon.detail = 'missing';
            }
        })();
    }
    /**
     * Buffer one spawned child into the process handle shape the poll tick
     * consumes: readOutput() returns { delta, lossy }, alongside status,
     * exitCode, signal and kill().
     */
    function adoptChildProcess(child) {
        let delta = '';
        let lossy = false;
        let finished = false;
        let exitCode = null;
        let signal = null;
        const limit = 1 << 20;
        const push = (chunk) => {
            delta += chunk;
            if (delta.length > limit) {
                delta = delta.slice(-limit);
                lossy = true;
            }
        };
        child.stdout?.setEncoding('utf8');
        child.stderr?.setEncoding('utf8');
        child.stdout?.on('data', push);
        child.stderr?.on('data', push);
        child.on('error', (error) => push(`spawn error: ${String(error)}\n`));
        child.on('close', (code, sig) => {
            finished = true;
            exitCode = code ?? null;
            signal = sig ?? null;
        });
        return {
            get status() { return finished ? 'exited' : 'running'; },
            get exitCode() { return exitCode; },
            get signal() { return signal; },
            readOutput() {
                const read = { delta };
                if (lossy) {
                    read.lossy = true;
                    lossy = false;
                }
                delta = '';
                return read;
            },
            kill() {
                try {
                    if (process.platform === 'win32' && child.pid !== undefined) {
                        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
                        return;
                    }
                    child.kill();
                }
                catch { /* the process may already be gone */ }
            }
        };
    }
    /** Spawn one monitor command through the platform shell. */
    function spawnShellProcess(command, cwd) {
        const options = {
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            ...cwd !== undefined ? { cwd } : {}
        };
        return adoptChildProcess(process.platform === 'win32'
            ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], options)
            : spawn(command, { ...options, shell: true }));
    }
    /**
     * Start a background command process for a command monitor.
     *
     * The host shell service is preferred. When the installed DSH no longer
     * exposes its start() process factory, the command is spawned locally so
     * command monitors keep working instead of failing outright.
     */
    function startCommand(mon) {
        try {
            const spec = ctx.shell.resolve({
                command: mon.command,
                ...mon.cwd !== undefined ? { workdir: mon.cwd } : {}
            });
            if (typeof ctx.shell.start === 'function') {
                mon.proc = ctx.shell.start(spec);
                return;
            }
        }
        catch { /* fall through to a locally spawned shell */ }
        try {
            mon.proc = spawnShellProcess(mon.command, mon.cwd);
        }
        catch (error) {
            markDone(mon, 'failed', `spawn failed: ${String(error)}`);
        }
    }
    /**
     * Start an outbound WebSocket connection for a `ws` monitor. The monitor is
     * event-driven (no poll loop): each text frame is one wake event (a multi-line
     * frame stays whole), a binary frame is reported only as `[binary frame, N
     * bytes]`, a socket error is surfaced before the close, and the close code is
     * shown in the terminal state. Subprotocols (RFC 6455) are offered when given.
     */
    function wsStart(mon) {
        try {
            const socket = mon.protocols !== undefined && mon.protocols.length > 0
                ? new WebSocket(mon.url, mon.protocols)
                : new WebSocket(mon.url);
            mon.socket = socket;
            socket.on('open', () => {
                mon.detail = undefined;
            });
            socket.on('message', (data, isBinary) => {
                if (mon.status !== 'running') return;
                if (isBinary) {
                    const n = Buffer.isBuffer(data) ? data.length : String(data).length;
                    emit(mon, `[binary frame, ${n} bytes]\n`);
                }
                else {
                    const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
                    // One frame is one event: close it in the buffer so the next event
                    // never glues onto it. The pattern still tests the raw frame.
                    emit(mon, text, false, text.endsWith('\n') ? '' : '\n');
                }
            });
            socket.on('error', (err) => {
                if (mon.status !== 'running') return;
                emit(mon, `[ws error] ${err && err.message ? err.message : String(err)}\n`, true);
            });
            socket.on('close', (code, reason) => {
                if (isTerminal(mon.status)) return;
                const normal = code === 1000 || code === 1001;
                // The reason arrives as a Buffer, and an empty one is still truthy.
                const reasonText = reason === undefined || reason === null ? '' : String(reason).trim();
                const detail = `ws closed (code ${code})${reasonText.length > 0 ? `, ${reasonText}` : ''}`;
                markDone(mon, normal ? 'completed' : 'failed', detail);
                finalWake(mon, `monitor ${mon.id} (${mon.kind}: ${mon.label}) closed`);
            });
        }
        catch (error) {
            markDone(mon, 'failed', `ws connect failed: ${String(error)}`);
        }
    }
    // -- registry events -------------------------------------------------
    /** Deliver everything queued while this owner was busy, as one merged notice. */
    ctx.on('agent/status', ({ agent, status }) => {
        if (status === 'idle') flushPending(agent);
    });
    /** Owner disposal stops every monitor it owns. */
    ctx.on('agent/disposed', ({ agent }) => {
        for (const mon of [...monitors.values()]) {
            if (mon.ownerId === agent.id && !isTerminal(mon.status)) stopMonitor(mon, 'owner-disposed');
        }
    });
    /** Plugin unload stops everything this fiber started. */
    ctx.effect(() => () => {
        for (const mon of [...monitors.values()]) {
            if (!isTerminal(mon.status)) stopMonitor(mon, 'plugin-stop');
        }
        monitors.clear();
        for (const clients of clientsBySession.values()) for (const ws of clients) {
            try { ws.terminate(); } catch { /* socket gone */ }
        }
        clientsBySession.clear();
        if (disposeWsRoute !== undefined) {
            try {
                disposeWsRoute();
            }
            catch { /* registerUpgrade disposer best-effort */ }
            disposeWsRoute = undefined;
        }
        if (disposeRpcRoute !== undefined) {
            try {
                disposeRpcRoute();
            }
            catch { /* route disposer best-effort */ }
            disposeRpcRoute = undefined;
        }
    }, 'tool-monitor teardown');
    // -- dedicated WebSocket live-push surface --------------------------
    // The browser opens a separate WS to /tool-monitor/ws (this plugin's own
    // endpoint registered on the public `webServer.registerUpgrade` seam).
    // The host pushes a full `snapshot` frame on every monitor change; the
    // client renders it. This keeps monitors out of `ctx.jobs`, so they never
    // appear in the generic background-job list. A new connection receives a
    // baseline snapshot immediately; a non-loopback requester is refused.
    const webServer = ctx.get('webServer');
    // -- client request handler ------------------------------------------
    // Shared by the live socket (read/stop frames) and the HTTP route (the
    // same wire contract for older Web clients). `list` normally rides the
    // socket's baseline snapshot; the HTTP route still answers it.
    const handleClientRequest = async (endpoint, payload) => {
        try {
            const p = payload ?? {};
            const sessionId = typeof p.sessionId === 'string' ? p.sessionId : undefined;
            if (sessionId === undefined) {
                return { ok: false, error: { code: 'internal', message: 'missing sessionId', details: {} } };
            }
            if (endpoint === 'list') {
                return { ok: true, value: listFor(sessionId) };
            }
            const id = typeof p.monitorId === 'string' ? p.monitorId : undefined;
            const mon = id === undefined ? undefined : monitors.get(id);
            if (mon === undefined || mon.ownerId !== sessionId) {
                return {
                    ok: false,
                    error: { code: 'internal', message: `monitor ${JSON.stringify(id)} not found in this session`, details: {} }
                };
            }
            if (endpoint === 'read') {
                return { ok: true, value: { monitor: publicView(mon), text: mon.buffer, lossy: mon.historicLoss === true } };
            }
            if (endpoint === 'stop') {
                if (!isTerminal(mon.status)) stopMonitor(mon, 'manual');
                return { ok: true, value: { monitor: publicView(mon), text: mon.buffer, lossy: mon.historicLoss === true } };
            }
            return {
                ok: false,
                error: { code: 'internal', message: `unknown endpoint ${JSON.stringify(endpoint)}`, details: {} }
            };
        }
        catch (error) {
            return { ok: false, error: { code: 'internal', message: String(error), details: {} } };
        }
    };

    if (webServer !== undefined && typeof webServer.registerUpgrade === 'function') {
        const wss = new WebSocketServer({ noServer: true });
        disposeWsRoute = webServer.registerUpgrade({
            path: '/tool-monitor/ws',
            handler: (req, socket, head) => {
                let sessionId = null;
                try {
                    sessionId = new URL(req.url ?? '/', 'http://x').searchParams.get('sessionId');
                }
                catch { /* malformed url */ }
                const hostname = ((req.headers ?? {}).host ?? '').split(':')[0];
                if (sessionId === null || sessionId.length === 0 || !isLoopbackHostname(hostname)) {
                    socket.destroy();
                    return;
                }
                wss.handleUpgrade(req, socket, head, (ws) => {
                    let clients = clientsBySession.get(sessionId);
                    if (clients === undefined) {
                        clients = new Set();
                        clientsBySession.set(sessionId, clients);
                    }
                    clients.add(ws);
                    try {
                        ws.send(JSON.stringify({ type: 'snapshot', sessionId, monitors: listFor(sessionId) }));
                    }
                    catch { /* baseline best-effort */ }
                    ws.on('close', () => {
                        const current = clientsBySession.get(sessionId);
                        if (current !== undefined) {
                            current.delete(ws);
                            if (current.size === 0) clientsBySession.delete(sessionId);
                        }
                    });
                    // read/stop ride this socket: reply with a correlated result frame.
                    ws.on('message', (raw) => {
                        let message;
                        try {
                            message = JSON.parse(String(raw));
                        }
                        catch { return; }
                        if (message === null || typeof message !== 'object') return;
                        if (message.type !== 'read' && message.type !== 'stop') return;
                        if (typeof message.requestId !== 'string') return;
                        void handleClientRequest(message.type, { sessionId, monitorId: message.monitorId }).then((result) => {
                            try {
                                ws.send(JSON.stringify({ type: 'result', requestId: message.requestId, result }));
                            }
                            catch { /* socket closing */ }
                        });
                    });
                    ws.on('error', () => {});
                });
            }
        });
    }
    // -- prompts ---------------------------------------------------------
    ctx.systemPrompt.section({
        name: 'tool:monitor',
        order: 107,
        text: 'Use monitor_start to watch a file, a command output, or a WebSocket (source=ws) in the background; you are woken in-session by a notice when triggering output arrives. For a ws monitor, each text frame is one event (a multi-line frame stays whole), a binary frame is reported only as [binary frame, N bytes], a socket error is surfaced before the close, and the close code is shown in the terminal state. Read the delta with monitor_read (it consumes, like job_output), stop with monitor_stop, list with monitor_list. Do not busy-poll a running monitor. A monitor with one_shot: true stops itself after the first trigger; with pattern set, only matching output triggers it. duration_seconds: 0 keeps it running until monitor_stop or session end.'
    });
    // -- tools -----------------------------------------------------------
    ctx.tools.register(defineTool({
        name: 'monitor_start',
        description: 'Start a background monitor over a file, a command output, or a WebSocket. Returns immediately with a monitor_id; you are woken by an in-session notice when triggering output arrives. duration_seconds: 0 means run until monitor_stop or session end. one_shot: true stops the monitor automatically after the first trigger. pattern (JS regular expression) restricts triggers to matching output (non-matching output stays readable). source=ws connects to a WebSocket: each text frame is one event, a binary frame is reported as [binary frame, N bytes], a socket error surfaces before the close, and the close code is shown in the terminal state.',
        parameters: {
            source: {
                type: 'string',
                enum: ['file', 'command', 'ws'],
                required: true,
                description: 'What to monitor.'
            },
            path: {
                type: 'string',
                description: 'File path (required for source=file); relative paths resolve against the session cwd.'
            },
            command: {
                type: 'string',
                description: 'Command to run in the background (required for source=command); runs in the session cwd.'
            },
            url: {
                type: 'string',
                description: 'WebSocket URL (required for source=ws), e.g. ws://host:port/path or wss://host/path.'
            },
            protocols: {
                type: 'array',
                items: { type: 'string' },
                description: 'Optional subprotocols to offer per the WebSocket spec (RFC 6455) for source=ws.'
            },
            duration_seconds: {
                type: 'number',
                description: 'Stop automatically after this many seconds; 0 (default) means until monitor_stop or session end.'
            },
            interval_ms: {
                type: 'number',
                description: 'Poll/read interval in milliseconds (default 3000, clamped to 500-600000).'
            },
            pattern: {
                type: 'string',
                description: 'Optional JS regular expression; only output matching it triggers a wake.'
            },
            initial_snapshot: {
                type: 'boolean',
                description: 'File monitors: treat existing content as the first trigger and wake once (default false).'
            },
            one_shot: {
                type: 'boolean',
                description: 'Stop automatically after the first trigger and deliver one final notice (default false).'
            },
            max_chars: {
                type: 'number',
                description: 'Tail retention bound for buffered output in characters (default 4000).'
            }
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    monitor: {
                        ...PUBLIC_MONITOR_SCHEMA,
                        required: true
                    }
                }
            },
            render: (_args, value) => [{
                type: 'text',
                text: `started ${value.monitor.kind} monitor ${value.monitor.monitor_id} (${value.monitor.label}) [status: ${value.monitor.status}]\n`
                    + 'You will be woken by a notice when triggering output arrives; read it with monitor_read.'
            }]
        },
        async execute(args, exec) {
            const agent = exec.agent;
            if (agent === undefined) throw new Error('monitor_start requires an active agent context');
            const kind = args.source;
            const path = typeof args.path === 'string' ? args.path : undefined;
            const command = typeof args.command === 'string' ? args.command : undefined;
            const url = typeof args.url === 'string' ? args.url : undefined;
            const protocols = Array.isArray(args.protocols) && args.protocols.length > 0
                ? args.protocols.filter((p) => typeof p === 'string')
                : undefined;
            if (kind === 'file' && (path === undefined || path.length === 0)) {
                throw new Error('monitor_start: source=file requires a non-empty path');
            }
            if (kind === 'command' && (command === undefined || command.length === 0)) {
                throw new Error('monitor_start: source=command requires a non-empty command');
            }
            if (kind === 'ws' && (url === undefined || url.length === 0)) {
                throw new Error('monitor_start: source=ws requires a non-empty url');
            }
            const duration = args.duration_seconds;
            if (duration !== undefined && (!Number.isFinite(duration) || duration < 0)) {
                throw new Error('monitor_start: duration_seconds must be a non-negative number');
            }
            let patternRe = null;
            if (args.pattern !== undefined && args.pattern.length > 0) {
                try {
                    patternRe = new RegExp(args.pattern);
                }
                catch (error) {
                    throw new Error(`monitor_start: invalid pattern: ${String(error)}`);
                }
            }
            const running = [...monitors.values()].filter((m) => m.ownerId === agent.id && m.status === 'running').length;
            if (running >= config.maxConcurrentPerOwner) {
                throw new Error(`monitor_start: monitor limit reached for this session (${config.maxConcurrentPerOwner}); use monitor_stop to release one`);
            }
            const intervalMs = args.interval_ms === undefined
                ? config.defaultIntervalMs
                : clampInterval(args.interval_ms, config);
            const maxChars = Math.max(100, Math.min(Math.trunc(args.max_chars ?? config.defaultMaxChars), 1000000));
            const cwd = agent.session?.header?.cwd;
            const label = kind === 'file' ? (path ?? '')
                : kind === 'ws' ? (url.length > 120 ? `${url.slice(0, 119)}…` : url)
                    : (command.length > 120 ? `${command.slice(0, 119)}…` : command);
            const id = `monitor-${++seq}`;
            const mon = {
                id,
                owner: agent,
                ownerId: agent.id,
                kind,
                label,
                path,
                command,
                url,
                protocols,
                cwd,
                intervalMs,
                maxChars,
                patternRe,
                oneShot: args.one_shot === true,
                initialSnapshot: args.initial_snapshot === true,
                durationMs: duration === undefined || duration === 0 ? 0 : Math.trunc(duration * 1000),
                status: 'running',
                stopReason: undefined,
                startedAt: Date.now(),
                finishedAt: undefined,
                detail: undefined,
                buffer: '',
                readCursor: 0,
                noticeCursor: 0,
                unreadLoss: false,
                historicLoss: false,
                target: undefined,
                proc: undefined,
                socket: undefined,
                timerDispose: undefined,
                deadlineDispose: undefined,
                lastTextLen: undefined,
                lastSize: undefined
            };
            monitors.set(id, mon);
            if (kind === 'file') {
                await seedFile(mon);
                if (!isTerminal(mon.status)) arm(mon);
            }
            else if (kind === 'ws') {
                wsStart(mon);
                if (!isTerminal(mon.status)) arm(mon);
            }
            else {
                startCommand(mon);
                if (!isTerminal(mon.status)) arm(mon);
            }
            notifyChanged(agent.id);
            return { monitor: publicView(mon) };
        },
        presentCall: (args) => presentCall(`Start ${args.source} monitor`, 'execute', args.source)
    }));
    ctx.tools.register(defineTool({
        name: 'monitor_read',
        description: 'Read a background monitor. Returns output produced since the previous read (consuming, like job_output) plus the monitor status.',
        parameters: {
            monitor_id: {
                type: 'string',
                required: true,
                description: 'Monitor id returned by monitor_start.'
            }
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    text: {
                        type: 'string',
                        required: true
                    },
                    lossy: { type: 'boolean' },
                    monitor: {
                        ...PUBLIC_MONITOR_SCHEMA,
                        required: true
                    }
                }
            },
            render: (_args, value) => [{
                type: 'text',
                text: `${value.text.length > 0 ? value.text : '(no new output)'}${value.text.endsWith('\n') || value.text.length === 0 ? '' : '\n'}[status: ${value.monitor.status}${value.monitor.detail !== undefined ? `, ${value.monitor.detail}` : ''}]`
            }]
        },
        execute(args, exec) {
            const mon = findMonitor(args.monitor_id, exec.agent);
            const { text, lossy } = readDelta(mon);
            return Promise.resolve({
                text,
                ...lossy ? { lossy } : {},
                monitor: publicView(mon)
            });
        },
        presentCall: (args) => presentCall(`Read output from monitor ${args.monitor_id}`, 'read', args.monitor_id)
    }));
    ctx.tools.register(defineTool({
        name: 'monitor_stop',
        description: 'Stop a background monitor: stops polling (file) or kills the background process (command). Returns the final status and remaining output.',
        parameters: {
            monitor_id: {
                type: 'string',
                required: true,
                description: 'Monitor id returned by monitor_start.'
            }
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    text: {
                        type: 'string',
                        required: true
                    },
                    monitor: {
                        ...PUBLIC_MONITOR_SCHEMA,
                        required: true
                    }
                }
            },
            render: (_args, value) => [{
                type: 'text',
                text: `monitor ${value.monitor.monitor_id} ${value.monitor.status === 'stopped' ? 'stopped' : 'already finished'} [status: ${value.monitor.status}${value.monitor.stopReason !== undefined ? `, stop: ${value.monitor.stopReason}` : ''}]\n${value.text.length > 0 ? value.text : '(no new output)'}`
            }]
        },
        execute(args, exec) {
            const mon = findMonitor(args.monitor_id, exec.agent);
            if (!isTerminal(mon.status)) {
                const { text } = readDelta(mon);
                stopMonitor(mon, 'manual');
                return Promise.resolve({ text, monitor: publicView(mon) });
            }
            const { text } = readDelta(mon);
            return Promise.resolve({ text, monitor: publicView(mon) });
        },
        presentCall: (args) => presentCall(`Stop monitor ${args.monitor_id}`, 'execute', args.monitor_id)
    }));
    ctx.tools.register(defineTool({
        name: 'monitor_list',
        description: 'List the monitors owned by this session (running and recently finished) with their ids, kinds, and statuses.',
        parameters: {},
        output: {
            schema: {
                type: 'array',
                items: PUBLIC_MONITOR_SCHEMA
            },
            render: (_args, value) => [{
                type: 'text',
                text: value.length === 0
                    ? '(no monitors)'
                    : value.map((m) => `${m.monitor_id} [${m.kind}] ${m.status} — ${m.label}${m.detail !== undefined ? ` (${m.detail})` : ''}`).join('\n')
            }]
        },
        execute(_args, exec) {
            const agent = exec.agent;
            const list = [...monitors.values()]
                .filter((m) => agent !== undefined && m.ownerId === agent.id)
                .sort((a, b) => b.startedAt - a.startedAt)
                .slice(0, 25)
                .map(publicView);
            return Promise.resolve(list);
        },
        presentCall: () => presentCall('List monitors', 'read')
    }));
    // -- web client RPC --------------------------------------------------
    // The live list rides the /tool-monitor/ws push; this channel serves the
    // on-demand output read and stop (not a polling list). The route is
    // registered directly on the public `webServer.register` seam: the
    // connection service's `.rpc.handle` host API resolves `webServer` through
    // the connection provider's own context, which declares no webServer
    // inject, so it throws `cannot get property "webServer" without inject`
    // during boot on cordis >= 4. The request fence is kept by reusing the
    // connection service's public `requestRejection`, and the wire envelope
    // mirrors the client connection's `client-request` / `server-response`
    // contract (POST {channel}/{endpoint}, JSON body).
    const connection = ctx.get('connection');
    if (connection !== undefined && webServer !== undefined && typeof webServer.register === 'function') {
        const rpcHandler = handleClientRequest;
        /** Buffer a request body (capped at 1 MiB) as utf8 text. */
        function readRequestBody(req) {
            return new Promise((resolve, reject) => {
                const chunks = [];
                let size = 0;
                req.on('data', (chunk) => {
                    size += chunk.length;
                    if (size > 1024 * 1024) {
                        reject(new Error('request body too large'));
                        req.destroy();
                        return;
                    }
                    chunks.push(chunk);
                });
                req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
                req.on('error', reject);
            });
        }
        /** Extract the validated endpoint segment behind `/tool-monitor/`. */
        function endpointFromPath(pathname) {
            const channel = '/tool-monitor';
            if (!pathname.startsWith(`${channel}/`)) return undefined;
            const endpoint = pathname.slice(channel.length + 1);
            if (endpoint.split('/').some((segment) => segment === '' || segment === '.' || segment === '..' || !/^[A-Za-z0-9_$.-]+$/.test(segment))) return undefined;
            return endpoint;
        }
        const rpcResponse = (res, status, body) => {
            res.writeHead(status, { 'content-type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        disposeRpcRoute = webServer.register({
            kind: 'prefix',
            path: '/tool-monitor',
            handler: async (req, res) => {
                const rejection = connection.requestRejection(req);
                if (rejection !== undefined) {
                    res.writeHead(rejection);
                    res.end(rejection === 401 ? 'unauthorized' : 'forbidden');
                    return;
                }
                const contentType = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
                if (contentType !== 'application/json') {
                    res.writeHead(415);
                    res.end('content type must be application/json');
                    return;
                }
                let body;
                try {
                    body = JSON.parse(await readRequestBody(req));
                }
                catch {
                    res.writeHead(400);
                    res.end('body is not JSON');
                    return;
                }
                if (body === null || typeof body !== 'object' || body.type !== 'client-request' || typeof body.rpcId !== 'string' || typeof body.method !== 'string') {
                    rpcResponse(res, 400, {
                        type: 'server-response',
                        rpcId: typeof body?.rpcId === 'string' ? body.rpcId : 'invalid-request',
                        result: { ok: false, error: { code: 'gateway/bad-request', message: 'invalid client-request message', details: {} } }
                    });
                    return;
                }
                let endpoint;
                try {
                    endpoint = endpointFromPath(new URL(req.url ?? '/', 'http://x').pathname);
                }
                catch { /* malformed url */ }
                if (endpoint === undefined || body.method !== endpoint) {
                    rpcResponse(res, 400, {
                        type: 'server-response',
                        rpcId: body.rpcId,
                        result: { ok: false, error: { code: 'gateway/bad-request', message: `method ${JSON.stringify(body.method)} does not match endpoint ${JSON.stringify(endpoint)}`, details: {} } }
                    });
                    return;
                }
                try {
                    const result = await rpcHandler(endpoint, body.payload);
                    rpcResponse(res, 200, { type: 'server-response', rpcId: body.rpcId, result });
                }
                catch (error) {
                    res.writeHead(500);
                    res.end(`handler failure: ${String(error)}`);
                }
            }
        });
    }
}
//#endregion
