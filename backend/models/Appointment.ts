import mongoose from 'mongoose';

const appointmentSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  age: {
    type: Number,
    required: true
  },
  sex: {
    type: String,
    enum: ['Male', 'Female', 'Other'],
    required: true
  },
  phoneNumber: {
    type: String,
    required: true
  },
  address: {
    type: String,
    required: false
  },
  doctorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Doctor',
    required: true
  },
  yearsWithKneePain: {
    type: Number,
    required: false,
    default: 0,
  },
  monthsWithKneePain: {
    type: Number,
    required: false,
    default: 0,
  },
  kneeCondition: {
    type: String,
    required: true
  },
  stageofknee: {
    type: String,
    required: false
  },
  monthsSinceSurgery: {
    type: Number,
    required: false
  },
  otherMorbidities: {
    type: String,
    default: 'None'
  },
  AnyotherKneeIssues: {
    type: String,
    default: 'None'
  },
  vasScores: {
    type: [Number],   // array of answers [1–6]
    default: []
  },
  vasAverage: {
    type: Number,
    default: 0
  },
  rehabDuration: {
    type: String,
    required: true
  },
  mriImage: {
    type: String,
    required: false
  },
  patientId: {
    type: String,
    required: false
  },
  appointmentDate: {
    type: Date,
    required: true
  }
});

export const Appointment = mongoose.model('Appointment', appointmentSchema); 