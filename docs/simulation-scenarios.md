# Simulation scenarios

The dashboard shows six explicit scenarios:

- **Normal Traffic**, **HTTP Flood**, **Endpoint Abuse** and **Critical Load** are bounded Layer 7 scenarios run through the Gateway.
- **SYN Flood** and **Slowloris** are local-only Windows exercises. The dashboard displays their PowerShell command but never starts them remotely.

The Simulation Manager accepts `normal`, `http-flood`, `heavy`, `mitigation-demo`, `basic-preservation` and `critical-load`. Critical Load sends exactly 24 requests with four workers: 4 to `/api/basic`, 4 to `/api/search`, and 16 to `/api/export`. Its result records allow, delay, queue, limit and drop counts, response-time average/maximum, queue-wait average/maximum and whether `/api/basic` remained available.

Run Slowloris only after starting the local Gateway. It follows the same
agent-to-cloud model as Layer 4: the sockets and detection remain on Windows,
and only the resulting security event is sent to the cloud dashboard. Configure
the local Gateway process with the cloud URL, an agent ID and the shared token:

```powershell
$env:SLOW_HTTP_CLOUD_URL = "https://availabilityshield-api.onrender.com"
$env:SLOW_HTTP_AGENT_ID = "orel-windows"
$env:SLOW_HTTP_AGENT_TOKEN = "the-same-slow-http-secret-configured-on-Render"
```

Configure that same `SLOW_HTTP_AGENT_TOKEN` on the Render Gateway, but do not
set `SLOW_HTTP_CLOUD_URL` or `SLOW_HTTP_AGENT_ID` there. Then run:

```powershell
npm run sim:slowloris
```

It can only connect to `127.0.0.1:4000`, opens at most 10 sockets (8 by default), sends incomplete HTTP headers in small fragments and ends after a bounded duration. The local Gateway closes incomplete headers at `SLOW_HTTP_HEADERS_TIMEOUT_MS` (8 seconds by default), creates a critical `drop` event with the reason `Slow HTTP headers detected: request headers were not completed within the configured timeout`, and forwards it with Bearer-token authentication. When cloud reporting is configured, the local guard does not write a second copy to MongoDB; the cloud `/__shield/slow-http` endpoint is the single event record and exposes the reporting agents. The Security events page shows the source IP, connection duration and Slowloris reason.

For the SYN exercise, run `npm run sim:tcp-burst` from an elevated Windows PowerShell while the PyDivert agent is monitoring port 4000. No shell command is accepted from the browser.
