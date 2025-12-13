// src/services/bleApi.ts
export async function finalizeBle(payload: {
  patientId: string;
  appointmentId: string;
  testType: string;
  leg: 'Left' | 'Right';
}) {
  const base = import.meta.env.VITE_API_BASE || 'http://localhost:5000';
  const res = await fetch(`${base}/api/ble/finalize`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`BLE finalize failed: ${res.status}`);
  return res.json();
}
