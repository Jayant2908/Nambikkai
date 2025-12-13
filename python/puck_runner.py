#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
puck_runner.py
--------------
Wrapper that either:
- Runs demo mode (simulated output)
- Or calls the original two_puck_imusync_stream_v4_resilient.py with real pucks
"""

import argparse
import subprocess
import sys
import time
import csv
import os
import sys
import io

# Force UTF-8 stdout/stderr on Windows
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8')

# Path to the real two-puck script
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
TWO_PUCK_SCRIPT = os.path.join(SCRIPT_DIR, "two_puck_imusync_stream_v4_resilient.py")

def run_demo(seconds: int, out: str, rate: int):
    """Generate a fake CSV with *moving* IMU-like values (unit quaternions)."""
    import math
    header = [
        "common_ts_ms",
        "P1_ACC_ts","P1_AX","P1_AY","P1_AZ",
        "P1_GYR_ts","P1_GX","P1_GY","P1_GZ",
        "P1_QUAT_ts","P1_QW","P1_QX","P1_QY","P1_QZ",
        "P2_ACC_ts","P2_AX","P2_AY","P2_AZ",
        "P2_GYR_ts","P2_GX","P2_GY","P2_GZ",
        "P2_QUAT_ts","P2_QW","P2_QX","P2_QY","P2_QZ",
    ]

    rows = []
    N = max(1, seconds * rate)
    t_start = int(time.time() * 1000)

    # demo parameters
    amp_deg_p1 = 35.0          # amplitude of rotation for P1
    amp_deg_p2 = 55.0          # amplitude of rotation for P2
    cycles     = 2.5           # how many full cycles in the recording
    phase      = math.pi / 3   # phase shift between pucks
    # fixed rotation axes (any unit vectors)
    ax1 = (1.0, 0.0, 0.0)      # P1 rotates about +X
    ax2 = (0.0, 1.0, 0.0)      # P2 rotates about +Y

    def quat_from_axis_angle(ax, ay, az, angle_rad):
        # unit axis
        norm = math.sqrt(ax*ax + ay*ay + az*az) or 1.0
        ax, ay, az = ax/norm, ay/norm, az/norm
        half = 0.5 * angle_rad
        s = math.sin(half)
        w = math.cos(half)
        x = ax * s
        y = ay * s
        z = az * s
        # normalize just in case
        n = math.sqrt(w*w + x*x + y*y + z*z) or 1.0
        return (w/n, x/n, y/n, z/n)

    for i in range(N):
        ts = t_start + int(i * (1000 / rate))
        # time parameter 0..1..cycles
        theta = 2.0 * math.pi * cycles * (i / max(1, N-1))

        # smooth accel/gyro demo signals (not used by analysis, but looks realistic)
        a1x, a1y, a1z = 0.2*math.sin(theta), 0.2*math.cos(theta), 0.98
        g1x, g1y, g1z = 10*math.cos(theta), 8*math.sin(theta), 5*math.sin(0.5*theta)

        a2x, a2y, a2z = -0.1*math.sin(theta), 0.15*math.cos(theta), 0.98
        g2x, g2y, g2z = -9*math.cos(theta+0.2), 6*math.sin(0.7*theta), 4*math.sin(0.4*theta)

        # QUATERNIONS WITH MOTION
        ang1 = math.radians(amp_deg_p1) * math.sin(theta)            # ±amp over time
        ang2 = math.radians(amp_deg_p2) * math.sin(theta + phase)    # phase-shifted
        q1w, q1x, q1y, q1z = quat_from_axis_angle(*ax1, ang1)
        q2w, q2x, q2y, q2z = quat_from_axis_angle(*ax2, ang2)

        row = [
            ts,
            ts, a1x, a1y, a1z,
            ts, g1x, g1y, g1z,
            ts, q1w, q1x, q1y, q1z,
            ts, a2x, a2y, a2z,
            ts, g2x, g2y, g2z,
            ts, q2w, q2x, q2y, q2z,
        ]
        rows.append(row)

        # a very short sleep is fine; you can remove this in demo to make it instant
        time.sleep(1.0 / rate)

    # write CSV
    with open(out, "w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(header)
        writer.writerows(rows)

    print(f"[DEMO] ✅ Fake data with motion written to {out} ({len(rows)} rows)")



def run_real(args):
    """Delegate to two_puck_imusync_stream_v4_resilient.py"""
    cmd = [
        sys.executable, TWO_PUCK_SCRIPT,
        args.mac1, args.mac2,
        "--seconds", str(args.seconds),
        "--out", args.out,
        "--rate", str(args.rate),
        "--tol-ms", str(args.tol_ms),
        "--prime-timeout", str(args.prime_timeout),
        "--stall-ms", str(args.stall_ms),
        "--max-retries", str(args.max_retries),
        "--backoff0", str(args.backoff0),
    ]
    if args.verbose:
        cmd.append("--verbose")

    print(f"[REAL] 🚀 Running: {' '.join(cmd)}")
    result = subprocess.run(cmd)
    sys.exit(result.returncode)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--demo", action="store_true", help="Run in demo mode (no hardware needed)")
    parser.add_argument("--mac1", help="MAC address of puck 1 (real mode only)")
    parser.add_argument("--mac2", help="MAC address of puck 2 (real mode only)")
    parser.add_argument("--seconds", type=int, default=10)
    parser.add_argument("--out", default="synced_stream.csv")
    parser.add_argument("--rate", type=int, default=75)
    parser.add_argument("--tol-ms", type=int, default=20)
    parser.add_argument("--prime-timeout", type=float, default=5.0)
    parser.add_argument("--stall-ms", type=int, default=800)
    parser.add_argument("--max-retries", type=int, default=8)
    parser.add_argument("--backoff0", type=float, default=0.8)
    parser.add_argument("--verbose", action="store_true")
    args = parser.parse_args()

    if args.demo:
        run_demo(args.seconds, args.out, args.rate)
    else:
        if not args.mac1 or not args.mac2:
            print("❌ Error: mac1 and mac2 required for real mode")
            sys.exit(1)
        run_real(args)


if __name__ == "__main__":
    main()
