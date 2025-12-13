import sys
import os
import json
import pandas as pd
import numpy as np
import matplotlib.pyplot as plt

def quaternion_to_axis_angle(q):
    """
    Converts a quaternion (w, x, y, z) to its axis-angle representation in degrees.
    """
    w, x, y, z = q
    norm = np.sqrt(w*w + x*x + y*y + z*z)
    if norm == 0:
        return 0.0
    w, x, y, z = w/norm, x/norm, y/norm, z/norm
    # Ensure numerical safety
    w = np.clip(w, -1.0, 1.0)
    angle = 2 * np.arccos(w)
    return np.degrees(angle)

def compute_axis_angle(df, prefix):
    """
    Computes the axis angle for a given puck prefix (e.g., 'P1') and
    adds it as a new column to the DataFrame.
    """
    cols = [f"{prefix}_QW", f"{prefix}_QX", f"{prefix}_QY", f"{prefix}_QZ"]
    if all(col in df.columns for col in cols):
        df[f"{prefix}_axis_angle"] = df[cols].apply(
            lambda row: quaternion_to_axis_angle(row.values), axis=1
        )

def main():
    """
    Main entry point for the script:
    - Reads a CSV file from command line
    - Computes axis angles
    - Saves plots
    - Computes analysis metrics
    - Prints JSON results to stdout and a human-readable summary to stderr
    """
    if len(sys.argv) < 2:
        print("Usage: python process_csv.py <file.csv>", file=sys.stderr)
        sys.exit(1)

    file_path = sys.argv[1]
    if not os.path.exists(file_path):
        print(f"Error: File not found at '{file_path}'", file=sys.stderr)
        sys.exit(1)

    try:
        df = pd.read_csv(file_path)
    except Exception as e:
        print(f"Error reading CSV: {e}", file=sys.stderr)
        sys.exit(1)

    base_name = os.path.splitext(os.path.basename(file_path))[0]

    # Parse timestamps
    if "epoch (ms)" in df.columns:
        df["timestamp"] = pd.to_datetime(
            df["epoch (ms)"], unit="ms", utc=True
        ).dt.tz_convert("Asia/Kolkata")
    elif "timestamp" not in df.columns:
        df["timestamp"] = pd.RangeIndex(start=0, stop=len(df), step=1)

    # Compute axis angles for both pucks
    compute_axis_angle(df, "P1")
    compute_axis_angle(df, "P2")

    # --- Plotting Section ---
    for puck, color in [("P1", "b"), ("P2", "g")]:
        col = f"{puck}_axis_angle"
        if col in df.columns:
            plt.figure(figsize=(10, 5))
            plt.plot(
                df["timestamp"], df[col],
                label=f"{puck} Axis Angle", linewidth=1.2, color=color
            )
            plt.xlabel("Time (IST)")
            plt.ylabel("Axis Angle (degrees)")
            plt.title(f"{puck} Axis Angle vs Time")
            plt.legend()
            plt.grid(True, linestyle="--", alpha=0.6)
            plt.tight_layout()
            out_file = f"{base_name}_{puck}.png"
            plt.savefig(out_file)
            print(f"Plot for {puck} saved as: {out_file}", file=sys.stderr)
            plt.close()

    # --- Analysis Metrics ---
    results = {}
    if (
        "P1_axis_angle" in df.columns
        and "P2_axis_angle" in df.columns
        and not df["P1_axis_angle"].empty
        and not df["P2_axis_angle"].empty
    ):
        n1, n2 = len(df["P1_axis_angle"]), len(df["P2_axis_angle"])
        k1, k2 = max(1, int(np.ceil(0.02 * n1))), max(1, int(np.ceil(0.02 * n2)))

        # Initial averages
        avg_p1_ini = df["P1_axis_angle"].iloc[:k1].mean()
        avg_p2_ini = df["P2_axis_angle"].iloc[:k2].mean()

        # Extrema (max deviation from initial avg)
        deviation_p1 = df["P1_axis_angle"] - avg_p1_ini
        extrema_idx_p1 = deviation_p1.abs().idxmax()
        extrema_p1 = df["P1_axis_angle"].loc[extrema_idx_p1]

        deviation_p2 = df["P2_axis_angle"] - avg_p2_ini
        extrema_idx_p2 = deviation_p2.abs().idxmax()
        extrema_p2 = df["P2_axis_angle"].loc[extrema_idx_p2]

        # End averages
        avg_p1_end = df["P1_axis_angle"].tail(k1).mean()
        avg_p2_end = df["P2_axis_angle"].tail(k2).mean()

        # Combined metrics
        initial_avg = (avg_p1_ini + avg_p2_ini) / 2
        end_avg = (avg_p1_end + avg_p2_end) / 2
        deviation_sum = abs(extrema_p1 - avg_p1_end) + abs(extrema_p2 - avg_p2_end)

        # Human-readable output (stderr)
        print("\n--- Analysis Results ---", file=sys.stderr)
        print(f"Θ1o (P1 initial avg): {avg_p1_ini:.4f}°", file=sys.stderr)
        print(f"Θ2o (P2 initial avg): {avg_p2_ini:.4f}°", file=sys.stderr)
        print(f"Θ1e (P1 end avg): {avg_p1_end:.4f}°", file=sys.stderr)
        print(f"Θ2e (P2 end avg): {avg_p2_end:.4f}°", file=sys.stderr)
        print(f"Θ1_extrema (P1): {extrema_p1:.4f}° [idx={extrema_idx_p1}]", file=sys.stderr)
        print(f"Θ2_extrema (P2): {extrema_p2:.4f}° [idx={extrema_idx_p2}]", file=sys.stderr)
        print(f"(Θ1o + Θ2o)/2: {initial_avg:.4f}°", file=sys.stderr)
        print(f"(Θ1e + Θ2e)/2: {end_avg:.4f}°", file=sys.stderr)
        print(f"|Θ1_extrema − Θ1e| + |Θ2_extrema − Θ2e|: {deviation_sum:.4f}°", file=sys.stderr)

        # JSON results (stdout)
        results = {
            "Theta1_initial_avg": avg_p1_ini,
            "Theta2_initial_avg": avg_p2_ini,
            "Theta1_end_avg": avg_p1_end,
            "Theta2_end_avg": avg_p2_end,
            "Theta1_extrema": extrema_p1,
            "Theta2_extrema": extrema_p2,
            "Theta1_extrema_index": int(extrema_idx_p1),
            "Theta2_extrema_index": int(extrema_idx_p2),
            "initial_avg": initial_avg,
            "end_avg": end_avg,
            "deviation_sum": deviation_sum,
        }
    else:
        print("\n--- Analysis Results ---", file=sys.stderr)
        print("Skipping analysis because one or both pucks have no data.", file=sys.stderr)

    # Always print JSON (even if empty) to stdout
    print(json.dumps(results, indent=2))

if __name__ == "__main__":
    main()
