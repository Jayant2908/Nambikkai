// backend/src/routes/ble.ts
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { spawn } from 'child_process';

const router = Router();
const DATA_ROOT = path.join(process.cwd(), 'data', 'ble');

function ensureDir(p: string) {
  fs.mkdirSync(p, { recursive: true });
}

function filePath(appointmentId: string, testType: string, leg: 'Left'|'Right', role: string) {
  const dir = path.join(DATA_ROOT, appointmentId);
  ensureDir(dir);
  return path.join(dir, `${testType}-${leg}-${role}.raw`);
}

// 1) Ingest batches (called every ~200ms)
router.post('/ingest', async (req, res) => {
  const { patientId, appointmentId, testType, leg, items } = req.body || {};
  if (!patientId || !appointmentId || !testType || !leg || !Array.isArray(items)) {
    return res.status(400).json({ error: 'invalid payload' });
  }

  try {
    for (const it of items) {
      const { role, payloadB64 } = it;
      const buf = Buffer.from(payloadB64, 'base64');
      fs.appendFileSync(filePath(String(appointmentId), String(testType), leg, role), buf);
    }
    res.json({ ok: true });
  } catch (e:any) {
    console.error('ingest error', e);
    res.status(500).json({ error: 'ingest_failed' });
  }
});

// 2) Finalize (stop for that test/leg), run python to create CSVs/metrics
router.post('/finalize', async (req, res) => {
  const { patientId, appointmentId, testType, leg } = req.body || {};
  if (!patientId || !appointmentId || !testType || !leg) {
    return res.status(400).json({ error: 'invalid payload' });
  }

  // Paths for all 4 roles
  const roles = ['upperLeft','upperRight','lowerLeft','lowerRight'] as const;
  const rawPaths = roles.map(r => filePath(String(appointmentId), String(testType), leg, r));
  // Decide CSV output paths:
  const outDir = path.join(DATA_ROOT, String(appointmentId));
  const csvOut = path.join(outDir, `${testType}-${leg}.csv`);

  // Call your existing python runner
  // (Adapt args to your puck_runner.py expectations)
  const py = spawn('python', [
    path.join(process.cwd(), 'backend', 'puck_runner.py'),
    '--test', String(testType),
    '--leg', String(leg),
    '--upperLeft', rawPaths[0],
    '--upperRight', rawPaths[1],
    '--lowerLeft', rawPaths[2],
    '--lowerRight', rawPaths[3],
    '--out', csvOut
  ], { cwd: process.cwd() });

  let stdout = ''; let stderr = '';
  py.stdout.on('data', d => stdout += d.toString());
  py.stderr.on('data', d => stderr += d.toString());

  py.on('close', code => {
    if (code !== 0) {
      console.error('puck_runner failed', { code, stderr });
      return res.status(500).json({ error: 'analysis_failed', stderr });
    }
    // Return what your frontend expects:
    return res.json({
      ok: true,
      csvFile: path.relative(process.cwd(), csvOut),
      // optionally include metrics parsed by python, or parse here if python prints JSON
      // metrics: ...
    });
  });
});

export default router;
