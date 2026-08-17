const assert = require("assert");
const { spawn } = require("child_process");
const path = require("path");
const axios = require("axios");

const ROOT = path.resolve(__dirname, "..");
const LOCAL_PORT = 4100;
const CLOUD_PORT = 4101;
const TOKEN = "validation-slow-http-token";

function startNode(args, env = {}) {
  const output = [];
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });
  child.stdout.on("data", (chunk) => output.push(chunk.toString()));
  child.stderr.on("data", (chunk) => output.push(chunk.toString()));
  return { process: child, output };
}

async function waitForHealth(port, output) {
  const deadline = Date.now() + 12_000;
  while (Date.now() < deadline) {
    try {
      const response = await axios.get(`http://127.0.0.1:${port}/__shield/health`, { timeout: 500 });
      if (response.status === 200) return;
    } catch {
      // The child Gateway is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Gateway on port ${port} did not start:\n${output.join("")}`);
}

function waitForExit(child, timeoutMs = 5_000) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    const timer = setTimeout(resolve, timeoutMs);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await waitForExit(child);
}

async function main() {
  const common = {
    MONGODB_URI: "",
    MONGODB_DB_NAME: "slow-http-validation",
    SHIELD_ADMIN_TOKEN: "",
    SLOW_HTTP_AGENT_TOKEN: TOKEN,
    SLOW_HTTP_HEADERS_TIMEOUT_MS: "8000"
  };
  const cloud = startNode(["src/gateway/server.js"], {
    ...common,
    PORT: String(CLOUD_PORT),
    GATEWAY_PORT: String(CLOUD_PORT),
    SLOW_HTTP_CLOUD_URL: "",
    SLOW_HTTP_AGENT_ID: ""
  });
  let local;

  try {
    await waitForHealth(CLOUD_PORT, cloud.output);
    local = startNode(["src/gateway/server.js"], {
      ...common,
      PORT: String(LOCAL_PORT),
      GATEWAY_PORT: String(LOCAL_PORT),
      SLOW_HTTP_CLOUD_URL: `http://127.0.0.1:${CLOUD_PORT}`,
      SLOW_HTTP_AGENT_ID: "validation-local-agent",
      SLOW_HTTP_SYNC_TIMEOUT_MS: "8000"
    });
    await waitForHealth(LOCAL_PORT, local.output);

    const unauthenticated = await axios.post(
      `http://127.0.0.1:${CLOUD_PORT}/__shield/slow-http/events`,
      { agentId: "validation-agent", events: [{ eventType: "slowloris" }] },
      { validateStatus: () => true }
    );
    assert.equal(unauthenticated.status, 401);

    const simulation = startNode(["simulator/slowloris.js"], {
      SLOWLORIS_HOST: "127.0.0.1",
      SLOWLORIS_PORT: String(LOCAL_PORT),
      SLOWLORIS_DURATION_MS: "10000"
    });
    await waitForExit(simulation.process, 15_000);
    assert.equal(simulation.process.exitCode, 0, simulation.output.join(""));

    const snapshot = (await axios.get(`http://127.0.0.1:${CLOUD_PORT}/__shield/slow-http`)).data.slowHttp;
    const events = (await axios.get(`http://127.0.0.1:${CLOUD_PORT}/__shield/events?limit=20`)).data.events;
    const agent = snapshot.agents.find((item) => item.agentId === "validation-local-agent");
    const received = snapshot.cloudEvents.filter((item) => item.agentId === "validation-local-agent");
    const dashboardEvents = events.filter((item) => (
      item.agentId === "validation-local-agent"
      && item.eventType === "slowloris"
      && item.decision === "drop"
    ));

    assert.equal(received.length, 8);
    assert.equal(dashboardEvents.length, 8);
    assert.equal(agent?.totalClosed, 8);

    console.log("PASS - Slow HTTP receiver rejects a request without a bearer token");
    console.log("PASS - Local Slowloris closes eight local sockets and syncs eight cloud drop events");
    console.log("PASS - Cloud dashboard APIs expose the Slow HTTP agent and events");
  } finally {
    await stop(local?.process);
    await stop(cloud.process);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
