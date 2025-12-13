import express, { Router } from 'express';
import { 
  loginDoctor,
  getDashboardData,
  downloadAndSaveReport,
  saveTestResults,
  createAppointment
} from '../controllers/doctorController';
import { authMiddleware } from '../middleware/auth';
import { DocAuthMiddleware } from '../middleware/authDoc';
import { runPuckTest } from "../controllers/doctorController";
import { runCsvAnalysis } from "../controllers/doctorController";

const router: Router = express.Router();

// Auth routes (no auth middleware needed)
router.post('/login', loginDoctor);

// Protected routes (require auth)
router.get('/dashboard', DocAuthMiddleware, getDashboardData);
router.post('/download-report', DocAuthMiddleware, downloadAndSaveReport);
router.post('/save-test-results', DocAuthMiddleware, saveTestResults);
router.post("/run-puck-test", runPuckTest);
router.post('/appointments', DocAuthMiddleware, createAppointment);
router.post("/analyze-csv", runCsvAnalysis);

export default router; 