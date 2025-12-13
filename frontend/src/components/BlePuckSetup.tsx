'use client';
import React, { useEffect, useMemo, useState } from 'react';
import { makeBleClient } from '@/lib/useBle';
import { bleEnqueue, startBleBridge, stopBleBridge } from '@/lib/bleBridge';

// ✅ Real UUIDs from your device
export const SERVICE_UUID      = '326a9000-85cb-9195-d9dd-464cfbbae75a';
export const CONTROL_CHAR_UUID = '326a9001-85cb-9195-d9dd-464cfbbae75a';
export const DATA_CHAR_UUID    = '326a9006-85cb-9195-d9dd-464cfbbae75a';

type Role = 'upperLeft' | 'upperRight' | 'lowerLeft' | 'lowerRight';
type PuckConn = { role: Role; name?: string; connected: boolean };

export default function BlePuckSetup({
  patientId,
  appointmentId,
  testType,         // e.g. 'rangeOfMotion'
  leg,              // 'Left' | 'Right'
  autoStartBridge = true,
  onReady,          // fired when all four are connected
}: {
  patientId: string;
  appointmentId: string;
  testType: string;
  leg: 'Left' | 'Right';
  autoStartBridge?: boolean;
  onReady?: (connections: Record<Role, PuckConn>) => void;
}) {
  const [conns, setConns] = useState<Record<Role, PuckConn>>({
    upperLeft:  { role: 'upperLeft',  connected: false },
    upperRight: { role: 'upperRight', connected: false },
    lowerLeft:  { role: 'lowerLeft',  connected: false },
    lowerRight: { role: 'lowerRight', connected: false },
  });

  const [bridgeOn, setBridgeOn] = useState(false);

  // one BLE client per role
  const clients = useMemo(() => {
    const make = () =>
      makeBleClient({
        serviceUuid: SERVICE_UUID,
        controlCharUuid: CONTROL_CHAR_UUID,
        dataCharUuid: DATA_CHAR_UUID,
      });
    return {
      upperLeft: make(),
      upperRight: make(),
      lowerLeft: make(),
      lowerRight: make(),
    };
  }, []);

  // keep the bridge aligned with patient/appointment/test/leg when these props change
  useEffect(() => {
    if (!bridgeOn) return;
    stopBleBridge();
    startBleBridge(String(patientId), String(appointmentId), String(testType), leg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId, appointmentId, testType, leg]);

  const parseBytes = (dv: DataView): Uint8Array => {
    // If your puck sends text, you could decode & re-encode; binary-safe default below
    return new Uint8Array(dv.buffer.slice(0));
  };

  function maybeStartBridge() {
    if (!autoStartBridge || bridgeOn) return;
    const anyConnected = Object.values(conns).some(c => c.connected);
    if (anyConnected) {
      startBleBridge(String(patientId), String(appointmentId), String(testType), leg);
      setBridgeOn(true);
    }
  }

  async function connect(role: Role) {
    try {
      const client = clients[role];
      const res = await client.requestAndConnect({
        onNotify: (dv) => {
          const bytes = parseBytes(dv);
          bleEnqueue(role, bytes); // push straight to backend bridge
        },
        onDisconnect: () => {
          setConns(prev => ({ ...prev, [role]: { role, connected: false } }));
        },
      });

      setConns(prev => {
        const next = { ...prev, [role]: { role, connected: true, name: res.device.name || '(unnamed)' } };
        const allUp = Object.values(next).every(c => c.connected);
        if (allUp) onReady?.(next);
        return next;
      });

      // start bridge once at least one is connected (if opted in)
      maybeStartBridge();
    } catch (e: any) {
      alert(e.message || 'BLE connect failed');
    }
  }

  async function disconnect(role: Role) {
    try {
      await clients[role].disconnect();
    } finally {
      setConns(prev => {
        const next = { ...prev, [role]: { role, connected: false } };
        const anyLeft = Object.values(next).some(c => c.connected);
        if (!anyLeft) {
          stopBleBridge();
          setBridgeOn(false);
        }
        return next;
      });
    }
  }

  async function broadcastStart() {
    // start BLE streaming on devices (command 0x01) and ensure bridge is on
    const cmd = new Uint8Array([1]);
    await Promise.all(
      (Object.entries(clients) as [Role, ReturnType<typeof makeBleClient>][]).map(async ([r, c]) => {
        if (conns[r].connected) await c.write(cmd); // pass Uint8Array
      })
    );
    if (!bridgeOn) {
      startBleBridge(String(patientId), String(appointmentId), String(testType), leg);
      setBridgeOn(true);
    }
  }

  async function broadcastStop() {
    const cmd = new Uint8Array([0]);
    await Promise.all(
      (Object.entries(clients) as [Role, ReturnType<typeof makeBleClient>][]).map(async ([r, c]) => {
        if (conns[r].connected) await c.write(cmd); // pass Uint8Array
      })
    );
    stopBleBridge();
    setBridgeOn(false);
  }

  // 🔗 Programmatic control from RunTest via window events
  useEffect(() => {
    const onStart = (e: Event) => {
      const { patientId, appointmentId, testType, leg, roles, command } =
        (e as CustomEvent).detail || {};

      // start bridge for this session
      startBleBridge(String(patientId), String(appointmentId), String(testType), leg);
      setBridgeOn(true);

      const cmd = new Uint8Array([Number.isFinite(command) ? command : 1]);
      (roles as Role[] || ['upperLeft','upperRight','lowerLeft','lowerRight']).forEach(async (r) => {
        if (conns[r]?.connected) {
          try { await clients[r].write(cmd); } catch {}
        }
      });
    };

    const onStop = (e: Event) => {
      const { roles, command } = (e as CustomEvent).detail || {};
      const cmd = new Uint8Array([Number.isFinite(command) ? command : 0]);
      (roles as Role[] || ['upperLeft','upperRight','lowerLeft','lowerRight']).forEach(async (r) => {
        if (conns[r]?.connected) {
          try { await clients[r].write(cmd); } catch {}
        }
      });
      stopBleBridge();
      setBridgeOn(false);
    };

    window.addEventListener('ble:start', onStart as EventListener);
    window.addEventListener('ble:stop', onStop as EventListener);
    return () => {
      window.removeEventListener('ble:start', onStart as EventListener);
      window.removeEventListener('ble:stop', onStop as EventListener);
    };
  }, [clients, conns]); // rebind if connections/clients change

  const roles: Role[] = ['upperLeft', 'upperRight', 'lowerLeft', 'lowerRight'];

  return (
    <div className="border border-gray-200 dark:border-gray-800 rounded-lg p-4">
      <h3 className="font-medium mb-2">BLE Puck Setup (no helper)</h3>
      <p className="text-xs text-gray-500 mb-3">
        Pair each puck. Browser will show a chooser filtered by your service UUID.
      </p>

      <div className="grid grid-cols-2 gap-3">
        {roles.map(role => {
          const c = conns[role];
          return (
            <div key={role} className="border rounded p-3">
              <div className="text-sm font-medium capitalize">{role.replace(/([A-Z])/g, ' $1')}</div>
              <div className="text-xs text-gray-500">
                {c.connected ? `Connected: ${c.name ?? ''}` : 'Not connected'}
              </div>
              <div className="mt-2 flex gap-2">
                <button
                  className="px-2 py-1 text-white rounded bg-blue-600 disabled:opacity-50"
                  onClick={() => connect(role)}
                  disabled={c.connected}
                >
                  Connect
                </button>
                <button
                  className="px-2 py-1 rounded border"
                  onClick={() => disconnect(role)}
                  disabled={!c.connected}
                >
                  Disconnect
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex gap-2 items-center">
        <button
          className="px-3 py-1 rounded bg-green-600 text-white disabled:opacity-50"
          onClick={broadcastStart}
          disabled={!Object.values(conns).some(c => c.connected)}
        >
          Start All
        </button>
        <button
          className="px-3 py-1 rounded border"
          onClick={broadcastStop}
          disabled={!Object.values(conns).some(c => c.connected)}
        >
          Stop All
        </button>

        <span className="ml-3 text-xs text-gray-500">
          Bridge: {bridgeOn ? <span className="text-green-600">ON</span> : <span className="text-amber-600">OFF</span>}
        </span>
      </div>
    </div>
  );
}
