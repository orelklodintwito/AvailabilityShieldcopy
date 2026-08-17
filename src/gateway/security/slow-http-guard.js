const { writeSecurityEvent } = require("../../logs/security-event.service");
const { sendSlowHttpEvent } = require("./slow-http-cloud.service");

const DEFAULTS = {
  headersTimeoutMs: 8_000,
  requestTimeoutMs: 15_000,
  keepAliveTimeoutMs: 5_000,
  socketTimeoutMs: 15_000,
  maxSlowConnectionsPerIp: 10
};

function readPositiveInteger(name, fallback, maximum) {
  const value = Number(process.env[name]);
  if (!Number.isInteger(value) || value < 1) return fallback;
  return Math.min(value, maximum);
}

function getConfiguration() {
  return {
    headersTimeoutMs: readPositiveInteger("SLOW_HTTP_HEADERS_TIMEOUT_MS", DEFAULTS.headersTimeoutMs, 120_000),
    requestTimeoutMs: readPositiveInteger("SLOW_HTTP_REQUEST_TIMEOUT_MS", DEFAULTS.requestTimeoutMs, 300_000),
    keepAliveTimeoutMs: readPositiveInteger("SLOW_HTTP_KEEP_ALIVE_TIMEOUT_MS", DEFAULTS.keepAliveTimeoutMs, 120_000),
    socketTimeoutMs: readPositiveInteger("SLOW_HTTP_SOCKET_TIMEOUT_MS", DEFAULTS.socketTimeoutMs, 300_000),
    maxSlowConnectionsPerIp: readPositiveInteger("SLOW_HTTP_MAX_CONNECTIONS_PER_IP", DEFAULTS.maxSlowConnectionsPerIp, 100)
  };
}

function normalizeIp(ip) {
  if (!ip) return "unknown";
  if (ip === "::1") return "127.0.0.1";
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

function createState(configuration) {
  return {
    configuration,
    sockets: new Map(),
    totalDetected: 0,
    totalClosed: 0,
    totalLimitExceeded: 0,
    byIp: {},
    recent: []
  };
}

let state = createState(getConfiguration());

function addRecent(entry) {
  state.recent.unshift(entry);
  state.recent = state.recent.slice(0, 50);
}

function activeForIp(ip) {
  return [...state.sockets.values()].filter((item) => item.ip === ip && !item.completed).length;
}

function toContext(metadata, reason, limitExceeded = false) {
  const closedAt = Date.now();
  return {
    requestId: `slow-http-${metadata.id}`,
    ip: metadata.ip,
    method: null,
    endpoint: "<incomplete HTTP headers>",
    originalUrl: null,
    layer: "Layer 7",
    eventType: "slowloris",
    decision: "drop",
    severity: "critical",
    reason,
    connectionOpenedAt: new Date(metadata.connectedAt).toISOString(),
    connectionDurationMs: closedAt - metadata.connectedAt,
    slowConnectionLimitExceeded: limitExceeded,
    queueWaitMs: 0
  };
}

function recordDrop(metadata, reason, limitExceeded = false) {
  if (!metadata || metadata.completed || metadata.reported) return;

  metadata.reported = true;
  state.totalDetected += 1;
  state.totalClosed += 1;
  if (limitExceeded) state.totalLimitExceeded += 1;

  const stats = state.byIp[metadata.ip] || {
    activeConnections: 0,
    detected: 0,
    closed: 0,
    lastSeenAt: null
  };
  stats.detected += 1;
  stats.closed += 1;
  stats.lastSeenAt = new Date().toISOString();
  state.byIp[metadata.ip] = stats;

  const context = {
    ...toContext(metadata, reason, limitExceeded),
    timestamp: new Date().toISOString()
  };
  addRecent({
    ...context
  });

  const cloudUrl = String(process.env.SLOW_HTTP_CLOUD_URL || "").trim();
  if (!cloudUrl) {
    writeSecurityEvent(context).catch((error) => {
      console.error(`[AvailabilityShield] slow HTTP event persistence failed: ${error.message}`);
    });
  } else {
    sendSlowHttpEvent(context).catch((error) => {
      console.error(`[AvailabilityShield] slow HTTP cloud sync failed: ${error.message}`);
    });
  }
}

function clearSocket(metadata) {
  if (!metadata) return;
  clearTimeout(metadata.headerTimer);
  state.sockets.delete(metadata.socket);
}

function closeSlowSocket(metadata, reason, limitExceeded = false) {
  if (!metadata || metadata.completed) return;

  recordDrop(metadata, reason, limitExceeded);
  metadata.socket.destroy();
}

function refreshActiveByIp() {
  const activeByIp = {};
  for (const metadata of state.sockets.values()) {
    if (!metadata.completed) {
      activeByIp[metadata.ip] = (activeByIp[metadata.ip] || 0) + 1;
    }
  }

  for (const ip of new Set([...Object.keys(state.byIp), ...Object.keys(activeByIp)])) {
    const stats = state.byIp[ip] || { detected: 0, closed: 0, lastSeenAt: null };
    state.byIp[ip] = { ...stats, activeConnections: activeByIp[ip] || 0 };
  }
}

function getSlowHttpSnapshot() {
  refreshActiveByIp();
  const byIp = Object.fromEntries(
    Object.entries(state.byIp).map(([ip, value]) => [ip, { ...value }])
  );

  return {
    activeConnections: [...state.sockets.values()].filter((item) => !item.completed).length,
    totalDetected: state.totalDetected,
    totalClosed: state.totalClosed,
    totalLimitExceeded: state.totalLimitExceeded,
    byIp,
    recent: state.recent.map((item) => ({ ...item })),
    configuration: { ...state.configuration }
  };
}

function resetSlowHttpState() {
  for (const metadata of state.sockets.values()) clearTimeout(metadata.headerTimer);
  state = createState(getConfiguration());
}

function attachSlowHttpGuard(server) {
  const configuration = getConfiguration();
  state.configuration = configuration;

  // Node's built-in limits are a second line of defence. The per-socket timer
  // below also lets the application produce a security event before closing.
  server.headersTimeout = configuration.headersTimeoutMs;
  server.requestTimeout = configuration.requestTimeoutMs;
  server.keepAliveTimeout = configuration.keepAliveTimeoutMs;
  server.timeout = configuration.socketTimeoutMs;

  server.on("connection", (socket) => {
    const metadata = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      socket,
      ip: normalizeIp(socket.remoteAddress),
      connectedAt: Date.now(),
      completed: false,
      reported: false,
      headerTimer: null
    };

    state.sockets.set(socket, metadata);
    socket.once("close", () => clearSocket(metadata));
    const activeConnections = activeForIp(metadata.ip);
    if (activeConnections > configuration.maxSlowConnectionsPerIp) {
      closeSlowSocket(
        metadata,
        `Slow HTTP connection limit exceeded: more than ${configuration.maxSlowConnectionsPerIp} incomplete-header connections from one source`,
        true
      );
      return;
    }

    metadata.headerTimer = setTimeout(() => {
      closeSlowSocket(
        metadata,
        "Slow HTTP headers detected: request headers were not completed within the configured timeout"
      );
    }, configuration.headersTimeoutMs);

  });

  // The request event fires immediately after Node has parsed complete headers,
  // before Express middleware starts. That keeps normal requests out of the
  // incomplete-header connection count.
  server.prependListener("request", (req) => {
    const metadata = state.sockets.get(req.socket);
    if (!metadata) return;
    metadata.completed = true;
    clearTimeout(metadata.headerTimer);
  });

  server.on("timeout", (socket) => {
    const metadata = state.sockets.get(socket);
    if (metadata && !metadata.completed) {
      closeSlowSocket(
        metadata,
        "Slow HTTP headers detected: socket timed out before request headers were completed"
      );
      return;
    }

    // Adding a server timeout listener disables Node's default automatic
    // destruction, so preserve the normal timeout behaviour for established
    // sockets as well.
    socket.destroy();
  });

  server.on("clientError", (error, socket) => {
    const metadata = state.sockets.get(socket);
    if (metadata && !metadata.completed && error.code === "ERR_HTTP_REQUEST_TIMEOUT") {
      recordDrop(
        metadata,
        "Slow HTTP headers detected: request headers were not completed within the configured timeout"
      );
    }
  });

  return configuration;
}

module.exports = {
  attachSlowHttpGuard,
  getSlowHttpSnapshot,
  resetSlowHttpState,
  getSlowHttpConfiguration: getConfiguration
};
