window.__ModuleLoader__.load({
	id: "@caizhiyuan/dsh-tool-monitor",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		var React = require("react");
		var ReactDOM = require("react-dom");
		var _primitives = require("@deepseek-ai/dsh-client-ui-primitives");

		// ------------------------------------------------------------------
		// CSS (inline, guarded by data-plugin-css tag id).
		// ------------------------------------------------------------------
		var TAG_ID = "@deepseek-ai/dsh-tool-monitor/ui.css";
		var css = "\n"
			+ ".mn-root{position:relative}\n"
			+ ".mn-trigger{min-height:28px;color:var(--dsw-alias-label-tertiary);cursor:pointer;background:0 0;border:0;border-radius:6px;align-items:center;gap:3px;padding:3px 2px;font-size:12px;line-height:18px;display:inline-flex}\n"
			+ ".mn-trigger:hover,.mn-trigger:focus-visible{color:var(--dsw-alias-label-secondary)}\n"
			+ ".mn-trigger svg{transition:transform .12s}\n"
			+ ".mn-triggerDot{flex:none}\n"
			+ ".mn-triggerOpen{transform:rotate(180deg)}\n"
			+ ".mn-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-fill-l3,#c8ccd2)}\n"
			+ ".mn-dot--ongoing{background:#38bdf8}\n"
			+ ".mn-dot--done{background:var(--dsw-alias-status-success,#34c38f)}\n"
			+ ".mn-dot--warning{background:#f59e0b}\n"
			+ ".mn-dot--error{background:#ef4444}\n"
			+ ".mn-count{margin:0 5px}\n"
			// Opaque menu: --dsw-specific-menu is a translucent frosted-glass color
			// meant to pair with --dsw-menu-backdrop-filter, so composite it over an
			// opaque surface token instead of painting it alone.
			+ ".mn-menu{z-index:1100;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);background-color:var(--dsw-alias-bg-layer-2);background-image:linear-gradient(var(--dsw-specific-menu),var(--dsw-specific-menu));width:400px;max-width:min(440px,100vw - 32px);max-height:min(480px,100vh - 140px);box-shadow:var(--dsw-shadow-lv3);border-radius:12px;flex-direction:column;gap:1px;margin:0;padding:4px;list-style:none;display:flex;position:fixed;overflow:auto}\n"
			+ ".mn-row{box-sizing:border-box;width:100%;min-height:32px;color:var(--dsw-alias-label-primary);border-radius:8px;align-items:center;gap:8px;padding:6px 8px;font-size:13px;line-height:18px;display:flex;cursor:pointer}\n"
			+ ".mn-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}\n"
			+ ".mn-rowSettled{color:var(--dsw-alias-label-tertiary)}\n"
			+ ".mn-kind{background:var(--dsw-alias-fill-l2);color:var(--dsw-alias-label-secondary);border-radius:5px;flex:none;padding:0 6px;font-size:11px;line-height:18px}\n"
			+ ".mn-label{min-width:0;font-family:var(--dsw-font-mono);white-space:nowrap;text-overflow:ellipsis;flex:1;overflow:hidden}\n"
			+ ".mn-status{color:var(--dsw-alias-label-tertiary);flex:none;font-size:11px;line-height:18px;white-space:nowrap;text-overflow:ellipsis;max-width:38%;overflow:hidden}\n"
			+ ".mn-duration{color:var(--dsw-alias-label-tertiary);flex:none;font-size:11px;line-height:18px;font-variant-numeric:tabular-nums}\n"
			+ ".mn-stop{flex:none;border:0;background:0 0;cursor:pointer;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:18px;padding:0 4px;border-radius:5px}\n"
			+ ".mn-stop:hover{color:#ef4444;background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}\n"
			+ ".mn-output{border-top:1px solid var(--dsw-alias-border-l2);margin:2px 6px 6px;padding:8px;display:block}\n"
			+ ".mn-output__head{font-size:11px;line-height:18px;color:var(--dsw-alias-label-tertiary);padding:0 2px 4px}\n"
			+ ".mn-output__pre{box-sizing:border-box;margin:0;padding:8px;background:var(--dsw-alias-fill-l2,rgba(0,0,0,.04));border:1px solid var(--dsw-alias-border-l2);border-radius:8px;max-height:220px;overflow:auto;font-family:var(--dsw-font-mono);font-size:12px;line-height:18px;white-space:pre-wrap;word-break:break-all;color:var(--dsw-alias-label-primary)}\n"
			+ ".mn-error{color:#ef4444;padding:8px;font-size:12px;line-height:18px;text-align:center}\n";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(TAG_ID) + "]") === null) {
			var styleTag = document.createElement("style");
			styleTag.dataset.plugin = "@deepseek-ai/dsh-tool-monitor";
			styleTag.dataset.pluginCss = TAG_ID;
			styleTag.textContent = css;
			document.head.appendChild(styleTag);
		}

		// ------------------------------------------------------------------
		// Dictionaries (zh source of truth, en key-identical).
		// ------------------------------------------------------------------
		var zh = {
			"count.live.one": "{count} 个监听器运行中",
			"count.live.other": "{count} 个监听器运行中",
			"count.idle.one": "{count} 个监听器",
			"count.idle.other": "{count} 个监听器",
			"list.aria": "后台监听器",
			"status.running": "运行中",
			"status.stopped": "已停止",
			"status.completed": "已完成",
			"status.failed": "已失败",
			"action.stop": "停止",
			"output.title": "输出（保留最近内容）",
			"output.empty": "（暂无输出）",
			"output.truncated": "（输出超出保留上限，较早内容已丢弃）",
			"error.load": "加载失败：{message}",
			"duration.seconds": "{seconds}秒",
			"duration.minutes": "{minutes}分{seconds}秒",
			"duration.hours": "{hours}小时{minutes}分",
			"duration.title.live": "已运行 {duration}",
			"duration.title.done": "耗时 {duration}"
		};
		var en = {
			"count.live.one": "{count} monitor running",
			"count.live.other": "{count} monitors running",
			"count.idle.one": "{count} monitor",
			"count.idle.other": "{count} monitors",
			"list.aria": "Background monitors",
			"status.running": "running",
			"status.stopped": "stopped",
			"status.completed": "completed",
			"status.failed": "failed",
			"action.stop": "stop",
			"output.title": "Output (retained window)",
			"output.empty": "(no output yet)",
			"output.truncated": "(output exceeded the retention bound; older content dropped)",
			"error.load": "Failed to load: {message}",
			"duration.seconds": "{seconds}s",
			"duration.minutes": "{minutes}m {seconds}s",
			"duration.hours": "{hours}h {minutes}m",
			"duration.title.live": "Running for {duration}",
			"duration.title.done": "Took {duration}"
		};

		// ------------------------------------------------------------------
		// Helpers (module scope — survive even if apply throws).
		// ------------------------------------------------------------------
		/** Stable empty list so a session with no monitors keeps one array identity. */
		var NO_MONITORS = [];
		/**
		 * Optional primitive icons, resolved once at module load. Icon names differ
		 * across DSH versions, and rendering an undefined component throws
		 * "Element type is invalid" during render — which abdicates this slot entry
		 * (retired from the slot for the rest of its life) and hides the control.
		 */
		var StateDotIcon = _primitives.StateDot != null ? _primitives.StateDot : null;
		var ChevronDownIcon = _primitives.IconChevronDownOutlineRegular != null ? _primitives.IconChevronDownOutlineRegular
			: _primitives.IconChevronDownOutlineMedium != null ? _primitives.IconChevronDownOutlineMedium
			: _primitives.IconChevronDownOutline14 != null ? _primitives.IconChevronDownOutline14
			: null;
		/** Error panel: created only when something actually fails, so a healthy UI stays clean. */
		function diag(text) {
			try {
				if (typeof document === "undefined" || document.body === null) return;
				var el = document.getElementById("tool-monitor-diag");
				if (el === null) {
					el = document.createElement("pre");
					el.id = "tool-monitor-diag";
					el.style.cssText = "position:fixed;right:10px;bottom:10px;z-index:2147483647;max-width:46vw;max-height:34vh;overflow:auto;margin:0;padding:8px 10px;border-radius:8px;background:rgba(127,17,17,.94);color:#ffd9d9;font:11px/15px ui-monospace,monospace;white-space:pre-wrap;pointer-events:none";
					document.body.appendChild(el);
				}
				el.textContent = text;
			} catch (_) { /* diagnostics must never break the plugin */ }
		}
		function isLive(m) { return m.status === "running"; }
		function dotState(status) {
			switch (status) {
				case "running": return "ongoing";
				case "stopped": return "warning";
				case "completed": return "done";
				case "failed": return "error";
				default: return "done";
			}
		}
		function statusLabel(status, t) {
			switch (status) {
				case "running": return t("status.running");
				case "stopped": return t("status.stopped");
				case "completed": return t("status.completed");
				case "failed": return t("status.failed");
				default: return status;
			}
		}
		function ordered(list) {
			return list.slice().sort(function(a, b) {
				var la = isLive(a);
				if (la !== isLive(b)) return la ? -1 : 1;
				if (la) return a.startedAt - b.startedAt;
				var fb = (b.finishedAt || b.startedAt) - (a.finishedAt || a.startedAt);
				return fb !== 0 ? fb : a.startedAt - b.startedAt;
			});
		}
		function formatDuration(elapsedMs, t) {
			var total = Math.max(0, Math.floor(elapsedMs / 1000));
			var seconds = total % 60;
			var minutes = Math.floor(total / 60) % 60;
			var hours = Math.floor(total / 3600);
			if (hours > 0) return t("duration.hours", { hours: hours, minutes: minutes });
			if (minutes > 0) return t("duration.minutes", { minutes: minutes, seconds: seconds });
			return t("duration.seconds", { seconds: seconds });
		}

		// ------------------------------------------------------------------
		// MonitorsAction — renders from the plugin's own `/tool-monitor/ws`
		// live-push surface. The desktop page runs under the `dsh-app:` scheme,
		// where the same-origin fetch carrier cannot reach the Host's HTTP
		// server, so the socket is built from
		// `__DSH_TRANSPORT__.streamBaseUrl` (the Host's HTTP origin) and falls
		// back to the page origin in a plain browser. `read` and `stop` ride
		// the same socket as request/response frames. Renders nothing when the
		// session has no monitors.
		// ------------------------------------------------------------------
		/** Absolute ws(s) URL of this plugin's live channel, or undefined when no HTTP origin is known. */
		function monitorSocketUrl(sessionId) {
			var base;
			var transport = typeof globalThis !== "undefined" ? globalThis.__DSH_TRANSPORT__ : undefined;
			if (transport !== undefined && typeof transport.streamBaseUrl === "string" && transport.streamBaseUrl.length > 0) base = transport.streamBaseUrl;
			else if (typeof location !== "undefined" && typeof location.origin === "string") base = location.origin;
			if (base === undefined) return undefined;
			var url;
			try { url = new URL("/tool-monitor/ws", base); } catch (_) { return undefined; }
			if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
			url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
			url.search = "?sessionId=" + encodeURIComponent(sessionId);
			return url.href;
		}
		function MonitorsAction(props) {
			var sessionId = props.sessionId;
			var rawT = props.t;
			var t = function(key, params) {
				if (typeof rawT !== "function") { diag("tool-monitor: translate helper missing\nkey=" + key); return key; }
				try { return rawT(key, params); } catch (error) { diag("tool-monitor: translate failed\nkey=" + key + "\n" + String((error && error.message) || error)); return key; }
			};

			var _open = React.useState(false);
			var open = _open[0], setOpen = _open[1];
			var _sel = React.useState(undefined);
			var selected = _sel[0], setSelected = _sel[1];
			var _out = React.useState({});
			var output = _out[0], setOutput = _out[1];
			var _mon = React.useState(NO_MONITORS);
			var monitors = _mon[0], setMonitors = _mon[1];
			var _now = React.useState(function() { return Date.now(); });
			var now = _now[0], setNow = _now[1];
			var rootRef = React.useRef(null);
			var triggerRef = React.useRef(null);
			var menuRef = React.useRef(null);
			var socketRef = React.useRef(null);
			var pendingRef = React.useRef({});
			var _pos = React.useState(null);
			var pos = _pos[0], setPos = _pos[1];

			// One socket per session: the Host pushes a full snapshot on connect and
			// after every registry change, so the list needs no polling. Reconnect
			// after a drop until the effect is torn down.
			React.useEffect(function() {
				if (!sessionId) return;
				var closed = false;
				var timer;
				var socket;
				function connect() {
					var url = monitorSocketUrl(sessionId);
					if (url === undefined) { console.warn("[tool-monitor] no Host origin for the monitor socket"); return; }
					try { socket = new WebSocket(url); }
					catch (error) { console.warn("[tool-monitor] monitor socket failed:", error); timer = setTimeout(connect, 2000); return; }
					socketRef.current = socket;
					socket.onmessage = function(event) {
						var message;
						try { message = JSON.parse(event.data); } catch (_) { return; }
						if (message === null || typeof message !== "object") return;
						if (message.type === "snapshot") { setMonitors(Array.isArray(message.monitors) ? message.monitors : NO_MONITORS); return; }
						if (message.type !== "result" || typeof message.requestId !== "string") return;
						var settle = pendingRef.current[message.requestId];
						if (settle === undefined) return;
						delete pendingRef.current[message.requestId];
						settle(message.result);
					};
					socket.onclose = function() {
						if (socketRef.current === socket) socketRef.current = null;
						if (!closed) timer = setTimeout(connect, 2000);
					};
					socket.onerror = function() { try { socket.close(); } catch (_) {} };
				}
				connect();
				return function() {
					closed = true;
					clearTimeout(timer);
					var current = socketRef.current;
					socketRef.current = null;
					pendingRef.current = {};
					if (current !== null) { try { current.close(); } catch (_) {} }
				};
			}, [sessionId]);

			/** One request/response frame on the live socket; rejects while disconnected. */
			function request(endpoint, payload) {
				return new Promise(function(resolve, reject) {
					var socket = socketRef.current;
					if (socket === null || socket.readyState !== 1) { reject(new Error("monitor channel is not connected")); return; }
					var requestId = "tm-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
					pendingRef.current[requestId] = resolve;
					try { socket.send(JSON.stringify(Object.assign({ type: endpoint, requestId: requestId }, payload))); }
					catch (error) { delete pendingRef.current[requestId]; reject(error); }
				});
			}
			function refreshOutput(id) {
				request("read", { monitorId: id }).then(function(r) {
					if (r && r.ok) setOutput(function(o) { var n = Object.assign({}, o); n[id] = { text: r.value.text, lossy: !!r.value.lossy }; return n; });
				}).catch(function() {});
			}
			function stopOne(id) {
				request("stop", { monitorId: id }).then(function(r) {
					if (r && r.ok) setOutput(function(o) { var n = Object.assign({}, o); n[id] = { text: r.value.text, lossy: !!r.value.lossy }; return n; });
				}).catch(function() {});
			}

			var rows = React.useMemo(function() { return ordered(monitors); }, [monitors]);
			var liveCount = React.useMemo(function() {
				var n = 0;
				for (var i = 0; i < monitors.length; i++) if (isLive(monitors[i])) n++;
				return n;
			}, [monitors]);

			// The conversation header clips its overflow, so the menu is portaled to
			// <body> and positioned against the trigger in viewport coordinates.
			React.useLayoutEffect(function() {
				if (!open) return;
				function place() {
					var trigger = triggerRef.current;
					if (trigger === null) return;
					var rect = trigger.getBoundingClientRect();
					var width = Math.min(400, window.innerWidth - 32);
					var left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
					var top = Math.max(8, Math.min(rect.bottom + 5, window.innerHeight - 8));
					setPos({ left: left, top: top });
				}
				place();
				window.addEventListener("resize", place);
				window.addEventListener("scroll", place, true);
				return function() {
					window.removeEventListener("resize", place);
					window.removeEventListener("scroll", place, true);
				};
			}, [open]);

			// Live durations tick once a second while the panel is open and a live monitor exists.
			React.useEffect(function() {
				if (!open) return;
				if (liveCount === 0) return;
				setNow(Date.now());
				var timer = setInterval(function() { setNow(Date.now()); }, 1000);
				return function() { clearInterval(timer); };
			}, [open, liveCount]);

			// Fetch retained output on demand when a row is expanded.
			React.useEffect(function() {
				if (!open || selected === undefined) return;
				refreshOutput(selected);
			}, [open, selected]);

			// Close when the last monitor disappears.
			React.useEffect(function() {
				if (monitors.length === 0 && open) setOpen(false);
			}, [monitors.length, open]);

			// Click outside to close.
			React.useEffect(function() {
				if (!open) return;
				var down = function(e) {
					if (rootRef.current !== null && rootRef.current.contains(e.target)) return;
					if (menuRef.current !== null && menuRef.current.contains(e.target)) return;
					setOpen(false);
				};
				document.addEventListener("mousedown", down);
				return function() { document.removeEventListener("mousedown", down); };
			}, [open]);

			// Escape to close.
			React.useEffect(function() {
				if (!open) return;
				var key = function(e) { if (e.key === "Escape") setOpen(false); };
				document.addEventListener("keydown", key);
				return function() { document.removeEventListener("keydown", key); };
			}, [open]);

			if (monitors.length === 0) return null;

			var countLabel = t(
				liveCount > 0 ? "count.live.one" : (monitors.length === 1 ? "count.idle.one" : "count.idle.other"),
				{ count: liveCount > 0 ? liveCount : monitors.length }
			);

			return React.createElement("div", { ref: rootRef, className: "mn-root" },
				React.createElement("button", {
					ref: triggerRef,
					type: "button", className: "mn-trigger",
					"aria-expanded": open, "aria-label": countLabel,
					onClick: function() {
						setNow(Date.now());
						setPos(null);
						setOpen(function(c) { return !c; });
					}
				},
					liveCount > 0 && StateDotIcon !== null ? React.createElement(StateDotIcon, { state: "ongoing", className: "mn-triggerDot" }) : null,
					React.createElement("span", { className: "mn-count" }, countLabel),
					ChevronDownIcon !== null ? React.createElement(ChevronDownIcon, { className: open ? "mn-triggerOpen" : undefined }) : null
				),
				open ? ReactDOM.createPortal(React.createElement("div", { ref: menuRef, className: "mn-menu", role: "list", "aria-label": t("list.aria"),
					style: { left: pos ? pos.left : 0, top: pos ? pos.top : 0, visibility: pos ? "visible" : "hidden" } },
					rows.map(function(m) {
						var live = isLive(m);
						var duration = formatDuration(live ? now - m.startedAt : (m.finishedAt || m.startedAt) - m.startedAt, t);
						var status = statusLabel(m.status, t);
						var out = selected === m.monitor_id ? output[m.monitor_id] : undefined;
						return React.createElement(React.Fragment, { key: m.monitor_id },
							React.createElement("div", {
								className: "mn-row" + (live ? "" : " mn-rowSettled"),
								role: "listitem",
								onClick: function() { setSelected(function(cur) { return cur === m.monitor_id ? undefined : m.monitor_id; }); }
							},
								React.createElement("span", { className: "mn-dot mn-dot--" + dotState(m.status) }),
								React.createElement("span", { className: "mn-kind" }, m.kind),
								React.createElement("span", { className: "mn-label", title: m.label }, m.label),
								React.createElement("span", { className: "mn-status", title: m.detail || status }, m.detail || status),
								React.createElement("span", { className: "mn-duration", title: t(live ? "duration.title.live" : "duration.title.done", { duration: duration }) }, duration),
								live ? React.createElement("button", {
									type: "button", className: "mn-stop", title: t("action.stop"),
									onClick: function(e) { e.stopPropagation(); stopOne(m.monitor_id); }
								}, t("action.stop")) : null
							),
							out !== undefined ? React.createElement("div", { className: "mn-output" },
								React.createElement("div", { className: "mn-output__head" }, t("output.title")),
								React.createElement("pre", { className: "mn-output__pre" },
									(out.text.length > 0 ? out.text : t("output.empty")) + (out.lossy ? "\n" + t("output.truncated") : "")
								)
							) : null
						);
					})
				), document.body) : null
			);
		}

		// ------------------------------------------------------------------
		// Client plugin: register locale + header action.
		// Minimal apply — does NOT throw if services are missing.
		// ------------------------------------------------------------------
		var inject = ["slots", "locale"];

		function apply(ctx) {
			// An earlier diagnostic build could leave an error panel and a probe string in the
			// window title behind; clear both on (re)load so the shell owns them again.
			try { var stale = document.getElementById("tool-monitor-diag"); if (stale !== null) stale.remove(); } catch (_) {}
			try { if (String(document.title).indexOf("TM ") === 0) document.title = "DeepSeek Harness"; } catch (_) {}
			ctx.effect(() => ctx.locale.register("monitor", { zh: zh, en: en }), "tool-monitor: dictionaries");
			try {
				var slots = ctx.slots;
				if (slots === undefined) { console.error("[tool-monitor] slots service unavailable"); return; }
				slots.inject("conversation.session.header.actions", function() {
					return slots.register(
						{ name: "conversation.session.header.actions", id: "monitor-list", order: 30, locale: "monitor" },
						function MonitorsActionSlot(slotProps) {
							try { return React.createElement(MonitorsAction, slotProps); } catch (renderError) { console.error("[tool-monitor] header action render failed:", renderError); diag("tool-monitor: render failed\n" + String((renderError && renderError.message) || renderError)); return null; }
						}
					);
				});
			} catch (registerError) {
				console.error("[tool-monitor] slot registration failed:", registerError);
				diag("tool-monitor: slot registration failed\n" + String((registerError && registerError.message) || registerError));
			}
		}

		exports.name = "tool-monitor";
		exports.inject = inject;
		exports.apply = apply;
		return module.exports;
	},
});
