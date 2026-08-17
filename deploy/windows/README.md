# Windows staging/production startup

1. Copy `.env.production.example` to `.env.production` and replace the domain.
2. Create the persistent directories:

   ```powershell
   New-Item -ItemType Directory -Force C:\ProgramData\AvailabilityShield\data
   New-Item -ItemType Directory -Force C:\ProgramData\AvailabilityShield\logs\layer4
   ```

3. Install Node dependencies and build the frontend:

   ```powershell
   npm run install:all
   npm run build
   npm install -g pm2
   ```

4. Start the Node services with PM2:

   ```powershell
   npm run start:production
   pm2 save
   ```

5. In a separate elevated PowerShell window, start Layer 4:

   ```powershell
   $env:LAYER4_GATEWAY_URL = "https://availabilityshield-api.onrender.com"
   $env:LAYER4_AGENT_ID = "orel-windows"
   $env:LAYER4_AGENT_TOKEN = "the-same-secret-configured-on-Render"
   .\deploy\windows\start-layer4.ps1 -Mode enforce
   ```

   The Gateway receives the agent heartbeat, metrics and events over HTTPS and
   the cloud dashboard shows the latest snapshot. Without these three
   `LAYER4_*` values, the packet guard still runs locally but cloud reporting
   remains disabled. Never commit the token.

6. Run the Slowloris demo on the local Gateway and forward only its security
   events to the cloud dashboard. Set these values in the PowerShell window
   that starts the local Gateway (not on the Render service):

   ```powershell
   $env:SLOW_HTTP_CLOUD_URL = "https://availabilityshield-api.onrender.com"
   $env:SLOW_HTTP_AGENT_ID = "orel-windows"
   $env:SLOW_HTTP_AGENT_TOKEN = "the-same-slow-http-secret-configured-on-Render"
   npm run dev:gateway
   ```

   In another PowerShell window, run `npm run sim:slowloris`. The partial
   header sockets stay on `127.0.0.1:4000`; only the resulting critical drop
   events are sent to the cloud. The cloud dashboard then shows the agent,
   source IP, duration and Slowloris alert. Do not configure
   `SLOW_HTTP_CLOUD_URL` on Render, because Render is the event receiver.

Put IIS or another HTTPS reverse proxy in front of the frontend/gateway. Keep ports 3000 and 4000 private; expose only ports 80/443.
