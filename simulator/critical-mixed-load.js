const { createHttpClient } = require("./utils/http-client");
const { runMixedConcurrentScenario } = require("./utils/scenario-runner");

const target = process.env.TARGET || "http://localhost:4000";
const client = createHttpClient(target);

async function main() {
  console.log("\n=== Scenario: Critical Mixed Load ===");

  const requests = [
    ...Array(4).fill("/api/basic"),
    ...Array(4).fill("/api/search"),
    ...Array(16).fill("/api/export")
  ];

  await runMixedConcurrentScenario({
    name: "Critical Load: protected basic traffic with heavy endpoint pressure",
    client,
    requests,
    concurrency: 4
  });
}

main();
