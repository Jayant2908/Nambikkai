import { Request, Response } from 'express';
import { Patient } from '../models/Patient';
import Test from '../models/Test';
import { User } from '../models/User';

// Get patient profile by patient code
export const getPatientProfile = async (req: Request, res: Response) => {
  try {
    const { patientId } = req.params;

    const patient = await Patient.findOne({ patientId }).populate('userId', 'name');

    if (!patient) {
      return res.status(404).json({ message: 'Patient not found' });
    }

    res.json({
      success: true,
      data: {
        _id: patient._id,
        userId: patient.userId,
        age: patient.age,
        sex: patient.sex,
        phoneNumber: patient.phoneNumber,
        address: patient.address,
        yearsWithKneePain: patient.yearsWithKneePain,
        monthsWithKneePain: patient.monthsWithKneePain,
        kneeCondition: patient.kneeCondition,
        stageofknee: patient.stageofknee,
        monthsSinceSurgery: patient.monthsSinceSurgery,
        otherMorbidities: patient.otherMorbidities,
        AnyotherKneeIssues: patient.AnyotherKneeIssues,
        vasScores: patient.vasScores || [],
        vasAverage: patient.vasAverage || null,
        rehabDuration: patient.rehabDuration,
        mriImage: patient.mriImage,
        patientId: patient.patientId,
        tests: patient.tests
      }
    });
  } catch (error) {
    console.error('Error getting patient profile:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

// Get patient tests by patient code
export const getPatientTests = async (req: Request, res: Response) => {
  try {
    const { patientId } = req.params;

    const patient = await Patient.findOne({ patientId });

    if (!patient) {
      return res.status(404).json({ message: 'Patient not found' });
    }

    const tests = await Test.find({ _id: { $in: patient.tests } })
      .sort({ createdAt: -1 })
      .populate({
        path: 'doctorId',
        populate: {
          path: 'userId',
          select: 'name'
        }
      });

    res.json({
      success: true,
      data: tests.map((test: any) => ({
        _id: test._id,
        appointmentId: test.appointmentId,
        upperPuckIdLeft: test.upperPuckIdLeft,
        upperPuckIdRight: test.upperPuckIdRight,
        lowerPuckIdLeft: test.lowerPuckIdLeft,
        lowerPuckIdRight: test.lowerPuckIdRight,
        legLength: test.legLength,
        timestamp: test.timestamp,
        doctorNotes: test.doctorNotes,
        doctorName: test.doctorId?.userId?.name || 'Unknown Doctor',
        reportUrl: test.reportUrl || null,
      }))
    });
  } catch (error) {
    console.error('Error getting patient tests:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};

// Get specific test report by test ID
export const getTestReport = async (req: Request, res: Response) => {
  try {
    const { testId } = req.params;

    const test = await Test.findById(testId)
      .populate({
        path: 'doctorId',
        populate: {
          path: 'userId',
          select: 'name'
        }
      });

    if (!test) {
      return res.status(404).json({ message: 'Test not found' });
    }

    const patientId = req.query.patientId as string;
    if (!patientId) {
      return res.status(400).json({ message: 'Patient code is required' });
    }

    const patient = await Patient.findOne({ patientId }).populate('userId', 'name');
    if (!patient) {
      return res.status(404).json({ message: 'Patient not found' });
    }

    if (!patient.tests.some(t => t.toString() === testId)) {
      return res.status(403).json({ message: 'This test does not belong to the specified patient' });
    }

    res.json({
      success: true,
      data: {
        _id: test._id,
        appointmentId: test.appointmentId,
        upperPuckIdLeft: test.upperPuckIdLeft,
        upperPuckIdRight: test.upperPuckIdRight,
        lowerPuckIdLeft: test.lowerPuckIdLeft,
        lowerPuckIdRight: test.lowerPuckIdRight,
        legLength: test.legLength,
        timestamp: test.timestamp,
        doctorName: (test as any).doctorId?.userId?.name || 'Unknown Doctor',
        patient: {
          name: (patient.userId as any)?.name || 'Unknown Patient',
          age: patient.age,
          sex: patient.sex,
          kneeCondition: patient.kneeCondition,
        }
      }
    });
  } catch (error) {
    console.error('Error getting test report:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
};
