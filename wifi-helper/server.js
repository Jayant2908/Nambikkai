// package.json: { "type": "module", ... }
import express from 'express';
import cors from 'cors';
import wifi from 'node-wifi';

const PORT = 5173;                         // fixed localhost port
const TOKEN = process.env.WIFI_HELPER_TOKEN || 'change-me'; // rotate per install

wifi.init({ iface: null }); // auto-detect Wi-Fi interface

const app = express();
app.use(express.json());

// Allow only your cloud origin(s)
app.use(cors({ origin: ['https://yourdomain.com'], methods: ['GET','POST'] }));

// Simple auth so random sites can't call it
app.use((req, res, next) => {
  if (req.headers['x-helper-token'] !== TOKEN) return res.status(401).json({ error: 'unauthorized' });
  next();
});

app.get('/health', (_req, res) => res.json({ ok: true }));

app.get('/scan', async (_req, res) => {
  try {
    const nets = await wifi.scan();
    res.json(nets.map(n => ({ ssid: n.ssid, rssi: n.signal_level, security: n.security })));
  } catch (e) { res.status(500).json({ error: String(e) }); }
});

app.post('/connect', async (req, res) => {
  const { ssid, password } = req.body || {};
  if (!ssid) return res.status(400).json({ error: 'ssid required' });
  try {
    await wifi.connect({ ssid, password: password || undefined }); // open networks: omit password
    res.json({ status: 'connecting', ssid });
  } catch (e) { res.status(500).json({ error: String(e) }); }
});

app.post('/disconnect', async (_req, res) => {
  try { await wifi.disconnect(); res.json({ status: 'disconnected' }); }
  catch (e) { res.status(500).json({ error: String(e) }); }
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Wi-Fi helper on http://127.0.0.1:${PORT}`);
});
