import { spawn } from "child_process";
import path from "path";

interface RunPuckOptions {
  demo?: boolean;          // true = run demo mode, false = run real puck mode
  mac1?: string;           // required if demo = false
  mac2?: string;           // required if demo = false
  seconds?: number;
  outFile?: string;
  rate?: number;
  tolMs?: number;
  stallMs?: number;
  maxRetries?: number;
  backoff0?: number;
  verbose?: boolean;
}

/**
 * Run puck test through Python wrapper (puck_runner.py).
 * Returns a Promise that resolves when the script finishes.
 */
export function runPuckTest(options: RunPuckOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const {
      demo = false,
      mac1,
      mac2,
      seconds = 10,
      outFile = "synced_stream.csv",
      rate = 75,
      tolMs = 20,
      stallMs = 800,
      maxRetries = 8,
      backoff0 = 0.8,
      verbose = false,
    } = options;

    // Always call puck_runner.py
    const script = path.join(__dirname, "../puck-scripts/puck_runner.py");

    const args: string[] = [];

    // First arg = mode
    if (demo) {
      args.push("--demo");
    } else {
      if (!mac1 || !mac2) {
        return reject(new Error("MAC addresses required for real puck mode"));
      }
      args.push("--mac1", mac1, "--mac2", mac2);
    }

    args.push("--seconds", seconds.toString());
    args.push("--out", outFile);
    args.push("--rate", rate.toString());
    args.push("--tol-ms", tolMs.toString());
    args.push("--stall-ms", stallMs.toString());
    args.push("--max-retries", maxRetries.toString());
    args.push("--backoff0", backoff0.toString());
    if (verbose) args.push("--verbose");

    console.log(`🚀 Running: python ${script} ${args.join(" ")}`);

    const proc = spawn("C:\\Users\\omen\\AppData\\Local\\Programs\\Python\\Python313\\python.exe", [script, ...args], { stdio: "inherit" });

    proc.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Python script exited with code ${code}`));
      }
    });

    proc.on("error", (err) => {
      reject(err);
    });
  });
}
