"use client"

import type React from "react"
import { useState, useEffect } from "react"
import { useNavigate, useParams, useLocation } from "react-router-dom"
import Layout from "@/components/Layout"
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import {
  Clock,
  Play,
  Check,
  ChevronLeft,
  User,
  Calendar,
  Activity,
  AlertCircle,
  FileText,
  Timer,
  Loader2,
  Target,
  Axis3D,
} from "lucide-react"
import { toast } from "@/hooks/use-toast"
import { doctorApi } from "../services/api"
//import WifiConnectButton from '@/components/WifiConnectButton';
import BlePuckSetup from '@/components/BlePuckSetup';
import { finalizeBle } from '@/services/bleApi'; // or: import { finalizeBle as finalize } from '@/services/bleApi'

interface Patient {
  _id: string
  userId: { 
    _id: string
    name: string 
  }
  age: number
  sex: string
  condition: string
  kneeCondition: string
  phoneNumber: string
  address: string
  yearsWithKneePain?: number
  monthsWithKneePain?: number
  stageofknee?: string
  monthsSinceSurgery?: number
  AnyotherKneeIssues?: string
  otherMorbidities?: string
  rehabDuration: string
  mriImage: string
  tests?: Array<{ date: string }>
}

type TestType = "rangeOfMotion" | "linearDisplacement" | "angularDisplacement" | "propioception" | "varusThrust"
const TEST_ORDER: { key: TestType; label: string; description: string; icon: React.ElementType }[] = [
  {
    key: "rangeOfMotion",
    label: "Range of Motion",
    description: "Measures the extent of movement in the knee joint",
    icon: Activity,
  },
  {
    key: "propioception",
    label: "Propioception",
    description: "Assesses joint position sense and neuromuscular control",
    icon: Target,
  },
  {
    key: "varusThrust",
    label: "Varus Thrust",
    description: "Detects lateral knee thrust during stance phase",
    icon: Axis3D,
  },
  {
    key: "linearDisplacement",
    label: "Linear Displacement",
    description: "Measures straight-line movement of the knee",
    icon: Timer,
  },
  {
    key: "angularDisplacement",
    label: "Angular Displacement",
    description: "Measures rotational movement of the knee joint",
    icon: Activity,
  },
];


const RunTest = () => {
  const navigate = useNavigate()
  const location = useLocation()
  const { patientId } = useParams()
  const patient = location.state?.patient

  // === CHANGED: puckId (single) -> pucks (4 inputs) ===
  const [pucks, setPucks] = useState({
    upperLeft: "",
    upperRight: "",
    lowerLeft: "",
    lowerRight: "",
  })
  // =====================================================
  type Leg = "Left" | "Right"

  const [legLength, setLegLength] = useState("")
  const [leg, setLeg] = useState<"Left" | "Right" | "">("")
  const [runningTest, setRunningTest] = useState<{ test: TestType | null, leg: Leg | null }>({ test: null, leg: null })
  const [elapsed, setElapsed] = useState(0)
  const [generating, setGenerating] = useState(false)
  const [activeTestKey, setActiveTestKey] = useState<string | null>(null)
  //const [wifi, setWifi] = useState<{ ssid: string } | null>(null);
  //const wifiReady = !!wifi?.ssid;

  type Role = 'upperLeft' | 'upperRight' | 'lowerLeft' | 'lowerRight';
  function rolesForLeg(leg: 'Left'|'Right'): Role[] {
    return leg === 'Left' ? ['upperLeft','lowerLeft'] : ['upperRight','lowerRight'];
  }
  const [bleReady, setBleReady] = useState(false);

  // optional: keep the last seen device name/id per role
  const [bleDevices, setBleDevices] = useState<Record<Role, { name?: string; id?: string }>>({
    upperLeft:  {},
    upperRight: {},
    lowerLeft:  {},
    lowerRight: {},
  });

  // optional: simple in-memory stream buffer per role (strings for demo)
  const [bleStream, setBleStream] = useState<Record<Role, string[]>>({
    upperLeft:  [],
    upperRight: [],
    lowerLeft:  [],
    lowerRight: [],
  });

  // ------------------ Auth Check ------------------
  useEffect(() => {
    const token = localStorage.getItem("token")
    if (!token) {
      navigate("/login")
    }
  }, [navigate])

  // ------------------ Timer Effect ------------------
  useEffect(() => {
    let timer: NodeJS.Timeout | undefined
    if (runningTest.test !== null) {
      timer = setInterval(() => setElapsed((e) => e + 1), 1000)
    } else {
      setElapsed(0)
    }
    return () => { if (timer) clearInterval(timer) }
  }, [runningTest])


  const formatTime = (sec: number) => {
    const mins = Math.floor(sec / 60)
    const secs = sec % 60
    return `${mins}:${secs.toString().padStart(2, "0")}`
  }

  // ------------------ Types ------------------

  type TestProgress = {
    leftDone: boolean
    rightDone: boolean
    leftSkipped: boolean
    rightSkipped: boolean
    activeLeg: Leg | null
  }

  const [testProgress, setTestProgress] = useState<Record<TestType, TestProgress>>({
    rangeOfMotion:       { leftDone: false, rightDone: false, leftSkipped: false, rightSkipped: false, activeLeg: null },
    propioception:      { leftDone: false, rightDone: false, leftSkipped: false, rightSkipped: false, activeLeg: null },
    varusThrust:         { leftDone: false, rightDone: false, leftSkipped: false, rightSkipped: false, activeLeg: null },
    linearDisplacement:  { leftDone: false, rightDone: false, leftSkipped: false, rightSkipped: false, activeLeg: null },
    angularDisplacement: { leftDone: false, rightDone: false, leftSkipped: false, rightSkipped: false, activeLeg: null },
  });


  const [completedTests, setCompletedTests] = useState<Set<TestType>>(new Set())
  const [currentStep, setCurrentStep] = useState(0)
    // 🆕 New one for storing extra details
  type TestResultDetails = {
    csvFile: string
    metrics: any
    plotsDir: string
  }

  type TestResultForLeg = {
    csvFile: string
    metrics: any
    plotsDir: string
  }

  type TestResultsPerTest = {
    left?: TestResultForLeg
    right?: TestResultForLeg
  }

  const [testResults, setTestResults] = useState<Record<TestType, TestResultsPerTest>>(
    {} as Record<TestType, TestResultsPerTest>
  )

  // ------------------ Core Helpers ------------------

  // 🚀 Start a test for a specific leg
  const startTest = async (test: TestType, leg: Leg) => {
    setTestProgress(prev => ({ ...prev, [test]: { ...prev[test], activeLeg: leg } }));
    setRunningTest({ test, leg });
    setElapsed(0);

    // 🔔 start BLE streaming for the selected leg
    window.dispatchEvent(new CustomEvent('ble:start', {
      detail: {
        patientId: String(patientId),
        appointmentId: String(location.state?.appointmentId),
        testType: test,
        leg,
        roles: rolesForLeg(leg),
        command: 1
      }
    }));
    try {
      // 1) Run puck test (creates CSV)
      const response = await doctorApi.runPuckTest({
        testType: test,
        leg,
        side: (leg === "Left" ? "left" : "right") as "left" | "right",
        demoMode: true,
        patientId,
        appointmentId: location.state?.appointmentId,
        // If you run in real mode later, also pass MACs for the selected leg:
        // mac1: leg === "Left" ? pucks.upperLeft  : pucks.upperRight,
        // mac2: leg === "Left" ? pucks.lowerLeft  : pucks.lowerRight,
      })

      const csvFile = response.data.csvFile;
      console.log("📥 Puck test result:", response.data);

      // 2) Analyze CSV — pass testType so backend selects analyzer
      const analysisResp = await doctorApi.analyzeCsv(`uploads/${csvFile}`, test);
      console.log("📊 Analysis result:", analysisResp.data);

      toast({ title: `${test} test completed`, description: `Leg: ${leg} | Metrics ready` });

      // 3) Update UI state PER-LEG (no completedTests here; handled by stop/skip)
      const legKey = leg.toLowerCase() as "left" | "right";
      setTestResults(prev => ({
        ...prev,
        [test]: {
          ...(prev[test] || {}),
          [legKey]: {
            csvFile,
            metrics: analysisResp.data.metrics,
            plotsDir: analysisResp.data.plotsDir,
          },
        },
      }));
    } catch (error: any) {
      console.error("❌ Error running test:", error);
      toast({
        title: "Error",
        description: error?.response?.data?.message || "Failed to start puck test",
        variant: "destructive",
      });
    }
  };

  const stopTest = (test: TestType, leg: Leg) => {
    // 🔕 Tell BlePuckSetup to stop BLE streaming + stop the HTTP bridge for this leg
    window.dispatchEvent(new CustomEvent('ble:stop', {
      detail: {
        patientId: String(patientId),
        appointmentId: String(location.state?.appointmentId),
        testType: test,
        leg,
        roles: rolesForLeg(leg),  // helper: Left -> ['upperLeft','lowerLeft'], Right -> ['upperRight','lowerRight']
        command: 0               // optional command byte your pucks expect for "stop"
      }
    }));

    // 🧾 Finalize on the backend for this leg (flush buffers, write CSV, etc.)
    (async () => {
      try {
        await finalizeBle({
          patientId: String(patientId),
          appointmentId: String(location.state?.appointmentId),
          testType: test,
          leg, // 'Left' | 'Right'
        });
      } catch (e) {
        console.error('finalizeBle error:', e);
        // optional UX
        // toast({ title: 'BLE finalize failed', description: String(e), variant: 'destructive' });
      }
    })();

    // ✅ Your existing UI/state updates
    setTestProgress(prev => {
      const updated = { ...prev, [test]: { ...prev[test] } };
      if (leg === "Left" && !updated[test].leftDone && !updated[test].leftSkipped) {
        updated[test].leftDone = true;
      }
      if (leg === "Right" && !updated[test].rightDone && !updated[test].rightSkipped) {
        updated[test].rightDone = true;
      }
      updated[test].activeLeg = null;
      return updated;
    });

    setRunningTest({ test: null, leg: null });
    checkIfTestComplete(test);
  };


  // ⚡ Skip a test for a specific leg
  const skipTest = (test: TestType, leg: Leg) => {
    setTestProgress((prev) => {
      const updated = { ...prev, [test]: { ...prev[test] } } // deep copy
      if (leg === "Left" && !updated[test].leftDone && !updated[test].leftSkipped) {
        updated[test].leftSkipped = true
      }
      if (leg === "Right" && !updated[test].rightDone && !updated[test].rightSkipped) {
        updated[test].rightSkipped = true
      }
      return updated
    })
    checkIfTestComplete(test)
  }

  // ✅ Check if a test is fully complete (both legs done/skipped)
  const checkIfTestComplete = (key: TestType) => {
    setTestProgress(prev => {
      const progress = prev[key]

      if ((progress.leftDone || progress.leftSkipped) &&
          (progress.rightDone || progress.rightSkipped)) {

        setCompletedTests(s => new Set(s).add(key))

        setCurrentStep(step => {
          if (step < TEST_ORDER.length - 1) {
            return step + 1
          }
          return step
        })

        toast({
          title: `${key} completed`,
          description: "Both legs handled (done or skipped).",
        })
      }

      return prev
    })
  }

  const handleGenerateReport = async () => {
    try {
      if (!pucks.upperLeft && !pucks.lowerLeft && !pucks.upperRight && !pucks.lowerRight) {
        toast({
          title: "Error",
          description: "At least one Puck ID is required",
          variant: "destructive",
        });
        return;
      }

      setGenerating(true);
      toast({ title: "Generating Report", description: "Please wait..." });

      // you can generate this dynamically; keeping your placeholder for now
      const timestamp = "20250725-063723";

      const bodyToSend = {
        upperPuckIdLeft:  pucks.upperLeft,
        upperPuckIdRight: pucks.upperRight,
        lowerPuckIdLeft:  pucks.lowerLeft,
        lowerPuckIdRight: pucks.lowerRight,
        legLength: Number(legLength),
        timestamp,
        patientId,
        appointmentId: location.state?.appointmentId,
        // bleDevices,            // names/ids per role
        // bleSampleCounts: {
        //   upperLeft:  bleStream.upperLeft.length,
        //   upperRight: bleStream.upperRight.length,
        //   lowerLeft:  bleStream.lowerLeft.length,
        //   lowerRight: bleStream.lowerRight.length,
        // },
        //wifiSsid: wifi?.ssid || null,
      };

      console.log("📤 Sending body:", bodyToSend);

      const response = await doctorApi.getReport(bodyToSend);
      const data = response.data;
      console.log("📥 Report API response:", data);

      // Build per-leg payloads for each test
      const ALL_TESTS: TestType[] = [
        "rangeOfMotion",
        "propioception",
        "varusThrust",
        "linearDisplacement",
        "angularDisplacement",
      ];

      // helper to safely read per-leg fields
      const getLeg = (t: TestType, side: "left" | "right") => ({
        metrics:  testResults[t]?.[side]?.metrics ?? null,
        plotsDir: testResults[t]?.[side]?.plotsDir ?? null,
        csvFile:  testResults[t]?.[side]?.csvFile ?? null,
      });

      const finalReport = {
        ...data,
        // per-test, per-leg metrics + extras
        metrics: Object.fromEntries(
          ALL_TESTS.map(t => [t, { left: getLeg(t, "left").metrics, right: getLeg(t, "right").metrics }])
        ),
        plotsDir: Object.fromEntries(
          ALL_TESTS.map(t => [t, { left: getLeg(t, "left").plotsDir, right: getLeg(t, "right").plotsDir }])
        ),
        csvFiles: Object.fromEntries(
          ALL_TESTS.map(t => [t, { left: getLeg(t, "left").csvFile, right: getLeg(t, "right").csvFile }])
        ),
      };

      // Optional debug
      Object.entries(testResults).forEach(([test, perLeg]) => {
        console.log(`📊 Metrics for ${test} (L):`, perLeg?.left?.metrics || "❌ none");
        console.log(`📊 Metrics for ${test} (R):`, perLeg?.right?.metrics || "❌ none");
      });

      if (response.status === 200) {
        toast({
          title: "Report Saved",
          description: "The report has been generated and stored successfully",
        });

        navigate(`/test-report/${patientId}`, {
          state: {
            patient,
            puckIds: [pucks.upperLeft, pucks.upperRight, pucks.lowerLeft, pucks.lowerRight],
            leg, // which leg is currently selected in UI (kept if you still use it)
            legLength,
            report: finalReport, // ✅ now contains per-leg metrics/plots for ALL tests
            appointmentId: location.state?.appointmentId,
            //wifiSsid: wifi?.ssid || null,
          },
        });
      } else {
        toast({
          title: "Error",
          description: data.message || "Failed to generate report",
          variant: "destructive",
        });
      }
    } catch (error: any) {
      console.error("❌ Error generating report:", error);
      toast({
        title: "Error",
        description: error?.response?.data?.message || "Something went wrong while generating the report",
        variant: "destructive",
      });
    } finally {
      setGenerating(false);
    }
  };

  // ------------------ Validation ------------------
  const canStartFirst = Boolean(
    //wifiReady &&   
    leg &&
    legLength &&
    Number(legLength) > 0 &&
    Number(legLength) <= 300 &&
    ((leg === "Left" && pucks.upperLeft && pucks.lowerLeft) ||
      (leg === "Right" && pucks.upperRight && pucks.lowerRight))
  )

  const canStartLeft = Boolean(
    //wifiReady &&   
    legLength &&
    Number(legLength) > 0 &&
    Number(legLength) <= 300 &&
    pucks.upperLeft &&
    pucks.lowerLeft
  )

  const canStartRight = Boolean(
    //wifiReady &&   
    legLength &&
    Number(legLength) > 0 &&
    Number(legLength) <= 300 &&
    pucks.upperRight &&
    pucks.lowerRight
  )

  // ------------------ Progress ------------------
  const completedCount = completedTests.size
  const progressPercentage = (completedCount / TEST_ORDER.length) * 100


  return (
    <Layout>
      <div className="container mx-auto px-4 py-6 space-y-6 max-w-5xl">
        {/* Header with Back Button */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <Button variant="outline" size="sm" onClick={() => navigate("/doctor")} className="mb-2">
              <ChevronLeft className="mr-1 h-4 w-4" /> Back to Dashboard
            </Button>
            <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">Run Tests</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">Conducting diagnostic tests for knee assessment</p>
          </div>

          <div className="w-full sm:w-auto">
            <Card className="bg-blue-50 dark:bg-blue-900/20 border-0">
              <CardContent className="p-3 flex items-center gap-3">
                <div className="p-2 rounded-full bg-blue-100 dark:bg-blue-800">
                  <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                </div>
                <div>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Test Progress</p>
                  <p className="text-sm font-medium">
                    {completedCount} of {TEST_ORDER.length} Complete
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="space-y-2">
          <Progress value={progressPercentage} className="h-2" />
          <div className="flex justify-between text-xs text-gray-500 dark:text-gray-400">
            <span>Setup</span>
            <span>Testing</span>
            <span>Report</span>
          </div>
        </div>

        {/* Patient Info Card */}
        <Card className="border border-gray-200 dark:border-gray-800 shadow-sm overflow-hidden">
          <CardHeader className="bg-gray-50 dark:bg-gray-800/50 pb-3">
            <div className="flex justify-between items-center">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <User className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  Patient Information
                </CardTitle>
                <CardDescription>Test subject details</CardDescription>
              </div>
              <Badge
                variant="outline"
                className="bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/20 dark:text-blue-300 dark:border-blue-800"
              >
                {patient.condition}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="pt-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="space-y-1">
                <p className="text-xs text-gray-500 dark:text-gray-400">Name</p>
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
                <p className="text-xs text-gray-500 dark:text-gray-400">Last Test</p>
                <p className="text-sm font-medium">
                  {patient.tests?.[0]?.date ? (
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3 w-3 text-gray-400" />
                      {new Date(patient.tests[0].date).toLocaleDateString()}
                    </span>
                  ) : (
                    "No previous tests"
                  )}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ===== BLE Puck Setup (no helper) ===== */}
        <Card className="border border-gray-200 dark:border-gray-800 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              BLE Puck Setup
            </CardTitle>
            <CardDescription>Pair the four pucks over Bluetooth Low Energy</CardDescription>
          </CardHeader>

          <CardContent className="space-y-3">
            <BlePuckSetup
              patientId={String(patientId)}
              appointmentId={String(location.state?.appointmentId)}
              testType={TEST_ORDER[currentStep]?.key ?? 'rangeOfMotion'}
              leg={(leg as 'Left' | 'Right') || 'Left'}
              autoStartBridge={true}
              onReady={(connections) => {
                const allConnected = Object.values(connections).every(c => c.connected);

                // mirror device names into your puck inputs (optional)
                setPucks(prev => ({
                  ...prev,
                  upperLeft:  connections.upperLeft?.name  || prev.upperLeft,
                  upperRight: connections.upperRight?.name || prev.upperRight,
                  lowerLeft:  connections.lowerLeft?.name  || prev.lowerLeft,
                  lowerRight: connections.lowerRight?.name || prev.lowerRight,
                }));

                // keep device display info (optional)
                setBleDevices({
                  upperLeft:  { name: connections.upperLeft?.name  },
                  upperRight: { name: connections.upperRight?.name },
                  lowerLeft:  { name: connections.lowerLeft?.name  },
                  lowerRight: { name: connections.lowerRight?.name },
                });

                setBleReady(allConnected);
              }}
            />

            {/* Tiny status line (optional) */}
            <div className="text-xs text-gray-500 dark:text-gray-400">
              Status:&nbsp;
              {bleReady ? (
                <span className="text-green-600 dark:text-green-400">All pucks connected</span>
              ) : (
                <span className="text-amber-600 dark:text-amber-400">Waiting for 4 connections…</span>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Network Setup Card (must be first)
        <Card className="border border-gray-200 dark:border-gray-800 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              Network Setup
            </CardTitle>
            <CardDescription>Connect this computer to Wi-Fi before starting tests</CardDescription>
          </CardHeader>

          <CardContent className="flex items-center justify-between gap-3 flex-wrap">
            <div className="text-sm">
              <div className="text-gray-500 dark:text-gray-400">Selected network</div>
              <div className="font-medium">{wifi?.ssid ? wifi.ssid : 'Not connected'}</div>
            </div>

            <div className="flex items-center gap-2">
              <WifiConnectButton
                onSelected={(net) => setWifi(net)}             // ⬅️ saves SSID to state
                helperBase="http://127.0.0.1:5173"
                downloadUrl="https://yourdomain.com/download-helper"
                // token is read from env inside the component; set NEXT_PUBLIC/VITE token in your app
              />
              {wifiReady && (
                <Badge className="bg-green-100 text-green-700 dark:bg-green-900/20 dark:text-green-300" variant="outline">
                  Connected
                </Badge>
              )}
            </div>
          </CardContent>

          <CardFooter className="bg-gray-50 dark:bg-gray-800/50 border-t border-gray-100 dark:border-gray-800 px-6 py-3">
            <div className="text-xs text-gray-500 dark:text-gray-400">
              {wifiReady ? 'Wi-Fi is connected.' : 'Please connect to Wi-Fi to enable test controls.'}
            </div>
          </CardFooter>
        </Card> */}
          
        {/* Test Setup Card */}
        <Card className="border border-gray-200 dark:border-gray-800 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              Test Configuration
            </CardTitle>
            <CardDescription>Configure the test parameters</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* 4 puck inputs (2×2) */}
              <div className="col-span-2 grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="upperLeft" className="text-sm flex items-center gap-1">
                    Upper Left Puck ID <span className="text-red-500">*</span>
                  </Label>
                  <div className="relative">
                    <Input
                      id="upperLeft"
                      value={pucks.upperLeft}
                      onChange={(e) => setPucks({ ...pucks, upperLeft: e.target.value })}
                      placeholder="Enter Upper Left puck ID"
                      className={`pl-3 ${!pucks.upperLeft && "border-red-200 dark:border-red-800"}`}
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="upperRight" className="text-sm flex items-center gap-1">
                    Upper Right Puck ID <span className="text-red-500">*</span>
                  </Label>
                  <div className="relative">
                    <Input
                      id="upperRight"
                      value={pucks.upperRight}
                      onChange={(e) => setPucks({ ...pucks, upperRight: e.target.value })}
                      placeholder="Enter Upper Right puck ID"
                      className={`pl-3 ${!pucks.upperRight && "border-red-200 dark:border-red-800"}`}
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="lowerLeft" className="text-sm flex items-center gap-1">
                    Lower Left Puck ID <span className="text-red-500">*</span>
                  </Label>
                  <div className="relative">
                    <Input
                      id="lowerLeft"
                      value={pucks.lowerLeft}
                      onChange={(e) => setPucks({ ...pucks, lowerLeft: e.target.value })}
                      placeholder="Enter Lower Left puck ID"
                      className={`pl-3 ${!pucks.lowerLeft && "border-red-200 dark:border-red-800"}`}
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="lowerRight" className="text-sm flex items-center gap-1">
                    Lower Right Puck ID <span className="text-red-500">*</span>
                  </Label>
                  <div className="relative">
                    <Input
                      id="lowerRight"
                      value={pucks.lowerRight}
                      onChange={(e) => setPucks({ ...pucks, lowerRight: e.target.value })}
                      placeholder="Enter Lower Right puck ID"
                      className={`pl-3 ${!pucks.lowerRight && "border-red-200 dark:border-red-800"}`}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="leg" className="text-sm flex items-center gap-1">
                  Leg <span className="text-red-500">*</span>
                </Label>
                <Select value={leg} onValueChange={(v) => setLeg(v as "Left" | "Right")}>
                  <SelectTrigger id="leg" className={`${!leg && "border-red-200 dark:border-red-800"}`}>
                    <SelectValue placeholder="Select leg" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Left">Left</SelectItem>
                    <SelectItem value="Right">Right</SelectItem>
                  </SelectContent>
                </Select>
                {!leg && (
                  <div className="text-xs text-red-500 mt-1 flex items-center gap-1">
                    <AlertCircle className="h-3 w-3" /> Required field
                  </div>
                )}
                <p className="text-xs text-gray-500 dark:text-gray-400">Select which leg is being tested</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="puckId" className="text-sm flex items-center gap-1">
                  Leg Length <span className="text-red-500">*</span>
                </Label>
                <div className="relative">
                  <Input
                    id="puckId"
                    type="number"
                    value={legLength}
                    onChange={(e) => setLegLength(e.target.value)}
                    placeholder="Enter Leg Length in cm"
                    min="0"
                    max="300"
                    className={`pl-3 ${!legLength && "border-red-200 dark:border-red-800"}`}
                  />
                  {!legLength && (
                    <div className="text-xs text-red-500 mt-1 flex items-center gap-1">
                      <AlertCircle className="h-3 w-3" /> Required field
                    </div>
                  )}
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Enter the patient's leg length (0-300 cm)
                </p>
              </div>
            </div>
          </CardContent>

          <CardFooter className="bg-gray-50 dark:bg-gray-800/50 border-t border-gray-100 dark:border-gray-800 px-6 py-3">
            <div className="w-full flex items-center justify-between">
              <div className="text-xs text-gray-500 dark:text-gray-400">
                {!canStartFirst ? (
                  <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                    <AlertCircle className="h-3 w-3" />
                    {/* Step 5: smarter hint based on Wi-Fi status */}
                    {/* {wifiReady ? 'Please complete all required fields' : 'Connect to Wi-Fi first.'} */}
                    {'Please complete all required fields'}
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-green-600 dark:text-green-400">
                    <Check className="h-3 w-3" /> Configuration complete
                  </span>
                )}
              </div>

              {/* ✅ Updated: Use new progress + runningTest */}
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={
                    (runningTest.test !== null) ||
                    currentStep !== 0 ||
                    testProgress.rangeOfMotion.leftDone ||
                    testProgress.rangeOfMotion.leftSkipped
                  }
                  onClick={() => startTest("rangeOfMotion", "Left")}
                  className="bg-blue-600 hover:bg-blue-700 text-white"
                >
                  <Play className="mr-1 h-3 w-3" /> Start Range of Motion (Left)
                </Button>

                <Button
                  size="sm"
                  disabled={
                    (runningTest.test !== null) ||
                    currentStep !== 0 ||
                    testProgress.rangeOfMotion.rightDone ||
                    testProgress.rangeOfMotion.rightSkipped
                  }
                  onClick={() => startTest("rangeOfMotion", "Right")}
                  className="bg-blue-600 hover:bg-blue-700 text-white"
                >
                  <Play className="mr-1 h-3 w-3" /> Start Range of Motion (Right)
                </Button>
              </div>
            </div>
          </CardFooter>
        </Card>

        {/* Test Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {TEST_ORDER.map((test, idx) => {
            const isActive = idx === currentStep
            const isCompleted = completedTests.has(test.key as TestType)
            const isLocked = idx > currentStep || (idx === 0 && !canStartFirst)
            const Icon = test.icon

            const progress = testProgress[test.key as TestType]

            return (
              <Card
                key={test.key}
                className={`border ${
                  isActive
                    ? "border-blue-300 dark:border-blue-700 shadow-md"
                    : isCompleted
                    ? "border-green-200 dark:border-green-800"
                    : "border-gray-200 dark:border-gray-800"
                } ${isLocked ? "opacity-60" : ""}`}
              >
                <CardHeader className="pb-3">
                  <div className="flex justify-between items-start">
                    <div className="space-y-1">
                      <CardTitle className="text-sm flex items-center gap-2">
                        <Icon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                        {test.label}
                      </CardTitle>
                      <CardDescription className="text-xs">{test.description}</CardDescription>
                    </div>
                    <Badge
                      variant="outline"
                      className={
                        isCompleted
                          ? "bg-green-50 text-green-700 border-green-200 dark:bg-green-900/20 dark:text-green-300 dark:border-green-800"
                          : isActive
                          ? "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/20 dark:text-blue-300 dark:border-blue-800"
                          : "bg-gray-100 text-gray-700 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700"
                      }
                    >
                      {isCompleted ? "Completed" : isActive ? "Active" : `Step ${idx + 1}`}
                    </Badge>
                  </div>
                </CardHeader>

                <CardContent className="text-center py-6">
                  {isCompleted ? (
                    <div className="flex flex-col items-center justify-center h-24 space-y-2">
                      <div className="w-10 h-10 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
                        <Check className="h-5 w-5 text-green-600 dark:text-green-400" />
                      </div>
                      <p className="text-sm text-green-600 dark:text-green-400">Test completed successfully</p>
                    </div>
                  ) : isActive ? (
                    <div className="flex flex-col items-center justify-center h-24 space-y-4">
                      {runningTest.test !== test.key ? (
                        <div className="flex flex-col gap-3">
                          {/* Left controls */}
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              disabled={progress.leftDone || progress.leftSkipped}
                              onClick={() => startTest(test.key as TestType, "Left")}
                              className="bg-blue-600 hover:bg-blue-700 text-white"
                            >
                              <Play className="mr-1 h-3 w-3" /> Left
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={progress.leftDone || progress.leftSkipped}
                              onClick={() => skipTest(test.key as TestType, "Left")}
                            >
                              Skip Left
                            </Button>
                          </div>

                          {/* Right controls */}
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              disabled={progress.rightDone || progress.rightSkipped}
                              onClick={() => startTest(test.key as TestType, "Right")}
                              className="bg-blue-600 hover:bg-blue-700 text-white"
                            >
                              <Play className="mr-1 h-3 w-3" /> Right
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={progress.rightDone || progress.rightSkipped}
                              onClick={() => skipTest(test.key as TestType, "Right")}
                            >
                              Skip Right
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="w-12 h-12 rounded-full bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center animate-pulse">
                            <Clock className="h-6 w-6 text-blue-600 dark:text-blue-400" />
                          </div>
                          <div className="space-y-2">
                            <div className="text-xl font-mono font-bold text-blue-600 dark:text-blue-400">
                              {formatTime(elapsed)}
                            </div>

                            {runningTest.leg === "Left" && (
                              <Button
                                onClick={() => stopTest(test.key as TestType, "Left")}
                                variant="outline"
                                className="border-blue-300 text-blue-700 hover:bg-blue-50 
                                          dark:border-blue-700 dark:text-blue-300 dark:hover:bg-blue-900/20"
                              >
                                Stop Left
                              </Button>
                            )}

                            {runningTest.leg === "Right" && (
                              <Button
                                onClick={() => stopTest(test.key as TestType, "Right")}
                                variant="outline"
                                className="border-blue-300 text-blue-700 hover:bg-blue-50 
                                          dark:border-blue-700 dark:text-blue-300 dark:hover:bg-blue-900/20"
                              >
                                Stop Right
                              </Button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center h-24 space-y-2">
                      <div className="w-10 h-10 rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center">
                        <Clock className="h-5 w-5 text-gray-400" />
                      </div>
                      <p className="text-sm text-gray-500 dark:text-gray-400">
                        {isLocked ? "Waiting for previous tests" : "Ready to start"}
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>


        {/* Generate Report Button */}
        {completedTests.size === TEST_ORDER.length && (
          <Card className="border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-900/10 shadow-sm">
            <CardContent className="p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
                  <FileText className="h-5 w-5 text-green-600 dark:text-green-400" />
                </div>
                <div>
                  <h3 className="font-medium text-green-800 dark:text-green-300">All Tests Completed</h3>
                  <p className="text-sm text-green-600 dark:text-green-400">
                    Ready to generate the comprehensive test report
                  </p>
                </div>
              </div>
              <Button
                onClick={handleGenerateReport}
                disabled={generating}
                className="bg-green-600 hover:bg-green-700 text-white min-w-[160px]"
              >
                {generating ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Generating...
                  </>
                ) : (
                  <>
                    <FileText className="mr-2 h-4 w-4" /> Generate Report
                  </>
                )}
              </Button>
            </CardContent>
          </Card>
        )}
      </div>
    </Layout>
  )
}

export default RunTest
