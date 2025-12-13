import { Request, Response } from 'express';
import { User, HospitalAdmin, Doctor, Patient } from '../models';
import mongoose from 'mongoose';
import { Appointment } from '../models/Appointment';
import { generatePatientCode } from '../scripts/generatePatientCode';
import { generateToken } from '../utils/jwt';


export const loginHospitalAdmin = async (req: Request, res: Response): Promise<void> => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      res.status(400).json({
        message: 'Missing required fields',
        required: ['email', 'password']
      });
      return;
    }

    const hospitalAdmin = await HospitalAdmin.findOne({ email });
    if (!hospitalAdmin) {
      res.status(401).json({ message: 'Invalid credentials' });
      return;
    }

    if (hospitalAdmin.password !== password) {
      res.status(401).json({ message: 'Invalid credentials' });
      return;
    }

    const user = await User.findById(hospitalAdmin.userId);
    if (!user) {
      res.status(404).json({ message: 'User not found' });
      return;
    }

    const token = generateToken({
      userId: hospitalAdmin._id.toString(),
      email: hospitalAdmin.email,
      role: 'hospital_admin'
    });

    res.status(200).json({
      message: 'Login successful',
      data: {
        id: hospitalAdmin._id,
        name: user.name,
        email: hospitalAdmin.email,
        testMetrics: hospitalAdmin.testMetrics,
        doctors: hospitalAdmin.doctors,
        token
      }
    });

  } catch (error) {
    console.error('Error logging in hospital admin:', error);
    res.status(500).json({
      message: 'Error logging in',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};


export const getDashboardData = async (req: Request, res: Response): Promise<void> => {
  try {
    const hospitalAdmin = (req as any).hospitalAdmin;

    if (!hospitalAdmin) {
      res.status(401).json({ message: 'Authentication required' });
      return;
    }

    await hospitalAdmin
      .populate([
        {
          path: 'userId',
          select: 'name'
        },
        {
          path: 'doctors',
          populate: {
            path: 'userId',
            select: 'name'
          }
        }
      ]);

    const adminName = hospitalAdmin.userId?.name || 'Hospital Admin';

    res.status(200).json({
      message: 'Dashboard data retrieved successfully',
      data: {
        name: adminName,
        testMetrics: hospitalAdmin.testMetrics,
        doctors: hospitalAdmin.doctors
      }
    });
  } catch (error) {
    console.error('Error getting dashboard data:', error);
    res.status(500).json({
      message: 'Error getting dashboard data',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};



export const createDoctor = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, email, password, gender } = req.body;

    if (!name || !email || !password || !gender) {
      res.status(400).json({
        message: 'Missing required fields',
        required: ['name', 'email', 'password', 'gender']
      });
      return;
    }

    const hospitalAdmin = (req as any).hospitalAdmin;
    if (!hospitalAdmin) {
      res.status(401).json({ message: 'Hospital admin not found' });
      return;
    }

    const existingDoctor = await Doctor.findOne({ email });
    if (existingDoctor) {
      res.status(400).json({ message: 'Doctor email already registered' });
      return;
    }

    const user = await User.create({
      name,
      role: 'doctor'
    });

    const doctor = await Doctor.create({
      userId: user._id,
      email,
      password,
      gender,
      hospitalAdminId: hospitalAdmin._id,
      testMetrics: {
        totalTests: 0,
        testsAllocated: 0,
        testsDone: 0,
        testsRemaining: 0
      }
    });

    hospitalAdmin.doctors.push(doctor._id);
    await hospitalAdmin.save();

    res.status(201).json({
      message: 'Doctor created successfully',
      data: {
        id: doctor._id,
        name: user.name,
        email: doctor.email,
        gender: doctor.gender,
        testMetrics: doctor.testMetrics
      }
    });

  } catch (error) {
    console.error('Error creating doctor:', error);
    res.status(500).json({
      message: 'Error creating doctor',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};



export const allocateTests = async (req: Request, res: Response): Promise<void> => {
  try {
    const { doctorId } = req.params;
    const { count } = req.body;

    if (!count || count <= 0) {
      res.status(400).json({ message: 'Invalid test count' });
      return;
    }

    const doctor = await Doctor.findById(doctorId);
    if (!doctor) {
      res.status(404).json({ message: 'Doctor not found' });
      return;
    }

    const hospitalAdmin = await HospitalAdmin.findById(doctor.hospitalAdminId);
    if (!hospitalAdmin) {
      res.status(404).json({ message: 'Hospital admin not found' });
      return;
    }

    if (!hospitalAdmin.testMetrics) {
      res.status(500).json({ message: 'Hospital admin test metrics not initialized' });
      return;
    }

    if (!doctor.testMetrics) {
      res.status(500).json({ message: 'Doctor test metrics not initialized' });
      return;
    }

    if (hospitalAdmin.testMetrics.testsRemaining < count) {
      res.status(400).json({ message: 'Not enough tests available' });
      return;
    }

    doctor.testMetrics.testsAllocated += count;
    doctor.testMetrics.testsRemaining += count;
    await doctor.save();

    hospitalAdmin.testMetrics.testsAllocated += count;
    hospitalAdmin.testMetrics.testsRemaining -= count;
    await hospitalAdmin.save();

    res.status(200).json({
      message: 'Tests allocated successfully',
      data: {
        doctor: doctor.testMetrics,
        hospitalAdmin: hospitalAdmin.testMetrics
      }
    });
  } catch (error) {
    console.error('Error allocating tests:', error);
    res.status(500).json({
      message: 'Error allocating tests',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};



export const createAppointment = async (req: Request, res: Response): Promise<void> => {
  try {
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
      vasAverage,
      rehabDuration,
      mriImage,   // ✅ now JSON field
      doctorId,
      appointmentDate,
      patientId
    } = req.body;

    if (!name || !age || !sex || !phoneNumber || !doctorId || !rehabDuration || !kneeCondition || !appointmentDate) {
      res.status(400).json({ message: 'Missing required fields' });
      return;
    }

    const doctor = await Doctor.findById(doctorId);
    if (!doctor) {
      res.status(404).json({ message: 'Doctor not found' });
      return;
    }

    let patient;
    let user;
    let finalpatientId = patientId;
    if (!patientId) {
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
        mriImage,   // ✅ JSON directly
        otherMorbidities,
        AnyotherKneeIssues,
        vasScores,
        vasAverage,
        rehabDuration,
        tests: [],
        patientId: finalpatientId
      });
    } else {
      patient = await Patient.findOne({ patientId });
      if (!patient) {
        res.status(404).json({ message: 'Patient with provided code not found' });
        return;
      }
      user = await User.findById(patient.userId);
      if (!user) {
        res.status(404).json({ message: 'User for the patient not found' });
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
      vasScores: vasScores, 
      vasAverage: vasScores?.length 
        ? vasScores.reduce((a: number, b: number) => a + b, 0) / vasScores.length 
        : null,
      rehabDuration: patientId ? patient.rehabDuration : rehabDuration,
      mriImage: patientId ? patient.mriImage : mriImage,   // ✅ JSON only
      doctorId,
      appointmentDate,
      patientId: finalpatientId
    });

    res.status(201).json({
      message: 'Appointment created successfully',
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
    console.error('Error creating appointment:', error);
    res.status(500).json({
      message: 'Error creating appointment',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};



// Get patient details by patientId
export const getPatientByCode = async (req: Request, res: Response): Promise<void> => {
  try {
    const { patientId } = req.params;
    if (!patientId) {
      res.status(400).json({ message: 'Patient code is required' });
      return;
    }
    const patient = await Patient.findOne({ patientId }).populate('userId');
    if (!patient) {
      res.status(404).json({ message: 'Patient not found' });
      return;
    }

    let patientName: string | undefined = undefined;
    if (patient.userId && typeof (patient.userId as any).name === 'string') {
      patientName = (patient.userId as any).name;
    }

    res.status(200).json({
      message: 'Patient found',
      data: {
        id: patient._id,
        name: patientName,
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
        vasScores: patient.vasScores || [],   // array of answers
        vasAverage: patient.vasAverage || null,
        rehabDuration: patient.rehabDuration,
        mriImage: patient.mriImage,   // ✅ JSON
        patientId: patient.patientId
      }
    });
  } catch (error) {
    console.error('Error fetching patient by code:', error);
    res.status(500).json({
      message: 'Error fetching patient',
      error: error instanceof Error ? error .message : 'Unknown error'
    });
  }
};
