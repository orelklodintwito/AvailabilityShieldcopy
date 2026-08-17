import { useState } from "react";
import { Activity, AlertTriangle, FlaskConical, LoaderCircle, Play, Square, Terminal } from "lucide-react";
import { isSimulationActive } from "../hooks/useSimulationController.js";

const scenarios = [
  { id: "normal", label: "Normal Traffic", layer: "Cloud / Layer 7", description: "Small healthy traffic sample", requests: 12, concurrency: 2, paths: ["/health", "/api/basic"], apiScenario: "normal" },
  { id: "syn-flood", label: "SYN Flood", layer: "Local Windows / Layer 4", description: "Local TCP SYN observation with PyDivert", localOnly: true, command: "npm run sim:tcp-burst" },
  { id: "http-flood", label: "HTTP Flood", layer: "Cloud / Layer 7", description: "Bounded burst to basic and search routes", requests: 24, concurrency: 4, paths: ["/api/basic", "/api/search"], apiScenario: "http-flood" },
  { id: "slowloris", label: "Slowloris", layer: "Local Windows / Layer 7", description: "8 partial-header connections to the local Gateway", localOnly: true, command: "npm run sim:slowloris" },
  { id: "endpoint-abuse", label: "Endpoint Abuse", layer: "Cloud / Layer 7", description: "Controlled pressure on heavy endpoints", requests: 24, concurrency: 4, paths: ["/api/search", "/api/report", "/api/export"], apiScenario: "heavy" },
  { id: "critical-load", label: "Critical Load", layer: "Cloud / Layer 7", description: "4 basic + 4 search + 16 export, with 4 workers", requests: 24, concurrency: 4, paths: ["/api/basic", "/api/search", "/api/export"], apiScenario: "critical-load" }
];

const decisionLabels = ["allow", "delay", "queue", "limit", "drop"];

function ResultSummary({ simulation }) {
  if (!simulation?.decisions) return null;
  const basic = simulation.basicEndpoint;
  return <div className="simulation-result-summary">
    <strong>Run results</strong>
    <div className="simulation-result-grid">
      {decisionLabels.map((decision) => <span key={decision}><b>{decision}</b> {simulation.decisions?.[decision] || 0}</span>)}
      <span><b>Average</b> {simulation.averageResponseTime || 0} ms</span>
      <span><b>Maximum</b> {simulation.maximumResponseTime || 0} ms</span>
      <span><b>Avg queue</b> {simulation.averageQueueWaitMs || 0} ms</span>
      <span><b>Max queue</b> {simulation.maximumQueueWaitMs || 0} ms</span>
      {basic?.total > 0 && <span className={basic.available ? "result-good" : "result-bad"}><b>Basic endpoint</b> {basic.successful}/{basic.total} available</span>}
    </div>
  </div>;
}

function SlowHttpTelemetry({ slowHttp }) {
  const sources = Object.entries(slowHttp?.byIp || {}).filter(([, value]) => value.activeConnections || value.closed);
  const agents = slowHttp?.agents || [];
  const cloudDetected = agents.reduce((total, agent) => total + (agent.totalDetected || 0), 0);
  return <section className="slow-http-telemetry" aria-label="Slow HTTP telemetry">
    <div><AlertTriangle size={17} /><strong>Slow HTTP telemetry</strong></div>
    <span>{slowHttp?.activeConnections || 0} active connections</span><span>{slowHttp?.totalClosed || 0} closed</span><span>{slowHttp?.totalDetected || 0} Slowloris alerts</span>
    {sources.length > 0 && <small>Sources: {sources.map(([ip, value]) => `${ip} (${value.activeConnections || 0} active, ${value.closed || 0} closed)`).join(" · ")}</small>}
    {agents.length > 0 && <small>Cloud agents: {agents.map((agent) => `${agent.agentId} (${agent.totalClosed || 0} closed)`).join(" · ")} · {cloudDetected} synced alerts</small>}
  </section>;
}

export default function AttackSimulator({
  simulation,
  adminToken,
  simulationError,
  slowHttp,
  onAdminTokenChange,
  onStart,
  onCancel
}) {
  const [scenarioId, setScenarioId] = useState("normal");
  const [starting, setStarting] = useState(false);
  const running = isSimulationActive(simulation);
  const isProductionBuild = import.meta.env.PROD;
  const selected = scenarios.find((item) => item.id === scenarioId) || scenarios[0];
  const terminal = ["completed", "cancelled", "failed"].includes(simulation?.status);

  const runScenario = async () => {
    if (running || starting || selected.localOnly) return;
    setStarting(true);
    try {
      await onStart({ scenario: selected.apiScenario, requests: selected.requests, concurrency: selected.concurrency, mode: "with-shield" }, adminToken);
    } catch {
      // The controller exposes the readable error in the simulator panel.
    } finally {
      setStarting(false);
    }
  };

  return <section className="panel simulator-panel full-width">
    <div className="panel-title"><div><h2>Controlled Demo Simulator</h2><p>Six explicit scenarios: four bounded Layer 7 demos and two local-only Windows exercises.</p></div><FlaskConical size={20} /></div>
    <p className="simulator-notice">{isProductionBuild ? "Cloud demos are limited to the included Protected App and require the admin token. SYN Flood and Slowloris remain local-only." : "Layer 7 demos use the local Gateway only. SYN Flood and Slowloris are deliberately started from PowerShell, not from the dashboard."}</p>

    <div className="scenario-cards" role="list" aria-label="Simulation scenarios">
      {scenarios.map((item) => <button key={item.id} type="button" role="listitem" className={`scenario-card ${scenarioId === item.id ? "selected" : ""}`} onClick={() => setScenarioId(item.id)} disabled={running || starting}>
        <strong>{item.label}</strong><span>{item.layer}</span><small>{item.description}</small>{item.localOnly && <em>Local-only scenario</em>}
      </button>)}
    </div>

    <div className="simulator-controls">
      {selected.localOnly ? <div className="local-scenario-command"><Terminal size={17} /><div><strong>Run in PowerShell</strong><code>{selected.command}</code></div></div> : <>
        <label><span>Admin token {isProductionBuild ? "(required on Render)" : "(optional locally)"}</span><input type="password" value={adminToken} onChange={(event) => onAdminTokenChange(event.target.value)} placeholder={isProductionBuild ? "Enter SHIELD_ADMIN_TOKEN" : "Optional"} autoComplete="off" disabled={running || starting} /></label>
        <div className="simulator-description"><Activity size={18} /><div><strong>{selected.requests} requests · {selected.concurrency} workers</strong><span>{selected.paths.join(" · ")}</span></div></div>
      </>}
      {running ? <button type="button" className="secondary-button" onClick={onCancel} disabled={simulation.status === "cancelling"}><Square size={16} /> {simulation.status === "cancelling" ? "Cancelling..." : "Cancel simulator"}</button> : !selected.localOnly && <button type="button" className="primary-action" onClick={runScenario} disabled={starting}>{starting ? <LoaderCircle className="spin" size={17} /> : <Play size={17} />}{starting ? "Starting..." : "Run demo"}</button>}
    </div>

    {selected.id === "slowloris" && <SlowHttpTelemetry slowHttp={slowHttp} />}
    {simulationError && <div className="simulator-result error" role="alert">{simulationError}</div>}
    {terminal && simulation.status !== "idle" && <div className="simulator-result">{simulation.status}: {simulation.completed || 0}/{simulation.total || 0} requests<ResultSummary simulation={simulation} /></div>}
    {running && <div className="simulator-progress" role="status">Global simulator active · Progress: {simulation.progress || 0}% · {simulation.completed || 0}/{simulation.total || 0} requests</div>}
  </section>;
}
