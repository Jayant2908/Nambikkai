import mongoose, { Schema, Document } from 'mongoose';

// -----------------------------
// Interfaces
// -----------------------------
export type TestType =
  | "rangeOfMotion"
  | "propioception"
  | "varusThrust"
  | "linearDisplacement"
  | "angularDisplacement";

export interface TimePoint {
  time: number;
  rangeOfMotion: number;
  linearDisplacement: number;
  angularDisplacement: number;
}

export interface CsvResult {
  metric: string;
  value: string | number;
  description?: string;
  // NEW: tag each row if you flatten Left/Right into one array
  leg?: "Left" | "Right";
}

export interface ITest extends Document {
  testType: TestType;

  appointmentId: string;
  patientId: string;

  // NEW: controller writes this
  doctorId: string;

  upperPuckIdLeft: string;
  upperPuckIdRight: string;
  lowerPuckIdLeft: string;
  lowerPuckIdRight: string;
  legLength: number;

  // controller passes string; if you later switch to number, Mixed also works
  timestamp: string;

  // NEW: controller writes this
  testDate: Date;

  // ✅ legacy peaks
  maxRangeOfMotion: number;
  maxLinearDisplacement: number;
  maxAngularDisplacement: number;

  // ✅ time series
  timeSeriesData: TimePoint[];

  // ✅ extra info
  doctorNotes: string;
  filesProcessed: number;

  // ✅ CSV analysis fields (per this test)
  metrics?: Record<string, any>;
  csvResults?: CsvResult[];

  // CHANGED: allow string OR { Left, Right }
  plotsDir?: any;

  plots?: string[];
  baseName?: string;
}

// -----------------------------
// Schemas
// -----------------------------
const TimePointSchema = new Schema<TimePoint>(
  {
    time: { type: Number, required: true },
    rangeOfMotion: { type: Number, default: 0 },
    linearDisplacement: { type: Number, default: 0 },
    angularDisplacement: { type: Number, default: 0 },
  },
  { _id: false }
);

const CsvResultSchema = new Schema<CsvResult>(
  {
    metric: { type: String, required: true },
    value: { type: Schema.Types.Mixed, required: true },
    description: { type: String, default: "" },
    // NEW: leg tag
    leg: { type: String, enum: ["Left", "Right"], required: false },
  },
  { _id: false }
);

const TestSchema = new Schema<ITest>(
  {
    testType: {
      type: String,
      enum: ["rangeOfMotion", "propioception", "varusThrust", "linearDisplacement", "angularDisplacement"],
      required: true,
    },

    appointmentId: { type: String, required: true },
    patientId: { type: String, required: true },

    // NEW
    doctorId: { type: String, required: true },

    upperPuckIdLeft: { type: String, required: true },
    upperPuckIdRight: { type: String, required: true },
    lowerPuckIdLeft: { type: String, required: true },
    lowerPuckIdRight: { type: String, required: true },

    legLength: { type: Number, required: true },
    timestamp: { type: String, required: true },

    // NEW
    testDate: { type: Date, required: true },

    // ✅ legacy peaks
    maxRangeOfMotion: { type: Number, default: 0 },
    maxLinearDisplacement: { type: Number, default: 0 },
    maxAngularDisplacement: { type: Number, default: 0 },

    // ✅ time series
    timeSeriesData: { type: [TimePointSchema], default: [] },

    // ✅ extra info
    doctorNotes: { type: String, default: "" },
    filesProcessed: { type: Number, default: 0 },

    // ✅ CSV analysis fields (Mixed supports {Left,Right} or flat)
    metrics:   { type: Schema.Types.Mixed, default: {} },
    csvResults:{ type: [CsvResultSchema], default: [] },

    // CHANGED: Mixed so you can store string OR { Left, Right }
    plotsDir:  { type: Schema.Types.Mixed, default: "" },

    plots:     { type: [String], default: [] },
    baseName:  { type: String, default: "" },
  },
  { timestamps: true }
);

// -----------------------------
// Indexes for faster queries
// -----------------------------
TestSchema.index({ patientId: 1, timestamp: -1 });
TestSchema.index({ appointmentId: 1 });
TestSchema.index({ testType: 1, patientId: 1, timestamp: -1 });

export default mongoose.model<ITest>("Test", TestSchema);
