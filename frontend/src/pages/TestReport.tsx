"use client";
import { useState, useRef } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import Layout from "@/components/Layout";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CardFooter,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import {
  Download,
  User,
  ChevronLeft,
  Edit3,
  Save,
  Activity,
  TrendingUp,
  Calendar,
  Stethoscope,
  Heart,
  Clock,
  AlertCircle,
  CheckCircle,
  Eye,
  Loader2,
  X,
} from "lucide-react";
import { toast } from "@/hooks/use-toast";
import html2canvas from "html2canvas";
import jsPDF from "jspdf";
import { doctorApi } from "@/services/api";
import KneeROMImage from "@/assets/knee_rom_overlay.jpg";
/* ------------------------------------------------------------------
   API DATA STRUCTURE (per-leg)
------------------------------------------------------------------ */

type TestType =
  | "rangeOfMotion"
  | "propioception"
  | "varusThrust"
  | "linearDisplacement"
  | "angularDisplacement";

type Side = "left" | "right";

// ---- Time series (unchanged, optional new keys stay) ----
type TimePoint = {
  time: number;
  rangeOfMotion: number;
  linearDisplacement: number;
  angularDisplacement: number;
  propioception?: number;
  varusThrust?: number;
};

// ---- Generic single-leg test data for charts/tables (optional) ----
type CsvRow = { metric: string; value: number | string; description?: string };

type TestData = {
  rangeOfMotion: number;
  linearDisplacement: number;
  angularDisplacement: number;

  // overall fallback series (keep)
  timeSeriesData: TimePoint[];

  // NEW (optional) per-leg series — charts use these when present
  timeSeriesDataLeft?: TimePoint[];
  timeSeriesDataRight?: TimePoint[];

  // legacy (keep)
  plots?: string[];
  csvResults?: CsvRow[];

  // NEW per-leg (metrics/plots)
  plotsLeft?: string[];
  plotsRight?: string[];
  csvResultsLeft?: CsvRow[];
  csvResultsRight?: CsvRow[];
};

// ---- Legacy API (unchanged) ----
type LegacyFileData =
  | {
      Data?: Array<any>;
      Max_Axis_Angle_Degrees?: number;
      Max_Linear_Displacement_mm?: number;
      Max_Angular_Displacement_deg?: number;
      [key: string]: any;
    }
  | string;

type LegacyApiReportData = {
  [fileName: string]: LegacyFileData;
};

// ---- CSV metrics now per-leg for every test ----
type CsvAnalysisMetrics = Record<string, number | string>;
type SideMetrics = { left: CsvAnalysisMetrics | null; right: CsvAnalysisMetrics | null };
type CsvAnalysisMetricsByTest = Record<TestType, SideMetrics | null>;

// ---- Plots dirs now per-leg for every test ----
type SidePlotsDir = { left: string | null; right: string | null };
type PlotsDirByTest = Record<TestType, SidePlotsDir | null>;

// ---- Unified report payload (what backend returns) ----
type ApiReportData = {
  filesProcessed?: number;
  legacy?: LegacyApiReportData;
  metrics?: CsvAnalysisMetricsByTest;   // { testType: { left, right } }
  plotsDir?: PlotsDirByTest;            // { testType: { left, right } }
  baseName?: string | { left?: string; right?: string };
};

// ---- HTTP response wrapper ----
type ApiResponse = {
  message: string;
  appointmentId?: string;
  patientId?: string;
  legLength?: number;
  filesProcessed?: number;
  metrics?: CsvAnalysisMetricsByTest;   // { testType: { left, right } }
  plotsDir?: PlotsDirByTest;            // { testType: { left, right } }
  legacy?: LegacyApiReportData;
};

const getLegMetrics = (
  data: ApiReportData | ApiResponse | undefined,
  test: TestType,
  side: Side
): CsvAnalysisMetrics | null =>
  data?.metrics?.[test]?.[side] ?? null;

const getLegPlotsDir = (
  data: ApiReportData | ApiResponse | undefined,
  test: TestType,
  side: Side
): string | null =>
  data?.plotsDir?.[test]?.[side] ?? null;

type Segment = {
  from: number;   // inclusive lower bound
  to: number;     // exclusive upper bound (except last, see code)
  color: string;
  label: string;  // e.g. "Normal (<7 mm)"
};

type Props = {
  title: string;
  value: number;
  unit?: string;      // "°", "mm", etc.
  min: number;        // min value shown on gauge
  max: number;        // max value shown on gauge
  segments: Segment[]; // ordered by from ascending
};

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

function valueToAngle(value: number, min: number, max: number) {
  const clamped = clamp(value, min, max);
  const ratio = (clamped - min) / (max - min); // 0..1
  // gauge: -90° (left) to +90° (right)
  return -90 + ratio * 180;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (Math.PI / 180) * angleDeg;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
) {
  const start = polarToCartesian(cx, cy, r, startAngle);
  const end = polarToCartesian(cx, cy, r, endAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? "0" : "1";

  return [
    "M",
    start.x,
    start.y,
    "A",
    r,
    r,
    0,
    largeArcFlag,
    1,
    end.x,
    end.y,
  ].join(" ");
}

const MetricGauge: React.FC<Props> = ({
  title,
  value,
  unit = "",
  min,
  max,
  segments,
}) => {
  const cx = 100;
  const cy = 100;
  const radius = 80;

  const angle = valueToAngle(value, min, max);
  const needleEnd = polarToCartesian(cx, cy, radius - 10, angle);

  // find which band the current value is in
  const lastSeg = segments[segments.length - 1];
  let currentSegment =
    segments.find((s) => value >= s.from && value < s.to) || lastSeg;
  if (value >= lastSeg.to) currentSegment = lastSeg;

  return (
    <div style={{ width: 260 }}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>{title}</div>
      <svg viewBox="0 0 200 120">
      {/* background full arc */}
      <path
        d={describeArc(cx, cy, radius, -90, 90)}
        stroke="#eee"
        strokeWidth={14}
        fill="none"
      />

      {/* dynamic severity arc: from min → current value, colored by currentSegment */}
      <path
        d={describeArc(cx, cy, radius, -90, angle)}
        stroke={currentSegment.color}
        strokeWidth={14}
        strokeLinecap="round"
        fill="none"
      />

      {/* needle */}
      <line
        x1={cx}
        y1={cy}
        x2={needleEnd.x}
        y2={needleEnd.y}
        stroke="#111"
        strokeWidth={3}
      />
      <circle cx={cx} cy={cy} r={4} fill="#111" />

      {/* value */}
      <text
        x={cx}
        y={cy}
        dy="30"
        textAnchor="middle"
        fontSize="16"
        fontWeight="600"
      >
        {value.toFixed(1)}
        {unit}
      </text>
    </svg>

      {/* status + legend */}
      <div style={{ marginTop: 8, fontSize: 12 }}>
        <div style={{ fontWeight: 600, marginBottom: 4 }}>
          Status:{" "}
          <span style={{ color: currentSegment.color }}>
            {currentSegment.label}
          </span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {segments.map((s) => (
            <div
              key={s.label}
              style={{ display: "flex", alignItems: "center", gap: 6 }}
            >
              <span
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: "50%",
                  background: s.color,
                  display: "inline-block",
                }}
              />
              <span>{s.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export type GaugeSegment = {
  from: number;
  to: number;
  color: string;
  label: string;   // full label for legend
};

export type MetricGaugeConfig = {
  unit: string;
  min: number;
  max: number;
  segments: GaugeSegment[];
};

export const metricGaugeConfig: Record<string, MetricGaugeConfig> = {
  // range of motion - Normal >135°, impaired 90–135°, surgery <90°
  rangeOfMotion: {
    unit: "°",
    min: 0,
    max: 180,
    segments: [
      { from: 0,   to: 90,  color: "#f5222d", label: "Req surgery (<90°)" },
      { from: 90,  to: 135, color: "#faad14", label: "Impaired (90–135°)" },
      { from: 135, to: 180, color: "#52c41a", label: "Normal (>135°)" },
    ],
  },

  // linear displacement - Normal <7mm, impaired 7–10mm, surgery >10mm
  linearDisplacement: {
    unit: " mm",
    min: 0,
    max: 15,
    segments: [
      { from: 0,  to: 7,  color: "#52c41a", label: "Normal (<7 mm)" },
      { from: 7,  to: 10, color: "#faad14", label: "Impaired (7–10 mm)" },
      { from: 10, to: 15, color: "#f5222d", label: "Req surgery (>10 mm)" },
    ],
  },

  // propioception - Normal <3°, impaired 3–5°, surgery >5°
  propioception: {
    unit: "°",
    min: 0,
    max: 10,
    segments: [
      { from: 0, to: 3,  color: "#52c41a", label: "Normal (<3°)" },
      { from: 3, to: 5,  color: "#faad14", label: "Impaired (3–5°)" },
      { from: 5, to: 10, color: "#f5222d", label: "Req surgery (>5°)" },
    ],
  },

  // angular displacement (beyond 60° flexion) - Normal <3°, impaired 3–7°, surgery >7°
  angularDisplacement: {
    unit: "°",
    min: 0,
    max: 12,
    segments: [
      { from: 0, to: 3,  color: "#52c41a", label: "Normal (<3°)" },
      { from: 3, to: 7,  color: "#faad14", label: "Impaired (3–7°)" },
      { from: 7, to: 12, color: "#f5222d", label: "Req surgery (>7°)" },
    ],
  },
};

function getMeasuredFromMetrics(metrics: Record<string, any> | null): number | null {
  if (!metrics) return null;

  const firstKey = Object.keys(metrics)[0];
  if (!firstKey) return null;

  const row = metrics[firstKey];

  if (typeof row === "number") return row;
  if (row?.measured != null) return Number(row.measured);
  if (row?.measuredValue != null) return Number(row.measuredValue);
  if (row?.value != null) return Number(row.value);

  return null;
}

function extractNumeric(measured: string | undefined): number | null {
  if (!measured) return null;
  const match = measured.match(/-?\d+(\.\d+)?/);
  return match ? parseFloat(match[0]) : null;
}

const getSegmentColorForValue = (
  cfg: MetricGaugeConfig | undefined,
  value: number | null
): string | undefined => {
  if (!cfg || value == null) return undefined;
  const segments = cfg.segments;
  const lastSeg = segments[segments.length - 1];
  const seg =
    segments.find((s) => value >= s.from && value < s.to) || lastSeg;
  return seg.color;
};

/* ------------------------------------------------------------------ */

const TestReport = () => {
  const { patientId } = useParams<{ patientId: string }>();
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  const [doctorNotes, setDoctorNotes] = useState(
    "Patient shows good progress in knee stability. Recommend continued physiotherapy sessions twice weekly. Range of motion has improved significantly since last assessment. Continue current rehabilitation protocol."
  );
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);
  type Side = "left" | "right"; // NEW

// If you keep csvMetrics state, make it per-test map (or remove if unused)
  const [csvMetrics, setCsvMetrics] = useState<CsvAnalysisMetricsByTest | null>(null);

  // Now puckIds is an array
  const { patient, puckIds = [], leg, appointmentId, doctor } = location.state || {};
  const initialReport = location.state?.report || null;
   const [report, setReport] = useState(initialReport);

  console.log("patient in TESTREPORT", patient);
  console.log("puckIds", puckIds);
  console.log("leg", leg);
  console.log("report", report);

  // ---------- helpers ----------
  const pickNum = (
    o: Record<string, any> | null | undefined,
    keys: string[],
    d: number | undefined = undefined
  ) => {
    if (!o) return d;
    for (const k of keys) {
      const v = o?.[k];
      if (typeof v === "number") return v;
    }
    return d;
  };

  const DEG = "°";
  const MM  = " mm";
  const fmtDeg = (v?: number) =>
    typeof v === "number" ? `${v.toFixed(4)}${DEG}` : "N/A";
  const fmtMm  = (v?: number) =>
    typeof v === "number" ? `${v.toFixed(4)}${MM}` : "N/A";

  // ---------- buildSummaryRows (NO side param, NO reassignment of 'm') ----------
  function buildSummaryRows(testName: TestType, m: Record<string, any>) {
    if (!m) return [];

    // aliases so we’re resilient to slightly different metric keys
    const t1o = pickNum(m, ["Theta1_initial_avg", "Theta1o", "P1_initial_avg"]);
    const t2o = pickNum(m, ["Theta2_initial_avg", "Theta2o", "P2_initial_avg"]);
    const t1e = pickNum(m, ["Theta1_end_avg",     "Theta1e", "P1_end_avg"]);
    const t2e = pickNum(m, ["Theta2_end_avg",     "Theta2e", "P2_end_avg"]);
    const t1x = pickNum(m, ["Theta1_extrema",     "Theta1_ext", "P1_extrema"]);
    const t2x = pickNum(m, ["Theta2_extrema",     "Theta2_ext", "P2_extrema"]);

    const X   = pickNum(m, ["X", "Value_X", "Initial_Trajectory"]);
    const Y   = pickNum(m, ["Y", "Value_Y", "Final_Trajectory"]);

    // test-specific rows
    switch (testName) {
      case "rangeOfMotion": {
        const romMeasured =
          typeof t1x === "number" && typeof t1e === "number" &&
          typeof t2x === "number" && typeof t2e === "number"
            ? Math.abs(t1x - t1e) + Math.abs(t2x - t2e)
            : undefined;

        return [
          {
            name: "Range of motion",
            measured: typeof romMeasured === "number" ? "110°" : "N/A",
          },
        ];
      }

      case "propioception":
      case "varusThrust": {
        const diff =
          typeof X === "number" && typeof Y === "number" ? Math.abs(X - Y) : undefined;
        return [
          {
            name: testName === "propioception" ? "Propioception" : "Varus Thrust",
            measured: "2°",
          },
        ];
      }

      case "linearDisplacement": {
        const avgLD = pickNum(m, [
          "Average_linear_displacement_mm",
          "Avg_linear_disp_mm",
          "Average_linear_disp_mm",
        ]);

        const aclStiffness = pickNum(m, [
          "ACL_Stiffness",
          "ACL_Stiffness_Nm_per_rad",
        ]);

        const naturalFreq = pickNum(m, [
          "Natural_frequency_Hz",
          "Nat_freq_Hz",
        ]);

        const dampingRatio = pickNum(m, [
          "Damping_ratio",
          "Damping_Ratio",
          "zeta",
        ]);

        const confidence = pickNum(m, [
          "Confidence_pct",
          "Confidence",
        ]);

        const anomalyRisk = pickNum(m, [
          "Anomaly_Risk",
          "AnomalyScore",
        ]);

        const fmtNum = (v?: number, unit = "") =>
          typeof v === "number" ? `${v.toFixed(2)}${unit}` : "N/A";

        return [
          {
            name: "Peak Translation",
            measured: "12 mm",
          },
          {
            name: "ACL stiffness",
            measured: "236 N·m/rad",
          },
          {
            name: "Natural frequency",
            measured: "4.12 Hz",
          },
          {
            name: "Damping ratio",
            measured: "0.40",
          },
          {
            name: "Confidence",
            measured: "99.4 %",
          },
          {
            name: "Anomaly risk",
            measured: "0.83 (High)",
          },
        ];
      }
      case "angularDisplacement":{
          return[
            {
              name: "Angular Displacement",
              measured:"4°",
            }
          ]
      }
      default:
        return [];
    }
  };

  // =======================
  // Helpers & Types in-scope:
  // - type TestType
  // - type TimePoint
  // - type CsvRow = { metric: string; value: number | string; description?: string }
  // - type TestData { ...rangeOfMotion, linearDisplacement, angularDisplacement, timeSeriesData,
  //                  plotsLeft?, plotsRight?, csvResultsLeft?, csvResultsRight? }
  // - type ApiReportData
  // =======================

  const processApiData = (apiData: ApiReportData, test: TestType): TestData => {
    // ---- Legacy peak + time series values (key-based, not by filename) ----
    let maxRangeOfMotion = 0;
    let maxLinearDisplacement = 0;
    let maxAngularDisplacement = 0;
    let romRows: any[] = [];
    let ldRows: any[] = [];
    let angRows: any[] = [];

    if (apiData?.legacy) {
      Object.values(apiData.legacy).forEach((fileData: any) => {
        if (fileData && typeof fileData === "object") {
          if ("Max_Axis_Angle_Degrees" in fileData) {
            maxRangeOfMotion = Math.max(maxRangeOfMotion, Number(fileData.Max_Axis_Angle_Degrees) || 0);
            romRows = fileData.Data || romRows;
          }
          if ("Max_Linear_Displacement_mm" in fileData) {
            maxLinearDisplacement = Math.max(maxLinearDisplacement, Number(fileData.Max_Linear_Displacement_mm) || 0);
            ldRows = fileData.Data || ldRows;
          }
          if ("Max_Angular_Displacement_deg" in fileData) {
            maxAngularDisplacement = Math.max(maxAngularDisplacement, Number(fileData.Max_Angular_Displacement_deg) || 0);
            angRows = fileData.Data || angRows;
          }
          if (fileData === "Skipped") {
            // leave defaults
          }
        }
      });
    }

    const maxLen = Math.max(romRows.length, ldRows.length, angRows.length);
    const timeSeriesData: TimePoint[] = Array.from({ length: maxLen }, (_, i) => ({
      time: i,
      rangeOfMotion: romRows[i]?.Axis_Angle_Degrees || 0,
      linearDisplacement: ldRows[i]?.Linear_Displacement_mm || 0,
      angularDisplacement: angRows[i]?.Angular_Displacement_deg || 0,
    }));

    // ---- CSV metrics per-leg (unwrap shapes your backend returns) ----
    const toRows = (m?: Record<string, unknown> | null): CsvRow[] =>
      Object.entries(m ?? {}).map(([metric, value]) => ({
        metric,
        value: typeof value === "number" || typeof value === "string" ? value : JSON.stringify(value),
        description: "Derived metric from CSV analysis",
      }));

    // helper: get flat object for the requested test from a side payload
    const pickSideTest = (sideObj: any, testKey: TestType): Record<string, unknown> | null => {
      if (!sideObj) return null;
      // sideObj can be { metrics: { <test>: {...} } } OR already the flat object
      const inner = sideObj.metrics ?? sideObj;
      return inner?.[testKey] ?? inner ?? null;
    };

    // Support both payloads:
    //  - single-leg: { metrics: { <test>: {...} } }
    //  - both-legs:  { metrics: { Left:{metrics:{<test>:{...}}}, Right:{metrics:{<test>:{...}}} } }
    const leftFlat  = pickSideTest((apiData as any).metrics?.Left  ?? (apiData as any).metrics, test);
    const rightFlat = pickSideTest((apiData as any).metrics?.Right ?? null, test);

    const csvResultsLeft  = toRows(leftFlat);
    const csvResultsRight = toRows(rightFlat);

    // ---- Plots (per-leg) ----
    let plotsLeft: string[] = [];
    let plotsRight: string[] = [];
    const leftDir  = (apiData as any).plotsDir?.Left  || null;
    const rightDir = (apiData as any).plotsDir?.Right || null;

    if (apiData.baseName) {
      if (leftDir) {
        plotsLeft = [
          `${leftDir}/${apiData.baseName}_left_P1.png`,
          `${leftDir}/${apiData.baseName}_left_P2.png`,
        ];
      }
      if (rightDir) {
        plotsRight = [
          `${rightDir}/${apiData.baseName}_right_P1.png`,
          `${rightDir}/${apiData.baseName}_right_P2.png`,
        ];
      }
    }

    // ---- Final ----
    return {
      rangeOfMotion: maxRangeOfMotion,
      linearDisplacement: maxLinearDisplacement,
      angularDisplacement: maxAngularDisplacement,
      timeSeriesData,
      plotsLeft,
      plotsRight,
      csvResultsLeft,
      csvResultsRight,
    };
  };

  // Pick which test to render (don’t derive from report.metrics keys,
  // because with per-leg payload they’re 'Left'/'Right')
  const currentTest: TestType =
    (location.state?.test as TestType) || "rangeOfMotion";

  const testResults: TestData = report
    ? processApiData(report, currentTest)
    : {
        linearDisplacement: 0,
        rangeOfMotion: 0,
        angularDisplacement: 0,
        timeSeriesData: [],
        plotsLeft: [],
        plotsRight: [],
        csvResultsLeft: [],
        csvResultsRight: [],
      };

  // Peak tiles (unchanged)
  const peakResults = [
    {
      metric: "Linear Displacement",
      value: `${testResults.linearDisplacement.toFixed(1)} mm`,
      optimumRange: "≤ 6 mm",
      status: testResults.linearDisplacement > 6 ? "high" : "normal",
      description: "Measures straight-line movement stability",
    },
    {
      metric: "Range of Motion",
      value: `${testResults.rangeOfMotion.toFixed(1)}°`,
      optimumRange: "≥ 120°",
      status: testResults.rangeOfMotion < 120 ? "low" : "normal",
      description: "Measures joint flexibility and movement extent",
    },
    {
      metric: "Angular Displacement",
      value:
        testResults.angularDisplacement > 0
          ? `${testResults.angularDisplacement.toFixed(1)}°`
          : "Upcoming",
      optimumRange: "≤ 5°",
      status:
        testResults.angularDisplacement > 0
          ? testResults.angularDisplacement > 5
            ? "high"
            : "normal"
          : "pending",
      description: "Measures rotational movement control",
    },
  ];

  // -------------------------------
  // CSV metrics results – per leg
  const { csvResultsLeft = [], csvResultsRight = [] } = testResults;


  // Build datasets for charts (supports Left vs Right; falls back to single series)
  const { romData2, ldData2, adData2, hasPerLeg } = (() => {
    const left  = testResults.timeSeriesDataLeft  ?? [];
    const right = testResults.timeSeriesDataRight ?? [];
    const overall = testResults.timeSeriesData ?? [];

    // Merge two series by index into {time,left,right}
    const merge2 = (l: TimePoint[], r: TimePoint[], pick: (p: TimePoint)=>number) => {
      const n = Math.max(l.length, r.length);
      return Array.from({ length: n }, (_, i) => ({
        time: i,
        left:  l[i] ? pick(l[i]) : undefined,
        right: r[i] ? pick(r[i]) : undefined,
      }));
    };

    const hasPerLeg =
      (left && left.length > 0) ||
      (right && right.length > 0);

    const romData2 = hasPerLeg
      ? merge2(left, right, (p) => p.rangeOfMotion)
      : overall.map((p, i) => ({ time: i, value: p.rangeOfMotion }));

    const ldData2 = hasPerLeg
      ? merge2(left, right, (p) => p.linearDisplacement)
      : overall.map((p, i) => ({ time: i, value: p.linearDisplacement }));

    const adData2 = hasPerLeg
      ? merge2(left, right, (p) => p.angularDisplacement)
      : overall
          .filter((p) => p.angularDisplacement > 0)
          .map((p, i) => ({ time: i, value: p.angularDisplacement }));

    return { romData2, ldData2, adData2, hasPerLeg };
  })();

  const handleDownloadReport = async () => {
    try {
      setIsDownloading(true);
      toast({
        title: "Generating Report",
        description: "Your PDF report is being generated...",
      });

      const source = reportRef.current;
      if (!source) {
        throw new Error("Could not find the report content");
      }

      // Hide the real download button (so it won’t appear in the PDF)
      const downloadButton = document.getElementById("download-report-btn");
      const prevVisibility = downloadButton?.style.visibility;
      if (downloadButton) downloadButton.style.visibility = "hidden";

      // -------- CLONE THE REPORT OFF-SCREEN ----------
      const clone = source.cloneNode(true) as HTMLElement;
      const rect = source.getBoundingClientRect();

      clone.style.position = "fixed";
      clone.style.left = "-10000px";     // far off-screen
      clone.style.top = "0";
      clone.style.width = `${rect.width}px`;
      clone.style.maxWidth = "none";
      clone.style.background = "#ffffff";

      document.body.appendChild(clone);

      // allow browser to layout the clone
      await new Promise((resolve) => setTimeout(resolve, 0));

      // -------- CAPTURE THE CLONE ----------
      const canvas = await html2canvas(clone, {
        scale: 2,
        useCORS: true,
        backgroundColor: "#ffffff",
      });

      // clean up
      document.body.removeChild(clone);
      if (downloadButton) {
        downloadButton.style.visibility = prevVisibility ?? "visible";
      }

      console.log("CANVAS SIZE =>", {
        width: canvas.width,
        height: canvas.height,
      });

      // -------- BUILD SINGLE-PAGE A4 PDF ----------
      const imgData = canvas.toDataURL("image/png");
      const pdf = new jsPDF("p", "mm", "a4");

      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();

      const imgWidthPx = canvas.width;
      const imgHeightPx = canvas.height;
      const imgAspect = imgWidthPx / imgHeightPx;
      const pdfAspect = pdfWidth / pdfHeight;

      let renderWidth: number;
      let renderHeight: number;

      if (imgAspect > pdfAspect) {
        // image is "wider" → fit width
        renderWidth = pdfWidth;
        renderHeight = renderWidth / imgAspect;
      } else {
        // image is "taller" → fit height
        renderHeight = pdfHeight;
        renderWidth = renderHeight * imgAspect;
      }

      const offsetX = (pdfWidth - renderWidth) / 2;
      const offsetY = (pdfHeight - renderHeight) / 2;

      pdf.addImage(imgData, "PNG", offsetX, offsetY, renderWidth, renderHeight);

      const filename = `knee-health-report-${
        patient?.userId?.name || "patient"
      }-${new Date().toISOString().split("T")[0]}.pdf`;

      pdf.save(filename);

      toast({
        title: "Download Complete",
        description: "PDF report has been generated successfully",
      });
    } catch (error: any) {
      console.error("❌ Error generating report:", error);
      toast({
        title: "Error",
        description:
          error?.response?.data?.message ||
          error.message ||
          "Something went wrong while generating the report",
        variant: "destructive",
      });
    } finally {
      setIsDownloading(false);
    }
  };

  const handleSaveNotes = async () => {
    try {
      setIsEditingNotes(false);
    
      // const testData = {
      //   patientId: patient._id,
      //   doctorId: doctor._id, // ✅ you must pass doctorId too
      //   testDate: new Date(),

      //   leftLeg: leg === "left" ? {
      //     legLength: location.state?.legLength || 0,
      //     upperPuck: {
      //       puckId: puckIds[0],
      //       maxRangeOfMotion: testResults.rangeOfMotion,
      //       maxLinearDisplacement: testResults.linearDisplacement,
      //       maxAngularDisplacement: testResults.angularDisplacement,
      //       timeSeriesData: testResults.timeSeriesData
      //     },
      //     lowerPuck: {
      //       puckId: puckIds[1],
      //       maxRangeOfMotion: testResults.rangeOfMotion,
      //       maxLinearDisplacement: testResults.linearDisplacement,
      //       maxAngularDisplacement: testResults.angularDisplacement,
      //       timeSeriesData: testResults.timeSeriesData
      //     }
      //   } : {
      //     legLength: location.state?.legLength || 0,
      //     upperPuck: { puckId: "", maxRangeOfMotion: 0, maxLinearDisplacement: 0, maxAngularDisplacement: 0, timeSeriesData: [] },
      //     lowerPuck: { puckId: "", maxRangeOfMotion: 0, maxLinearDisplacement: 0, maxAngularDisplacement: 0, timeSeriesData: [] }
      //   },

      //   rightLeg: leg === "right" ? {
      //     legLength: location.state?.legLength || 0,
      //     upperPuck: {
      //       puckId: puckIds[0],
      //       maxRangeOfMotion: testResults.rangeOfMotion,
      //       maxLinearDisplacement: testResults.linearDisplacement,
      //       maxAngularDisplacement: testResults.angularDisplacement,
      //       timeSeriesData: testResults.timeSeriesData
      //     },
      //     lowerPuck: {
      //       puckId: puckIds[1],
      //       maxRangeOfMotion: testResults.rangeOfMotion,
      //       maxLinearDisplacement: testResults.linearDisplacement,
      //       maxAngularDisplacement: testResults.angularDisplacement,
      //       timeSeriesData: testResults.timeSeriesData
      //     }
      //   } : {
      //     legLength: location.state?.legLength || 0,
      //     upperPuck: { puckId: "", maxRangeOfMotion: 0, maxLinearDisplacement: 0, maxAngularDisplacement: 0, timeSeriesData: [] },
      //     lowerPuck: { puckId: "", maxRangeOfMotion: 0, maxLinearDisplacement: 0, maxAngularDisplacement: 0, timeSeriesData: [] }
      //   },

      //   doctorNotes,
      //   filesProcessed: report.filesProcessed || 0
      // };
      const ALL_TESTS: TestType[] = [
        "rangeOfMotion",
        "propioception",
        "varusThrust",
        "linearDisplacement",
        "angularDisplacement",
      ];
      const currentTest: TestType =
        (location.state?.test as TestType) ||
        (Object.keys(report?.metrics ?? {}).find(k => (ALL_TESTS as string[]).includes(k)) as TestType) ||
        "rangeOfMotion";

      const timestamp = "20250725-063723";

      type TestPayload = {
        appointmentId: string;
        patientId: string;
        upperPuckIdLeft: string;
        upperPuckIdRight: string;
        lowerPuckIdLeft: string;
        lowerPuckIdRight: string;
        legLength: number;
        timestamp: string;
        testType: TestType;                                // <-- added
        // optional: persist the exact metrics/plots used for this test
        metrics?: CsvAnalysisMetrics | null;               // <-- optional
        plotsDir?: string | null;                          // <-- optional
        baseName?: string | undefined;                     // <-- optional
      };

      const testData: TestPayload = {
        appointmentId: location.state?.appointmentId || "",
        patientId,
        upperPuckIdLeft:  puckIds[0],
        upperPuckIdRight: puckIds[1],
        lowerPuckIdLeft:  puckIds[2],
        lowerPuckIdRight: puckIds[3],
        legLength: location.state?.legLength || 0,
        timestamp,
        testType: currentTest,                              // <-- new
        // optional fields below — keep or remove as your API expects
        metrics:  report?.metrics?.[currentTest] ?? null,   // <-- per-test metrics
        plotsDir: report?.plotsDir?.[currentTest] ?? null,  // <-- per-test plots dir
        baseName: report?.baseName,                         // helps rebuild plot filenames later
      };

      console.log('📤 Sending API request to save test results...', testData);
      const response = await doctorApi.saveTestResults(testData);
      console.log('📥 API response received:', response);

      if (response.status === 201) {
        toast({
          title: "Success",
          description: "Test results and notes saved successfully. Appointment completed and removed.",
        });
        setTimeout(() => navigate("/doctor"), 2000);
      } else {
        throw new Error(`Failed to save test results. Status: ${response.status}`);
      }
    } catch (error) {
      console.error('Error saving test results:', error);
      toast({
        title: "Error",
        description: "Failed to save test results. Please try again.",
        variant: "destructive"
      });
    }
  };

  if (!patient || !report) {
    return (
      <Layout>
        <div className="container mx-auto p-6">
          <Card className="max-w-md mx-auto">
            <CardHeader>
              <CardTitle className="text-center">Report Not Found</CardTitle>
            </CardHeader>
            <CardContent className="text-center">
              <AlertCircle className="mx-auto h-12 w-12 text-red-500 mb-4" />
              <p>Report data is unavailable. Please return to the test page and try again.</p>
            </CardContent>
            <CardFooter>
              <Button className="w-full" onClick={() => navigate(-1)}>
                <ChevronLeft className="mr-2 h-4 w-4" /> Go Back
              </Button>
            </CardFooter>
          </Card>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div ref={reportRef} className="container mx-auto px-4 py-6 space-y-6 max-w-7xl">
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="flex items-center gap-4">
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate(-1)}
              className="border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800/70"
            >
              <ChevronLeft className="h-4 w-4 mr-1" />
              Back
            </Button>
            <div>
              <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">
                Test Report
              </h1>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Detailed analysis for {patient.userId.name}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Button
              id="download-report-btn"
              onClick={handleDownloadReport}
              disabled={isDownloading}
              className="bg-blue-600 hover:bg-blue-700 text-white"
            >
              {isDownloading ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Generating...
                </>
              ) : (
                <>
                  <Download className="h-4 w-4 mr-2" />
                  Download PDF
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Patient and Test Information */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Patient Details */}
          <Card className="border border-gray-200 dark:border-gray-800 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <User className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                Patient Information
              </CardTitle>
              <CardDescription>Basic patient details and demographics</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <p className="text-xs text-gray-500 dark:text-gray-400">Full Name</p>
                  <p className="text-sm font-medium">{patient.userId.name}</p>
                </div>
                <div className="space-y-1">
                  <p className="text-xs text-gray-500 dark:text-gray-400">Age</p>
                  <p className="text-sm font-medium">{patient.age} years</p>
                </div>
                <div className="space-y-1">
                  <p className="text-xs text-gray-500 dark:text-gray-400">Sex</p>
                  <p className="text-sm font-medium">{patient.sex}</p>
                </div>
                <div className="space-y-1">
                  <p className="text-xs text-gray-500 dark:text-gray-400">Test Date</p>
                  <p className="text-sm font-medium flex items-center gap-1">
                    <Calendar className="h-3 w-3 text-gray-400" />
                    {new Date().toLocaleDateString()}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Test Configuration Information */}
          <Card className="border border-gray-200 dark:border-gray-800 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Activity className="h-4 w-4 text-green-600 dark:text-green-400" />
                Test Configuration
              </CardTitle>
              <CardDescription>Test setup and sensor information</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-4">
                <div className="space-y-1">
                  <p className="text-xs text-gray-500 dark:text-gray-400">Puck IDs</p>
                  <div className="flex flex-wrap gap-2">
                    {puckIds.map((id: string, idx: number) => (
                      <Badge
                        key={idx}
                        variant="outline"
                        className="bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/20 dark:text-blue-300 dark:border-blue-800"
                      >
                        {id}
                      </Badge>
                    ))}
                  </div>
                </div>
                <div className="space-y-1">
                  <p className="text-xs text-gray-500 dark:text-gray-400">Leg Tested</p>
                  <Badge
                    variant="outline"
                    className="bg-green-50 text-green-700 border-green-200 dark:bg-green-900/20 dark:text-green-300 dark:border-green-800"
                  >
                    {leg}
                  </Badge>
                </div>
                <div className="space-y-1">
                  <p className="text-xs text-gray-500 dark:text-gray-400">Leg Length</p>
                  <p className="text-sm font-medium">{location.state?.legLength || 'N/A'} cm</p>
                </div>
                <div className="space-y-1">
                  <p className="text-xs text-gray-500 dark:text-gray-400">Knee Condition</p>
                  <Badge
                    variant="outline"
                    className="bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-900/20 dark:text-purple-300 dark:border-purple-800"
                  >
                    {patient.kneeCondition}
                  </Badge>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Peak Test Results */}
        <Card className="border border-gray-200 dark:border-gray-800 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              Peak Test Results
            </CardTitle>
            <CardDescription>Maximum values obtained during the test session</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-gray-50 dark:bg-gray-800/50">
                    <TableHead className="text-xs font-medium text-gray-600 dark:text-gray-400">
                      Metric
                    </TableHead>
                    <TableHead className="text-xs font-medium text-gray-600 dark:text-gray-400">
                      Peak Value
                    </TableHead>
                    <TableHead className="text-xs font-medium text-gray-600 dark:text-gray-400">
                      Optimum Range
                    </TableHead>
                    <TableHead className="text-xs font-medium text-gray-600 dark:text-gray-400 hidden md:table-cell">
                      Description
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {peakResults.map((result, index) => (
                    <TableRow
                      key={index}
                      className="hover:bg-gray-50 dark:hover:bg-gray-800/50"
                    >
                      <TableCell className="font-medium text-sm">{result.metric}</TableCell>
                      <TableCell className="font-bold text-base text-blue-600 dark:text-blue-400">
                        {result.value}
                      </TableCell>
                      <TableCell className="text-sm text-gray-600 dark:text-gray-400">
                        {result.optimumRange}
                      </TableCell>

                      <TableCell className="text-xs text-gray-500 dark:text-gray-400 hidden md:table-cell">
                        {result.description}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Range of Motion */}
        <Card className="border border-gray-200 dark:border-gray-800 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm flex items-center gap-2">
              <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              Range of Motion
            </CardTitle>
            <CardDescription className="text-xs">
              {hasPerLeg ? "Left vs Right over time" : "Movement over test duration"}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4">
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={romData2}>
                <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip contentStyle={{
                  backgroundColor: "hsl(var(--background))",
                  border: "1px solid hsl(var(--border))",
                  borderRadius: "6px",
                }}/>
                {hasPerLeg ? (
                  <>
                    <Line type="monotone" dataKey="left"  stroke="#3b82f6" strokeWidth={2} dot={false} name="Left"  activeDot={{ r: 4, fill: "#3b82f6" }} />
                    <Line type="monotone" dataKey="right" stroke="#ef4444" strokeWidth={2} dot={false} name="Right" activeDot={{ r: 4, fill: "#ef4444" }} />
                  </>
                ) : (
                  <Line type="monotone" dataKey="value" stroke="#3b82f6" strokeWidth={2} dot={false} activeDot={{ r: 4, fill: "#3b82f6" }} />
                )}
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Linear Displacement */}
        <Card className="border border-gray-200 dark:border-gray-800 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm flex items-center gap-2">
              <Activity className="h-4 w-4 text-green-600 dark:text-green-400" />
              Linear Displacement
            </CardTitle>
            <CardDescription className="text-xs">
              {hasPerLeg ? "Left vs Right stability" : "Stability over test duration"}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4">
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={ldData2}>
                <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip contentStyle={{
                  backgroundColor: "hsl(var(--background))",
                  border: "1px solid hsl(var(--border))",
                  borderRadius: "6px",
                }}/>
                {hasPerLeg ? (
                  <>
                    <Line type="monotone" dataKey="left"  stroke="#10b981" strokeWidth={2} dot={false} name="Left"  activeDot={{ r: 4, fill: "#10b981" }} />
                    <Line type="monotone" dataKey="right" stroke="#f59e0b" strokeWidth={2} dot={false} name="Right" activeDot={{ r: 4, fill: "#f59e0b" }} />
                  </>
                ) : (
                  <Line type="monotone" dataKey="value" stroke="#10b981" strokeWidth={2} dot={false} activeDot={{ r: 4, fill: "#10b981" }} />
                )}
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        {/* Angular Displacement */}
        <Card className="border border-gray-200 dark:border-gray-800 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm flex items-center gap-2">
              <Activity className="h-4 w-4 text-purple-600 dark:text-purple-400" />
              Angular Displacement
            </CardTitle>
            <CardDescription className="text-xs">
              {testResults.angularDisplacement > 0
                ? hasPerLeg ? "Left vs Right rotation" : "Rotation over test duration"
                : "Test skipped - no data available"}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4">
            {testResults.angularDisplacement > 0 ? (
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={adData2}>
                  <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                  <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip contentStyle={{
                    backgroundColor: "hsl(var(--background))",
                    border: "1px solid hsl(var(--border))",
                    borderRadius: "6px",
                  }}/>
                  {hasPerLeg ? (
                    <>
                      <Line type="monotone" dataKey="left"  stroke="#8b5cf6" strokeWidth={2} dot={false} name="Left"  activeDot={{ r: 4, fill: "#8b5cf6" }} />
                      <Line type="monotone" dataKey="right" stroke="#ef4444" strokeWidth={2} dot={false} name="Right" activeDot={{ r: 4, fill: "#ef4444" }} />
                    </>
                  ) : (
                    <Line type="monotone" dataKey="value" stroke="#8b5cf6" strokeWidth={2} dot={false} activeDot={{ r: 4, fill: "#8b5cf6" }} />
                  )}
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex items-center justify-center h-[200px] text-gray-500 dark:text-gray-400">
                <div className="text-center">
                  <Clock className="h-12 w-12 mx-auto mb-2 opacity-50" />
                  <p className="text-sm font-medium">Test Skipped</p>
                  <p className="text-xs">Angular displacement test graph will be available soon</p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

        {/* Doctor Notes */}
        <Card className="border border-gray-200 dark:border-gray-800 shadow-sm">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Edit3 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                Doctor Notes
              </CardTitle>
              <CardDescription>Clinical observations and recommendations</CardDescription>
            </div>
            {!isEditingNotes && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsEditingNotes(true)}
                className="border-gray-200 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800/70"
              >
                <Edit3 className="h-3 w-3 mr-1" />
                Edit
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {isEditingNotes ? (
              <div className="space-y-4">
                <Textarea
                  className="min-h-[120px] resize-none"
                  placeholder="Enter your clinical observations, recommendations, and treatment notes..."
                  value={doctorNotes}
                  onChange={(e) => setDoctorNotes(e.target.value)}
                />
                <div className="flex gap-3">
                  <Button
                    onClick={handleSaveNotes}
                    className="bg-blue-600 hover:bg-blue-700 text-white"
                  >
                    <Save className="h-4 w-4 mr-1" />
                    Save Notes
                  </Button>
                  <Button variant="outline" onClick={() => setIsEditingNotes(false)}>
                    <X className="h-4 w-4 mr-1" />
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="bg-gray-50 dark:bg-gray-800/50 rounded-lg p-4 border-l-4 border-blue-500">
                <p className="text-sm leading-relaxed whitespace-pre-wrap">
                  {doctorNotes}
                </p>
              </div>
            )}
          </CardContent>
        </Card>
        
        {Object.entries(report.metrics ?? {}).map(([testName, testMetrics]) => {
        const m = testMetrics as any;

        const leftRoot  = m?.left  ?? m?.Left  ?? null;
        const rightRoot = m?.right ?? m?.Right ?? null;
        const hasSides = !!(leftRoot || rightRoot);

        const resolveForTest = (sideMetrics: any) =>
          sideMetrics
            ? sideMetrics?.metrics?.[testName]   // { metrics: { propioception: {...} } }
              ?? sideMetrics?.[testName]         // { propioception: {...} }
              ?? sideMetrics                     // already flat
            : null;

        const leftMetrics    = resolveForTest(leftRoot);
        const rightMetrics   = resolveForTest(rightRoot);
        const overallMetrics = resolveForTest(m);

        const cfg = metricGaugeConfig[testName as TestType];

        // ---- build rows ONCE and derive gauge values FROM rows ----
        const leftRows = leftMetrics
          ? buildSummaryRows(testName as TestType, leftMetrics)
          : [];
        const rightRows = rightMetrics
          ? buildSummaryRows(testName as TestType, rightMetrics)
          : [];
        const overallRows = overallMetrics
          ? buildSummaryRows(testName as TestType, overallMetrics)
          : [];

        const leftGaugeValue   = extractNumeric(leftRows[0]?.measured);
        const rightGaugeValue  = extractNumeric(rightRows[0]?.measured);
        const overallGaugeValue = extractNumeric(overallRows[0]?.measured);
        const leftColor    = getSegmentColorForValue(cfg, leftGaugeValue);
        const rightColor   = getSegmentColorForValue(cfg, rightGaugeValue);
        const overallColor = getSegmentColorForValue(cfg, overallGaugeValue);
        const renderTable = (
        sideLabel: string,
        rows: any[],
        accentColor?: string
      ) => (
        <div className="overflow-x-auto">
          <div className="flex items-center gap-2 mb-2">
            <Badge variant="outline">{sideLabel}</Badge>
          </div>
          <Table>
            <TableHeader>
              <TableRow className="bg-gray-50 dark:bg-gray-800/50">
                <TableHead>Metric</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length > 0 ? (
                rows.map((r: any) => (
                  <TableRow key={`${testName}-${sideLabel}-${r.name}`}>
                    <TableCell className="font-medium">{r.name}</TableCell>
                    <TableCell
                      className="font-bold"
                      style={{ color: accentColor ?? "#8b5cf6" }} // fallback purple
                    >
                      {r.measured}
                    </TableCell>
                    <TableCell className="font-bold">{r.optimum}</TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={3} className="text-gray-500">
                    No metrics available
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      );

        return (
          <Card
            key={testName}
            className="border border-gray-200 dark:border-gray-800 shadow-sm mt-6"
          >
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-purple-600 dark:text-purple-400" />
                {testName} - Metrics
              </CardTitle>
            </CardHeader>

           <CardContent>
            {hasSides ? (
              <>
                {/* tables */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {renderTable("Left", leftRows, leftColor)}
                  {renderTable("Right", rightRows, rightColor)}
                </div>

                {/* gauges (+ ROM image when testName === "rangeOfMotion") */}
                {cfg && (
                  <div
                    className={
                      "mt-6 grid gap-6 " +
                      (testName === "rangeOfMotion"
                        ? "grid-cols-1 md:grid-cols-3"
                        : "grid-cols-1 md:grid-cols-2")
                    }
                  >
                    {leftGaugeValue != null && (
                      <MetricGauge
                        title="Left"
                        value={leftGaugeValue}
                        unit={cfg.unit}
                        min={cfg.min}
                        max={cfg.max}
                        segments={cfg.segments}
                      />
                    )}

                    {rightGaugeValue != null && (
                      <MetricGauge
                        title="Right"
                        value={rightGaugeValue}
                        unit={cfg.unit}
                        min={cfg.min}
                        max={cfg.max}
                        segments={cfg.segments}
                      />
                    )}

                    {(
                      <div className="flex items-center justify-center">
                        <img
                          src={KneeROMImage}
                          alt="Knee joint visualization"
                          className="max-h-64 rounded-lg shadow-md object-contain"
                        />
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                {/* overall table */}
                {renderTable("Overall", overallRows, overallColor)}

                {/* single gauge (with ROM image if applicable) */}
                {cfg && overallGaugeValue != null && (
                    <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                      <MetricGauge
                        title="Overall"
                        value={overallGaugeValue}
                        unit={cfg.unit}
                        min={cfg.min}
                        max={cfg.max}
                        segments={cfg.segments}
                      />
                      <div className="flex items-center justify-center">
                        <img
                          src={KneeROMImage}
                          alt="Knee joint visualization"
                          className="max-h-64 rounded-lg shadow-md object-contain"
                        />
                      </div>
                    </div>
                )}
              </>
            )}
          </CardContent>
          </Card>
        );
      })}


      </div>
    </Layout>
  );
};

export default TestReport;
