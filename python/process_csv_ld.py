#!/usr/bin/env python3
# -*- coding: utf-8 -*-

import numpy as np
import pandas as pd
from scipy.signal import savgol_filter, find_peaks, butter, sosfiltfilt
import matplotlib.pyplot as plt
import matplotlib.dates as mdates
import sys, os, json, argparse

# ----------------------------
# simple plotting style (boxed + dashed grid + Times-like font)
# ----------------------------
def _apply_plot_style(ax):
    try:
        plt.rcParams['font.family'] = 'Times New Roman'
    except Exception:
        pass
    ax.grid(True, linestyle='--', alpha=0.35)
    for spine in ['top', 'right', 'bottom', 'left']:
        ax.spines[spine].set_visible(True)

# ----------------------------
# quaternion helpers + axis-angle
# ----------------------------
def calculate_axis_angles(df):
    """
    Build axis-angle from quaternions.
    - If 'timestamp' already dtype datetime64, DON'T reparse it.
    - Accept ('quatw','quatx','quaty','quatz') or ('qw','qx','qy','qz').
    """
    if df.empty:
        return pd.DataFrame({'timestamp': [], 'axis_angle': []})
    df = df.copy()

    # Ensure we have a usable timestamp column
    if 'timestamp' in df.columns:
        # If it's numeric ↦ treat as seconds; if already datetime ↦ leave it
        if not np.issubdtype(df['timestamp'].dtype, np.datetime64):
            # could be epoch seconds; if it's ms you can change to unit='ms'
            df['timestamp'] = pd.to_datetime(df['timestamp'], unit='s', errors='coerce')
    elif 'Timestamp' in df.columns:
        df['timestamp'] = pd.to_datetime(df['Timestamp'], unit='s', errors='coerce')
    else:
        raise ValueError("Expected a 'timestamp' (datetime) or numeric epoch column.")

    # Early return if caller already provided 'axis_angle'
    if 'axis_angle' in df.columns and df['axis_angle'].notna().any():
        return df[['timestamp','axis_angle']].dropna().sort_values('timestamp', kind='stable').reset_index(drop=True)

    if {'quatw','quatx','quaty','quatz'}.issubset(df.columns):
        qw_col, qx_col, qy_col, qz_col = 'quatw','quatx','quaty','quatz'
    elif {'qw','qx','qy','qz'}.issubset(df.columns):
        qw_col, qx_col, qy_col, qz_col = 'qw','qx','qy','qz'
    else:
        raise ValueError("Need quaternion columns ('quatw,quatx,quaty,quatz' or 'qw,qx,qy,qz') or an 'axis_angle' column.")

    df = df.dropna(subset=[qw_col,qx_col,qy_col,qz_col,'timestamp']).sort_values('timestamp', kind='stable').reset_index(drop=True)
    if df.empty:
        return pd.DataFrame({'timestamp': [], 'axis_angle': []})

    quat_values = df[[qw_col, qx_col, qy_col, qz_col]].values.astype(float)
    norms = np.linalg.norm(quat_values, axis=1)
    ok = norms > 1e-9
    angles = np.zeros(len(df), dtype=float)
    w_norm = np.divide(quat_values[ok, 0], norms[ok])
    angles[ok] = 2 * np.arccos(np.clip(w_norm, -1.0, 1.0))
    df['axis_angle'] = np.degrees(angles)

    return df[['timestamp', 'axis_angle']]

# ----------------------------
# high-pass filter to remove drift
# ----------------------------
def apply_high_pass_filter(df_angles, cutoff_frequency=0.1, filter_order=1):
    if df_angles.empty or len(df_angles) < 20:
        return df_angles

    df = df_angles.copy()
    signal = df['axis_angle'].values
    time_diff = df['timestamp'].diff().dt.total_seconds().mean()
    if pd.isna(time_diff) or time_diff <= 0:
        return df_angles
    sampling_frequency = 1 / time_diff

    dc_offset = np.mean(signal)
    signal_zero_centered = signal - dc_offset
    nyquist = 0.5 * sampling_frequency
    if cutoff_frequency >= nyquist:
        return df
    
    normalized_cutoff = cutoff_frequency / nyquist
    sos = butter(filter_order, normalized_cutoff, btype='high', analog=False, output='sos')
    try:
        signal_filtered = sosfiltfilt(sos, signal_zero_centered)
    except ValueError:
        return df

    df['axis_angle'] = signal_filtered + dc_offset
    return df

# ----------------------------
# Extrema Detection
# ----------------------------
def find_extrema_on_signal(df_angles, prominence_threshold=1.0, smoothing_window_sec=0.15, find_minima=False):
    if df_angles.empty:
        return pd.DataFrame()

    df = df_angles.copy().sort_values('timestamp').reset_index(drop=True)
    y = df['axis_angle'].values
    dt = df['timestamp'].diff().dt.total_seconds().median()
    if pd.isna(dt) or dt <= 0:
        return pd.DataFrame()

    win = int(smoothing_window_sec / dt)
    if win % 2 == 0: win += 1
    if len(df) <= win:
        return pd.DataFrame()

    y_smooth = savgol_filter(y, win, 2)
    to_search = -y_smooth if find_minima else y_smooth
    idx, _ = find_peaks(to_search, prominence=prominence_threshold)
    if len(idx) == 0:
        return pd.DataFrame()

    return df.iloc[idx][['timestamp','axis_angle']].rename(
        columns={'timestamp':'timestamp_refined','axis_angle':'axis_angle_refined'}
    )

def find_cliff_starts(df_angles, prominence_threshold=1.0, smoothing_window_sec=0.15,
                      search_back_sec=0.5, refine_window_sec=1.0):
    if df_angles.empty:
        return pd.DataFrame()

    df = df_angles.copy().sort_values('timestamp').reset_index(drop=True)
    y_raw = df['axis_angle'].values
    dt = df['timestamp'].diff().dt.total_seconds().median()
    if pd.isna(dt) or dt <= 0:
        return pd.DataFrame()

    win = int(smoothing_window_sec / dt)
    if win % 2 == 0: win += 1
    if len(df) <= win:
        return pd.DataFrame()
    y_smooth = savgol_filter(y_raw, win, 2)
    dy_smooth = np.gradient(y_smooth, dt)

    # Find strong negative slopes
    idx, props = find_peaks(-dy_smooth, prominence=prominence_threshold)
    if len(idx) == 0:
        return pd.DataFrame()

    # Simple NMS: keep peaks separated by at least ~2s
    min_sep = int(2.0 / dt)
    keep = []
    taken = np.zeros(len(y_raw), dtype=bool)
    for k in np.argsort(props['prominences'])[::-1]:
        i = idx[k]
        if not taken[i]:
            keep.append(i)
            lo, hi = max(0, i - min_sep), min(len(y_raw), i + min_sep)
            taken[lo:hi] = True
    keep.sort()

    search_back = int(search_back_sec / dt)
    refine_win = int(refine_window_sec / dt)
    starts = []
    for i in keep:
        # back off to shoulder on smoothed slope
        k = i
        thresh = 0.1 * dy_smooth[i]
        while k > max(0, i - search_back) and dy_smooth[k-1] > thresh:
            k -= 1
        # refine on RAW: choose local max to the left
        lo = max(0, k - refine_win)
        seg = y_raw[lo:k+1]
        if len(seg) > 0:
            pos = int(np.argmax(seg))
            starts.append(lo + pos)

    starts = sorted(set(starts))
    if not starts:
        return pd.DataFrame()

    return df.iloc[starts][['timestamp','axis_angle']].rename(
        columns={'timestamp':'timestamp_refined','axis_angle':'axis_angle_refined'}
    )

# ----------------------------
# Pairing Logic
# ----------------------------
def pair_minima_with_preceding_cliffs(minima_df, cliff_starts_df, max_time_diff_sec=5.0, min_abs_diff=1.5):
    if minima_df.empty or cliff_starts_df.empty:
        return pd.DataFrame()

    pairs = []
    cliffs_sorted = cliff_starts_df.sort_values('timestamp_refined', ascending=True)

    for _, m in minima_df.iterrows():
        m_ts = m['timestamp_refined']; m_angle = m['axis_angle_refined']
        window = m_ts - pd.Timedelta(seconds=max_time_diff_sec)
        cands = cliffs_sorted[(cliffs_sorted['timestamp_refined'] < m_ts) &
                              (cliffs_sorted['timestamp_refined'] >= window)]
        for _, c in cands.iloc[::-1].iterrows():
            if abs(c['axis_angle_refined'] - m_angle) >= min_abs_diff:
                pairs.append({
                    'max_timestamp': c['timestamp_refined'],
                    'max_axis_angle': c['axis_angle_refined'],
                    'min_timestamp': m_ts,
                    'min_axis_angle': m_angle
                })
                break
    return pd.DataFrame(pairs)

def filter_close_pairs(paired_df, min_separation_sec=2.0):
    if paired_df.empty or len(paired_df) < 2:
        return paired_df
    df = paired_df.sort_values('min_timestamp').reset_index(drop=True)
    out = []; i = 0
    while i < len(df):
        end = df.loc[i, 'min_timestamp'] + pd.Timedelta(seconds=min_separation_sec)
        grp_idx = [i]; j = i+1
        while j < len(df) and df.loc[j,'min_timestamp'] < end:
            grp_idx.append(j); j += 1
        grp = df.iloc[grp_idx]
        if len(grp) == 1:
            out.append(grp.iloc[0].to_dict())
        else:
            lowest = grp.loc[grp['min_axis_angle'].idxmin()]
            highest = grp.loc[grp['max_axis_angle'].idxmax()]
            out.append({
                'max_timestamp': highest['max_timestamp'],
                'max_axis_angle': highest['max_axis_angle'],
                'min_timestamp': lowest['min_timestamp'],
                'min_axis_angle': lowest['min_axis_angle'],
            })
        i = j
    return pd.DataFrame(out) if out else pd.DataFrame()

# ----------------------------
# Core analysis
# ----------------------------
def analyze_csv(csv_path):
    if not os.path.exists(csv_path):
        raise FileNotFoundError(csv_path)
    df = pd.read_csv(csv_path)

    # Build a proper datetime 'timestamp' from common_ts_ms (milliseconds)
    df['timestamp'] = pd.to_datetime(df['common_ts_ms'], unit='ms')

    # Use P2 quaternions (as in your current script)
    cols = {'timestamp':'timestamp','P2_QW':'qw','P2_QX':'qx','P2_QY':'qy','P2_QZ':'qz'}
    p2 = df[list(cols.keys())].rename(columns=cols).dropna()

    angles = calculate_axis_angles(p2)                 # <-- no re-parsing of timestamp
    angles = apply_high_pass_filter(angles, cutoff_frequency=0.1, filter_order=4)

    # thresholds (simple but robust defaults)
    dt = angles['timestamp'].diff().dt.total_seconds().median() if not angles.empty else np.nan
    cliff_prom = 10.0
    if not pd.isna(dt) and dt > 0 and len(angles) > 50:
        win = int(0.15 / dt); win += (win % 2 == 0)
        y = angles['axis_angle'].to_numpy()
        if len(y) > win:
            y_s = savgol_filter(y, win, 2)
            dy = np.gradient(y_s, dt)
            cliff_prom = 1.5 * np.std(dy)

    cliffs = find_cliff_starts(angles, prominence_threshold=cliff_prom)
    mins   = find_extrema_on_signal(angles, prominence_threshold=1.5, find_minima=True)
    pairs  = pair_minima_with_preceding_cliffs(mins, cliffs, min_abs_diff=2.0)
    pairs_f= filter_close_pairs(pairs)

    if not pairs_f.empty:
        diffs = (pairs_f['max_axis_angle'] - pairs_f['min_axis_angle']).abs()
        X = float(diffs.mean())          # degrees
        # Convert to “mm” proxy exactly like your script (π/180 * 100 factor)
        avg_mm = X * 3.142 / 180.0 * 100.0
    else:
        X = 0.0
        avg_mm = 0.0

    result = {
        "metrics": {
            "linearDisplacement": {
                "Average_linear_disp_mm": round(avg_mm, 4)
            }
        },
        "_pretty": {
            "num_pairs": int(len(pairs_f)),
            "avg_abs_diff_deg": round(X, 4)
        }
    }
    return result

# ----------------------------
# CLI
# ----------------------------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("csv_path", help="Path to CSV generated by puck runner/streamer")
    args = ap.parse_args()
    try:
        out = analyze_csv(args.csv_path)
        print(json.dumps(out, ensure_ascii=False, default=str))
    except Exception as e:
        print(json.dumps({"error": str(e)}))

if __name__ == "__main__":
    main()
