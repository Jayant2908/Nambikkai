import mongoose from "mongoose";

export type TestType =
  | "rangeOfMotion"
  | "propioception"   // (spelled as you want)
  | "varusThrust"
  | "linearDisplacement"
  | "angularDisplacement";

export type LegSide = "Left" | "Right";
export type PuckPos = "upper" | "lower";

const timeSeriesDataSchema = new mongoose.Schema(
  {
    time: { type: Number, required: true },

    // Make per-channel values OPTIONAL so each test can save only what it has.
    linearDisplacement: { type: Number, required: false, default: undefined },
    rangeOfMotion:      { type: Number, required: false, default: undefined },
    angularDisplacement:{ type: Number, required: false, default: undefined },

    // NEW (optional channels)
    propioception:      { type: Number, required: false, default: undefined },
    varusThrust:        { type: Number, required: false, default: undefined },
  },
  { _id: false }
);

// Schema for one puck (upper or lower)
const puckDataSchema = new mongoose.Schema(
  {
    puckId: { type: String, required: true },

    // Peak/aggregate values — OPTIONAL for the same reason
    linearDisplacement: { type: Number, required: false, default: undefined },
    rangeOfMotion:      { type: Number, required: false, default: undefined },
    angularDisplacement:{ type: Number, required: false, default: undefined },

    // Optional aggregates
    propioception:      { type: Number, required: false, default: undefined },
    varusThrust:        { type: Number, required: false, default: undefined },

    timeSeriesData: { type: [timeSeriesDataSchema], default: [] },
  },
  { _id: false }
);

// Schema for one leg (upper + lower)
const legDataSchema = new mongoose.Schema(
  {
    upper: { type: puckDataSchema, required: true },
    lower: { type: puckDataSchema, required: true },
  },
  { _id: false }
);

// Main schema: single leg capture blob, tagged so you can keep Left & Right separate
const rawDataSchema = new mongoose.Schema(
  {
    // NEW: routing/lookup fields
    sessionId:  { type: String, required: true },        // tie both legs of same run
    patientId:  { type: String, required: true },
    testType:   { type: String, enum: ["rangeOfMotion","propioception","varusThrust","linearDisplacement","angularDisplacement"], required: true },
    leg:        { type: String, enum: ["Left", "Right"], required: true },

    // Data per leg
    legData:    { type: legDataSchema, required: true },

    createdAt:  { type: Date, default: Date.now, expires: 3600 }, // auto-delete after 1h
  },
  { versionKey: false }
);

// Helpful indexes
rawDataSchema.index({ sessionId: 1, patientId: 1, testType: 1, leg: 1, createdAt: -1 });

export const RawData = mongoose.model("RawData", rawDataSchema);
