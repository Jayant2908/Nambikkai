// Simple in-memory queues per role; batch POST every 200ms
type Role = 'upperLeft'|'upperRight'|'lowerLeft'|'lowerRight';
const QUEUE: Record<Role, Uint8Array[]> = {
  upperLeft: [], upperRight: [], lowerLeft: [], lowerRight: []
};

export function bleEnqueue(role: Role, bytes: Uint8Array) {
  QUEUE[role].push(bytes);
}

let timer: any;
export function startBleBridge(patientId: string, appointmentId: string, testType: string, leg: 'Left'|'Right') {
  if (timer) return;
  const API = import.meta.env.VITE_API_BASE || 'http://localhost:5000';

  timer = setInterval(async () => {
    const items: {role: Role; payloadB64: string; ts: number}[] = [];
    const now = Date.now();

    (Object.keys(QUEUE) as Role[]).forEach(role => {
      const chunks = QUEUE[role];
      if (!chunks.length) return;
      QUEUE[role] = [];
      const total = chunks.reduce((n,c)=>n+c.length,0);
      const buf = new Uint8Array(total);
      let off = 0; for (const c of chunks) { buf.set(c, off); off += c.length; }

      // base64 encode
      const b64 = btoa(String.fromCharCode(...buf));
      items.push({ role, payloadB64: b64, ts: now });
    });

    if (!items.length) return;

    try {
      await fetch(`${API}/api/ble/ingest`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ patientId, appointmentId, testType, leg, items })
      });
    } catch (e) {
      console.error('BLE ingest POST failed', e);
    }
  }, 200);
}

export function stopBleBridge() {
  if (timer) { clearInterval(timer); timer = null; }
}
