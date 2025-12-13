#!/usr/bin/env python3
# -*- coding: utf-8 -*-

import argparse, json, math, os
import numpy as np
import pandas as pd

# -------------------------
# Quaternion helpers
# -------------------------
def _normalize_quat(w, x, y, z):
    q = np.array([w, x, y, z], dtype=float)
    n = np.linalg.norm(q)
    if n == 0.0:
        return np.array([1.0, 0.0, 0.0, 0.0])
    return q / n

def quat_from_csv_map_to_blender(w, x, y, z):
    """
    Your original mapping:
      Quaternion((w, x, y, z)).normalize() -> (w, -x, -y,  z)
    """
    w, x, y, z = _normalize_quat(w, x, y, z)
    return np.array([w, -x, -y,  z], dtype=float)

def quat_to_euler_xyz_rad(q):
    """
    Convert quaternion (w,x,y,z) to Euler angles (X,Y,Z) in radians (intrinsic XYZ).
    """
    w, x, y, z = q
    xx, yy, zz = x*x, y*y, z*z
    xy, xz, yz = x*y, x*z, y*z
    wx, wy, wz = w*x, w*y, w*z

    r11 = 1 - 2*(yy + zz)
    r12 =     2*(xy - wz)
    r13 =     2*(xz + wy)

    r21 =     2*(xy + wz)
    r22 = 1 - 2*(xx + zz)
    r23 =     2*(yz - wx)

    r31 =     2*(xz - wy)
    r32 =     2*(yz + wx)
    r33 = 1 - 2*(xx + yy)

    # XYZ intrinsic
    beta  = math.asin(max(-1.0, min(1.0, r13)))   # Y
    alpha = math.atan2(-r23, r33)                 # X
    gamma = math.atan2(-r12, r11)                 # Z
    return np.array([alpha, beta, gamma], dtype=float)

# -------------------------
# Core
# -------------------------
def analyze_csv(csv_path: str, ts_col: str = "common_ts_ms"):
    if not os.path.exists(csv_path):
        raise FileNotFoundError(csv_path)

    df = pd.read_csv(csv_path)

    # Basic column checks
    needed = [
        "P1_QW","P1_QX","P1_QY","P1_QZ",
        "P2_QW","P2_QX","P2_QY","P2_QZ",
    ]
    for c in needed:
        if c not in df.columns:
            raise ValueError(f"Missing column '{c}' in CSV.")

    p1_IE_deg = []
    p2_IE_deg = []

    for w1, x1, y1, z1, w2, x2, y2, z2 in zip(
        df["P1_QW"], df["P1_QX"], df["P1_QY"], df["P1_QZ"],
        df["P2_QW"], df["P2_QX"], df["P2_QY"], df["P2_QZ"],
    ):
        q1 = quat_from_csv_map_to_blender(float(w1), float(x1), float(y1), float(z1))
        q2 = quat_from_csv_map_to_blender(float(w2), float(x2), float(y2), float(z2))

        eul1 = quat_to_euler_xyz_rad(q1)  # (X,Y,Z) radians
        eul2 = quat_to_euler_xyz_rad(q2)

        # IE (internal/external rotation) you wrote to Z earlier -> use Z component
        p1_ie = math.degrees(eul1[2])
        p2_ie = math.degrees(eul2[2])

        p1_IE_deg.append(p1_ie)
        p2_IE_deg.append(p2_ie)

    p1_IE_deg = np.asarray(p1_IE_deg, dtype=float)
    p2_IE_deg = np.asarray(p2_IE_deg, dtype=float)

    n = int(min(len(p1_IE_deg), len(p2_IE_deg)))
    if n == 0:
        avg_abs_diff_deg = 0.0
    else:
        avg_abs_diff_deg = float(np.nanmean(np.abs(p2_IE_deg[:n] - p1_IE_deg[:n])))

    # ---- flat JSON, no nesting ----
    return {"Angular_Displacement_deg": round(avg_abs_diff_deg, 4)}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("csv_path", help="Path to input CSV (same format as your recordings)")
    ap.add_argument("--ts-col", default="common_ts_ms", help="Timestamp column name (unused except for validation)")
    args = ap.parse_args()

    try:
        result = analyze_csv(args.csv_path, ts_col=args.ts_col)
        print(json.dumps(result, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"error": str(e)}))

if __name__ == "__main__":
    main()
