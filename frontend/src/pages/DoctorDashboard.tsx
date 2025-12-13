"use client"

import { useState, useEffect } from "react"
import { useNavigate } from "react-router-dom"
import Layout from "@/components/Layout"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { UserPlus, Users, Bug, Play, FileText, Search, Plus, Stethoscope, Activity, Calendar, Phone, MapPin, ChevronDown } from 'lucide-react'
import { toast } from "@/hooks/use-toast"
import { doctorApi } from "../services/api"

interface Appointment {
  _id: string;
  userId: {
    name: string;
    _id: string;
  };
  age: number;
  sex: "Male" | "Female" | "Other";
  phoneNumber: string;
  address: string;
  kneeCondition: string;
  stageofknee?: string;
  monthsSinceSurgery?: number;
  yearsWithKneePain?: number;
  monthsWithKneePain?: number;
  AnyotherKneeIssues?: string;
  vasScores?: number[];
  vasAverage?: number;
  otherMorbidities?: string;
  rehabDuration: string;
  mriImage: string;
  doctorId: string;
  appointmentDate: string;
}
type TestMetrics = {
  testsAllocated: number;
  testsDone: number;
  testsRemaining: number;
  totalTests: number;
};

const DoctorDashboard = () => {
  const navigate = useNavigate()
  const [doctorName, setdoctorName] = useState("")
  const [isIssueReportOpen, setIsIssueReportOpen] = useState(false)
  const [issueReport, setIssueReport] = useState("")
  const [searchTerm, setSearchTerm] = useState("")
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [testMetrics, setTestMetrics] = useState<TestMetrics | null>(null);
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [expandedPatient, setExpandedPatient] = useState<string | null>(null)

  const [doctorId, setDoctorId] = useState<string>("")
  const [showAddAppointmentModal, setShowAddAppointmentModal] = useState(false);
  const [showpatientIdModal, setShowpatientIdModal] = useState(false)
  const [patientId, setpatientId] = useState("")
  const [fetchingPatient, setFetchingPatient] = useState(false)
  const [newpatientId, setNewpatientId] = useState<string | null>(null)

  const [newAppointment, setNewAppointment] = useState<any>({
    name: "",
    age: "",
    sex: "Male" as "Male" | "Female" | "Other",
    phoneNumber: "",
    address: "",
    yearsWithKneePain: "",
    monthsWithKneePain: "",
    kneeCondition: "",
    stageofknee: "",
    monthsSinceSurgery: "",
    otherMorbidities: "",
    AnyotherKneeIssues: "",
    rehabDuration: "",
    appointmentDate: "",
    mriImage: "" as string | null,     // will store base64 string
    vasScores: [0, 0, 0, 0, 0, 0] as number[],
    vasAverage: 0,
    doctorId: "",
  })
  // Check if user is authenticated
  useEffect(() => {
    const token = localStorage.getItem("token")
    if (!token) {
      navigate("/login")
    }
  }, [navigate])
  const fetchDashboardData = async () => {
    try {
      const response = await doctorApi.getDashboardData()
      console.log("Dashboard data response:", response.data)
      setdoctorName(response.data.data.doctorName)
        const remoteDoctorId =
        response.data.data.doctorId ??
        response.data.data.doctor?._id ??
        response.data.data._id ??
        localStorage.getItem("doctorId") ??
        ""
      setDoctorId(remoteDoctorId)

      setAppointments(response.data.data.appointments)
      setTestMetrics(response.data.data.testMetrics)
      setLoading(false)
    } catch (err) {
      console.error("Error fetching dashboard data:", err)
      setError("Failed to fetch dashboard data")
      setLoading(false)
    }
  }
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setNewAppointment({ ...newAppointment, mriImage: reader.result as string });
      };
      reader.readAsDataURL(file); // ✅ converts to base64
    }
  };

  useEffect(() => {
    fetchDashboardData()
  }, [])

  const handleRunTest = (appointment: Appointment) => {
    navigate(`/run-test/${appointment.userId._id}`, {
      state: { 
        patient: {
          _id: appointment.userId._id,
          id: appointment.userId._id,
          userId: { 
            _id: appointment.userId._id,
            name: appointment.userId.name 
          },
          age: appointment.age,
          sex: appointment.sex,
          condition: appointment.kneeCondition,
          kneeCondition: appointment.kneeCondition,
          stageofknee: appointment.stageofknee,
          monthsSinceSurgery: appointment.monthsSinceSurgery,
          yearsWithKneePain: appointment.yearsWithKneePain,
          monthsWithKneePain: appointment.monthsWithKneePain,
          AnyotherKneeIssues: appointment.AnyotherKneeIssues,
          vasScores: appointment.vasScores,
          vasAverage: appointment.vasAverage,
          doctorId: doctorId,
          phoneNumber: appointment.phoneNumber,
          address: appointment.address,
          otherMorbidities: appointment.otherMorbidities,
          rehabDuration: appointment.rehabDuration,
          mriImage: appointment.mriImage
        },
        appointmentId: appointment._id
      }
    })
  }
  const handleViewReport = (patientId: string) => {
    navigate(`/patient`)
  }

  const handleReportIssue = () => {
    if (!issueReport.trim()) {
      toast({
        title: "Error",
        description: "Please describe the issue",
        variant: "destructive",
      })
      return
    }

    toast({
      title: "Issue Reported",
      description: "Your issue has been reported to the support team",
    })
    setIssueReport("")
    setIsIssueReportOpen(false)
  }

  const togglePatientExpand = (patientId: string) => {
    if (expandedPatient === patientId) {
      setExpandedPatient(null)
    } else {
      setExpandedPatient(patientId)
    }
  }

  // Filter appointments based on search term
  const filteredAppointments = appointments.filter(
    (appointment) =>
      appointment.userId.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      appointment._id.toLowerCase().includes(searchTerm.toLowerCase())
  )

  if (loading) {
    return (
      <Layout>
        <div className="min-h-screen flex items-center justify-center">
          <div className="text-center space-y-3">
            <div className="relative">
              <div className="animate-spin rounded-full h-12 w-12 border-3 border-blue-200 border-t-blue-600 mx-auto"></div>
              <Stethoscope className="h-6 w-6 text-blue-600 absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-medium text-gray-900 dark:text-gray-100">Loading Dashboard</h3>
              <p className="text-xs text-gray-600 dark:text-gray-400">Fetching your patient data...</p>
            </div>
          </div>
        </div>
      </Layout>
    )
  }

  if (error) {
    return (
      <Layout>
        <div className="min-h-screen flex items-center justify-center p-4">
          <Card className="w-full max-w-md">
            <CardHeader className="text-center">
              <div className="w-12 h-12 mx-auto rounded-full bg-red-100 dark:bg-red-900/20 flex items-center justify-center mb-3">
                <Bug className="h-6 w-6 text-red-600 dark:text-red-400" />
              </div>
              <CardTitle className="text-red-600 dark:text-red-400 text-lg">Error Loading Dashboard</CardTitle>
              <CardDescription>{error}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button onClick={() => fetchDashboardData()} className="w-full">
                Try Again
              </Button>
            </CardContent>
            <CardContent>
              <Button onClick={() => navigate('/')} className="w-full">
                Go back to login
              </Button>
            </CardContent>
          </Card>
        </div>
      </Layout>
    )
  }

  return (
    <Layout>
      <div className="container mx-auto px-4 py-4 space-y-6">
        {/* Redesigned Welcome Header */}
        <Card className="border-0 shadow-md overflow-hidden">
          <div className="bg-white dark:bg-gray-900 p-4 sm:p-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-900/30">
                  <Stethoscope className="h-6 w-6 text-blue-600 dark:text-blue-400" />
                </div>
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-gray-100">
                    Welcome, Dr. {doctorName}
                  </h1>
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    Managing {appointments.length} patients and{" "}
                    {testMetrics.testsAllocated} tests
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-3 w-full sm:w-auto">
                <Card className="bg-blue-50 dark:bg-blue-900/20 border-0 p-2 flex items-center gap-2 w-[calc(50%-0.375rem)] sm:w-auto">
                  <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  <div>
                    <p className="text-xs text-gray-500 dark:text-gray-400">Patients</p>
                    <p className="text-sm font-medium">{appointments.length}</p>
                  </div>
                </Card>
                <Card className="bg-green-50 dark:bg-green-900/20 border-0 p-2 flex items-center gap-2 w-[calc(50%-0.375rem)] sm:w-auto">
                  <Activity className="h-4 w-4 text-green-600 dark:text-green-400" />
                  <div>
                    <p className="text-xs text-gray-500 dark:text-gray-400">Tests Allocated</p>
                    <p className="text-sm font-medium">{testMetrics.testsAllocated}</p>
                  </div>
                </Card>
                <Card className="bg-green-50 dark:bg-green-900/20 border-0 p-2 flex items-center gap-2 w-[calc(50%-0.375rem)] sm:w-auto">
                  <Activity className="h-4 w-4 text-green-600 dark:text-green-400" />
                  <div>
                    <p className="text-xs text-gray-500 dark:text-gray-400">Tests done</p>
                    <p className="text-sm font-medium">{testMetrics.testsDone}</p>
                  </div>
                </Card>

                <Card className="bg-purple-50 dark:bg-purple-900/20 border-0 p-2 flex items-center gap-2 w-[calc(50%-0.375rem)] sm:w-auto">
                  <Calendar className="h-4 w-4 text-purple-600 dark:text-purple-400" />
                  <div>
                    <p className="text-xs text-gray-500 dark:text-gray-400">Date</p>
                    <p className="text-sm font-medium">{new Date().toLocaleDateString()}</p>
                  </div>
                </Card>
                <Button
                  onClick={() => {
                    localStorage.removeItem("token")
                    navigate("/login")
                  }}
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs border-red-200 text-red-700 hover:bg-red-50 dark:border-red-700 dark:text-red-300 dark:hover:bg-red-900/20 w-[calc(50%-0.375rem)] sm:w-auto"
                >
                  Logout
                </Button>
              </div>
            </div>
          </div>
        </Card>

        <div className="flex justify-between items-start gap-4">
        {/* Left: Report Issue (same as your current) */}
        <Card
          className="cursor-pointer transition-all duration-300 hover:shadow-md border border-gray-100 dark:border-gray-800 flex-1"
          onClick={() => setIsIssueReportOpen(true)}
        >
          <CardHeader className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-gray-100 dark:bg-gray-800">
                <Bug className="h-4 w-4 text-gray-600 dark:text-gray-400" />
              </div>
              <div>
                <CardTitle className="text-sm">Report Issue</CardTitle>
                <CardDescription className="text-xs">Technical support</CardDescription>
              </div>
            </div>
          </CardHeader>
        </Card>

        {/* Right: Create Appointment (small card) */}
        <Card
          className="cursor-pointer transition-all duration-300 hover:shadow-md border border-gray-100 dark:border-gray-800 w-60"
          onClick={() => {
            // prefill doctorId into the form and reset any transient fields
            setNewAppointment(prev => ({ ...prev, doctorId: doctorId || prev.doctorId }))
            setpatientId("")
            setShowAddAppointmentModal(true)
          }}
        >
          <CardHeader className="p-4">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-blue-50 dar
              k:bg-blue-900/30">
                <Plus className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              </div>
              <div>
                <CardTitle className="text-sm">Create Appointment</CardTitle>
                <CardDescription className="text-xs">Register a new patient</CardDescription>
              </div>
            </div>
          </CardHeader>
        </Card>
      </div>
        {/* Patients Table */}
        <Card className="border border-gray-100 dark:border-gray-800 shadow-sm overflow-hidden">
          <CardHeader className="bg-white dark:bg-gray-900 p-4 border-b border-gray-100 dark:border-gray-800">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  <span>Appointment Management</span>
                </CardTitle>
                <CardDescription className="text-xs">Manage appointments and patients</CardDescription>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full sm:w-auto">
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 transform -translate-y-1/2 text-gray-400 h-3 w-3" />
                  <Input
                    placeholder="Search appointments..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-7 h-8 text-xs"
                  />
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              {/* Desktop Table */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-gray-50 dark:bg-gray-800/50">
                      <TableHead className="text-xs font-medium text-gray-600 dark:text-gray-400">Patient Name</TableHead>
                      <TableHead className="text-xs font-medium text-gray-600 dark:text-gray-400">Condition</TableHead>
                      <TableHead className="text-xs font-medium text-gray-600 dark:text-gray-400">Appointment Date</TableHead>
                      <TableHead className="text-xs font-medium text-gray-600 dark:text-gray-400">Phone</TableHead>
                      <TableHead className="text-xs font-medium text-gray-600 dark:text-gray-400">Sex</TableHead>
                      <TableHead className="text-xs font-medium text-gray-600 dark:text-gray-400">Age</TableHead>
                      <TableHead className="text-right text-xs font-medium text-gray-600 dark:text-gray-400">Run Test</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredAppointments.length > 0 ? (
                      filteredAppointments.map((appointment) => (
                        <TableRow
                          key={appointment._id}
                          className="hover:bg-gray-50 dark:hover:bg-gray-800/50 border-b border-gray-100 dark:border-gray-800"
                        >
                          <TableCell>
                            <div className="space-y-1">
                              <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
                                {appointment.userId.name}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant="secondary"
                              className="text-xs bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300"
                            >
                              {appointment.kneeCondition}
                            </Badge>
                            {appointment.otherMorbidities && (
                              <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                                +{appointment.otherMorbidities}
                              </div>
                            )}
                          </TableCell>
                          <TableCell>
                            {new Date(appointment.appointmentDate).toLocaleString()}
                          </TableCell>
                          <TableCell>{appointment.phoneNumber}</TableCell>
                          <TableCell>{appointment.sex}</TableCell>
                          <TableCell>{appointment.age}</TableCell>
                          <TableCell className="text-right">
                            <Button
                              size="sm"
                              onClick={() => handleRunTest(appointment)}
                              className="h-7 text-xs bg-blue-600 hover:bg-blue-700 text-white"
                            >
                              <Play className="h-3 w-3 mr-1" />
                              Run Test
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={7} className="text-center py-8">
                          <div className="space-y-2">
                            <Users className="h-8 w-8 text-gray-300 dark:text-gray-600 mx-auto" />
                            <div className="text-sm text-gray-500 dark:text-gray-400">
                              {searchTerm ? "No appointments found matching your search." : "No appointments yet."}
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
              {/* Mobile Appointment List */}
              <div className="md:hidden">
                {filteredAppointments.length > 0 ? (
                  <div className="divide-y divide-gray-100 dark:divide-gray-800">
                    {filteredAppointments.map((appointment) => (
                      <div key={appointment._id} className="py-3 px-4">
                        <div className="flex justify-between items-center">
                          <div className="space-y-1">
                            <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
                              {appointment.userId.name}
                            </div>
                            <div className="flex items-center gap-2">
                              <Badge
                                variant="secondary"
                                className="text-xs bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300"
                              >
                                {appointment.kneeCondition}
                              </Badge>
                              <span className="text-xs text-gray-500">
                                {appointment.age} yrs • {appointment.sex}
                              </span>
                            </div>
                            <div className="text-xs text-gray-500 dark:text-gray-400">
                              Appointment: {new Date(appointment.appointmentDate).toLocaleString()}
                            </div>
                          </div>
                          <Button
                            size="sm"
                            onClick={() => handleRunTest(appointment)}
                            className="h-7 text-xs bg-blue-600 hover:bg-blue-700 text-white ml-2"
                          >
                            <Play className="h-3 w-3 mr-1" />
                            Run Test
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8 px-4">
                    <div className="space-y-2">
                      <Users className="h-8 w-8 text-gray-300 dark:text-gray-600 mx-auto" />
                      <div className="text-sm text-gray-500 dark:text-gray-400">
                        {searchTerm ? "No appointments found matching your search." : "No appointments yet."}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Report Issue Dialog */}
        <Dialog open={isIssueReportOpen} onOpenChange={setIsIssueReportOpen}>
          <DialogContent className="sm:max-w-lg p-0">
            <DialogHeader className="p-4 border-b border-gray-100 dark:border-gray-800 sticky top-0 bg-white dark:bg-gray-900 z-10">
              <DialogTitle className="text-base text-gray-900 dark:text-gray-100 flex items-center gap-2">
                <Bug className="h-4 w-4 text-gray-600 dark:text-gray-400" />
                <span>Report an Issue</span>
              </DialogTitle>
            </DialogHeader>
            <div className="p-4 space-y-4">
              <div className="space-y-1">
                <label htmlFor="issue-description" className="text-xs font-medium text-gray-700 dark:text-gray-300">
                  Issue Description
                </label>
                <Textarea
                  id="issue-description"
                  value={issueReport}
                  onChange={(e) => setIssueReport(e.target.value)}
                  placeholder="Please describe the technical issue or bug in detail..."
                  className="h-24 resize-none text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-4 border-t border-gray-100 dark:border-gray-800">
                <Button variant="outline" onClick={() => setIsIssueReportOpen(false)} className="h-8 text-xs">
                  Cancel
                </Button>
                <Button onClick={handleReportIssue} className="h-8 text-xs bg-gray-900 hover:bg-gray-800">
                  <Bug className="h-3 w-3 mr-1" />
                  Submit Report
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>
        {/* New Appointment Dialog */}
      <Dialog open={showAddAppointmentModal} onOpenChange={setShowAddAppointmentModal}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto p-0">
          <DialogHeader className="p-4 border-b border-gray-100 dark:border-gray-800 sticky top-0 bg-white dark:bg-gray-900 z-10">
            <DialogTitle className="text-base text-gray-900 dark:text-gray-100 flex items-center gap-2">
              <Plus className="h-4 w-4 text-green-600 dark:text-green-400" />
              <span>New Appointment</span>
            </DialogTitle>
          </DialogHeader>
          <div className="p-4 space-y-4">
            {/* Patient Code Autofill */}
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Patient Code</Label>
                <Input
                  value={patientId}
                  onChange={e => setpatientId(e.target.value.toUpperCase())}
                  placeholder="Enter patient code (e.g., ABC123)"
                  className="h-8 text-sm"
                  maxLength={6}
                />
              </div>
              <Button
                className="h-8 text-xs bg-blue-600 hover:bg-blue-700"
                disabled={!patientId || fetchingPatient}
                onClick={async () => {
                  setFetchingPatient(true);
                  try {
                    const res = await doctorApi.getPatientByCode( patientId);
                    const data = res.data.data;
                    setNewAppointment(prev => ({
                      ...prev,
                      name: data.name || "",
                      age: data.age ? String(data.age) : "",
                      sex: data.sex || "Male",
                      phoneNumber: data.phoneNumber || "",
                      address: data.address || "",
                      monthsWithKneePain: data.monthsWithKneePain ? String(data.monthsWithKneePain) : "",
                      yearsWithKneePain: data.yearsWithKneePain ? String(data.yearsWithKneePain) : "",
                      kneeCondition: data.kneeCondition || "",
                      stageofknee: data.stageofknee || "",
                      monthsSinceSurgery: data.monthsSinceSurgery !== undefined ? String(data.monthsSinceSurgery): "",
                      otherMorbidities: data.otherMorbidities || "",
                      rehabDuration: data.rehabDuration || "",
                       vasScores: data.vasScores && Array.isArray(data.vasScores) 
                        ? data.vasScores 
                        : [0, 0, 0, 0, 0, 0],

                      vasAverage: data.vasAverage !== undefined ? data.vasAverage : 0,
                      mriImage: data.mriImage || null
                    }));

                    toast({ title: "Patient found", description: `Details for ${data.name} loaded.` });
                  } catch (err: any) {
                    toast({
                      title: "Patient not found",
                      description: err.response?.data?.message || "No patient with this code.",
                      variant: "destructive"
                    });
                  } finally {
                    setFetchingPatient(false);
                  }
                }}
              >
                Autofill
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label className="text-xs font-medium text-gray-700 dark:text-gray-300 flex items-center gap-1">
                  <span>Patient Name</span>
                  <span className="text-red-500">*</span>
                </Label>
                <Input
                  value={newAppointment.name}
                  onChange={e => setNewAppointment({ ...newAppointment, name: e.target.value })}
                  placeholder="Patient's full name"
                  className="h-8 text-sm"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium text-gray-700 dark:text-gray-300 flex items-center gap-1">
                  <span>Age</span>
                  <span className="text-red-500">*</span>
                </Label>
                <Input
                  type="number"
                  value={newAppointment.age}
                  onChange={e => setNewAppointment({ ...newAppointment, age: e.target.value })}
                  placeholder="Age in years"
                  min="0"
                  max="150"
                  className="h-8 text-sm"
                />
                <p className="text-xs text-gray-500 dark:text-gray-400">Age must be between 0 and 150 years</p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Gender</Label>
                <select
                  value={newAppointment.sex}
                  onChange={e => setNewAppointment({ ...newAppointment, sex: e.target.value as "Male" | "Female" | "Other" })}
                  className="w-full h-8 px-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-blue-400 dark:bg-gray-800 dark:border-gray-700"
                >
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Phone Number</Label>
                <Input
                  value={newAppointment.phoneNumber}
                  onChange={e => setNewAppointment({ ...newAppointment, phoneNumber: e.target.value })}
                  placeholder="+1 (555) 123-4567"
                  className="h-8 text-sm"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Address</Label>
              <Input
                value={newAppointment.address}
                onChange={e => setNewAppointment({ ...newAppointment, address: e.target.value })}
                placeholder="Patient's residential address"
                className="h-8 text-sm"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">
                Duration of Knee Pain
              </Label>
              <div className="flex gap-2">
                <Input
                  type="number"
                  min={0}
                  step={1}
                  value={newAppointment.yearsWithKneePain}
                  onChange={e =>
                    setNewAppointment({
                      ...newAppointment,
                      yearsWithKneePain: e.target.value
                    })
                  }
                  placeholder="Years"
                  className="h-8 text-sm w-1/2"
                />
                <Input
                  type="number"
                  min={0}
                  step={1}
                  value={newAppointment.monthsWithKneePain}
                  onChange={e =>
                    setNewAppointment({
                      ...newAppointment,
                      monthsWithKneePain: e.target.value
                    })
                  }
                  placeholder="Months"
                  className="h-8 text-sm w-1/2"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label className="text-xs font-medium text-gray-700 dark:text-gray-300 flex items-center gap-1">
                  <span>Patient Condition</span>
                  <span className="text-red-500">*</span>
                </Label>
                <select
                  value={newAppointment.kneeCondition}
                  onChange={e => setNewAppointment({ ...newAppointment, kneeCondition: e.target.value })}
                  className="h-8 text-sm w-full rounded-md border border-gray-300 bg-white px-2 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-200"
                >
                  <option value="">Select condition</option>
                  <option value="arthritis">Arthritis</option>
                  <option value="acl">ACL</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium text-gray-700 dark:text-gray-300 flex items-center gap-1">
                  <span>Stage of Knee</span>
                  <span className="text-red-500">*</span>
                </Label>
                <input
                  list="stageOfKneeOptions"
                  value={newAppointment.stageofknee}
                  onChange={e => setNewAppointment({ ...newAppointment, stageofknee: e.target.value })}
                  placeholder="Select or type stage"
                  className="h-8 text-sm border rounded px-2 w-full bg-white dark:bg-gray-800"
                />
                <datalist id="stageOfKneeOptions">
                  <option value="Just Check Up" />
                  <option value="Pre Surgery" />
                  <option value="During Surgery" />
                  <option value="Post Surgery" />
                </datalist>
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-medium text-gray-700 dark:text-gray-300 flex items-center gap-1">
                  <span>Months Since Surgery</span>
                  <span className="text-red-500">*</span>
                </Label>
                <Input
                  type="number"
                  value={newAppointment.monthsSinceSurgery || ""}
                  onChange={e => setNewAppointment({ ...newAppointment, monthsSinceSurgery: e.target.value })}
                  placeholder="e.g., 6"
                  className="h-8 text-sm"
                  min={0}
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">
                  Upload MRI Image/PDF
                </Label>
                <Input
                type="file"
                accept=".jpg,.jpeg,.png,.pdf"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    const reader = new FileReader();
                    reader.onloadend = () => {
                      setNewAppointment((prev) => ({ ...prev, mriImage: reader.result as string }));
                    };
                    reader.readAsDataURL(file); // converts image/PDF → base64 string
                  }
                }}
                className="h-8 text-sm"
              />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Rehabilitation Duration</Label>
                <Input
                  type="number"
                  value={newAppointment.rehabDuration}
                  onChange={e => setNewAppointment({ ...newAppointment, rehabDuration: e.target.value })}
                  placeholder="Duration (weeks, numbers only)"
                  min="0"
                  max="1000"
                  className="h-8 text-sm"
                />
                <p className="text-xs text-gray-500 dark:text-gray-400">Duration must be between 0 and 1000 weeks</p>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">
                Any Other Knee Conditions
              </Label>
              <select
                value={newAppointment.AnyotherKneeIssues}
                onChange={e => setNewAppointment({ ...newAppointment, AnyotherKneeIssues: e.target.value })}
                className="h-8 text-sm border rounded-md px-2 dark:bg-gray-800 dark:text-gray-200"
              >
                <option value="">Select an option</option>
                <option value="GENU RECURVATUM">GENU RECURVATUM</option>
                <option value="HAMSTRING TIGHTNESS">HAMSTRING TIGHTNESS</option>
                <option value="NONE">NONE</option>
              </select>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Please select if the patient has other knee issues
              </p>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Other Medical Conditions</Label>
              <Input
                value={newAppointment.otherMorbidities}
                onChange={e => setNewAppointment({ ...newAppointment, otherMorbidities: e.target.value })}
                placeholder="e.g., Diabetes Type 2, Hypertension"
                className="h-8 text-sm"
              />
            </div>

            <div className="space-y-3">
              <Label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                VAS Pain Assessment (1 = Minimum, 6 = Maximum)
              </Label>

              {[
                "Pain Severity: How would you describe the pain you usually have in your knee?",
                "Walking Endurance: For how long have you been able to walk before pain becomes severe?",
                "Night Pain: Have you been troubled by pain from your knee in bed at night?",
                "Instability / Giving Way: Have you felt that your knee might suddenly ‘give way’?",
                "Stairs: Could you walk down one flight of stairs?",
                "Rising from a Chair: After a meal, how painful has it been for you to stand up from a chair?"
              ].map((question, index) => (
                <div key={index} className="space-y-1">
                  <p className="text-xs font-medium">{question}</p>
                  <select
                    value={newAppointment.vasScores[index] || ""}
                    onChange={e => {
                      const updated = [...newAppointment.vasScores];
                      updated[index] = Number(e.target.value);
                      const avg =
                        updated.filter(v => v > 0).reduce((a, b) => a + b, 0) /
                        (updated.filter(v => v > 0).length || 1);
                      setNewAppointment({
                        ...newAppointment,
                        vasScores: updated,
                        vasAverage: Number(avg.toFixed(2))
                      });
                    }}
                    className="h-8 text-sm border rounded px-2"
                  >
                    <option value="">Select (1–6)</option>
                    {[1, 2, 3, 4, 5, 6].map(num => (
                      <option key={num} value={num}>
                        {num}
                      </option>
                    ))}
                  </select>
                </div>
              ))}

              {/* Show Average */}
              <p className="text-xs text-gray-600 dark:text-gray-400">
                <strong>VAS Average:</strong> {newAppointment.vasAverage || "—"} (1 = min, 6 = max)
              </p>
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Doctor</Label>
              <Input
                type="text"
                value={`Dr. ${doctorName}`}
                disabled
                className="w-full h-8 px-2 text-sm border border-gray-300 rounded-md dark:bg-gray-800 dark:border-gray-700"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs font-medium text-gray-700 dark:text-gray-300">Appointment Date</Label>
              <Input
                type="datetime-local"
                value={newAppointment.appointmentDate}
                onChange={e => setNewAppointment({ ...newAppointment, appointmentDate: e.target.value })}
                className="h-8 text-sm"
              />
            </div>
          </div>
          <DialogFooter className="p-4 border-t border-gray-100 dark:border-gray-800">
            <div className="flex justify-end gap-2 w-full">
              <Button variant="outline" onClick={() => { setShowAddAppointmentModal(false); setpatientId(""); }} className="h-8 text-xs">
                Cancel
              </Button>
              <Button
              onClick={async () => {
                const age = Number(newAppointment.age);
                const rehabDuration = Number(newAppointment.rehabDuration);

                if (isNaN(age) || age < 0 || age > 150) {
                  toast({ title: "Invalid Age", description: "Age must be 0–150", variant: "destructive" });
                  return;
                }

                if (isNaN(rehabDuration) || rehabDuration < 0 || rehabDuration > 1000) {
                  toast({ title: "Invalid Rehabilitation Duration", description: "Must be 0–1000 weeks", variant: "destructive" });
                  return;
                }

                try {
                    const response = await doctorApi.createAppointment({
                      ...newAppointment,
                      // age: age,
                      // rehabDuration: String(rehabDuration),
                      doctorId,
                      age: Number(age),   // ✅ convert
                      rehabDuration: String(rehabDuration),
                      yearsWithKneePain: Number(newAppointment.yearsWithKneePain) || 0,
                      monthsWithKneePain: Number(newAppointment.monthsWithKneePain) || 0,
                      monthsSinceSurgery: Number(newAppointment.monthsSinceSurgery) || 0,
                      appointmentDate: new Date(newAppointment.appointmentDate).toISOString(),
                      patientId: patientId || undefined // Include patientId if it exists
                    });

                  if (!patientId) {
                    setNewpatientId(response.data.data.patientId);
                    setShowpatientIdModal(true);
                  } else {
                    toast({ title: "Success", description: "Appointment created successfully" });
                  }

                  setShowAddAppointmentModal(false);
                  setNewAppointment({
                    name: "",
                    age: "",
                    sex: "Male",
                    phoneNumber: "",
                    address: "",
                    yearsWithKneePain: "",
                    monthsWithKneePain: "",
                    kneeCondition: "",
                    stageofknee: "",
                    monthsSinceSurgery: "",
                    otherMorbidities: "",
                    AnyotherKneeIssues: "",
                    vasScores: [0, 0, 0, 0, 0, 0], // ✅ array
                    vasAverage: 0,
                    rehabDuration: "",
                    mriImage: "", // reset as empty string now
                    doctorId,
                    appointmentDate: "",
                  });
                  setpatientId("");
                  fetchDashboardData();
                } catch (err: any) {
                  toast({
                    title: "Error",
                    description: err.response?.data?.message || "Failed to create appointment",
                    variant: "destructive",
                  });
                }
              }}
              className="h-8 text-xs bg-green-600 hover:bg-green-700"
            >
              <Plus className="h-3 w-3 mr-1" />
              Create Appointment
            </Button>

            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Patient ID Modal */}
      <Dialog open={showpatientIdModal} onOpenChange={setShowpatientIdModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-lg text-center text-green-600 dark:text-green-400 flex items-center justify-center gap-2">
              <Users className="h-5 w-5" />
              New Patient Created Successfully!
            </DialogTitle>
          </DialogHeader>
          <div className="p-6 text-center space-y-4">
            <div className="bg-green-50 dark:bg-green-950/30 p-4 rounded-lg border border-green-200 dark:border-green-800">
              <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">
                Please save this Patient ID for future reference:
              </p>
              <div className="bg-white dark:bg-gray-800 p-3 rounded border border-green-300 dark:border-green-700">
                <p className="text-2xl font-bold text-green-600 dark:text-green-400 tracking-wider">
                  {newpatientId}
                </p>
              </div>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                The patient will need this ID to log in to their account.
              </p>
            </div>
            <div className="text-xs text-gray-500 dark:text-gray-400">
              <p>• Share this ID with the patient</p>
              <p>• Patient can use this ID to log in at any time</p>
              <p>• Keep this ID safe for future appointments</p>
            </div>
          </div>
          <DialogFooter className="p-4">
            <Button 
              onClick={() => {
                setShowpatientIdModal(false);
                toast({ 
                  title: "Appointment Created", 
                  description: "Appointment created successfully with new patient" 
                });
              }}
              className="w-full bg-green-600 hover:bg-green-700"
            >
              Got it!
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      </div>
    </Layout>
  )
}

export default DoctorDashboard
