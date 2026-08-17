process.env.MONGODB_URI = "";

const cloud = require("../src/gateway/security/slow-http-cloud.service");
const { getRecentSecurityEvents } = require("../src/logs/security-event.service");

async function main() {
  const timestamp = new Date().toISOString();
  const saved = await cloud.saveSlowHttpAgentEvents({
    agentId: "validation-slow-http-agent",
    events: [{
      requestId: "slow-http-validation-1",
      ip: "127.0.0.1",
      endpoint: "<incomplete HTTP headers>",
      eventType: "slowloris",
      decision: "drop",
      severity: "critical",
      reason: "Slow HTTP headers detected: request headers were not completed within the configured timeout",
      connectionOpenedAt: timestamp,
      connectionDurationMs: 8000,
      timestamp
    }]
  });
  const snapshot = await cloud.getSlowHttpCloudSnapshot();
  const events = await getRecentSecurityEvents();
  const agent = snapshot.agents.find((item) => item.agentId === "validation-slow-http-agent");
  const event = events.find((item) => item.requestId === "slow-http-validation-1");

  const checks = [
    ["Slow HTTP agent event is persisted", saved.accepted === 1 && snapshot.cloudEvents.length === 1],
    ["Slow HTTP agent totals are exposed", agent?.totalDetected === 1 && agent?.totalClosed === 1],
    ["Slow HTTP event is visible in dashboard events", event?.eventType === "slowloris" && event?.decision === "drop" && event?.agentId === "validation-slow-http-agent"]
  ];

  for (const [name, passed] of checks) console.log(`${passed ? "PASS" : "FAIL"} - ${name}`);
  if (checks.some(([, passed]) => !passed)) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
