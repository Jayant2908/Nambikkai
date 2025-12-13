#!/usr/bin/env python3
# -*- coding: utf-8 -*-

"""
Proprioception CSV analysis.

Outputs JSON (default stdout):
{
  "metrics": {
    "propioception": {
      ... all fields that used to be in _pretty ...
    }
  }
}
"""

import os
import sys
import json
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
from scipy.signal import savgol_filter, find_peaks
import argparse

# ---------- Plot style (boxed axes, Times-like font, dashed grid) ----------
plt.rcParams.update({
    "font.family": "Times New Roman",
    "axes.grid": True,
    "grid.linestyle": "--",
    "grid.alpha": 0.5
})
# --------------------------------------------------------------------------


def reshape_puck_data(df_wide, puck_prefix):
    """
    Wide -> narrow for a single puck. Ensures quaternion columns are numeric.
    """
    puck_map = {
        f'{puck_prefix}_QW': 'qw', f'{puck_prefix}_QX': 'qx',
        f'{puck_prefix}_QY': 'qy', f'{puck_prefix}_QZ': 'qz',
        f'{puck_prefix}_AX': 'accx', f'{puck_prefix}_AY': 'accy', f'{puck_prefix}_AZ': 'accz',
        f'{puck_prefix}_GX': 'gyrox', f'{puck_prefix}_GY': 'gyroy', f'{puck_prefix}_GZ': 'gyroz',
    }
    cols_to_rename = {k: v for k, v in puck_map.items() if k in df_wide.columns}
    essential_cols = [f'{puck_prefix}_QW', f'{puck_prefix}_QX', f'{puck_prefix}_QY', f'{puck_prefix}_QZ']
    if not all(col in df_wide.columns for col in essential_cols):
        return pd.DataFrame()
    cols_to_select = ['timestamp'] + list(cols_to_rename.keys())
    puck_df = df_wide[cols_to_select].copy()
    puck_df.rename(columns=cols_to_rename, inplace=True)
    puck_df['device'] = 'Puck1' if puck_prefix == 'P1' else 'Puck2'
    # force numeric; discard rows with invalid quaternions
    for c in ['qw', 'qx', 'qy', 'qz']:
        puck_df[c] = pd.to_numeric(puck_df[c], errors='coerce')
    puck_df.dropna(subset=['qw', 'qx', 'qy', 'qz'], inplace=True)
    return puck_df


def detect_main_dip_min(time, signal, smooth=True, sg_window=None, sg_poly=3):
    """
    Robustly find the main negative dip (or positive peak depending on direction).
    Returns (timestamp_of_dip, dip_value).
    """
    if len(signal) == 0:
        return pd.NaT, float("nan")

    # Coerce to numeric/time to avoid errors from strings
    s = pd.to_numeric(pd.Series(signal), errors='coerce')
    t = pd.to_datetime(pd.Series(time), errors='coerce')
    mask = s.notna() & t.notna()
    if not mask.any():
        return pd.NaT, float("nan")
    s = s[mask].reset_index(drop=True)
    t = t[mask].reset_index(drop=True)

    n = len(s)
    ki = max(1, int(np.ceil(0.02 * n)))
    avg_ini = float(s.iloc[:ki].mean())
    deviation_p = s - avg_ini
    extrema_idx_p = int(deviation_p.abs().idxmax())
    extrema_p = float(s.iloc[extrema_idx_p] - avg_ini)

    y = s.to_numpy(dtype=float)
    tt = pd.to_datetime(t.to_numpy())

    if len(y) < 5:
        i = int(np.argmin(y))
        return pd.Timestamp(tt[i]), float(y[i])

    if smooth:
        if sg_window is None:
            sg_window = max(5, int(round(n * 0.015)))
            if sg_window % 2 == 0:
                sg_window += 1
            sg_window = min(sg_window, n - (1 - n % 2))
            sg_window = max(5, sg_window)
        y_s = savgol_filter(y, sg_window, min(sg_poly, sg_window - 1))
    else:
        y_s = y

    z = -y_s if (extrema_p > 0) else y_s
    total_range = np.ptp(y_s) if np.ptp(y_s) > 0 else (np.abs(y_s).max() + 1e-9)
    min_prom = total_range * 0.08
    peaks, props = find_peaks(z, prominence=min_prom)
    if len(peaks) == 0:
        i = int(np.argmin(y_s))
        return pd.Timestamp(tt[i]), float(y_s[i])
    k = int(np.argmax(props['prominences']))
    i = int(peaks[k])
    return pd.Timestamp(tt[i]), float(y_s[i])


def split_by_time(df_angles, split_time):
    if df_angles.empty or pd.isna(split_time):
        return df_angles.copy(), pd.DataFrame(columns=df_angles.columns)
    split_time = pd.to_datetime(split_time)
    a = df_angles[df_angles['timestamp'] <= split_time].copy()
    b = df_angles[df_angles['timestamp'] > split_time].copy()
    return a, b


def calculate_axis_angles(df_puck):
    """
    Axis-angle from quaternion (radians -> degrees).
    """
    if df_puck.empty:
        return pd.DataFrame({'timestamp': [], 'axis_angle': []})
    q = df_puck[['qx', 'qy', 'qz', 'qw']].to_numpy(dtype=float)
    x, y, z, w = q[:, 0], q[:, 1], q[:, 2], q[:, 3]
    norm = np.sqrt(x**2 + y**2 + z**2 + w**2)
    norm[norm == 0] = 1.0
    w /= norm; x /= norm; y /= norm; z /= norm
    angle = 2 * np.arccos(np.clip(w, -1.0, 1.0))
    return pd.DataFrame({
        'timestamp': df_puck['timestamp'],
        'axis_angle': np.degrees(angle).astype(float)
    })


def calculate_cycle_metrics(cycle_df):
    if cycle_df.empty or 'axis_angle' not in cycle_df.columns:
        return {'initial_avg': float('nan'), 'final_avg': float('nan'), 'max_angle': float('nan')}
    num_rows = len(cycle_df)
    slice_size = max(1, int(num_rows * 0.02))
    initial_avg = float(cycle_df['axis_angle'].iloc[:slice_size].mean())
    final_avg   = float(cycle_df['axis_angle'].iloc[-slice_size:].mean())

    # positional argmax on |dev| (avoids pandas NullableIndex issues)
    dev = (cycle_df['axis_angle'] - initial_avg).to_numpy(dtype=float)
    extrema_pos = int(np.nanargmax(np.abs(dev)))
    extrema = float(cycle_df['axis_angle'].to_numpy(dtype=float)[extrema_pos])

    return {'initial_avg': initial_avg, 'final_avg': final_avg, 'max_angle': extrema}


def analyze_csv(abs_path: str, save_plots: bool = False):
    # 1) Read/prepare
    df = pd.read_csv(abs_path)
    if "common_ts_ms" not in df.columns:
        raise ValueError("CSV is missing 'common_ts_ms' column.")
    df = df.copy()
    df["timestamp"] = pd.to_datetime(df["common_ts_ms"], unit="ms")

    puck1_df = reshape_puck_data(df, 'P1')
    puck2_df = reshape_puck_data(df, 'P2')
    if puck1_df.empty and puck2_df.empty:
        raise ValueError("No valid quaternion data for P1 or P2.")

    puck1_angles = calculate_axis_angles(puck1_df) if not puck1_df.empty else pd.DataFrame({'timestamp': [], 'axis_angle': []})
    puck2_angles = calculate_axis_angles(puck2_df) if not puck2_df.empty else pd.DataFrame({'timestamp': [], 'axis_angle': []})

    # 2) Full-trace ROM-like stats for pretty only
    theta_stats = {}
    p1_ext_idx = p2_ext_idx = None

    if not puck1_angles.empty and not puck2_angles.empty:
        n1, n2 = len(puck1_angles), len(puck2_angles)
        k1 = max(1, int(np.ceil(0.02 * n1)))
        k2 = max(1, int(np.ceil(0.02 * n2)))

        p1_ini = float(puck1_angles['axis_angle'].iloc[:k1].mean())
        p2_ini = float(puck2_angles['axis_angle'].iloc[:k2].mean())
        p1_end = float(puck1_angles['axis_angle'].iloc[-k1:].mean())
        p2_end = float(puck2_angles['axis_angle'].iloc[-k2:].mean())

        p1_dev = puck1_angles['axis_angle'] - p1_ini
        p2_dev = puck2_angles['axis_angle'] - p2_ini

        if not p1_dev.empty:
            p1_ext_idx = int(p1_dev.abs().idxmax())
            p1_ext = float(puck1_angles['axis_angle'].iloc[p1_ext_idx])
        else:
            p1_ext = float('nan')

        if not p2_dev.empty:
            p2_ext_idx = int(p2_dev.abs().idxmax())
            p2_ext = float(puck2_angles['axis_angle'].iloc[p2_ext_idx])
        else:
            p2_ext = float('nan')

        theta_stats.update({
            "Theta1_initial_avg": round(p1_ini, 6),
            "Theta2_initial_avg": round(p2_ini, 6),
            "Theta1_end_avg":     round(p1_end, 6),
            "Theta2_end_avg":     round(p2_end, 6),
            "Theta1_extrema":     round(p1_ext, 6),
            "Theta2_extrema":     round(p2_ext, 6),
        })

    # 3) Dips/splits and cycle metrics (X, Y, |X−Y|)
    p1_split, p1_min = detect_main_dip_min(
        puck1_angles['timestamp'], puck1_angles['axis_angle']
    ) if not puck1_angles.empty else (pd.NaT, float('nan'))
    p2_split, p2_min = detect_main_dip_min(
        puck2_angles['timestamp'], puck2_angles['axis_angle']
    ) if not puck2_angles.empty else (pd.NaT, float('nan'))

    p1_c1, p1_c2 = split_by_time(puck1_angles, p1_split)
    p2_c1, p2_c2 = split_by_time(puck2_angles, p2_split)

    p1_res1 = calculate_cycle_metrics(p1_c1)
    p1_res2 = calculate_cycle_metrics(p1_c2)
    p2_res1 = calculate_cycle_metrics(p2_c1)
    p2_res2 = calculate_cycle_metrics(p2_c2)

    X = abs(p1_res1['max_angle'] - p1_res1['final_avg']) + abs(p2_res1['max_angle'] - p2_res1['final_avg'])
    Y = abs(p1_res2['max_angle'] - p1_res2['final_avg']) + abs(p2_res2['max_angle'] - p2_res2['final_avg'])
    abs_diff = abs(X - Y)

    plots_dir = None
    if save_plots:
        csv_name = os.path.splitext(os.path.basename(abs_path))[0]
        plots_dir = os.path.join(os.path.dirname(abs_path), "images", csv_name)
        os.makedirs(plots_dir, exist_ok=True)

    # 4) Final JSON (keeps _pretty for --pretty printing; default stdout uses only _pretty)
    prop_metrics = {
        "Initial_Trajectory": round(float(X), 6),
        "Final_Trajectory":   round(float(Y), 6),
        "Propioception":      round(float(abs_diff), 6),
    }

    result = {
        "metrics": {"propioception": prop_metrics},
        "_pretty": {
            "p1_split": p1_split,
            "p2_split": p2_split,
            "p1_min": float(p1_min) if pd.notna(p1_min) else None,
            "p2_min": float(p2_min) if pd.notna(p2_min) else None,

            "p1_ini": theta_stats.get("Theta1_initial_avg"),
            "p1_end": theta_stats.get("Theta1_end_avg"),
            "p1_ext": theta_stats.get("Theta1_extrema"),
            "p2_ini": theta_stats.get("Theta2_initial_avg"),
            "p2_end": theta_stats.get("Theta2_end_avg"),
            "p2_ext": theta_stats.get("Theta2_extrema"),

            "X": float(X),
            "Y": float(Y),
            "absdiff": float(abs_diff),
        },
    }
    if plots_dir:
        result["plotsDir"] = plots_dir
    return result


def build_pretty_text(result, p1_ext_idx=None, p2_ext_idx=None):
    _p = result.get("_pretty", {})

    def fmt_ts(ts):
        if isinstance(ts, pd.Timestamp):
            return str(ts.to_pydatetime())
        return str(ts)

    def fmt(v):
        try:
            return f"{float(v):.4f}"
        except Exception:
            return "nan"

    lines = []
    lines.append(f"Puck 1 dip: {fmt_ts(_p.get('p1_split'))} ({fmt(_p.get('p1_min'))}°)")
    lines.append(f"Puck 2 dip: {fmt_ts(_p.get('p2_split'))} ({fmt(_p.get('p2_min'))}°)")
    lines.append(
        f"Θ1o: {fmt(_p.get('p1_ini'))}°, Θ1e: {fmt(_p.get('p1_end'))}°, "
        f"Θ1_extrema: {fmt(_p.get('p1_ext'))}° [idx={p1_ext_idx if p1_ext_idx is not None else 'nan'}]"
    )
    lines.append(
        f"Θ2o: {fmt(_p.get('p2_ini'))}°, Θ2e: {fmt(_p.get('p2_end'))}°, "
        f"Θ2_extrema: {fmt(_p.get('p2_ext'))}° [idx={p2_ext_idx if p2_ext_idx is not None else 'nan'}]"
    )
    if _p.get('p1_ini') is not None and _p.get('p2_ini') is not None:
        try:
            avg_ini = (float(_p['p1_ini']) + float(_p['p2_ini'])) / 2.0
            lines.append(f"Avg of Initial Angles: {avg_ini:.4f}°")
        except Exception:
            lines.append("Avg of Initial Angles: nan°")
    else:
        lines.append("Avg of Initial Angles: nan°")

    lines.append(
        f"X: {fmt(_p.get('X'))}°, Y: {fmt(_p.get('Y'))}°, |X−Y|: {fmt(_p.get('absdiff'))}°"
    )
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("csv_path", help="Path to CSV generated by puck runner/streamer")
    ap.add_argument("--save-plots", action="store_true", help="Save PNG plots next to CSV without printing to stdout")
    ap.add_argument("--pretty", action="store_true", help="Print human-readable summary lines instead of JSON")
    args = ap.parse_args()

    abs_path = os.path.abspath(args.csv_path)
    try:
        result = analyze_csv(abs_path, save_plots=args.save_plots)

        if args.pretty:
            # Recompute indices just to annotate [idx=...]
            df = pd.read_csv(abs_path)
            df["timestamp"] = pd.to_datetime(df["common_ts_ms"], unit="ms")
            p1 = reshape_puck_data(df, 'P1'); p2 = reshape_puck_data(df, 'P2')
            p1a = calculate_axis_angles(p1) if not p1.empty else pd.DataFrame({'timestamp':[], 'axis_angle':[]})
            p2a = calculate_axis_angles(p2) if not p2.empty else pd.DataFrame({'timestamp':[], 'axis_angle':[]})

            _p = result.get("_pretty", {})
            p1_ini = _p.get("p1_ini", np.nan)
            p2_ini = _p.get("p2_ini", np.nan)

            if not p1a.empty and pd.notna(p1_ini):
                p1_idx = int((p1a['axis_angle'] - float(p1_ini)).abs().idxmax())
            else:
                p1_idx = None

            if not p2a.empty and pd.notna(p2_ini):
                p2_idx = int((p2a['axis_angle'] - float(p2_ini)).abs().idxmax())
            else:
                p2_idx = None

            print(build_pretty_text(result, p1_ext_idx=p1_idx, p2_ext_idx=p2_idx))
        else:
            # ⬇️ CHANGE: return ONLY the _pretty data under metrics.propioception
            out = {"metrics": {"propioception": result.get("_pretty", {})}}
            print(json.dumps(out, ensure_ascii=False, default=str))

    except Exception as e:
        print(json.dumps({"error": str(e)}))


if __name__ == "__main__":
    main()
