// src/lib/useBle.ts
// Make sure you have the Web Bluetooth types installed & loaded:
//   npm i -D @types/web-bluetooth
// and in src/TS/vite-env.d.ts add:
//   /// <reference types="web-bluetooth" />

export type BleConnection = {
  device: BluetoothDevice;
  server: BluetoothRemoteGATTServer;
  control?: BluetoothRemoteGATTCharacteristic;
  data?: BluetoothRemoteGATTCharacteristic;
};

export type BleCallbacks = {
  /** Raw DataView from DATA_CHAR notifications */
  onNotify?: (value: DataView) => void;
  onDisconnect?: () => void;
};

export function makeBleClient(opts: {
  serviceUuid: BluetoothServiceUUID;
  controlCharUuid?: BluetoothCharacteristicUUID;
  dataCharUuid?: BluetoothCharacteristicUUID;
}) {
  const { serviceUuid, controlCharUuid, dataCharUuid } = opts;

  let conn: BleConnection | null = null;

  function ensureBleSupport() {
    if (typeof navigator === 'undefined') {
      throw new Error('Navigator unavailable (SSR). Open this page in a browser.');
    }
    if (!('bluetooth' in navigator)) {
      throw new Error(
        'Web Bluetooth not supported. Use Chrome/Edge over HTTPS (or http://localhost) on a BLE-capable machine.'
      );
    }
  }

  async function requestAndConnect(cb?: BleCallbacks): Promise<BleConnection> {
    ensureBleSupport();

    // Ask user to pick a device that advertises the service
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [serviceUuid] }],
      // Needed so Chrome grants access to the service at connect time
      optionalServices: [serviceUuid],
    });

    device.addEventListener('gattserverdisconnected', () => {
      cb?.onDisconnect?.();
      conn = null;
    });

    const server = await device.gatt!.connect();
    const service = await server.getPrimaryService(serviceUuid);

    let control: BluetoothRemoteGATTCharacteristic | undefined;
    let data: BluetoothRemoteGATTCharacteristic | undefined;

    if (controlCharUuid) {
      control = await service.getCharacteristic(controlCharUuid);
    }

    if (dataCharUuid) {
      data = await service.getCharacteristic(dataCharUuid);
      await data.startNotifications();

      // Listener for notifications
      data.addEventListener('characteristicvaluechanged', (ev: Event) => {
        // TS narrow
        const target = ev.target as BluetoothRemoteGATTCharacteristic;
        if (!target?.value) return;
        cb?.onNotify?.(target.value);
      });
    }

    conn = { device, server, control, data };
    return conn;
  }

  /**
   * Write command bytes to the control characteristic.
   * Accepts Uint8Array; internally coerces to BufferSource for Web Bluetooth.
   * Falls back to writeValueWithoutResponse on platforms that only support it.
   */
  async function write(bytes: Uint8Array): Promise<void> {
    if (!conn?.control) {
        throw new Error('Not connected or control characteristic missing');
    }

    try {
        // Web Bluetooth expects BufferSource; Uint8Array is fine after a cast.
        await conn.control.writeValue(bytes as unknown as BufferSource);
    } catch (err) {
        // Some stacks (e.g., Safari/iOS) provide writeValueWithoutResponse
        const ctrlAny = conn.control as any;
        if (ctrlAny && typeof ctrlAny.writeValueWithoutResponse === 'function') {
        await ctrlAny.writeValueWithoutResponse(bytes);
        } else {
        throw err;
        }
    }
    }


  async function disconnect(): Promise<void> {
    try {
      conn?.server.disconnect();
    } catch {
      // ignore
    } finally {
      conn = null;
    }
  }

  function isConnected(): boolean {
    return !!conn?.server?.connected;
  }

  function currentDeviceName(): string | undefined {
    return conn?.device?.name;
  }

  return { requestAndConnect, write, disconnect, isConnected, currentDeviceName };
}
