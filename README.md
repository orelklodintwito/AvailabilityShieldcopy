# AvailabilityShield

AvailabilityShield is a Layer 7 reverse-proxy protection system with an
optional Windows-only Layer 4 SYN guard. The Gateway classifies requests and
applies rate-limit, delay, queue, drop and alert decisions before forwarding
allowed traffic to the active public target.

## Live services

- GitHub repository: <https://github.com/orelklodintwito/AvailabilityShieldcopy.git>
- Dashboard: <https://availabilityshield-dashboard.onrender.com/>
- Gateway/API: <https://availabilityshield-api.onrender.com/>
- Protected demo app: <https://availabilityshield-protected-app.onrender.com/>
- Health check: <https://availabilityshield-api.onrender.com/__shield/health>

Render hosts the Dashboard, Gateway and Protected App as separate services.
MongoDB Atlas stores request logs, security events, metric snapshots and the
active target configuration. The PyDivert Layer 4 agent runs locally on
Windows and can send its heartbeat, metrics and events to the cloud Gateway.

## Architecture

```text
Client
  |
  v
Layer 7 Gateway (Render)
  |-- rate limit / delay / queue / drop / alert
  v
Active public target (included Protected App or lecturer-supplied site)
  |
  v
MongoDB Atlas + React Dashboard

Windows computer (local only)
  PyDivert Layer 4 SYN guard
  |-- observes local TCP traffic on port 4000
  '-- sends telemetry to the cloud Gateway over HTTPS
```

Layer 4 telemetry synchronization does not make PyDivert inspect every TCP
connection reaching Render. It protects and observes traffic crossing the
Windows computer only.

## Lecturer quick start

1. Open the Dashboard URL above.
2. To run the bounded cloud demo, open **Simulator**, choose a scenario and
   enter the same `SHIELD_ADMIN_TOKEN` configured on the Render Gateway.
3. To protect a lecturer-supplied public site, open **Settings**, enter its
   public `http://` or `https://` URL, enter the admin token, click **Check
   target**, and then click **Save target**.
4. Send requests through the Gateway URL, not directly to the target. For
   example, if the target exposes `/products`, open:
   `https://availabilityshield-api.onrender.com/products`.
5. Inspect **Traffic Monitor**, **Alerts**, **Mitigation**, **Queue** and
   **Reports** for the resulting decisions and metrics.

### Website admin token

When the website requests an admin token, use:

```text
AvailabilityShieldDemo2026!
```

The cloud Simulator is restricted to the included Protected App and is
rejected when an external target is active.

## Dashboard views

- **Dashboard** — overall protection status and current traffic health.
- **Alerts** — warnings and high-severity security events.
- **Traffic Monitor** — request counts, status codes, decisions and latency.
- **Mitigation** — allow, delay, queue and drop activity.
- **Policies** — active Layer 7 endpoint classifications and rate limits.
- **Queue** — heavy-request queue and wait-time telemetry.
- **Layer 4** — PyDivert health, SYN counters, sources and events.
- **Reports** — JSON, CSV and PDF exports.
- **Simulator** — bounded, allow-listed demo scenarios.
- **Settings** — active protected target and reachability check.
- **System Health** — Gateway, database and target health checks.

All Dashboard data is read through the Gateway API. The browser never connects
directly to MongoDB or to the protected target.

## Run locally

Requirements: Node.js 18+, npm, Python 3, PyDivert and Administrator
PowerShell on Windows for Layer 4.

From the repository root:

```powershell
npm run install:all
py -3 -m pip install -r layer4/requirements.txt
npm run dev:all
```

`npm run dev:all` starts:

- Protected App: `http://localhost:3000`
- Gateway/API: `http://localhost:4000`
- React/Vite Dashboard: `http://localhost:5173`
- Windows PyDivert Layer 4 guard (monitor mode)

Run the command from Administrator PowerShell. Keep the terminal open. Press
`Ctrl+C` to stop the stack. If Layer 4 is not required, run these three
commands in separate ordinary terminals instead:

```powershell
npm run dev:app
npm run dev:gateway
npm run dev:frontend
```

Then open <http://localhost:5173>.

### Generate local Layer 4 traffic

With the local Gateway and the Administrator PyDivert process running, open a
second PowerShell window in the repository folder and run:

```powershell
1..5 | ForEach-Object { curl.exe -s http://127.0.0.1:4000/ | Out-Null }
```

This sends five local HTTP requests and creates new TCP connections to port
4000. PyDivert can observe those SYN packets, so the **Layer 4** page can show
updated SYN, allowed and event telemetry. This is a local Layer 4 test only;
it does not send traffic to Render, does not test an external site and does not
create cloud Layer 7 Simulator events.

For the cloud Layer 7 demonstration, use the Dashboard's **Simulator** view.

## Test another public site

The included Protected App is only the default target. To test another site:

1. Open **Settings** in the Dashboard.
2. Enter a public `http://` or `https://` URL.
3. Enter the configured `SHIELD_ADMIN_TOKEN`.
4. Click **Check target**, then **Save target**.
5. Send traffic to the Gateway URL, not directly to the target.
6. Inspect **Traffic Monitor**, **Mitigation**, **Alerts**, **Queue** and
   **Reports**.

The target does not need AvailabilityShield code. It must be publicly
reachable from Render and accept ordinary server-to-server HTTP(S) requests.
Private networks, `localhost`, local IP addresses and targets requiring a
browser login are outside the supported production demo flow.

Example checks:

```powershell
Invoke-RestMethod https://availabilityshield-api.onrender.com/__shield/health
Invoke-RestMethod https://availabilityshield-api.onrender.com/__shield/target
Invoke-WebRequest https://availabilityshield-api.onrender.com/
```

## Wireshark evidence

Capture on the active network adapter and the Npcap Loopback Adapter when
testing both layers. Use these Wireshark display filters:

```text
Cloud HTTPS traffic:
tcp.port == 443

Local Layer 4 SYN traffic:
tcp.dstport == 4000 && tcp.flags.syn == 1 && tcp.flags.ack == 0
```

Save one capture containing all required scenarios as
`AvailabilityShield-final-capture.pcapng`. HTTPS payloads appear as TCP/TLS;
their application content is encrypted.

## Validation

With the local Protected App and Gateway running:

```powershell
npm run build
npm run lint
npm test
npm run validate:all
```

`validate:all` runs frontend tests, ESLint, the production build, Layer 4
policy checks, cloud Layer 4 persistence checks and backend scenarios. Actual
PyDivert packet enforcement still requires Windows Administrator privileges.

## Simulator safety

The Simulator uses an allow-listed scenario set. Cloud mode is limited to the
included Protected App, at most 24 requests and a maximum concurrency of 4.
It cannot run against an external target and must not be used to load-test a
third-party site. The run is owned by the Gateway, so changing Dashboard views
or refreshing the browser does not cancel it. A Render service restart ends an
in-memory run.

## Deployment notes

Render Free can sleep after inactivity. Set these values in the Render Gateway
service without committing secrets:

- `MONGODB_URI`
- `MONGODB_DB_NAME=availabilityshield`
- `SHIELD_ADMIN_TOKEN`
- `FRONTEND_ORIGIN`
- `LAYER4_AGENT_TOKEN` (only when using cloud Layer 4 telemetry)

For the Windows agent, use the same Layer 4 token:

```powershell
$env:LAYER4_GATEWAY_URL = "https://availabilityshield-api.onrender.com"
$env:LAYER4_AGENT_ID = "orel-windows"
$env:LAYER4_AGENT_TOKEN = "the-private-token-configured-in-Render"
$env:LAYER4_SYNC_INTERVAL_SECONDS = "5"
npm run dev:layer4
```

See [docs/deployment-render.md](docs/deployment-render.md),
[docs/architecture.md](docs/architecture.md),
[docs/user-guide.md](docs/user-guide.md),
[docs/api.md](docs/api.md),
[docs/testing.md](docs/testing.md) and
[docs/demo-plan.md](docs/demo-plan.md) for more detail.
