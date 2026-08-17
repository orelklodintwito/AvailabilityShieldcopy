const axios = require("axios");
const {
  findOneDocument,
  findRecentDocuments,
  insertDocument,
  upsertDocument,
  safeJson
} = require("../../db/database");
const { writeSecurityEvent } = require("../../logs/security-event.service");

const MAX_AGENT_EVENTS = 100;
const MAX_TEXT_LENGTH = 512;
const MAX_AGENTS = 50;

function normalizeAgentId(value) {
  const agentId = String(value || "").trim();
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(agentId)) {
    const error = new Error("agentId must contain 1-64 letters, numbers, dots, underscores or dashes");
    error.code = "INVALID_SLOW_HTTP_AGENT_ID";
    throw error;
  }
  return agentId;
}

function normalizeTimestamp(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) {
    const error = new Error("timestamp must be a valid date");
    error.code = "INVALID_SLOW_HTTP_TIMESTAMP";
    throw error;
  }
  return date.toISOString();
}

function text(value, fallback = "") {
  return typeof value === "string" ? value.slice(0, MAX_TEXT_LENGTH) : fallback;
}

function finiteNonNegative(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.trunc(number) : fallback;
}

function normalizeSlowHttpEvent(agentId, value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    const error = new Error("each slow HTTP event must be an object");
    error.code = "INVALID_SLOW_HTTP_EVENT";
    throw error;
  }

  if (value.eventType && value.eventType !== "slowloris") {
    const error = new Error("slow HTTP eventType must be slowloris");
    error.code = "INVALID_SLOW_HTTP_EVENT_TYPE";
    throw error;
  }

  return {
    agentId,
    requestId: text(value.requestId, null),
    ip: text(value.ip || value.sourceIp, null),
    method: null,
    endpoint: text(value.endpoint, "<incomplete HTTP headers>"),
    originalUrl: null,
    layer: "Layer 7",
    eventType: "slowloris",
    decision: "drop",
    severity: value.severity === "high" ? "high" : "critical",
    reason: text(value.reason, "Slow HTTP headers detected"),
    connectionOpenedAt: value.connectionOpenedAt ? normalizeTimestamp(value.connectionOpenedAt) : null,
    connectionDurationMs: finiteNonNegative(value.connectionDurationMs),
    slowConnectionLimitExceeded: value.slowConnectionLimitExceeded === true,
    queueWaitMs: 0,
    timestamp: normalizeTimestamp(value.timestamp)
  };
}

function outboundConfiguration() {
  const baseUrl = String(process.env.SLOW_HTTP_CLOUD_URL || "").trim().replace(/\/$/, "");
  const token = String(process.env.SLOW_HTTP_AGENT_TOKEN || "").trim();
  const agentId = String(process.env.SLOW_HTTP_AGENT_ID || "").trim();

  if (!baseUrl || !token || !agentId) return null;

  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    return null;
  }

  if (!/^https?:$/.test(url.protocol)) return null;

  return {
    url: `${baseUrl}/__shield/slow-http/events`,
    token,
    agentId: normalizeAgentId(agentId),
    timeoutMs: Math.min(Math.max(Number(process.env.SLOW_HTTP_SYNC_TIMEOUT_MS) || 8_000, 1_000), 30_000)
  };
}

async function sendSlowHttpEvent(event) {
  const configuration = outboundConfiguration();
  if (!configuration) return { sent: false, skipped: true };

  const normalized = normalizeSlowHttpEvent(configuration.agentId, event);
  await axios.post(
    configuration.url,
    { agentId: configuration.agentId, events: [normalized] },
    {
      timeout: configuration.timeoutMs,
      headers: { Authorization: `Bearer ${configuration.token}` },
      validateStatus: (status) => status >= 200 && status < 300
    }
  );

  return { sent: true };
}

async function saveSlowHttpAgentEvents(payload = {}) {
  const agentId = normalizeAgentId(payload.agentId);
  const suppliedEvents = Array.isArray(payload.events)
    ? payload.events
    : payload.event
      ? [payload.event]
      : [];
  const events = suppliedEvents
    .slice(0, MAX_AGENT_EVENTS)
    .map((event) => normalizeSlowHttpEvent(agentId, event));

  if (!events.length) {
    const error = new Error("at least one slow HTTP event is required");
    error.code = "SLOW_HTTP_EVENTS_REQUIRED";
    throw error;
  }

  const existing = await findOneDocument("slow_http_agents", { agentId });
  const totalDetected = finiteNonNegative(existing?.totalDetected) + events.length;
  const totalClosed = finiteNonNegative(existing?.totalClosed) + events.length;
  const latestTimestamp = events.reduce((latest, event) => (
    !latest || event.timestamp > latest ? event.timestamp : latest
  ), null);

  for (const event of events) {
    await insertDocument("slow_http_agent_events", {
      agentId,
      event: safeJson(event),
      timestamp: event.timestamp,
      receivedAt: new Date()
    });
    await writeSecurityEvent(event);
  }

  await upsertDocument("slow_http_agents", { agentId }, {
    agentId,
    lastSeenAt: new Date(),
    lastEventAt: latestTimestamp,
    totalDetected,
    totalClosed
  });

  return { agentId, accepted: events.length, totalDetected, totalClosed };
}

async function getSlowHttpCloudSnapshot(limit = 50) {
  const [agents, records] = await Promise.all([
    findRecentDocuments("slow_http_agents", MAX_AGENTS),
    findRecentDocuments("slow_http_agent_events", Math.min(Math.max(Number(limit) || 50, 1), MAX_AGENT_EVENTS))
  ]);

  return {
    agents: agents.map((agent) => ({
      agentId: agent.agentId,
      lastSeenAt: agent.lastSeenAt || agent.updatedAt || agent.createdAt || null,
      lastEventAt: agent.lastEventAt || null,
      totalDetected: finiteNonNegative(agent.totalDetected),
      totalClosed: finiteNonNegative(agent.totalClosed)
    })),
    cloudEvents: records.map((record) => ({
      id: String(record._id),
      agentId: record.agentId,
      ...(record.event && typeof record.event === "object" ? record.event : {}),
      receivedAt: record.receivedAt || record.createdAt || null
    }))
  };
}

module.exports = {
  sendSlowHttpEvent,
  saveSlowHttpAgentEvents,
  getSlowHttpCloudSnapshot,
  normalizeSlowHttpEvent
};
