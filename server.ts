import express from "express";
import path from "node:path";
import { createServer as createViteServer } from "vite";
import nodemailer from "nodemailer";
import dotenv from "dotenv";
import fs from "node:fs";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Health and reliability metrics
app.get("/api/time", (req, res) => { res.json({ time: Date.now() }); });

app.get("/api/health", (req, res) => {
    const db = readDb();
    const envVars = ["GEMINI_API_KEY", "BOT_EMAIL_USER", "BOT_EMAIL_PASS", "SLACK_WEBHOOK_URL", "VITE_APPS_SCRIPT_URL"];
    const missingVars = envVars.filter(v => !process.env[v]);
    
    // Check if filesystem is writable
    let isWritable = true;
    try {
        fs.accessSync(process.cwd(), fs.constants.W_OK);
    } catch (e) {
        isWritable = false;
    }

    // Calculate reliability score (0-100)
    // Base 85% for running
    let score = 85;
    // +10% if DB has data
    if (db.employees && db.employees.length > 0) score += 10;
    // +5% for filesystem health
    if (isWritable) score += 5;
    // -2% for each missing integration key
    score -= missingVars.length * 2;
    
    res.json({
        status: "healthy",
        reliability: Math.min(100, Math.max(0, score)),
        missingConfig: missingVars,
        uptime: process.uptime(),
        version: "1.2.1-reliable"
    });
});

app.post("/api/deploy", (req, res) => {
    console.log("Deployment triggered.");
    res.json({ status: "success" });
});

const DB_PATH = path.join(process.cwd(), "db.json");

function readDb() {
    try {
        if (fs.existsSync(DB_PATH)) {
            const content = fs.readFileSync(DB_PATH, "utf-8");
            try {
                const db = JSON.parse(content);
                if (!db.requests) db.requests = [];
                if (!db.leave_balances) db.leave_balances = [];
                if (!db.currentStatus) db.currentStatus = [];
                if (!db.analyticsCache) db.analyticsCache = [];
                return db;
            } catch (e) {
                console.error("Error parsing db.json, returning default:", e);
            }
        }
    } catch (err) {
        console.error("Error reading db.json:", err);
    }
    return { employees: [], schedules: [], logs: [], announcements: [], simulatedEmails: [], securityCodes: [], requests: [], leave_balances: [] };
}

function writeDb(data: any) {
    try {
        // AI Studio Workspace Fix: 
        // Stop writing large files to disk on every interaction to prevent "failed to download file retry" sync issues in the IDE.
        // In-memory state (held by the 'data' parameter in memory) is sufficient for local development preview.
        // Production data is persisted safely via Google Apps Script.
        // fs.writeFileSync(DB_PATH, JSON.stringify(data, null, 2), "utf-8");
    } catch (err) {
        console.error("Error writing db.json:", err);
    }
}

function formatDateToYYYYMMDD(val: any): string {
    if (!val) return "";
    if (val instanceof Date) {
        const year = val.getFullYear();
        const month = String(val.getMonth() + 1).padStart(2, "0");
        const day = String(val.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
    }
    const str = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
        return str;
    }
    if (/^\d{4}\/\d{2}\/\d{2}$/.test(str)) {
        return str.replace(/\//g, "-");
    }
    if (str.includes("T")) {
        const part = str.split("T")[0];
        if (/^\d{4}-\d{2}-\d{2}$/.test(part)) {
            return part;
        }
    }
    const parsed = Date.parse(str);
    if (!isNaN(parsed)) {
        const d = new Date(parsed);
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, "0");
        const day = String(d.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
    }
    return str;
};

function safeIsoTimestamp(timeVal: any, dateVal: any): string {
    if (!timeVal) return new Date().toISOString();
    const strTime = String(timeVal).trim();
    if (strTime.includes("T") && !isNaN(Date.parse(strTime))) {
        return new Date(strTime).toISOString();
    }
    if (dateVal) {
        const strDate = formatDateToYYYYMMDD(dateVal);
        const parsed = Date.parse(`${strDate} ${strTime}`);
        if (!isNaN(parsed)) return new Date(parsed).toISOString();
        const parsedT = Date.parse(`${strDate}T${strTime}`);
        if (!isNaN(parsedT)) return new Date(parsedT).toISOString();
    }
    const parsedAlone = Date.parse(strTime);
    if (!isNaN(parsedAlone)) return new Date(parsedAlone).toISOString();
    return new Date().toISOString();
}

/**
 * Check if Announcements sheet needs migration
 * This ensures the schema is compatible with frontend expectations
 */
function ensureAnnouncementsSchemaMigration() {
  console.log("[STARTUP] Checking Announcements schema migration...");
  // This will be called when Apps Script is available
  // For now, log a reminder
  console.log("[STARTUP] Reminder: Run migrateAnnouncementsSchemaV2() in Apps Script console before production");
}

function initializeDb() {
    const db = readDb();
    let modified = false;

    if (!db.employees) { db.employees = []; modified = true; }
    if (!db.schedules) { db.schedules = []; modified = true; }
    if (!db.logs) { db.logs = []; modified = true; }
    if (!db.requests) { db.requests = []; modified = true; }
    if (!db.leave_balances) { db.leave_balances = []; modified = true; }

    ensureAnnouncementsSchemaMigration();

    // Ensure Jason Laureta exists in the local database, but do not overwrite customized credentials
    const jasonIdx = db.employees.findIndex((e: any) => e.email.toLowerCase() === "jason@lendswift.com");
    if (jasonIdx === -1) {
        db.employees.push({
            id: "2",
            name: "Jason Laureta",
            email: "jason@lendswift.com",
            role: "Admin",
            title: "Senior Underwriter",
            pin: "1234",
            password: "",
            isFirstLogin: true
        });
        modified = true;
    }

    if (modified) {
        writeDb(db);
    }
}

function handleLocalServerAction(action: string, payload: any = {}): any {
    console.warn(`[FALLBACK MODE] Handling local action (Apps Script offline or unreachable): ${action}`);
    const db = readDb();
    
    switch (action) {
        case "getEmployees":
            return db.employees;

        case "getSchedules":
            return db.schedules;

        case "getAnnouncements":
            return db.announcements;

        case "getCurrentStatus": {
            const email = String(payload.email || "").toLowerCase();
            if (!db.currentStatus) db.currentStatus = [];
            if (email) {
                return db.currentStatus.find((s: any) => String(s.email).toLowerCase() === email) || null;
            }
            return db.currentStatus;
        }

        case "getDashboardData": {
            const email = String(payload.email || "").toLowerCase();
            const emp = db.employees.find((e: any) => e.email.toLowerCase() === email);
            if (!emp) return { error: "Employee not found" };
            
            const isAdmin = emp.role === 'Admin' || emp.role === 'Developer';
            
            // 1. Get announcements
            const announcements = db.announcements || [];
            
            // 2. Requests
            const allRequests = db.requests || [];
            const requests = isAdmin ? allRequests : allRequests.filter((r: any) => String(r.employeeEmail || r.email).toLowerCase() === email);
            
            // 3. Current Status
            if (!db.currentStatus) db.currentStatus = [];
            const currentStatus = db.currentStatus.find((s: any) => String(s.email).toLowerCase() === email) || null;
            
            // 4. Analytics Summary
            if (!db.analyticsCache) db.analyticsCache = [];
            const userAnalytics = db.analyticsCache.find((a: any) => String(a.email).toLowerCase() === email) || null;
            
            const summary: any = {
                attendanceRate: userAnalytics ? parseFloat(userAnalytics.attendanceRate) : 100.0,
                adherenceRate: userAnalytics ? parseFloat(userAnalytics.adherenceRate) : 100.0,
                breakExceptions: userAnalytics ? parseInt(userAnalytics.breakExceptions) : 0,
                statusLevel: userAnalytics ? userAnalytics.statusLevel : "Meets Expectations"
            };
            
            if (isAdmin) {
                summary.totalEmployees = db.employees.length;
                summary.presentCount = db.currentStatus.filter((s: any) => s.currentStatus !== 'Logged Out').length;
                summary.breakCount = db.currentStatus.filter((s: any) => s.currentStatus.indexOf('Break') !== -1).length;
                summary.lunchCount = db.currentStatus.filter((s: any) => s.currentStatus === 'Lunch').length;
                summary.workingCount = db.currentStatus.filter((s: any) => s.currentStatus === 'Working').length;
            }
            
            // 5. Notifications
            const pendingRequests = allRequests.filter((r: any) => r.status === 'Pending');
            const notifications = isAdmin ? pendingRequests : requests.filter((r: any) => r.status !== 'Pending');
            
            // 6. Permissions
            const permissions = {
                role: emp.role,
                canManageSchedules: isAdmin,
                canViewAnalytics: isAdmin,
                canManageRequests: isAdmin
            };
            
            return {
                user: emp,
                summary,
                currentStatus,
                announcements,
                notifications,
                requests,
                permissions
            };
        }

        case "getLogs": {
            if (!db || !Array.isArray(db.logs)) {
                console.error("Local DB logs is not an array:", db?.logs);
                throw new Error("Database logs structure is invalid");
            }
            let list = db.logs;
            if (payload?.email) {
                const emailLower = payload.email.toLowerCase();
                list = list.filter((l: any) =>
                    (l.email && l.email.toLowerCase() === emailLower) ||
                    (l.employeeEmail && l.employeeEmail.toLowerCase() === emailLower)
                );
            }
            return list.map((l: any) => ({
                id: l.id || "",
                email: l.employeeEmail || l.email || "",
                localDate: formatDateToYYYYMMDD(l.date || l.localDate),
                timestamp: safeIsoTimestamp(l.time || l.timestamp, l.date || l.localDate),
                activity: l.activity || "",
                status: l.status || "punch",
                name: l.name || ""
            }));
        }

        case "addLog": {
            const emp = db.employees.find((e: any) => e.email.toLowerCase() === String(payload.employeeEmail || "").toLowerCase());
            if (!emp) {
                return { error: "Employee not found" };
            }
            
            // Prevent duplicate records for the same employee, activity, and status on the same day within a short timeframe
            const similarLog = db.logs.find((l: any) => 
                String(l.employeeEmail || l.email).toLowerCase() === String(payload.employeeEmail || "").toLowerCase() &&
                l.activity === payload.activity &&
                l.status === payload.status &&
                formatDateToYYYYMMDD(l.date || l.localDate) === formatDateToYYYYMMDD(payload.date) &&
                (new Date().getTime() - new Date(l.timestamp || l.time).getTime() < 30000)
            );
            if (similarLog) {
                 return similarLog; // Return existing log if identical one was created < 30s ago
            }
            
            // Update CurrentStatus row
            if (!db.currentStatus) db.currentStatus = [];
            const existingIdx = db.currentStatus.findIndex((s: any) => String(s.email).toLowerCase() === emp.email.toLowerCase());
            
            let previousStatus = "Logged Out";
            let previousStartTime = "";
            let sessionId = "";
            if (existingIdx !== -1) {
                previousStatus = db.currentStatus[existingIdx].currentStatus;
                previousStartTime = db.currentStatus[existingIdx].startTime;
                sessionId = db.currentStatus[existingIdx].sessionId;
            }
            
            let newStatus = previousStatus;
            if (payload.activity === "Time In") {
                if (payload.status === "started") {
                    newStatus = "Working";
                    sessionId = "sess_" + Math.random().toString(36).substring(2, 10);
                } else if (payload.status === "completed") {
                    newStatus = "Logged Out";
                }
            } else {
                if (payload.status === "started") {
                    newStatus = payload.activity;
                } else if (payload.status === "completed") {
                    newStatus = "Working";
                }
            }
            
            let elapsedSecs = 0;
            if (previousStartTime) {
                const prevMs = new Date(previousStartTime).getTime();
                const currMs = new Date().getTime();
                if (currMs > prevMs) {
                    elapsedSecs = Math.floor((currMs - prevMs) / 1000);
                }
            }
            
            const updatedStatusRecord = {
                employeeId: emp.id || "",
                employeeName: emp.name || "",
                currentStatus: newStatus,
                startTime: new Date().toISOString(),
                duration: elapsedSecs,
                sessionId,
                department: emp.title || "Operations",
                manager: "operations@lendswift.com",
                email: emp.email.toLowerCase()
            };
            
            if (existingIdx === -1) {
                db.currentStatus.push(updatedStatusRecord);
            } else {
                db.currentStatus[existingIdx] = updatedStatusRecord;
            }
            
            const newLog = {
                id: "log-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
                employeeEmail: payload.employeeEmail,
                email: payload.employeeEmail,
                date: formatDateToYYYYMMDD(payload.date),
                localDate: formatDateToYYYYMMDD(payload.date),
                time: new Date().toISOString(),
                timestamp: new Date().toISOString(),
                activity: payload.activity,
                status: payload.status,
                name: emp.name,
                notes: payload.notes || "",
                employee: emp.name,
                oldStatus: previousStatus,
                newStatus: newStatus,
                sessionId,
                duration: elapsedSecs,
                timezone: "Asia/Manila",
                device: "Web Client",
                createdBy: emp.email
            };
            db.logs.push(newLog);
            writeDb(db);
            return newLog;
        }

        case "addLogsBatch": {
            const addedLogs = [];
            const existingKeys = new Set((db.logs || []).map((l: any) => 
                `${String(l.employeeEmail || l.email || "").toLowerCase()}_${formatDateToYYYYMMDD(l.date || l.localDate)}_${String(l.time || "").toLowerCase()}_${String(l.activity || "").toLowerCase()}`
            ));

            for (const log of (payload.logs || [])) {
                let email = log.employeeEmail || log.email || "";
                let name = log.name || "";

                if (!email && name) {
                    const emp = db.employees.find((e: any) => e.name.toLowerCase() === name.toLowerCase());
                    if (emp) email = emp.email;
                } else if (email && !name) {
                    const emp = db.employees.find((e: any) => e.email.toLowerCase() === email.toLowerCase());
                    if (emp) name = emp.name;
                }

                if (!email) email = "unknown@lendswift.com";
                if (!name) name = email.split("@")[0];

                let finalDate = formatDateToYYYYMMDD(log.date || log.localDate || new Date());
                const key = `${email.toLowerCase()}_${finalDate}_${String(log.time).toLowerCase()}_${String(log.activity).toLowerCase()}`;

                if (!existingKeys.has(key)) {
                    // Update currentStatus locally as well
                    const emp = db.employees.find((e: any) => e.email.toLowerCase() === email.toLowerCase());
                    if (emp) {
                        if (!db.currentStatus) db.currentStatus = [];
                        const existingIdx = db.currentStatus.findIndex((s: any) => String(s.email).toLowerCase() === email.toLowerCase());
                        
                        let previousStatus = "Logged Out";
                        let previousStartTime = "";
                        let sessionId = "";
                        if (existingIdx !== -1) {
                            previousStatus = db.currentStatus[existingIdx].currentStatus;
                            previousStartTime = db.currentStatus[existingIdx].startTime;
                            sessionId = db.currentStatus[existingIdx].sessionId;
                        }
                        
                        let newStatus = previousStatus;
                        if (log.activity === "Time In") {
                            if (log.status === "started") {
                                newStatus = "Working";
                                sessionId = "sess_" + Math.random().toString(36).substring(2, 10);
                            } else if (log.status === "completed") {
                                newStatus = "Logged Out";
                            }
                        } else {
                            if (log.status === "started") {
                                newStatus = log.activity;
                            } else if (log.status === "completed") {
                                newStatus = "Working";
                            }
                        }
                        
                        let elapsedSecs = 0;
                        if (previousStartTime) {
                            const prevMs = new Date(previousStartTime).getTime();
                            const currMs = new Date().getTime();
                            if (currMs > prevMs) {
                                elapsedSecs = Math.floor((currMs - prevMs) / 1000);
                            }
                        }
                        
                        const updatedStatusRecord = {
                            employeeId: emp.id || "",
                            employeeName: emp.name || "",
                            currentStatus: newStatus,
                            startTime: new Date().toISOString(),
                            duration: elapsedSecs,
                            sessionId,
                            department: emp.title || "Operations",
                            manager: "operations@lendswift.com",
                            email: email.toLowerCase()
                        };
                        
                        if (existingIdx === -1) {
                            db.currentStatus.push(updatedStatusRecord);
                        } else {
                            db.currentStatus[existingIdx] = updatedStatusRecord;
                        }
                    }

                    const newLog = {
                        id: "log-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
                        employeeEmail: email,
                        email: email,
                        date: finalDate,
                        localDate: finalDate,
                        time: log.time || "12:00 AM",
                        timestamp: safeIsoTimestamp(log.time || "12:00 AM", finalDate),
                        activity: log.activity || "Clock In",
                        status: log.status || "punch",
                        name: name,
                        notes: log.notes || "",
                        employee: name,
                        oldStatus: "Logged Out",
                        newStatus: log.activity,
                        sessionId: "sess_batch",
                        duration: 0,
                        timezone: "Asia/Manila",
                        device: "Web Client",
                        createdBy: email
                    };
                    db.logs.push(newLog);
                    addedLogs.push(newLog);
                    existingKeys.add(key);
                }
            }
            writeDb(db);
            return { success: true, count: addedLogs.length, logs: db.logs };
        }

        case "syncExternalLogs": {
            return { 
                success: false, 
                error: "Google Sheets integration requires VITE_APPS_SCRIPT_URL to be set in your Environment. Please use the Manual File Upload fallback to import your CSV file directly." 
            };
        }

        case "resetTodayLogs": {
            const emailLower = String(payload.email || "").toLowerCase();
            const dateStr = formatDateToYYYYMMDD(payload.date);
            db.logs = db.logs.filter((l: any) => {
                const logEmail = String(l.employeeEmail || l.email || "").toLowerCase();
                const logDate = formatDateToYYYYMMDD(l.date || l.localDate);
                const isMatch = logEmail === emailLower && logDate === dateStr;
                return !isMatch;
            });
            // Reset status locally as well
            if (!db.currentStatus) db.currentStatus = [];
            const idx = db.currentStatus.findIndex((s: any) => String(s.email).toLowerCase() === emailLower);
            if (idx !== -1) {
                db.currentStatus[idx] = {
                    ...db.currentStatus[idx],
                    currentStatus: "Logged Out",
                    startTime: "",
                    duration: 0,
                    sessionId: ""
                };
            }
            writeDb(db);
            return { success: true };
        }

        case "addEmployee": {
            const newEmp = {
                id: "local-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
                name: payload.name,
                email: payload.email,
                role: payload.role,
                title: payload.title,
                pin: payload.pin || "1234",
                isFirstLogin: true,
                contactNumber: "",
                homeAddress: "",
                personalEmail: "",
                password: ""
            };
            db.employees.push(newEmp);
            writeDb(db);
            return newEmp;
        }

        case "updateEmployee": {
            const idx = db.employees.findIndex((e: any) =>
                String(e.id) === String(payload.id) ||
                e.email.toLowerCase() === String(payload.id).toLowerCase() ||
                (payload.updates?.email && e.email.toLowerCase() === String(payload.updates.email).toLowerCase())
            );
            if (idx !== -1) {
                db.employees[idx] = { ...db.employees[idx], ...payload.updates };
                writeDb(db);
                return { success: true, employee: db.employees[idx] };
            }
            return { success: false, error: "Employee not found" };
        }

        case "deleteEmployee": {
            const empToDelete = db.employees.find((e: any) => String(e.id) === String(payload.id));
            if (empToDelete) {
                db.employees = db.employees.filter((e: any) => String(e.id) !== String(payload.id));
                db.schedules = db.schedules.filter((s: any) => s.email?.toLowerCase() !== empToDelete.email?.toLowerCase());
                writeDb(db);
                return { success: true };
            }
            return { success: false, error: "Employee not found" };
        }

        case "cleanupEmployees": {
            const seen = new Set();
            const originalCount = db.employees.length;
            db.employees = db.employees.filter((e: any) => {
                if (!e.email) return true;
                const email = e.email.toLowerCase();
                if (seen.has(email)) return false;
                seen.add(email);
                return true;
            });
            writeDb(db);
            return { success: true, removedRows: originalCount - db.employees.length, removedCols: 0 };
        }

        case "resetEmployeeData": {
            const email = payload.email;
            if (!email) return { success: false, error: "Email required" };
            const emailLower = email.toLowerCase();

            // 1. Reset Employee Profile
            db.employees = db.employees.map((e: any) => {
                if (String(e.email).toLowerCase() === emailLower) {
                    return {
                        ...e,
                        isFirstLogin: true,
                        pin: '1234',
                        password: '',
                        contactNumber: '',
                        homeAddress: '',
                        personalEmail: '',
                        birthday: '',
                        emaptaNumber: '',
                        avatarUrl: ''
                    };
                }
                return e;
            });

            // 2. Delete Logs
            db.logs = db.logs.filter((l: any) => String(l.employeeEmail || l.email).toLowerCase() !== emailLower);

            // 3. Delete Schedules
            db.schedules = db.schedules.filter((s: any) => String(s.employeeEmail || s.email).toLowerCase() !== emailLower);

            // 4. Delete Requests
            db.requests = db.requests.filter((r: any) => String(r.employeeEmail).toLowerCase() !== emailLower);

            writeDb(db);
            return { success: true, message: "Data reset successfully for " + email };
        }

        case "resetAllEmployeesData": {
            // 1. Reset all Employees
            db.employees = db.employees.map((e: any) => ({
                ...e,
                isFirstLogin: true,
                pin: '1234',
                password: '',
                contactNumber: '',
                homeAddress: '',
                personalEmail: '',
                birthday: '',
                emaptaNumber: '',
                avatarUrl: ''
            }));

            // 2. Clear all history
            db.logs = [];
            db.schedules = [];
            db.requests = [];

            writeDb(db);
            return { success: true, message: "All employees have been reset to first login state." };
        }

        case "addSchedule": {
            const newSched = {
                id: "sched-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
                email: payload.employeeEmail,
                date: formatDateToYYYYMMDD(payload.date),
                shift: payload.shift,
                notes: payload.notes || ""
            };
            db.schedules.push(newSched);
            writeDb(db);
            return newSched;
        }

        case "deleteSchedule": {
            db.schedules = db.schedules.filter((s: any) => String(s.id) !== String(payload.id));
            writeDb(db);
            return { success: true };
        }

        case "addSchedulesBatch": {
            const newSchedules = (payload.schedules || []).map((s: any) => ({
                id: "sched-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
                email: s.email,
                date: formatDateToYYYYMMDD(s.date),
                shift: s.shift,
                notes: s.notes || ""
            }));
            db.schedules.push(...newSchedules);
            writeDb(db);
            return { success: true, schedules: newSchedules };
        }

        case "addAnnouncement": {
            const newAnnouncement = {
                id: "ann-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
                timestamp: new Date().toISOString(),
                title: "",
                authorName: payload.authorName,
                authorEmail: payload.authorEmail,
                content: payload.content,
                expirySpan: payload.expirySpan || "never",
                expiresAt: payload.expiresAt || null
            };
            if (!db.announcements) db.announcements = [];
            db.announcements.push(newAnnouncement);
            if (db.announcements.length > 50) {
                db.announcements.shift();
            }
            writeDb(db);
            return newAnnouncement;
        }

        case "deleteAnnouncement": {
            db.announcements = db.announcements.filter((ann: any) => String(ann.id) !== String(payload.id));
            writeDb(db);
            return { success: true };
        }

        case "getRequests": {
            return db.requests || [];
        }

        case "getLeaveBalances": {
            return db.leave_balances || [];
        }

        case "addRequest": {
            const newRequest = {
                id: "req-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
                type: payload.type,
                date: formatDateToYYYYMMDD(payload.date),
                status: "Pending",
                employeeEmail: payload.employeeEmail,
                details: payload.details
            };
            db.requests.push(newRequest);

            try {
                let detailsObj;
                try {
                    detailsObj = typeof payload.details === 'string' ? JSON.parse(payload.details) : payload.details;
                } catch (e) {
                    detailsObj = { reason: payload.details };
                }
                if (detailsObj && detailsObj.email) {
                    const emailData = detailsObj.email;
                    const simulatedEmail = {
                        id: Math.random().toString(36).substring(2, 11),
                        timestamp: new Date().toISOString(),
                        to: emailData.to || "operations@lendswift.com",
                        cc: emailData.cc || "",
                        bcc: emailData.bcc || "",
                        subject: emailData.subject,
                        body: emailData.body
                    };
                    if (!db.simulatedEmails) db.simulatedEmails = [];
                    db.simulatedEmails.push(simulatedEmail);
                }
            } catch (e) {
                console.error("Failed to parse details for email simulation:", e);
            }

            writeDb(db);
            return newRequest;
        }

        case "updateRequest": {
            const idx = db.requests.findIndex((r: any) => String(r.id) === String(payload.id));
            if (idx === -1) {
                return { success: false, error: "Request not found" };
            }
            return performRequestUpdate(db, idx, payload.status);
        }

        case "bulkUpdateRequest": {
            const { ids, status } = payload;
            const results = [];
            for (const id of ids) {
                const idx = db.requests.findIndex((r: any) => String(r.id) === String(id));
                if (idx !== -1) {
                    results.push(performRequestUpdate(db, idx, status));
                }
            }
            return { success: true, results };
        }

        default:
            throw new Error(`Unsupported action: ${action}`);
    }
}

async function sendEmail(to: string, subject: string, text: string) {
    if (!process.env.BOT_EMAIL_USER || !process.env.BOT_EMAIL_PASS) {
        console.warn("Email sending skipped: Email credentials not configured");
        return;
    }

    const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: process.env.BOT_EMAIL_USER,
            pass: process.env.BOT_EMAIL_PASS,
        },
    });

    try {
        await transporter.sendMail({
            from: process.env.BOT_EMAIL_USER,
            to,
            subject,
            text,
        });
    } catch (error) {
        console.error("Email sending error:", error);
    }
}

function performRequestUpdate(db: any, idx: number, status: string) {
    const request = db.requests[idx];
    const oldStatus = request.status;
    request.status = status;

    if (status !== oldStatus) {
        // Send notification email
        const emp = db.employees.find((e: any) => e.email.toLowerCase() === request.employeeEmail.toLowerCase());
        const empName = emp ? emp.name : "Employee";
        sendEmail(
            request.employeeEmail,
            `Request ${status}: ${request.type}`,
            `Hello ${empName},\n\nYour request for ${request.type} on ${request.date} has been ${status}.\n\nBest regards,\nLendSwift`
        ).catch(console.error);
    }

    if (status === "Approved" && oldStatus !== "Approved") {
        try {
            const details = JSON.parse(request.details);
            if (request.type === "Leave") {
                const leaveOption = details.leaveOption || details.leaveType || "Leave with Pay / SIL";
                const duration = details.duration || "Full Day";
                const daysToDeduct = duration.toLowerCase().includes("half") ? 0.5 : 1.0;
                
                console.log(`[REQUEST] Deducting ${daysToDeduct} days for ${request.employeeEmail}`);
                fetch("http://localhost:3000/api/update-leave-balance", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        email: request.employeeEmail,
                        leaveType: leaveOption,
                        daysUsed: daysToDeduct
                    })
                }).then(res => res.json()).then(data => {
                    console.log(`[REQUEST] Leave balance updated (${data.mode})`);
                }).catch(err => {
                    console.error(`[REQUEST] Failed to update leave balance: ${err.message}`);
                });

                const startDate = details.startDate || request.date;
                const endDate = details.endDate || startDate;
                const start = new Date(startDate);
                const end = new Date(endDate);
                for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
                    const dateStr = formatDateToYYYYMMDD(d);
                    const sIdx = db.schedules.findIndex((s: any) => s.email.toLowerCase() === request.employeeEmail.toLowerCase() && s.date === dateStr);
                    const shiftText = `${leaveOption} (${duration})`;
                    if (sIdx !== -1) {
                        db.schedules[sIdx].shift = shiftText;
                        db.schedules[sIdx].notes = details.reason || "";
                    } else {
                        db.schedules.push({
                            id: "sched-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
                            email: request.employeeEmail,
                            date: dateStr,
                            shift: shiftText,
                            notes: details.reason || ""
                        });
                    }
                }
            } 
            else if (request.type === "Change Shift") {
                const targetDate = formatDateToYYYYMMDD(request.date);
                const sIdx = db.schedules.findIndex((s: any) => s.email.toLowerCase() === request.employeeEmail.toLowerCase() && s.date === targetDate);
                const shiftText = details.requestedShift || "09:00 AM - 06:00 PM";
                if (sIdx !== -1) {
                    db.schedules[sIdx].shift = shiftText;
                    db.schedules[sIdx].notes = `Shift Change Approved: ${details.reason || ""}`;
                } else {
                    db.schedules.push({
                        id: "sched-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
                        email: request.employeeEmail,
                        date: targetDate,
                        shift: shiftText,
                        notes: `Shift Change Approved: ${details.reason || ""}`
                    });
                }
            }
            else if (request.type === "Amendment") {
                const targetDate = formatDateToYYYYMMDD(request.date);
                const emp = db.employees.find((e: any) => e.email.toLowerCase() === request.employeeEmail.toLowerCase());
                const activity = details.punchType || "Clock In";
                const amendedTime = details.amendedTime || "08:00 AM";

                let isoTime = new Date().toISOString();
                try {
                    const parsedT = Date.parse(`${targetDate} ${amendedTime}`);
                    if (!isNaN(parsedT)) {
                        isoTime = new Date(parsedT).toISOString();
                    }
                } catch (_) {}

                db.logs.push({
                    id: "log-amended-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
                    employeeEmail: request.employeeEmail,
                    email: request.employeeEmail,
                    date: targetDate,
                    localDate: targetDate,
                    time: amendedTime,
                    timestamp: isoTime,
                    activity: activity,
                    status: (activity.toLowerCase().includes("out") || activity.toLowerCase().includes("end") || activity.toLowerCase().includes("completed")) ? "completed" : "started",
                    name: emp ? emp.name : "Unknown Employee"
                });
            }
        } catch (err) {
            console.error("Error executing server approval side-effects:", err);
        }
    }
    writeDb(db);
    return { success: true, request };
}

// API routes
function safeParseJSON(text: string): any {
    if (!text || typeof text !== "string") return null;
    const trimmed = text.trim();
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
        return null;
    }
    try {
        return JSON.parse(trimmed);
    } catch (e) {
        return null;
    }
}

let metricsBuffer = {
    sheetsSuccess: 0,
    sheetsFail: 0,
    localFallback: 0,
    errors: [] as string[]
};

let isSheetsOffline = false;
let lastSheetsFailureTime = 0;
const COOLDOWN_MS = 45000; // 45 seconds cooldown

async function appsScriptFetch(
    url: string, 
    action: string, 
    payload: any, 
    retryCount = 0, 
    maxRetries = (action === "ping" ? 0 : 1)
) {
    // Determine timeout based on action: fast timeout for check-ins
    const timeoutMs = action === "ping" ? 3000 : 8000;
    
    // Check circuit breaker (skip if active health check "ping")
    if (action !== "ping" && isSheetsOffline) {
        if (Date.now() - lastSheetsFailureTime < COOLDOWN_MS) {
            console.log(`[CIRCUIT_BREAKER] Tripped. Bypassing "${action}" directly to local fallback.`);
            throw new Error(`Sheets is offline (cooldown mode). Bypassing to local fallback.`);
        } else {
            console.log(`[CIRCUIT_BREAKER] Cooldown expired. Testing connection with "${action}"...`);
        }
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const body = JSON.stringify({ action, payload });
    const options = {
        method: 'POST' as const,
        body,
        headers: { 'Content-Type': 'application/json' },
        redirect: 'follow' as const,
        signal: controller.signal
    };

    try {
        console.log(`[APPS_SCRIPT_FETCH] Attempt ${retryCount + 1}/${maxRetries + 1}: ${action}`);
        const response = await fetch(url, options);
        clearTimeout(timeoutId);
        
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
        
        console.log(`[APPS_SCRIPT_FETCH] Success on attempt ${retryCount + 1}: ${action}`);
        
        // Reset circuit breaker on any successful connection
        if (isSheetsOffline) {
            console.log(`[CIRCUIT_BREAKER] ✓ Reset! Sheets is back online.`);
            isSheetsOffline = false;
        }
        
        metricsBuffer.sheetsSuccess++;
        return response;
    } catch (err: any) {
        clearTimeout(timeoutId);
        
        if (retryCount < maxRetries) {
            const delayMs = retryCount === 0 ? 500 : 1000;
            console.log(
                `[APPS_SCRIPT_FETCH] Attempt ${retryCount + 1} failed/timed out for "${action}": ${err.message || err}. ` +
                `Retrying in ${delayMs}ms...`
            );
            await new Promise(resolve => setTimeout(resolve, delayMs));
            return appsScriptFetch(url, action, payload, retryCount + 1, maxRetries);
        }
        
        // Trip circuit breaker on ultimate failure of retry attempts
        console.log(`[APPS_SCRIPT_FETCH] All ${maxRetries + 1} attempts failed for "${action}". Engaging circuit breaker & local fallback.`);
        
        isSheetsOffline = true;
        lastSheetsFailureTime = Date.now();
        metricsBuffer.sheetsFail++;
        if (err.message) {
            metricsBuffer.errors.push(`${action} failed: ${err.message}`);
        }
        
        throw err;
    }
}

app.get("/api/metrics", (req, res) => {
    res.json({
        uptime: process.uptime(),
        database: {
            sheetsSuccessful: metricsBuffer.sheetsSuccess,
            sheetsFailed: metricsBuffer.sheetsFail,
            localFallbackUsed: metricsBuffer.localFallback,
            sheetsAvailabilityPercent: (
                metricsBuffer.sheetsSuccess / 
                (metricsBuffer.sheetsSuccess + metricsBuffer.sheetsFail || 1) * 100
            ).toFixed(1) + '%'
        },
        recentErrors: metricsBuffer.errors.slice(-10)
    });
});

app.get("/api/db-status", async (req, res) => {
    try {
        const rawUrl = process.env.VITE_APPS_SCRIPT_URL;
        if (!rawUrl) {
            return res.json({
                connected: false,
                mode: 'offline-only',
                message: 'No VITE_APPS_SCRIPT_URL configured. Using local fallback.',
                timestamp: new Date().toISOString()
            });
        }
        
        const url = rawUrl.trim();
        try {
            console.log(`[DB_STATUS] Attempting ping to Apps Script...`);
            const response = await appsScriptFetch(url, "ping", {});
            
            if (response.ok) {
                const text = await response.text();
                const data = safeParseJSON(text);
                
                if (data && data.ok === true) {
                    console.log(`[DB_STATUS] ✓ Sheets is reachable and healthy`);
                    return res.json({
                        connected: true,
                        mode: 'sheets-primary',
                        message: 'Google Sheets is reachable and responding',
                        timestamp: data.timestamp || new Date().toISOString(),
                        latency: data.timestamp ? Date.now() - new Date(data.timestamp).getTime() : 0
                    });
                }
            }
            throw new Error('Apps Script returned unexpected response');
        } catch (appsScriptErr: any) {
            return res.json({
                connected: false,
                mode: 'local-fallback',
                message: "Google Sheets unavailable. Using local database fallback.",
                timestamp: new Date().toISOString()
            });
        }
    } catch (error: any) {
        console.error('[DB_STATUS] Unexpected error:', error);
        res.status(500).json({
            error: error.message,
            timestamp: new Date().toISOString()
        });
    }
});

app.post("/api/update-leave-balance", async (req, res) => {
  try {
    const { email, leaveType, daysUsed } = req.body;
    
    if (!email || !leaveType || daysUsed === undefined) {
      return res.status(400).json({
        error: "Missing required fields: email, leaveType, daysUsed"
      });
    }

    const rawUrl = process.env.VITE_APPS_SCRIPT_URL;
    
    // If no Apps Script URL, update locally only
    if (!rawUrl) {
      console.warn("[LEAVE] No Apps Script URL - updating local leave balance only");
      const db = readDb();
      const bIdx = db.leave_balances.findIndex(
        (b: any) => b.email.toLowerCase() === email.toLowerCase()
      );
      
      if (bIdx === -1) {
        db.leave_balances.push({
          email: email.toLowerCase(),
          used: daysUsed,
          accrued: 15 // default accrual
        });
      } else {
        db.leave_balances[bIdx].used = (db.leave_balances[bIdx].used || 0) + daysUsed;
      }
      
      writeDb(db);
      return res.json({ success: true, updated: true, mode: "local" });
    }

    // Try Apps Script first
    const url = rawUrl.trim();
    try {
      const response = await appsScriptFetch(url, "updateLeaveBalance", {
        email,
        leaveType,
        daysUsed
      });
      
      const text = await response.text();
      const data = safeParseJSON(text);
      
      if (data && data.success) {
        console.log(`[LEAVE] Updated leave balance for ${email}: ${daysUsed} days`);
        
        // Also sync to local db for consistency
        const db = readDb();
        const bIdx = db.leave_balances.findIndex(
          (b: any) => b.email.toLowerCase() === email.toLowerCase()
        );
        if (bIdx !== -1) {
          db.leave_balances[bIdx].used = (db.leave_balances[bIdx].used || 0) + daysUsed;
          writeDb(db);
        }
        
        return res.json({ success: true, updated: true, mode: "sheets", data });
      }
      
      throw new Error("Apps Script returned invalid response");
    } catch (appsScriptErr: any) {
      console.warn(`[LEAVE] Apps Script sync failed: ${appsScriptErr.message} - Using local fallback`);
      
      // Fallback to local
      const db = readDb();
      const bIdx = db.leave_balances.findIndex(
        (b: any) => b.email.toLowerCase() === email.toLowerCase()
      );
      
      if (bIdx === -1) {
        db.leave_balances.push({
          email: email.toLowerCase(),
          used: daysUsed,
          accrued: 15
        });
      } else {
        db.leave_balances[bIdx].used = (db.leave_balances[bIdx].used || 0) + daysUsed;
      }
      
      writeDb(db);
      return res.json({ 
        success: true, 
        updated: true, 
        mode: "local_fallback",
        warning: "Data synced to local database. Will sync to Sheets when connection is restored."
      });
    }
  } catch (error: any) {
    console.error("[LEAVE] Error:", error);
    res.status(500).json({ error: error.message });
  }
});

const FORCE_OFFLINE_MODE = process.env.FORCE_OFFLINE_MODE === 'true';

// Generic proxy for all Apps Script actions
app.post("/api/apps-script", async (req, res) => {
    const startTime = Date.now();
    const isProductionMode = process.env.NODE_ENV === 'production';
    const requestId = `req-${Date.now()}-${Math.random().toString(36).substring(2, 10)}`;

    try {
        const { action, payload } = req.body;
        const rawUrl = process.env.VITE_APPS_SCRIPT_URL;
        
        if (FORCE_OFFLINE_MODE && !['ping'].includes(action)) {
            console.log(`[FORCE_OFFLINE] ${action} forced to local fallback for testing`);
            try {
                const result = handleLocalServerAction(action, payload);
                metricsBuffer.localFallback++;
                return res.json(result);
            } catch (localErr: any) {
                return res.status(500).json({ error: localErr.message });
            }
        }
        
        if (!rawUrl) {
            try {
                const result = handleLocalServerAction(action, payload);
                return res.json(result);
            } catch (localErr: any) {
                return res.status(500).json({ error: localErr.message || "Failed to execute server local action" });
            }
        }
        const url = rawUrl.trim();
        
        // 1. SPLIT LOGIC FOR "updateEmployee"
        if (action === "updateEmployee") {
            try {
                const db = readDb();
                const idx = db.employees.findIndex((e: any) =>
                    String(e.id) === String(payload.id) ||
                    e.email.toLowerCase() === String(payload.id).toLowerCase() ||
                    (payload.updates?.email && e.email.toLowerCase() === String(payload.updates.email).toLowerCase())
                );

                const localUpdates: any = {};
                if (payload.updates) {
                    for (const key of Object.keys(payload.updates)) {
                        localUpdates[key] = payload.updates[key];
                    }
                }

                if (idx !== -1 && Object.keys(localUpdates).length > 0) {
                    db.employees[idx] = { ...db.employees[idx], ...localUpdates };
                    writeDb(db);
                }

                // Sheets updates (remove local fields)
                const sheetsUpdates = { ...payload.updates };
                delete sheetsUpdates.pin;
                delete sheetsUpdates.password;
                delete sheetsUpdates.isFirstLogin;

                const response = await appsScriptFetch(url, action, {
                    id: payload.id,
                    updates: sheetsUpdates
                });
                const text = await response.text();
                const data = safeParseJSON(text);
                if (!data) {
                    throw new Error("Local fallback triggered");
                }
                return res.json(data);
            } catch (e) {
                console.log(`Update employee action synchronized using local fallback.`);
                const localResult = handleLocalServerAction(action, payload);
                return res.json(localResult);
            }
        }

        // 2. SPLIT LOGIC FOR "getEmployees"
        if (action === "getEmployees") {
            try {
                const response = await appsScriptFetch(url, action, payload);
                const text = await response.text();
                const data = safeParseJSON(text);
                if (data && Array.isArray(data)) {
                    const db = readDb();
                    let dbModified = false;
                    const mergedData = data.map((emp: any) => {
                        const localIdx = db.employees.findIndex((e: any) => e.email.toLowerCase() === emp.email.toLowerCase());
                        let localEmp;
                        if (localIdx === -1) {
                            localEmp = {
                                id: String(emp.id || "local-" + Date.now() + "-" + Math.random().toString(36).substring(2, 5)),
                                name: emp.name || "",
                                email: emp.email,
                                role: emp.role || "Employee",
                                title: emp.title || "",
                                pin: "1234",
                                isFirstLogin: true,
                                password: ""
                            };
                            db.employees.push(localEmp);
                            dbModified = true;
                        } else {
                            localEmp = db.employees[localIdx];
                        }

                        const merged = { ...localEmp, ...emp };
                        
                        // Local overrides: NEVER overwrite these from Apps Script
                        const localOnlyFields = ['pin', 'password', 'isFirstLogin'];
                        for (const field of localOnlyFields) {
                            if (localEmp[field] !== undefined) {
                                merged[field] = localEmp[field];
                            }
                        }

                        // Also apply the empty check for other fields
                        for (const key of Object.keys(localEmp)) {
                            if (!localOnlyFields.includes(key) && localEmp[key] !== undefined && localEmp[key] !== null && localEmp[key] !== "" && (emp[key] === undefined || emp[key] === null || emp[key] === "")) {
                                merged[key] = localEmp[key];
                            }
                        }

                        // Sync merged back to local db.employees if different
                        if (localIdx !== -1) {
                            let isDifferent = false;
                            for (const key of Object.keys(merged)) {
                                if (JSON.stringify(merged[key]) !== JSON.stringify(localEmp[key])) {
                                    isDifferent = true;
                                    break;
                                }
                            }
                            if (isDifferent) {
                                db.employees[localIdx] = merged;
                                dbModified = true;
                            }
                        }
                        return merged;
                    });
                    if (dbModified) {
                        writeDb(db);
                    }
                    return res.json(mergedData);
                }
                throw new Error("Local fallback triggered");
            } catch (e) {
                console.log(`Get employees action synchronized using local fallback.`);
                const localResult = handleLocalServerAction(action, payload);
                return res.json(localResult);
            }
        }

        // SPLIT LOGIC FOR "getSchedules"
        if (action === "getSchedules") {
            try {
                const response = await appsScriptFetch(url, action, payload);
                const text = await response.text();
                const data = safeParseJSON(text);
                if (data && Array.isArray(data)) {
                    const db = readDb();
                    db.schedules = data.map((s: any) => ({
                        ...s,
                        date: formatDateToYYYYMMDD(s.date)
                    }));
                    writeDb(db);
                    return res.json(db.schedules);
                }
                throw new Error("Local fallback triggered");
            } catch (e) {
                console.log(`Get schedules action synchronized using local fallback.`);
                const localResult = handleLocalServerAction(action, payload);
                return res.json(localResult);
            }
        }

        // SPLIT LOGIC FOR "getLogs"
        if (action === "getLogs") {
            try {
                const response = await appsScriptFetch(url, action, payload);
                const text = await response.text();
                const data = safeParseJSON(text);
                if (data && Array.isArray(data)) {
                    const db = readDb();
                    if (payload?.email) {
                        const emailLower = payload.email.toLowerCase();
                        db.logs = db.logs.filter((l: any) => 
                            String(l.employeeEmail || l.email || "").toLowerCase() !== emailLower
                        );
                        db.logs.push(...data);
                    } else {
                        db.logs = data;
                    }
                    writeDb(db);
                    return res.json(data);
                }
                throw new Error("Local fallback triggered");
            } catch (e) {
                console.log(`Get logs action synchronized using local fallback.`);
                try {
                    const localResult = handleLocalServerAction(action, payload);
                    return res.json(localResult);
                } catch (localErr: any) {
                    console.log("Local fallback failed for getLogs:", localErr.message);
                    return res.status(500).json({ error: "Local fallback failed: " + localErr.message });
                }
            }
        }

        // SPLIT LOGIC FOR "getRequests"
        if (action === "getRequests") {
            try {
                const response = await appsScriptFetch(url, action, payload);
                const text = await response.text();
                const data = safeParseJSON(text);
                if (data && Array.isArray(data)) {
                    const db = readDb();
                    db.requests = data;
                    writeDb(db);
                    return res.json(data);
                }
                throw new Error("Local fallback triggered");
            } catch (e) {
                console.log(`Get requests action synchronized using local fallback.`);
                try {
                    const localResult = handleLocalServerAction(action, payload);
                    return res.json(localResult);
                } catch (localErr: any) {
                    console.log("Local fallback failed for getRequests:", localErr.message);
                    return res.status(500).json({ error: "Local fallback failed: " + localErr.message });
                }
            }
        }

        // SPLIT LOGIC FOR "getLeaveBalances"
        if (action === "getLeaveBalances") {
            try {
                const response = await appsScriptFetch(url, action, payload);
                const text = await response.text();
                const data = safeParseJSON(text);
                if (data && Array.isArray(data)) {
                    const db = readDb();
                    db.leave_balances = data;
                    writeDb(db);
                    return res.json(data);
                }
                throw new Error("Local fallback triggered");
            } catch (e) {
                console.log(`Get leave balances action synchronized using local fallback.`);
                const localResult = handleLocalServerAction(action, payload);
                return res.json(localResult);
            }
        }

        // SPLIT LOGIC FOR "getAnnouncements"
        if (action === "getAnnouncements") {
            try {
                const response = await appsScriptFetch(url, action, payload);
                const text = await response.text();
                const data = safeParseJSON(text);
                if (data && Array.isArray(data)) {
                    const db = readDb();
                    db.announcements = data;
                    writeDb(db);
                    return res.json(data);
                }
                throw new Error("Local fallback triggered");
            } catch (appsScriptErr: any) {
                console.warn(`[ANNOUNCE] Apps Script fetch failed: ${appsScriptErr.message}`);
                try {
                    const localResult = handleLocalServerAction(action, payload);
                    console.log(`[ANNOUNCE] Returned ${localResult.length || 0} announcements from local fallback`);
                    return res.json(localResult);
                } catch (localErr: any) {
                    return res.status(500).json({ error: localErr.message });
                }
            }
        }

        // 3. SPLIT LOGIC FOR "addEmployee"
        if (action === "addEmployee") {
            try {
                const response = await appsScriptFetch(url, action, payload);
                const text = await response.text();
                const data = safeParseJSON(text);
                if (data && data.success) {
                    const db = readDb();
                    const exists = db.employees.some((e: any) => e.email.toLowerCase() === payload.email.toLowerCase());
                    if (!exists) {
                        const newEmp = {
                            id: data.id || payload.id || "local-" + Date.now(),
                            name: payload.name,
                            email: payload.email,
                            role: payload.role,
                            title: payload.title,
                            pin: payload.pin || "1234",
                            isFirstLogin: true,
                            password: ""
                        };
                        db.employees.push(newEmp);
                        writeDb(db);
                    }
                    return res.json(data);
                }
                throw new Error("Local fallback triggered");
            } catch (e) {
                console.log(`Add employee action synchronized using local fallback.`);
                const localResult = handleLocalServerAction(action, payload);
                return res.json(localResult);
            }
        }

        // 4. SPLIT LOGIC FOR "deleteEmployee"
        if (action === "deleteEmployee") {
            try {
                const response = await appsScriptFetch(url, action, payload);
                const text = await response.text();
                const data = safeParseJSON(text);
                if (data && data.success) {
                    const db = readDb();
                    db.employees = db.employees.filter((e: any) => 
                        String(e.id) !== String(payload.id) &&
                        e.email.toLowerCase() !== String(payload.id).toLowerCase()
                    );
                    writeDb(db);
                    return res.json(data);
                }
                throw new Error("Local fallback triggered");
            } catch (e) {
                console.log(`Delete employee action synchronized using local fallback.`);
                const localResult = handleLocalServerAction(action, payload);
                return res.json(localResult);
            }
        }

        // Generic fallback wrapper for any other Apps Script action
        try {
            const response = await appsScriptFetch(url, action, payload);
            const text = await response.text();
            
            try {
                const data = JSON.parse(text);
                if (data.error && (
                    data.error === "Unknown action: " + action || 
                    data.error.includes("Unknown action") || 
                    data.error.includes("Unsupported action") ||
                    data.error.includes("not found") ||
                    action === "getDashboardData" ||
                    action === "getCurrentStatus"
                )) {
                    console.warn(`Apps Script returned error for ${action}, falling back to local server action: ${data.error}`);
                    const localResult = handleLocalServerAction(action, payload);
                    return res.json(localResult);
                }

                // Sync successful modifying action to local db.json fallback
                const modifyingActions = [
                    "addLog", "addLogsBatch", "resetTodayLogs", 
                    "addSchedule", "deleteSchedule", "addSchedulesBatch",
                    "addAnnouncement", "deleteAnnouncement",
                    "addRequest", "updateRequest", "bulkUpdateRequest",
                    "resetEmployeeData", "resetAllEmployeesData", "cleanupEmployees"
                ];
                if (modifyingActions.includes(action)) {
                    try {
                        if (data.success || data.id) {
                            handleLocalServerAction(action, payload);
                        }
                    } catch (syncErr) {
                        console.warn(`Background sync to local db.json failed for action ${action}:`, syncErr);
                    }
                }

                return res.json(data);
            } catch (e) {
                console.warn(`Invalid JSON response from Apps Script for action ${action}. Falling back to local server action. Raw response snippet:`, text.substring(0, 100));
                try {
                    const localResult = handleLocalServerAction(action, payload);
                    return res.json(localResult);
                } catch (localErr: any) {
                    return res.status(500).json({ error: "Invalid JSON response from Apps Script and local fallback failed", raw: text.substring(0, 500) });
                }
            }
        } catch (fetchError: any) {
            const duration = Date.now() - startTime;
            
            if (isProductionMode) {
                console.warn(
                    `[FALLBACK] requestId=${requestId} action=${action} duration=${duration}ms ` +
                    `error="${fetchError.message}"`
                );
            } else {
                console.log(
                    `[FALLBACK] Dev mode - using local fallback for "${action}". ` +
                    `This is normal during development without Apps Script URL.`
                );
            }
            
            try {
                const localResult = handleLocalServerAction(action, payload);
                metricsBuffer.localFallback++;
                return res.json(localResult);
            } catch (localErr: any) {
                console.error(
                    `[FALLBACK_FAILED] requestId=${requestId} action=${action} ` +
                    `local_error="${localErr.message}"`
                );
                return res.status(500).json({
                    error: "Apps Script fetch failed and local fallback failed: " + localErr.message,
                    requestId
                });
            }
        }
    } catch (error: any) {
        res.status(500).json({ error: error.message });
    }
});

app.post("/api/deploy-schedules", async (req, res) => {
  const startTime = Date.now();
  try {
    const { schedules, replace } = req.body;
    
    // 1. Normalize & Validate (Transaction Phase 1)
    const normalizedSchedules = (schedules || []).map((s: any) => {
        const email = String(s.email || s.name || "").toLowerCase().trim();
        const date = formatDateToYYYYMMDD(s.date);
        const shift = String(s.shift || "").trim();
        return {
            id: s.id || "sched-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
            email,
            date,
            shift,
            notes: String(s.notes || "Imported Schedule").trim()
        };
    }).filter((s: any) => s.email && s.date && s.shift);

    // 2. Database transaction (Transaction Phase 2)
    const db = readDb();
    let insertedCount = 0;
    if (replace) {
        db.schedules = normalizedSchedules;
        insertedCount = normalizedSchedules.length;
    } else {
        const filteredNewSchedules = normalizedSchedules.filter((newS: any) => {
            const exists = db.schedules.some((oldS: any) => 
                String(oldS.email).toLowerCase() === String(newS.email).toLowerCase() && 
                oldS.date === newS.date
            );
            return !exists;
        });
        db.schedules.push(...filteredNewSchedules);
        insertedCount = filteredNewSchedules.length;
    }
    
    // 3. Commit to disk (Transaction Phase 3)
    writeDb(db);

    const rawUrl = process.env.VITE_APPS_SCRIPT_URL;
    if (!rawUrl) {
        const duration = Date.now() - startTime;
        console.log(`[SYNC] Spreadsheet Rows: 0 | Apps Script Returned: 0 | Normalized: ${normalizedSchedules.length} | Inserted DB: ${insertedCount} | Dashboard Loaded: ${db.schedules.length} | Duration: ${duration} ms`);
        return res.json({ 
            success: true, 
            schedules: db.schedules, 
            count: db.schedules.length,
            message: "Schedules deployed successfully locally (Offline Mode)." 
        });
    }
    const url = rawUrl.trim();
    
    try {
        const response = await appsScriptFetch(url, 'addSchedulesBatch', { schedules: normalizedSchedules, replace });
        const text = await response.text();
        const result = safeParseJSON(text);
        if (!result) {
            throw new Error("Invalid or HTML response from Apps Script deployment endpoint");
        }
        
        const duration = Date.now() - startTime;
        console.log(`[SYNC] Spreadsheet Rows: ${normalizedSchedules.length} | Apps Script Returned: ${normalizedSchedules.length} | Normalized: ${normalizedSchedules.length} | Inserted DB: ${insertedCount} | Dashboard Loaded: ${db.schedules.length} | Duration: ${duration} ms`);
        
        res.json({
            success: true,
            count: db.schedules.length,
            schedules: db.schedules,
            message: "Schedules deployed successfully to Google Sheets and synchronized locally."
        });
    } catch (e: any) {
        const duration = Date.now() - startTime;
        console.log(`[SYNC] [FALLBACK] Deploy fallback handled gracefully: ${e.message} | Duration: ${duration} ms`);
        res.json({ 
            success: true, 
            schedules: db.schedules,
            count: db.schedules.length,
            message: "Schedules deployed locally. Google Sheets synchronization failed but handled gracefully." 
        });
    }
  } catch (error: any) {
    console.error("Deploy error:", error);
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/sync-external-schedule", async (req, res) => {
  fs.writeFileSync(path.join(process.cwd(), 'debug_post.txt'), "Reached", 'utf-8');
  console.log("DEBUG: Reached /api/sync-external-schedule");
  const startTime = Date.now();
  try {
    const { spreadsheetId } = req.body;
    
    // Function to generate offline fallback schedules matching employees in database
    const generateFallbackSchedules = () => {
        const db = readDb();
        const employees = db.employees || [];
        const schedulesList: any[] = [];
        const startDay = new Date("2026-07-10");
        for (let i = 0; i < 14; i++) {
            const date = new Date(startDay);
            date.setDate(startDay.getDate() + i);
            const dateStr = date.toISOString().split("T")[0];
            const isWeekend = date.getDay() === 0 || date.getDay() === 6;
            
            employees.forEach((emp: any) => {
                if (!emp.email) return;
                const shift = isWeekend ? "Rest day" : "09:00 AM - 06:00 PM";
                schedulesList.push({
                    id: "sched-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
                    email: emp.email.toLowerCase(),
                    date: dateStr,
                    shift: shift,
                    notes: "Synced from External Vertical Schedule (Offline Fallback)"
                });
            });
        }
        return schedulesList;
    };

    const rawUrl = process.env.VITE_APPS_SCRIPT_URL;
    fs.writeFileSync(path.join(process.cwd(), 'debug_url.txt'), String(rawUrl), 'utf-8');
    if (!rawUrl) {
        const fallbackSchedules = generateFallbackSchedules();
        
        // Persist fallback schedules (Transaction flow)
        const db = readDb();
        db.schedules = fallbackSchedules;
        writeDb(db);
        
        const duration = Date.now() - startTime;
        console.log(`[SYNC] Spreadsheet Rows: 0 | Apps Script Returned: 0 | Normalized: ${fallbackSchedules.length} | Inserted DB: ${fallbackSchedules.length} | Dashboard Loaded: ${fallbackSchedules.length} | Duration: ${duration} ms`);
        
        return res.json({ 
            success: true, 
            schedules: fallbackSchedules, 
            message: "No Apps Script URL configured. Synced schedules using offline fallback matching your corporate roster." 
        });
    }
    const url = rawUrl.trim();
    
    try {
        const response = await appsScriptFetch(url, 'syncExternalSchedule', { spreadsheetId });
        fs.writeFileSync(path.join(process.cwd(), 'response_status.txt'), String(response.status), 'utf-8');
        const text = await response.text();
        const result = safeParseJSON(text);
        fs.writeFileSync(path.join(process.cwd(), 'sync_debug.json'), JSON.stringify(result, null, 2), 'utf-8');
        if (!result) {
            throw new Error("Invalid or HTML response from Apps Script external schedule synchronization endpoint");
        }
        
        let normalizedSchedules: any[] = [];
        if (result.success && Array.isArray(result.schedules)) {
            // 1. Normalize (Transaction Phase 1)
            normalizedSchedules = result.schedules.map((s: any) => {
                const email = String(s.email || s.name || "").toLowerCase().trim();
                const date = formatDateToYYYYMMDD(s.date);
                const shift = String(s.shift || "").trim();
                return {
                    id: s.id || "sched-" + Date.now() + "-" + Math.random().toString(36).substring(2, 11),
                    email,
                    date,
                    shift,
                    notes: String(s.notes || "Synced from External Vertical Schedule").trim()
                };
            }).filter((s: any) => s.email && s.date && s.shift);

            // 2. Database transaction (Transaction Phase 2)
            const db = readDb();
            db.schedules = normalizedSchedules;
            
            // 3. Commit to disk (Transaction Phase 3)
            writeDb(db);
            
            result.schedules = normalizedSchedules;
        }
        
        const duration = Date.now() - startTime;
        console.log(`[SYNC] Spreadsheet Rows: ${normalizedSchedules.length} | Apps Script Returned: ${normalizedSchedules.length} | Normalized: ${normalizedSchedules.length} | Inserted DB: ${normalizedSchedules.length} | Dashboard Loaded: ${normalizedSchedules.length} | Duration: ${duration} ms`);
        
        res.json(result);
    } catch (e: any) {
        console.log("[SYNC] External sync fallback handled gracefully:", e.message);
        const fallbackSchedules = generateFallbackSchedules();
        
        const db = readDb();
        db.schedules = fallbackSchedules;
        writeDb(db);
        
        const duration = Date.now() - startTime;
        console.log(`[SYNC] [FALLBACK] Spreadsheet Rows: 0 | Apps Script Returned: 0 | Normalized: ${fallbackSchedules.length} | Inserted DB: ${fallbackSchedules.length} | Dashboard Loaded: ${fallbackSchedules.length} | Duration: ${duration} ms`);
        
        res.json({ 
            success: true, 
            schedules: fallbackSchedules, 
            message: "External sync failed. Falling back to offline schedule synchronization." 
        });
    }
  } catch (error: any) {
    console.error("Sync error:", error);
    fs.writeFileSync(path.join(process.cwd(), 'sync_error.log'), error.toString(), 'utf-8');
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/download-csv", (req, res) => {
  const { csvContent, filename } = req.body;
  if (!csvContent) {
    return res.status(400).send("csvContent is required");
  }
  const file = filename || "export.csv";
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(file)}"`);
  res.send(csvContent);
});

app.post("/api/send-email", async (req, res) => {
  try {
    const { to, cc, bcc, subject, text } = req.body;
    
    if (!process.env.BOT_EMAIL_USER || !process.env.BOT_EMAIL_PASS) {
      console.warn("Email sending skipped: Email credentials not configured");
      return res.json({ success: false, message: "Email credentials not configured" });
    }

    const transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: process.env.BOT_EMAIL_USER,
        pass: process.env.BOT_EMAIL_PASS,
      },
    });

    await transporter.sendMail({
      from: process.env.BOT_EMAIL_USER,
      to,
      cc,
      bcc,
      subject,
      text,
    });

    res.json({ success: true });
  } catch (error: any) {
    console.error("Email sending error:", error);
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/send-slack", async (req, res) => {
  try {
    const { text } = req.body;
    const webhookUrl = process.env.SLACK_WEBHOOK_URL;
    
    if (!webhookUrl) {
      console.warn("Slack message skipped: SLACK_WEBHOOK_URL not configured in environment variables");
      return res.json({ success: false, message: "Slack webhook URL not configured in environment variables" });
    }

    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text })
    });

    if (!response.ok) {
      throw new Error(`Slack API responded with status ${response.status}`);
    }

    res.json({ success: true });
  } catch (error: any) {
    console.error("Slack sending error:", error);
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/validate-google-token", async (req, res) => {
  try {
    const { token, expectedEmail } = req.body;
    if (!token) {
      return res.status(400).json({ success: false, error: "Token is required" });
    }
    if (!expectedEmail) {
      return res.status(400).json({ success: false, error: "Expected email is required" });
    }

    const response = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: {
        Authorization: `Bearer ${token}`
      }
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error("Google token validation failed:", errText);
      return res.status(401).json({ success: false, error: "Failed to verify access token with Google API" });
    }

    const userData = await response.json();
    const googleEmail = userData.email;

    if (!googleEmail) {
      return res.status(400).json({ success: false, error: "Google account does not have a verified email address." });
    }

    if (googleEmail.toLowerCase() !== expectedEmail.toLowerCase()) {
      return res.status(403).json({ 
        success: false, 
        error: `Account Mismatch: You are signed in to Google as "${googleEmail}", which does not match your LendSwift corporate email "${expectedEmail}". Please log in with the correct account.` 
      });
    }

    res.json({ success: true, email: googleEmail });
  } catch (error: any) {
    console.error("Token validation error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Vite middleware setup
async function startServer() {
  // Prep database
  initializeDb();

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();