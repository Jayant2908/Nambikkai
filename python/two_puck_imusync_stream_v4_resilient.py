#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
two_puck_imusync_stream_v4_resilient.py

Purpose
-------
Robust two‑puck live streaming to CSV with:
- IMU+ (corrected ACC, corrected GYRO, QUAT) on both pucks
- Host‑rate join (e.g., 60/75 Hz) with *forward‑fill* (no blanks)
- Auto‑reconnect + watchdog: handles BLE disconnects / stalls and restores streaming
- Windows‑friendly micro‑delays between BLE ops

Compared to v3:
- Adds a background watchdog per puck to detect stalls (no packets for N ms)
- On stall or disconnect, performs a recover(): reconnect → reconfig → resubscribe → restart
- Uses exponential backoff and bounded retries (tunable via CLI)

Example
-------
python two_puck_imusync_stream_v4_resilient.py F9:C8:D6:47:4D:FA C9:D6:28:4C:5D:46 \
  --seconds 30 --out synced_stream.csv --rate 75 --tol-ms 20 \
  --stall-ms 800 --max-retries 8 --backoff0 0.8 --verbose

Notes
-----
* Keep pucks ~30–50 cm from the PC and from eaAch other.
* Windows BLE may still drop packets; this script restarts streams automatically when that happens.
"""

import argparse, csv, time, threading, ctypes, sys, math
from collections import deque
from typing import Deque, Tuple, Optional

from mbientlab.metawear import MetaWear, libmetawear, parse_value
from mbientlab.metawear.cbindings import (
    LedPattern, LedPreset, LedColor,
    SensorFusionMode, SensorFusionAccRange, SensorFusionGyroRange, SensorFusionData,
    FnVoid_VoidP_DataP
)

# ---- Tunables (can also be set via CLI where applicable) ----
CALIB_SECS         = 20          # NDOF calibration per puck
RECONNECT_WAIT_S    = 2.8         # after debug reset
SUB_DELAY_S         = 0.03        # gaps between BLE ops to avoid bursts on Windows
START_STAGGER_S     = 0.6         # stagger sensor_fusion_start between pucks
BUFFER_SECS         = 12          # recent data to keep in RAM per signal (seconds)
ASSUMED_SENSOR_HZ   = 100         # for buffer sizing only
CONN_PARAM_MIN_MS   = 7.5         # requested conn interval (ms). OS may clamp.

def safe_led_blink(board, color, preset=LedPreset.BLINK, delay_ms=None, repeat=None):
    try:
        patt = LedPattern()
        libmetawear.mbl_mw_led_load_preset_pattern(ctypes.byref(patt), preset)
        if delay_ms is not None: patt.delay_time_ms = int(delay_ms)
        if repeat is not None:   patt.repeat_count = int(repeat)
        libmetawear.mbl_mw_led_write_pattern(board, ctypes.byref(patt), color)
        libmetawear.mbl_mw_led_play(board)
    except Exception:
        pass

def safe_led_off(board):
    try:
        libmetawear.mbl_mw_led_stop_and_clear(board)
    except Exception:
        pass

def now_ms() -> int:
    return int(round(time.time() * 1000))

class Puck:
    def __init__(self, mac: str, name: str, stall_ms: int, max_retries: int, backoff0: float, verbose: bool):
        self.mac  = mac
        self.name = name
        self.dev  = MetaWear(mac)
        self.verbose = verbose

        # ring-buffers for received data: (epoch_ms, tuple)
        maxlen = int(ASSUMED_SENSOR_HZ * BUFFER_SECS * 2)
        self.acc_buf:  Deque[Tuple[int, Tuple[float, float, float]]] = deque(maxlen=maxlen)
        self.gyr_buf:  Deque[Tuple[int, Tuple[float, float, float]]] = deque(maxlen=maxlen)
        self.quat_buf: Deque[Tuple[int, Tuple[float, float, float, float]]] = deque(maxlen=maxlen)

        # forward-fill memory: (ts_ms, tuple)
        self.last_acc:  Optional[Tuple[int, Tuple[float, float, float]]] = None
        self.last_gyr:  Optional[Tuple[int, Tuple[float, float, float]]] = None
        self.last_quat: Optional[Tuple[int, Tuple[float, float, float, float]]] = None

        # status
        self.lock = threading.Lock()
        self._acc_cb  = None
        self._gyr_cb  = None
        self._quat_cb = None
        self.connected = False
        self.is_streaming = False
        self.last_rx_ms = 0  # time of last received packet (any channel)

        # watchdog / recovery
        self.stall_ms = stall_ms
        self.max_retries = max_retries
        self.backoff0 = backoff0
        self._recover_lock = threading.Lock()
        self._stop_watchdog = threading.Event()
        self._watchdog_thread = None

        # disconnection event
        self.dev.on_disconnect = self._on_disconnect

    # ---- Connection & recovery ----
    def connect(self):
        if self.verbose: print(f"[{self.name}] Connecting to {self.mac} ...")
        self.dev.connect()
        self.connected = True
        if self.verbose: print(f"[{self.name}] Connected.")
        try:
            libmetawear.mbl_mw_settings_set_connection_parameters(
                self.dev.board, CONN_PARAM_MIN_MS, CONN_PARAM_MIN_MS, 0, 4000
            )
        except Exception:
            pass
        time.sleep(0.6)
        safe_led_off(self.dev.board)
        self.last_rx_ms = now_ms()

    def _on_disconnect(self, status):
        # Called from SDK thread
        self.connected = False
        if self.verbose:
            print(f"[{self.name}] Disconnected (status={status}).")

    def _subscribe_streams(self):
        def on_acc(ctx, data):
            v = parse_value(data); t = int(data.contents.epoch)
            with self.lock:
                tup = (t, (v.x, v.y, v.z))
                self.acc_buf.append(tup)
                self.last_acc = tup
                self.last_rx_ms = now_ms()

        def on_gyr(ctx, data):
            v = parse_value(data); t = int(data.contents.epoch)
            with self.lock:
                tup = (t, (v.x, v.y, v.z))
                self.gyr_buf.append(tup)
                self.last_gyr = tup
                self.last_rx_ms = now_ms()

        def on_quat(ctx, data):
            v = parse_value(data); t = int(data.contents.epoch)
            with self.lock:
                tup = (t, (v.w, v.x, v.y, v.z))
                self.quat_buf.append(tup)
                self.last_quat = tup
                self.last_rx_ms = now_ms()

        self._acc_cb  = FnVoid_VoidP_DataP(on_acc)
        self._gyr_cb  = FnVoid_VoidP_DataP(on_gyr)
        self._quat_cb = FnVoid_VoidP_DataP(on_quat)

        sig_acc  = libmetawear.mbl_mw_sensor_fusion_get_data_signal(self.dev.board, SensorFusionData.CORRECTED_ACC)
        sig_gyr  = libmetawear.mbl_mw_sensor_fusion_get_data_signal(self.dev.board, SensorFusionData.CORRECTED_GYRO)
        sig_quat = libmetawear.mbl_mw_sensor_fusion_get_data_signal(self.dev.board, SensorFusionData.QUATERNION)

        libmetawear.mbl_mw_datasignal_subscribe(sig_acc,  None, self._acc_cb);  time.sleep(SUB_DELAY_S)
        libmetawear.mbl_mw_datasignal_subscribe(sig_gyr,  None, self._gyr_cb);  time.sleep(SUB_DELAY_S)
        libmetawear.mbl_mw_datasignal_subscribe(sig_quat, None, self._quat_cb); time.sleep(SUB_DELAY_S)

        libmetawear.mbl_mw_sensor_fusion_enable_data(self.dev.board, SensorFusionData.CORRECTED_ACC);  time.sleep(SUB_DELAY_S)
        libmetawear.mbl_mw_sensor_fusion_enable_data(self.dev.board, SensorFusionData.CORRECTED_GYRO); time.sleep(SUB_DELAY_S)
        libmetawear.mbl_mw_sensor_fusion_enable_data(self.dev.board, SensorFusionData.QUATERNION);    time.sleep(SUB_DELAY_S)

    def _unsubscribe_streams(self):
        try:
            sig_acc  = libmetawear.mbl_mw_sensor_fusion_get_data_signal(self.dev.board, SensorFusionData.CORRECTED_ACC)
            sig_gyr  = libmetawear.mbl_mw_sensor_fusion_get_data_signal(self.dev.board, SensorFusionData.CORRECTED_GYRO)
            sig_quat = libmetawear.mbl_mw_sensor_fusion_get_data_signal(self.dev.board, SensorFusionData.QUATERNION)
            libmetawear.mbl_mw_datasignal_unsubscribe(sig_acc)
            libmetawear.mbl_mw_datasignal_unsubscribe(sig_gyr)
            libmetawear.mbl_mw_datasignal_unsubscribe(sig_quat)
        except Exception:
            pass
        try:
            libmetawear.mbl_mw_sensor_fusion_clear_enabled_mask(self.dev.board)
        except Exception:
            pass

    def calibrate_ndof(self, seconds=CALIB_SECS):
        if self.verbose: print(f"[{self.name}] Calibrating NDOF for ~{seconds}s (slow rotations & figure-8s).")
        libmetawear.mbl_mw_sensor_fusion_set_mode(self.dev.board, SensorFusionMode.NDOF)
        libmetawear.mbl_mw_sensor_fusion_set_acc_range(self.dev.board,  SensorFusionAccRange._4G)
        libmetawear.mbl_mw_sensor_fusion_set_gyro_range(self.dev.board, SensorFusionGyroRange._1000DPS)
        libmetawear.mbl_mw_sensor_fusion_write_config(self.dev.board)

        sig_q = libmetawear.mbl_mw_sensor_fusion_get_data_signal(self.dev.board, SensorFusionData.QUATERNION)
        dummy = FnVoid_VoidP_DataP(lambda ctx, d: None)
        libmetawear.mbl_mw_datasignal_subscribe(sig_q, None, dummy)
        libmetawear.mbl_mw_sensor_fusion_enable_data(self.dev.board, SensorFusionData.QUATERNION)
        libmetawear.mbl_mw_sensor_fusion_start(self.dev.board)
        time.sleep(seconds)
        libmetawear.mbl_mw_sensor_fusion_stop(self.dev.board)
        libmetawear.mbl_mw_datasignal_unsubscribe(sig_q)
        libmetawear.mbl_mw_sensor_fusion_clear_enabled_mask(self.dev.board)

    def configure_imup(self):
        libmetawear.mbl_mw_sensor_fusion_set_mode(self.dev.board, SensorFusionMode.IMU_PLUS)
        libmetawear.mbl_mw_sensor_fusion_set_acc_range(self.dev.board,  SensorFusionAccRange._4G)
        libmetawear.mbl_mw_sensor_fusion_set_gyro_range(self.dev.board, SensorFusionGyroRange._1000DPS)
        libmetawear.mbl_mw_sensor_fusion_write_config(self.dev.board)

    def start_stream(self):
        libmetawear.mbl_mw_sensor_fusion_start(self.dev.board)
        self.is_streaming = True
        self.last_rx_ms = now_ms()
        if self.verbose: print(f"[{self.name}] Streaming started.")

    def stop_stream(self):
        try:
            libmetawear.mbl_mw_sensor_fusion_stop(self.dev.board)
        except Exception:
            pass
        self.is_streaming = False

    def recover(self) -> bool:
        """
        Try to recover from disconnect/stall. Returns True if streaming is healthy after recovery.
        """
        if not self._recover_lock.acquire(blocking=False):
            # Another recovery in progress
            return False

        try:
            if self.verbose:
                print(f"[{self.name}] Recovering stream...")

            # Best-effort stop/unsub
            self.stop_stream()
            self._unsubscribe_streams()
            time.sleep(0.2)

            # Try reconnect cycles
            for attempt in range(self.max_retries):
                try:
                    if not self.connected:
                        # Hard reset & reconnect path (safer after Windows stalls)
                        done = threading.Event()
                        self.dev.on_disconnect = lambda s: done.set()
                        try:
                            libmetawear.mbl_mw_debug_reset(self.dev.board)
                            done.wait(timeout=8.0)
                        except Exception:
                            pass
                        time.sleep(RECONNECT_WAIT_S)
                        self.connect()
                    else:
                        # still connected but stalled: soft re-init
                        pass

                    # Re-configure & subscribe fresh
                    self.configure_imup(); time.sleep(0.2)
                    self._subscribe_streams(); time.sleep(0.2)
                    self.start_stream()

                    # Wait briefly for packets to arrive
                    ok = self.wait_for_packets(timeout_s=2.5)
                    if ok:
                        if self.verbose: print(f"[{self.name}] Recovery successful on attempt {attempt+1}.")
                        return True

                except Exception as e:
                    if self.verbose:
                        print(f"[{self.name}] Recover attempt {attempt+1} failed: {e}")

                # Exponential backoff
                backoff = self.backoff0 * (2 ** attempt)
                time.sleep(min(backoff, 6.0))

            if self.verbose:
                print(f"[{self.name}] Recovery failed after {self.max_retries} attempts.")
            return False

        finally:
            self._recover_lock.release()

    def wait_for_packets(self, timeout_s=2.0) -> bool:
        start = time.perf_counter()
        start_rx = self.last_rx_ms
        while time.perf_counter() - start < timeout_s:
            if self.last_rx_ms != start_rx:
                return True
            time.sleep(0.03)
        return False

    def start_watchdog(self):
        self._stop_watchdog.clear()
        self._watchdog_thread = threading.Thread(target=self._watchdog_loop, daemon=True)
        self._watchdog_thread.start()

    def stop_watchdog(self):
        self._stop_watchdog.set()
        if self._watchdog_thread is not None:
            self._watchdog_thread.join(timeout=1.0)

    def _watchdog_loop(self):
        # Periodically checks for stalls/disconnects and triggers recovery
        while not self._stop_watchdog.is_set():
            time.sleep(0.25)
            stalled = (now_ms() - self.last_rx_ms) > self.stall_ms
            if (not self.connected) or stalled:
                if self.verbose:
                    reason = "disconnect" if not self.connected else f"stall>{self.stall_ms}ms"
                    print(f"[{self.name}] Watchdog: {reason} detected → recover()")
                self.recover()


def nearest_within(buf: Deque[Tuple[int, Tuple]], target_ms: int, tol_ms: int) -> Tuple[Optional[int], Optional[Tuple]]:
    """
    Return (pkt_ts_ms, values) for the element whose timestamp is nearest to target_ms
    within tol_ms, else (None, None). Iterate from newest for speed.
    """
    best_dt = None
    best_pair = None
    for ts, val in reversed(buf):
        dt = abs(ts - target_ms)
        if best_dt is not None and ts < target_ms - tol_ms and dt > best_dt:
            break
        if dt <= tol_ms and (best_dt is None or dt < best_dt):
            best_dt = dt
            best_pair = (ts, val)
        if ts < target_ms - tol_ms - 50:
            break
    return best_pair if best_pair is not None else (None, None)


def primed(p1: Puck, p2: Puck) -> bool:
    with p1.lock, p2.lock:
        return (len(p1.acc_buf) > 0 and len(p1.gyr_buf) > 0 and len(p1.quat_buf) > 0 and
                len(p2.acc_buf) > 0 and len(p2.gyr_buf) > 0 and len(p2.quat_buf) > 0)


def run_stream(mac1: str, mac2: str, seconds: int, out_csv: str,
               rate_hz: int, tol_ms: int, prime_timeout_s: float,
               stall_ms: int, max_retries: int, backoff0: float, verbose: bool):
    p1 = Puck(mac1, "PUCK1", stall_ms, max_retries, backoff0, verbose)
    p2 = Puck(mac2, "PUCK2", stall_ms, max_retries, backoff0, verbose)

    # Initial connect & clean reset
    p1.connect(); p2.connect()
    if verbose: print("[INFO] Resetting both boards for a clean start...")
    # Full reset helps clear previous state
    for p in (p1, p2):
        try:
            done = threading.Event()
            p.dev.on_disconnect = lambda s: done.set()
            libmetawear.mbl_mw_debug_reset(p.dev.board)
            done.wait(timeout=8.0)
        except Exception:
            pass
        time.sleep(RECONNECT_WAIT_S)
        p.connect()

    # Calibrate NDOF
    p1.calibrate_ndof(CALIB_SECS)
    p2.calibrate_ndof(CALIB_SECS)

    # Configure + subscribe
    p1.configure_imup(); time.sleep(0.2); p1._subscribe_streams(); time.sleep(0.2)
    p2.configure_imup(); time.sleep(0.2); p2._subscribe_streams(); time.sleep(0.2)

    # Start streams (staggered)
    if verbose: print(f"[INFO] Streaming (IMU+) for ~{seconds}s at host rate {rate_hz} Hz (tol {tol_ms} ms).")
    p1.start_stream(); time.sleep(START_STAGGER_S); p2.start_stream()

    # Start watchdogs
    p1.start_watchdog(); p2.start_watchdog()

    # Prime: wait until we have at least one sample from each channel (or timeout)
    if verbose: print("[INFO] Waiting to prime all channels before writing...")
    deadline = time.perf_counter() + prime_timeout_s if prime_timeout_s > 0 else None
    while not primed(p1, p2):
        time.sleep(0.02)
        if deadline is not None and time.perf_counter() > deadline:
            if verbose: print("[WARN] Prime timeout reached; proceeding (forward-fill will ensure complete rows).")
            break

    # Timed write loop
    period = 1.0 / float(rate_hz)
    t_end = time.perf_counter() + seconds
    next_tick = time.perf_counter()

    header = [
        "common_ts_ms",
        "P1_ACC_ts","P1_AX","P1_AY","P1_AZ",
        "P1_GYR_ts","P1_GX","P1_GY","P1_GZ",
        "P1_QUAT_ts","P1_QW","P1_QX","P1_QY","P1_QZ",
        "P2_ACC_ts","P2_AX","P2_AY","P2_AZ",
        "P2_GYR_ts","P2_GX","P2_GY","P2_GZ",
        "P2_QUAT_ts","P2_QW","P2_QX","P2_QY","P2_QZ",
    ]

    rows = 0
    ffills = 0

    with open(out_csv, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)

        try:
            while time.perf_counter() < t_end:
                now = time.perf_counter()
                if now < next_tick:
                    time.sleep(next_tick - now)
                next_tick += period

                common_ts_ms = now_ms()

                with p1.lock:
                    p1_acc_ts,  p1_acc  = nearest_within(p1.acc_buf,  common_ts_ms, tol_ms)
                    p1_gyr_ts,  p1_gyr  = nearest_within(p1.gyr_buf,  common_ts_ms, tol_ms)
                    p1_quat_ts, p1_quat = nearest_within(p1.quat_buf, common_ts_ms, tol_ms)
                    if p1_acc is None and p1.last_acc is not None:
                        p1_acc_ts, p1_acc = p1.last_acc; ffills += 1
                    if p1_gyr is None and p1.last_gyr is not None:
                        p1_gyr_ts, p1_gyr = p1.last_gyr; ffills += 1
                    if p1_quat is None and p1.last_quat is not None:
                        p1_quat_ts, p1_quat = p1.last_quat; ffills += 1

                with p2.lock:
                    p2_acc_ts,  p2_acc  = nearest_within(p2.acc_buf,  common_ts_ms, tol_ms)
                    p2_gyr_ts,  p2_gyr  = nearest_within(p2.gyr_buf,  common_ts_ms, tol_ms)
                    p2_quat_ts, p2_quat = nearest_within(p2.quat_buf, common_ts_ms, tol_ms)
                    if p2_acc is None and p2.last_acc is not None:
                        p2_acc_ts, p2_acc = p2.last_acc; ffills += 1
                    if p2_gyr is None and p2.last_gyr is not None:
                        p2_gyr_ts, p2_gyr = p2.last_gyr; ffills += 1
                    if p2_quat is None and p2.last_quat is not None:
                        p2_quat_ts, p2_quat = p2.last_quat; ffills += 1

                # If a channel has never been seen on either puck, skip until primed/recovered
                if (p1_acc is None or p1_gyr is None or p1_quat is None or
                    p2_acc is None or p2_gyr is None or p2_quat is None):
                    continue

                row = [
                    common_ts_ms,
                    p1_acc_ts,  *p1_acc,
                    p1_gyr_ts,  *p1_gyr,
                    p1_quat_ts, *p1_quat,
                    p2_acc_ts,  *p2_acc,
                    p2_gyr_ts,  *p2_gyr,
                    p2_quat_ts, *p2_quat,
                ]
                w.writerow(row)
                rows += 1

        except KeyboardInterrupt:
            print("\n[INFO] Interrupted by user.")
        finally:
            # Stop watchdogs first to avoid recover during shutdown
            p1.stop_watchdog(); p2.stop_watchdog()
            # Then stop/unsub
            p1.stop_stream(); time.sleep(0.2); p1._unsubscribe_streams()
            p2.stop_stream(); time.sleep(0.2); p2._unsubscribe_streams()
            safe_led_off(p1.dev.board); safe_led_off(p2.dev.board)

    print(f"[OK] Wrote CSV: {out_csv}  (rows={rows}, ffills={ffills})")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mac1")
    ap.add_argument("mac2")
    ap.add_argument("--seconds", type=int, default=30, help="Streaming duration (post-priming)")
    ap.add_argument("--out", default="synced_stream.csv", help="Output CSV filename")
    ap.add_argument("--rate", type=int, default=75, help="Host join rate in Hz (e.g., 60 or 75)")
    ap.add_argument("--tol-ms", type=int, default=20, help="Nearest-sample tolerance per signal (ms)")
    ap.add_argument("--prime-timeout", type=float, default=5.0, help="Max seconds to wait for first packets before writing")
    ap.add_argument("--stall-ms", type=int, default=800, help="If no packets for this many ms, trigger recovery")
    ap.add_argument("--max-retries", type=int, default=8, help="Max recover attempts before giving up for a cycle")
    ap.add_argument("--backoff0", type=float, default=0.8, help="Initial backoff seconds; doubles each attempt")
    ap.add_argument("--verbose", action="store_true", help="Print detailed logs")
    args = ap.parse_args()

    run_stream(
        args.mac1, args.mac2, args.seconds, args.out, args.rate, args.tol_ms,
        args.prime_timeout, args.stall_ms, args.max_retries, args.backoff0, args.verbose
    )


if __name__ == "__main__":
    main()
