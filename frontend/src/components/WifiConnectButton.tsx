'use client'; // ⬅️ keep if using Next.js. Safe to leave in Vite/CRA too.

import React, { useMemo, useState } from 'react';

type Network = {
  ssid: string;
  rssi?: number;        // signal level (node-wifi uses number/string depending OS; we coerce to number on server)
  security?: string;    // e.g., 'wpa2', 'open', etc.
};

type Props = {
  /** Called after a successful /connect so your app can store the chosen SSID */
  onSelected?: (net: Pick<Network, 'ssid'>) => void;
  /** Optional: override localhost base or port if you changed the helper */
  helperBase?: string; // default: 'http://127.0.0.1:5173'
  /** Optional: token your helper expects in `x-helper-token` header */
  token?: string;      // default: 'change-me'
  /** Optional: where to send the user to install the helper if not found */
  downloadUrl?: string; // default: 'https://yourdomain.com/download-helper'
};

export default function WifiConnectButton({
  onSelected,
  helperBase = 'http://127.0.0.1:5173',
  token = process.env.NEXT_PUBLIC_WIFI_HELPER_TOKEN || import.meta?.env?.VITE_WIFI_HELPER_TOKEN || 'change-me',
  downloadUrl = 'https://yourdomain.com/download-helper',
}: Props) {
  const [busy, setBusy] = useState(false);
  const [nets, setNets] = useState<Network[]>([]);
  const [error, setError] = useState<string>('');
  const [open, setOpen] = useState(false);

  const headers = useMemo(
    () => ({
      'x-helper-token': token,
      'content-type': 'application/json',
    }),
    [token]
  );

  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${helperBase}${path}`, { headers, ...init });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(text || `${res.status} ${res.statusText}`);
    }
    return (await res.json()) as T;
  }

  async function hasHelper(): Promise<boolean> {
    try {
      await call<{ ok: boolean }>('/health');
      return true;
    } catch {
      return false;
    }
  }

  const start = async () => {
    setError('');
    setBusy(true);
    try {
      const present = await hasHelper();
      if (!present) {
        setBusy(false);
        // open installer page in new tab (avoid SSR issues)
        if (typeof window !== 'undefined') window.open(downloadUrl, '_blank', 'noopener,noreferrer');
        return;
      }
      const list = await call<Network[]>('/scan');
      // Dedup & sort strongest first
      const unique = Array.from(
        new Map(list.map((n) => [n.ssid || '(hidden)', n])).values()
      ).sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999));
      setNets(unique);
      setOpen(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const connect = async (ssid: string) => {
    const password = typeof window !== 'undefined'
      ? window.prompt(`Password for "${ssid}" (leave blank if open):`, '')
      : '';
    setBusy(true);
    setError('');
    try {
      await call<{ status: string; ssid: string }>('/connect', {
        method: 'POST',
        body: JSON.stringify({ ssid, password: password || undefined }),
      });
      onSelected?.({ ssid });
      setOpen(false);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'inline-block' }}>
      <button onClick={start} disabled={busy} aria-busy={busy}>
        {busy ? 'Working…' : 'Connect Wi-Fi'}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Available Wi-Fi Networks"
          style={{
            border: '1px solid #ddd',
            borderRadius: 8,
            padding: 12,
            marginTop: 10,
            maxWidth: 520,
            boxShadow: '0 4px 10px rgba(0,0,0,0.08)',
            background: '#fff',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ margin: 0 }}>Available Networks</h3>
            <button onClick={() => setOpen(false)} aria-label="Close">✕</button>
          </div>

          {error && <p style={{ color: 'crimson', whiteSpace: 'pre-wrap' }}>{error}</p>}

          <ul style={{ paddingLeft: '1rem', marginTop: 8, marginBottom: 8 }}>
            {nets.map((n, i) => {
              const label = n.ssid || '(hidden)';
              return (
                <li key={`${label}-${n.rssi ?? 'NA'}-${i}`} style={{ margin: '6px 0' }}>
                  <strong>{label}</strong>
                  <small style={{ marginLeft: 8 }}>RSSI {n.rssi ?? '?'}</small>
                  {n.security && <small style={{ marginLeft: 8 }}>{n.security}</small>}
                  <button style={{ marginLeft: 12 }} onClick={() => connect(label)} disabled={busy}>
                    Connect
                  </button>
                </li>
              );
            })}
          </ul>

          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={start} disabled={busy}>Rescan</button>
            <button onClick={() => setOpen(false)} disabled={busy}>Close</button>
          </div>
        </div>
      )}
    </div>
  );
}
