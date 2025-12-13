import { Request, Response } from 'express';
import { User, Doctor, Patient } from '../models';
import Test from '../models/Test';
import { Appointment } from '../models/Appointment';
import { generatePatientCode } from '../scripts/generatePatientCode';
import { generateToken } from '../utils/jwt';
import axios from 'axios';
import fs from "fs";
import { spawn } from "child_process";
import path from "path";
import { execFile } from "child_process";

// ---------------- Download & Report ----------------
export const downloadAndSaveReport = async (req: Request, res: Response) => {
  try {
    const {
      appointmentId,
      patientId,
      upperPuckIdLeft,
      lowerPuckIdLeft,
      upperPuckIdRight,
      lowerPuckIdRight,
      legLength,
      timestamp,
    } = req.body;

    console.log("📥 Incoming request body:", req.body);

    if (!timestamp) {
      return res.status(400).json({ message: "timestamp is required" });
    }

    // Prefer upper puck id when both exist
    const leftPuckId  = upperPuckIdLeft  || lowerPuckIdLeft  || "";
    const rightPuckId = upperPuckIdRight || lowerPuckIdRight || "";

    if (!leftPuckId && !rightPuckId) {
      return res.status(400).json({ message: "At least one leg puckId is required" });
    }

    // Helper: download -> decode -> process for ONE puck id
    const processOneLeg = async (legLabel: "Left" | "Right", puckId: string) => {
      console.log(`🌐 (${legLabel}) Calling /mystage/download id="${puckId}" ts="${timestamp}"`);
      const awsResp = await axios.post(
        "https://rdj3988sm9.execute-api.eu-north-1.amazonaws.com/mystage/download",
        { id: puckId, timestamp },
        { headers: { "Content-Type": "application/json" } }
      );

      if (!Array.isArray(awsResp.data) || awsResp.data.length === 0) {
        console.warn(`⚠️ (${legLabel}) No files found in bucket`);
        return { legacy: null, filesProcessed: 0, metrics: null, plotsDir: null };
      }

      const mergedObject: Record<string, any> = {};
      for (const fileEntry of awsResp.data) {
        if (!fileEntry.filename || !fileEntry.data_base64) continue;
        try {
          const decodedStr = Buffer.from(fileEntry.data_base64, "base64").toString("utf-8");
          const decodedJson = JSON.parse(decodedStr);
          mergedObject[fileEntry.filename] = decodedJson;
        } catch (err) {
          console.error(`❌ (${legLabel}) Decode/parse failure for ${fileEntry.filename}`, err);
        }
      }

      const filesProcessed = Object.keys(mergedObject).length;
      if (filesProcessed === 0) {
        console.warn(`⚠️ (${legLabel}) Decoded 0 files`);
        return { legacy: null, filesProcessed: 0, metrics: null, plotsDir: null };
      }

      // Optional local debug per leg
      const debugFile = `merged_payload_${legLabel.toLowerCase()}_debug.json`;
      try {
        fs.writeFileSync(debugFile, JSON.stringify(mergedObject, null, 2));
      } catch {}

      console.log(`🚀 (${legLabel}) Sending merged payload to /new1/process`);
      const processedResp = await axios.post(
        "https://knd87dm4x9.execute-api.eu-north-1.amazonaws.com/new1/process",
        mergedObject,
        { headers: { "Content-Type": "application/json" } }
      );

      return {
        legacy: mergedObject,
        filesProcessed,
        metrics: processedResp.data?.metrics || processedResp.data || null,
        plotsDir: processedResp.data?.plotsDir || null,
      };
    };

    // Run per-leg (only for legs provided)
    const [left, right] = await Promise.all([
      leftPuckId  ? processOneLeg("Left",  leftPuckId)  : Promise.resolve(null),
      rightPuckId ? processOneLeg("Right", rightPuckId) : Promise.resolve(null),
    ]);

    // Base name the UI can use for plots (e.g., "<timestamp>")
    const baseName =
      typeof timestamp === "string" ? timestamp : String(timestamp ?? "");

    // If only one leg present, keep previous flat shape for backward compatibility
    if (left && !right) {
      return res.status(200).json({
        message: "Processed report ready",
        appointmentId,
        patientId,
        legLength,
        filesProcessed: left.filesProcessed,
        metrics: left.metrics,
        plotsDir: left.plotsDir,
        legacy: left.legacy,
        leg: "Left",
        baseName,
      });
    }
    if (right && !left) {
      return res.status(200).json({
        message: "Processed report ready",
        appointmentId,
        patientId,
        legLength,
        filesProcessed: right.filesProcessed,
        metrics: right.metrics,
        plotsDir: right.plotsDir,
        legacy: right.legacy,
        leg: "Right",
        baseName,
      });
    }

    // ---------- Both legs present: shape per-test/per-leg ----------
    const filesProcessed = {
      Left: left?.filesProcessed ?? 0,
      Right: right?.filesProcessed ?? 0,
      total: (left?.filesProcessed ?? 0) + (right?.filesProcessed ?? 0),
    };

    // If processor already returns a per-test map, pull by key; otherwise fallback to whole object
    const getTest = (legObj: any, key: string) =>
      legObj?.metrics && typeof legObj.metrics === "object" && key in legObj.metrics
        ? legObj.metrics[key]
        : (legObj?.metrics ?? null);

    const metrics = {
      rangeOfMotion: {
        left:  getTest(left,  "rangeOfMotion"),
        right: getTest(right, "rangeOfMotion"),
      },
      propioception: {
        left:  getTest(left,  "propioception"),
        right: getTest(right, "propioception"),
      },
      varusThrust: {
        left:  getTest(left,  "varusThrust"),
        right: getTest(right, "varusThrust"),
      },
      linearDisplacement: {
        left:  getTest(left,  "linearDisplacement"),
        right: getTest(right, "linearDisplacement"),
      },
      angularDisplacement: {
        left:  getTest(left,  "angularDisplacement"),
        right: getTest(right, "angularDisplacement"),
      },
    } as const;

    // If you don’t have per-test plots directories, reuse leg-level dir for each test
    const plotsDir = {
      rangeOfMotion:      { left: left?.plotsDir ?? null, right: right?.plotsDir ?? null },
      propioception:      { left: left?.plotsDir ?? null, right: right?.plotsDir ?? null },
      varusThrust:        { left: left?.plotsDir ?? null, right: right?.plotsDir ?? null },
      linearDisplacement: { left: left?.plotsDir ?? null, right: right?.plotsDir ?? null },
      angularDisplacement:{ left: left?.plotsDir ?? null, right: right?.plotsDir ?? null },
    } as const;

    return res.status(200).json({
      message: "Processed report ready",
      appointmentId,
      patientId,
      legLength,
      filesProcessed,
      metrics,
      plotsDir,
      legacy: {
        Left: left?.legacy ?? null,
        Right: right?.legacy ?? null,
      },
      baseName,
    });
  } catch (error: any) {
    console.error("💥 Error in downloadAndSaveReport:", error?.response?.data || error.message || error);
    return res.status(500).json({
      message: "Failed to process report",
      error: error?.message || "Unknown error",
    });
  }
};

// ---------------- Login ----------------
export const loginDoctor = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      res.status(400).json({ 
        message: 'Missing required fields',
        required: ['email', 'password']
      });
      return;
    }

    const doctor = await Doctor.findOne({ email });
    if (!doctor || doctor.password !== password) {
      res.status(401).json({ message: 'Invalid credentials' });
      return;
    }

    const user = await User.findById(doctor.userId);
    if (!user) {
      res.status(404).json({ message: 'User not found' });
      return;
    }

    const token = generateToken({
      userId: doctor._id.toString(),
      email: doctor.email,
      role: 'doctor'
    });

    res.status(200).json({
      message: 'Login successful',
      data: {
        id: doctor._id,
        name: user.name,
        email: doctor.email,
        gender: doctor.gender,
        testMetrics: doctor.testMetrics,
        token
      }
    });

  } catch (error) {
    res.status(500).json({ 
      message: 'Error logging in',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// ---------------- Dashboard ----------------
export const getDashboardData = async (req: Request, res: Response): Promise<void> => {
  try {
    const doctor = (req as any).doctor;
    if (!doctor) {
      res.status(401).json({ message: 'Authentication required' });
      return;
    }
    
    const appointments = await Appointment.find({ doctorId: doctor._id })
      .populate('userId', 'name');
    
    await doctor.populate('userId', 'name');
    const doctorName = doctor.userId?.name || 'Doctor';
    
    res.status(200).json({
      message: 'Dashboard data retrieved successfully',
      data: {
        appointments,
        doctorName,
        testMetrics: doctor.testMetrics
      }
    });
  } catch (error) {
    res.status(500).json({ 
      message: 'Error getting dashboard data',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

// ---------------- Create Appointment (doctor) ----------------
export const createAppointment = async (req: Request, res: Response): Promise<void> => {
  try {
    const doctor = (req as any).doctor; // ✅ comes from DocAuthMiddleware
    if (!doctor) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    const {
      name,
      age,
      sex,
      phoneNumber,
      address,
      yearsWithKneePain,
      monthsWithKneePain,
      kneeCondition,
      stageofknee,
      monthsSinceSurgery,
      otherMorbidities,
      AnyotherKneeIssues,
      vasScores,
      rehabDuration,
      mriImage,
      appointmentDate,
      patientId
    } = req.body;

    if (!name || !age || !sex || !phoneNumber || !rehabDuration || !kneeCondition || !appointmentDate) {
      res.status(400).json({ message: "Missing required fields" });
      return;
    }

    let patient;
    let user;
    let finalpatientId = patientId;

    if (!patientId) {
      // Generate unique patientId
      let unique = false;
      let newCode = '';
      while (!unique) {
        newCode = generatePatientCode();
        const existing = await Patient.findOne({ patientId: newCode });
        if (!existing) unique = true;
      }
      finalpatientId = newCode;

      user = await User.create({
        name,
        role: 'patient'
      });

      patient = await Patient.create({
        userId: user._id,
        age,
        sex,
        phoneNumber,
        address,
        yearsWithKneePain,
        monthsWithKneePain,
        kneeCondition,
        stageofknee,
        monthsSinceSurgery,
        mriImage,
        otherMorbidities,
        AnyotherKneeIssues,
        vasScores,
        vasAverage: vasScores?.length
          ? vasScores.reduce((a: number, b: number) => a + b, 0) / vasScores.length
          : null,
        rehabDuration,
        tests: [],
        patientId: finalpatientId
      });

      // link patient to doctor
      doctor.patients.push(patient._id);
      await doctor.save();
    } else {
      patient = await Patient.findOne({ patientId });
      if (!patient) {
        res.status(404).json({ message: "Patient not found" });
        return;
      }
      user = await User.findById(patient.userId);
      if (!user) {
        res.status(404).json({ message: "User for the patient not found" });
        return;
      }
    }

    const appointment = await Appointment.create({
      userId: user._id,
      age: patientId ? patient.age : age,
      sex: patientId ? patient.sex : sex,
      phoneNumber: patientId ? patient.phoneNumber : phoneNumber,
      address: patientId ? patient.address : address,
      yearsWithKneePain: patientId ? patient.yearsWithKneePain : yearsWithKneePain,
      monthsWithKneePain: patientId ? patient.monthsWithKneePain : monthsWithKneePain,
      kneeCondition: patientId ? patient.kneeCondition : kneeCondition,
      stageofknee: patientId ? patient.stageofknee : stageofknee,
      monthsSinceSurgery: patientId ? patient.monthsSinceSurgery : monthsSinceSurgery,
      otherMorbidities: patientId ? patient.otherMorbidities : otherMorbidities,
      AnyotherKneeIssues: patientId ? patient.AnyotherKneeIssues : AnyotherKneeIssues,
      vasScores,
      vasAverage: vasScores?.length
        ? vasScores.reduce((a: number, b: number) => a + b, 0) / vasScores.length
        : null,
      rehabDuration: patientId ? patient.rehabDuration : rehabDuration,
      mriImage: patientId ? patient.mriImage : mriImage,
      doctorId: doctor._id, // ✅ logged in doctor
      appointmentDate,
      patientId: finalpatientId
    });

    res.status(201).json({
      message: "Appointment created successfully",
      data: {
        id: appointment._id,
        name: user.name,
        age: appointment.age,
        sex: appointment.sex,
        kneeCondition: appointment.kneeCondition,
        appointmentDate: appointment.appointmentDate,
        patientId: finalpatientId
      }
    });
  } catch (error) {
    res.status(500).json({
      message: "Error creating appointment",
      error: error instanceof Error ? error.message : "Unknown error"
    });
  }
};

// ---------------- Save Test Results ----------------
export const saveTestResults = async (req: Request, res: Response): Promise<void> => {
  try {
    /**
     * Supports BOTH shapes now:
     * 1) Flat (single leg):
     *    - metrics: {...}, csvResults: CsvResult[], plotsDir: string, plots: string[], filesProcessed: number
     * 2) Per-leg:
     *    - metrics: { Left: {...} | null, Right: {...} | null }
     *    - csvResults: { Left?: CsvResult[], Right?: CsvResult[] }
     *    - plotsDir:   { Left?: string, Right?: string }
     *    - plots:      { Left?: string[], Right?: string[] }
     *    - filesProcessed: { Left?: number, Right?: number, total?: number }
     */

    const {
      appointmentId,
      patientId,
      upperPuckIdLeft,
      lowerPuckIdLeft,
      upperPuckIdRight,
      lowerPuckIdRight,
      legLength,
      testResults,
      doctorNotes,
      filesProcessed,
      timestamp,
      metrics,     // can be flat OR {Left,Right}
      csvResults,  // can be array OR {Left,Right}
      plotsDir,    // can be string OR {Left,Right}
      plots        // can be array OR {Left,Right}
    } = req.body as any;

    const doctor = (req as any).doctor;
    if (!doctor) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    // Ensure doctor has test metrics
    if (!doctor.testMetrics || typeof doctor.testMetrics.testsRemaining !== "number") {
      res.status(403).json({
        message: "Doctor test metrics unavailable. Please contact admin."
      });
      return;
    }

    if (doctor.testMetrics.testsRemaining < 1) {
      res.status(403).json({
        message: `Insufficient tests remaining. You have ${doctor.testMetrics.testsRemaining} tests left.`,
        currentMetrics: doctor.testMetrics
      });
      return;
    }

    // ---- Validation (allow legacy OR new metrics; keep existing puck & length checks) ----
    if (
      !patientId ||
      !upperPuckIdLeft ||
      !lowerPuckIdLeft ||
      !upperPuckIdRight ||
      !lowerPuckIdRight ||
      !legLength ||
      (!testResults && !metrics) ||
      !doctorNotes
    ) {
      res.status(400).json({
        message: "Missing required fields",
        required: [
          "patientId",
          "upperPuckIdLeft",
          "lowerPuckIdLeft",
          "upperPuckIdRight",
          "lowerPuckIdRight",
          "legLength",
          "testResults or metrics",
          "doctorNotes"
        ]
      });
      return;
    }

    // ----------------------------
    // Normalize per-leg vs flat shapes
    // ----------------------------

    // filesProcessed → number
    const filesProcessedTotal =
      typeof filesProcessed === "number"
        ? filesProcessed
        : (filesProcessed && typeof filesProcessed === "object")
          ? (Number(filesProcessed.total) ||
             Number(filesProcessed.Left || 0) + Number(filesProcessed.Right || 0))
          : 0;

    // metrics → keep Mixed (can be flat or {Left,Right})
    const normalizedMetrics = metrics ?? {};

    // csvResults → ALWAYS array in DB
    let normalizedCsvResults: any[] = [];
    if (Array.isArray(csvResults)) {
      normalizedCsvResults = csvResults;
    } else if (csvResults && typeof csvResults === "object") {
      const leftRows  = Array.isArray(csvResults.Left)  ? csvResults.Left.map((r: any) => ({ ...r, leg: "Left" }))   : [];
      const rightRows = Array.isArray(csvResults.Right) ? csvResults.Right.map((r: any) => ({ ...r, leg: "Right" })) : [];
      normalizedCsvResults = [...leftRows, ...rightRows];
    }

    // plots → merge per-leg arrays if object
    let normalizedPlots: string[] = [];
    if (Array.isArray(plots)) {
      normalizedPlots = plots;
    } else if (plots && typeof plots === "object") {
      normalizedPlots = [
        ...(Array.isArray(plots.Left)  ? plots.Left  : []),
        ...(Array.isArray(plots.Right) ? plots.Right : []),
      ];
    }

    // plotsDir → your schema expects a string; if object per-leg is sent, we keep this empty and rely on `plots`
    const normalizedPlotsDir =
      typeof plotsDir === "string" ? plotsDir : "";

    // ----------------------------
    // Create new test record
    // ----------------------------
    const newTest = await Test.create({
      appointmentId,
      patientId,
      doctorId: doctor._id,
      upperPuckIdLeft,
      lowerPuckIdLeft,
      upperPuckIdRight,
      lowerPuckIdRight,
      legLength,
      timestamp: timestamp || Date.now(),
      testDate: new Date(),

      // ✅ legacy fields
      maxRangeOfMotion: testResults?.rangeOfMotion || 0,
      maxLinearDisplacement: testResults?.linearDisplacement || 0,
      maxAngularDisplacement: testResults?.angularDisplacement || 0,
      timeSeriesData: testResults?.timeSeriesData || [],

      // ✅ count of processed files (supports per-leg)
      filesProcessed: filesProcessedTotal,

      // ✅ notes
      doctorNotes,

      // ✅ CSV analysis (now supports per-leg in Mixed)
      metrics: normalizedMetrics,             // Mixed — can hold {Left,Right} or flat object
      csvResults: normalizedCsvResults,       // always an array
      plotsDir: normalizedPlotsDir,           // string; if per-leg dirs were sent, rely on `plots`
      plots: normalizedPlots                  // merged list of plot paths
    });

    // Attach test to patient
    await Patient.findOneAndUpdate(
      { userId: patientId },              // NOTE: ensure this matches how you store patient linkage
      { $push: { tests: newTest._id } },
      { new: true }
    );

    // Delete appointment if provided
    if (appointmentId) {
      try {
        await Appointment.findByIdAndDelete(appointmentId);
      } catch (err) {
        console.error("Error deleting appointment:", err);
      }
    }

    // Update doctor's counters
    try {
      await Doctor.findByIdAndUpdate(
        doctor._id,
        {
          $inc: {
            "testMetrics.testsDone": 1,
            "testMetrics.testsRemaining": -1
          }
        },
        { new: true }
      );
    } catch (err) {
      console.error("Error updating doctor test counters:", err);
    }

    res.status(201).json({
      message: "Test results saved successfully",
      testId: newTest._id,
      data: newTest
    });
  } catch (error) {
    console.error("Error saving test results:", error);
    res.status(500).json({
      message: "Error saving test results",
      error: error instanceof Error ? error.message : "Unknown error"
    });
  }
};

// ---------------- Run Puck Test ----------------
export const runPuckTest = async (req: Request, res: Response) => {
  try {
    const { testType, demoMode, patientId, appointmentId, mac1, mac2, leg } = req.body;

    if (!testType) {
      return res.status(400).json({ message: "testType is required" });
    }
    if (!leg || !["Left", "Right"].includes(leg)) {
      return res.status(400).json({ message: "leg is required and must be 'Left' or 'Right'" });
    }

    // output filename (unique by timestamp) — include leg in filename
    const timestamp = Date.now();
    const outFile = path.join(__dirname, `../../uploads/${testType}_${leg}_${timestamp}.csv`);

    // ensure uploads folder exists
    if (!fs.existsSync(path.dirname(outFile))) {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
    }

    // Python script path (same file for both modes in your case)
    const script = path.join(__dirname, "../../../python/puck_runner.py");

    console.log(`🚀 Running ${demoMode ? "demo" : "real"} puck test for ${testType} (${leg})`);

    const args: string[] = [];

    if (demoMode) {
      args.push("--demo"); // ✅ force demo mode
    } else {
      if (!mac1 || !mac2) {
        return res.status(400).json({ message: "mac1 and mac2 required in real mode" });
      }
      args.push("--mac1", mac1, "--mac2", mac2);
    }

    args.push(
      "--seconds", "10",
      "--out", outFile,
      "--rate", "75",
      "--tol-ms", "20"
    );

    // Spawn python process
    const py = spawn("python", [script, ...args]);

    py.stdout.on("data", (data) => {
      console.log(`🐍 [PYTHON]: ${data}`);
    });

    py.stderr.on("data", (data) => {
      console.error(`❌ [PYTHON-ERR]: ${data}`);
    });

    py.on("close", (code) => {
      if (code === 0 && fs.existsSync(outFile)) {
        console.log(`✅ Test finished, CSV saved at ${outFile}`);
        return res.status(200).json({
          message: "Test completed",
          testType,
          leg,
          patientId,
          appointmentId,
          csvFile: path.basename(outFile) // just send filename
        });
      } else {
        return res.status(500).json({ message: "Python process failed" });
      }
    });
  } catch (error: any) {
    console.error("💥 Error in runPuckTest:", error);
    return res.status(500).json({
      message: "Failed to run puck test",
      error: error?.message || "Unknown error",
    });
  }
};


// ---------------- Run CSV Analysis ----------------
export const runCsvAnalysis = async (req: Request, res: Response) => {
  try {
    const { csvPath, testType, leg } = req.body; // <— include testType + leg

    if (!csvPath) {
      return res.status(400).json({ message: "csvPath is required" });
    }

    // Map testType to python script
    const SCRIPTS: Record<string, string> = {
      rangeOfMotion: "process_csv.py",
      propioception: "process_csv_prop.py",
      varusThrust: "process_csv_varus.py",
      linearDisplacement: "process_csv_ld.py",
      angularDisplacement: "process_csv_angdisp.cpp"
    };

    // If not provided, try to infer from the filename: "<testType>_<Leg>_<timestamp>.csv"
    const base = path.basename(csvPath);
    const inferredType = testType || base.split("_")[0];       // e.g., "rangeOfMotion_Left_173...csv" -> "rangeOfMotion"
    const inferredLeg  = leg || (/_(Left|Right)_/.exec(base)?.[1] ?? null);

    const scriptName = SCRIPTS[inferredType];
    if (!scriptName) {
      return res.status(400).json({
        message:
          `Unknown testType "${inferredType}". Expected one of: ${Object.keys(SCRIPTS).join(", ")}`,
      });
    }

    const absPath = path.resolve(csvPath);
    const scriptPath = path.join(__dirname, "../../../python", scriptName);

    // Small guard: make sure the script exists
    if (!fs.existsSync(scriptPath)) {
      return res.status(500).json({ message: `Analyzer not found: ${scriptPath}` });
    }

    console.log(`🚀 Running ${scriptName} on:`, absPath);

    execFile(
      process.env.PYTHON_BIN || "python",
      [scriptPath, absPath],              // add flags here if needed (e.g., "--save-plots")
      { maxBuffer: 100 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (stderr && stderr.trim()) console.warn("⚠️ Python stderr:", stderr.trim());

        if (error) {
          console.error("❌ Python execution error:", error);
          return res.status(500).json({ message: "Python execution failed", error: error.message });
        }

        try {
          const cleaned = stdout.trim();
          console.log("🐍 Python JSON output preview:", cleaned.slice(0, 2000));
          const metrics = JSON.parse(cleaned);

          return res.status(200).json({
            message: "CSV processed successfully",
            testType: inferredType,
            leg: inferredLeg,
            metrics,
            plotsDir: path.dirname(absPath),
            baseName: path.basename(absPath, ".csv"),
          });
        } catch (parseErr) {
          console.error("❌ Failed to parse Python JSON output:", parseErr, "Raw preview:", stdout.slice(0, 300));
          return res.status(500).json({
            message: "Failed to parse Python JSON output",
            error: parseErr instanceof Error ? parseErr.message : String(parseErr),
          });
        }
      }
    );
  } catch (err) {
    console.error("💥 Unexpected error in runCsvAnalysis:", err);
    res.status(500).json({
      message: "Internal server error",
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
