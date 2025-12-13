import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || "/api";

// Create axios instance with default config
const api = axios.create({
  baseURL: API_URL,
});

// Add request interceptor to include auth token
api.interceptors.request.use((config) => {
  console.log("Axios request:", config.method?.toUpperCase(), config.url, config.data);
  const token = localStorage.getItem('token');
  if (token) {
    (config.headers as any).Authorization = `Bearer ${token}`;
  }
  return config;
});

// Add response interceptor to handle token expiration
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // Token expired or invalid, redirect to login
      localStorage.removeItem('token');
      localStorage.removeItem('doctorData');
      localStorage.removeItem('hospitalAdminData');
      localStorage.removeItem('superAdminData');
      localStorage.removeItem('patientData');
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

// ✅ Final Test Schema aligned payload
export type TestPayload = {
  appointmentId: string;
  patientId: string;
  upperPuckIdLeft: string;
  upperPuckIdRight: string;
  lowerPuckIdLeft: string;
  lowerPuckIdRight: string;
  legLength: number;
  timestamp: string; // <- primitive string (not String)
};

// For runPuckTest (front-end typing only; backend may ignore if unused)
type Leg = "Left" | "Right";

// Super Admin API
export const superAdminApi = {
  createSuperAdmin: (data: { name: string; email: string; password: string }) =>
    api.post('/super-admin/create-super-admin', data),

  createHospitalAdmin: (data: { name: string; email: string; password: string; superAdminId: string; totalTests: number }) =>
    api.post('/super-admin/create-hospital-admin', data),

  // Auth
  login: (data: { email: string; password: string }) =>
    api.post('/super-admin/login', data),

  // Dashboard Data
  getDashboardData: () =>
    api.get('/super-admin/dashboard'),

  allocateTests: (data: { superAdminId: string; hospitalAdminId: string; count: number }) =>
    api.post('/super-admin/allocate-tests', data),
};

// Hospital Centre Admin API
export const hospitalAdminApi = {
  // Auth
  login: (data: { email: string; password: string }) =>
    api.post('/hospital-admin/login', data),

  // Dashboard Data
  getDashboardData: () =>
    api.get('/hospital-admin/dashboard'),

  // Doctors Management
  createDoctor: (data: {
    name: string;
    email: string;
    password: string;
    gender: 'Male' | 'Female' | 'Other';
  }) =>
    api.post('/hospital-admin/doctors', data),

  // ✅ Changed: send JSON instead of FormData
  createAppointment: (appointmentData: {
    name: string;
    age: number;
    sex: string;
    phoneNumber: string;
    address?: string;
    yearsWithKneePain?: number;
    monthsWithKneePain?: number;
    kneeCondition: string;
    stageofknee?: string;
    monthsSinceSurgery?: number;
    otherMorbidities?: string;
    AnyotherKneeIssues?: string;
    vasScores?: number[];
    vasAverage?: number;
    rehabDuration: string;
    mriImage: string; // base64 string or JSON object
    doctorId: string;
    appointmentString: string;
    patientId?: string;
  }) =>
    api.post('/hospital-admin/appointments', appointmentData),

  // Test Management
  allocateTests: (doctorId: string, count: number) =>
    api.post(`/hospital-admin/allocate-tests/${doctorId}`, { count }),

  // Get patient details by code
  getPatientByCode: (patientId: string) =>
    api.get(`/hospital-admin/patient/${patientId}`),
};

// Doctor API
export const doctorApi = {
  // Auth
  login: (data: { email: string; password: string }) =>
    api.post('/doctor/login', data),

  // Dashboard Data
  getDashboardData: () =>
    api.get('/doctor/dashboard'),

  // ✅ New: Appointments (doctor creates without doctorId)
  createAppointment: (appointmentData: {
    name: string;
    age: number;
    sex: 'Male' | 'Female' | 'Other';
    phoneNumber: string;
    address?: string;
    yearsWithKneePain?: number;
    monthsWithKneePain?: number;
    kneeCondition: string;
    stageofknee?: string;
    monthsSinceSurgery?: number;
    otherMorbidities?: string;
    AnyotherKneeIssues?: string;
    vasScores?: number[];
    vasAverage?: number;
    rehabDuration: string;
    mriImage: string;
    appointmentString: string;
    patientId?: string;
  }) =>
    api.post('/doctor/appointments', appointmentData),

  // Patients
  getPatients: () =>
    api.get('/doctor/patients'),

  createPatient: (data: {
    name: string;
    age: number;
    sex: 'Male' | 'Female' | 'Other';
    phoneNumber: string;
    address?: string;
    kneeCondition: string;
    monthsSinceSurgery?: number;
    stageofknee?: string;
    yearsWithKneePain?: number;
    monthsWithKneePain?: number;
    otherMorbidities?: string;
    AnyotherKneeIssues?: string;
    vasScores?: number[];
    vasAverage?: number;
    rehabDuration: string;
    mriImage: string;
  }) =>
    api.post('/doctor/patients', data),

  upStringPatient: (patientId: string, data: any) =>
    api.put(`/doctor/patients/${patientId}`, data),

  deletePatient: (patientId: string) =>
    api.delete(`/doctor/patients/${patientId}`),

  // Tests
  getTests: () =>
    api.get('/doctor/tests'),

  createTest: (data: TestPayload) =>
    api.post('/doctor/tests', data),

  // ✅ Report download aligned with flat schema
  getReport: (data: TestPayload) =>
    api.post('/doctor/download-report', data, {
      headers: { "Content-Type": "application/json" },
    }),

  // ✅ Save Test Results (flat schema only)
  saveTestResults: (data: TestPayload) =>
    api.post('/doctor/save-test-results', data),

  // Get patient details by code (re-export)
  getPatientByCode: (patientId: string) =>
    api.get(`/hospital-admin/patient/${patientId}`),

  // ✅ Updated: allow leg/side + optional macs for real-device mode
  runPuckTest: (data: {
    testType: string;
    demoMode: boolean;
    patientId: string;
    appointmentId?: string;

    // NEW — front-end typed, backend can ignore if not needed
    leg?: Leg;                 // "Left" | "Right"
    side?: "left" | "right";   // lowercase alias (useful for device mapping)
    mac1?: string;
    mac2?: string;
  }) => api.post("/doctor/run-puck-test", data),

  analyzeCsv: (
    csvPath: string,
    testType?: "rangeOfMotion" | "linearDisplacement" | "angularDisplacement" | "propioception" | "varusThrust"
  ) =>
    api.post('/doctor/analyze-csv', { csvPath, testType }, {
      headers: { "Content-Type": "application/json" },
    }),
};

// Patient API
export const patientApi = {
  // Auth
  login: (data: { patientId: string }) =>
    api.post('/patient/login', data),

  // Profile
  getProfile: (patientId: string) =>
    api.get(`/patient/profile/${patientId}`),
  upStringProfile: (data: any) =>
    api.put('/patient/profile', data),

  // Tests
  getTests: (patientId: string) =>
    api.get(`/patient/tests/${patientId}`),
  getTestReport: (testId: string) =>
    api.get(`/patient/test-report/${testId}`),
  getPatientByCode: (patientId: string) =>
    api.get(`/hospital-admin/patient/${patientId}`),
  getUniqueTest: (testId: string, patientId: string) =>
    api.get(`/patient/test-report/${testId}?patientId=${patientId}`),
  downloadReport: (testId: string) =>
    api.get(`/doctor/download-report/${testId}`, {
      responseType: "blob",
      headers: { "Content-Type": "application/json" },
    }),
    
};

// Test API
export const testApi = {
  // Raw Data
  createRawData: (data: {
    appointmentId: string;
    patientId: string;
    upperPuckIdLeft: string;
    upperPuckIdRight: string;
    lowerPuckIdLeft: string;
    lowerPuckIdRight: string;
    legLength: number;
    timestamp: string;
  }) =>
    api.post('/test/raw-data', data),
  getRawData: (puckId: string) =>
    api.get(`/test/raw-data/${puckId}`),
  deleteRawData: (puckId: string) =>
    api.delete(`/test/raw-data/${puckId}`),
};
