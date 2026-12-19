import { Request, Response, NextFunction } from 'express';
import { Attendance } from '../models/attendance.model';
import { LeaveBalance } from '../models/leave-balance.model';
import { User } from '../models/user.model';
import { AppError } from '../middleware/error.middleware';

// Check In
export const checkIn = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;
    const { latitude, longitude, address, selfie } = req.body;
    const deviceInfo = {
      deviceId: req.body.deviceId,
      mobileModel: req.body.mobileModel,
      ipAddress: req.ip,
      osVersion: req.body.osVersion,
    };

    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    // Check if already checked in today
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const existingAttendance = await Attendance.findOne({
      userId,
      date: today,
    });

    if (existingAttendance && existingAttendance.punchInTime) {
      throw new AppError('Already checked in today', 400, 'ALREADY_CHECKED_IN');
    }

    const now = new Date();
    const checkInTime = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

    // Create or update attendance record
    let attendance;
    if (existingAttendance) {
      attendance = await Attendance.findByIdAndUpdate(
        existingAttendance._id,
        {
          punchInTime: checkInTime,
          punchInLocation: { latitude, longitude, address },
          punchInSelfie: selfie,
          deviceInfo,
          status: 'Present',
        },
        { new: true }
      );
    } else {
      attendance = await Attendance.create({
        userId,
        employeeId: user.employeeId,
        date: today,
        punchInTime: checkInTime,
        punchInLocation: { latitude, longitude, address },
        punchInSelfie: selfie,
        deviceInfo,
        status: 'Present',
        shiftId: user.shiftId,
      });
    }

    return res.json({
      success: true,
      data: attendance,
      message: 'Checked in successfully',
    });
  } catch (error) {
    next(error);
  }
};

// Check Out
export const checkOut = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;
    const { latitude, longitude, address, selfie } = req.body;

    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const attendance = await Attendance.findOne({
      userId,
      date: today,
    });

    if (!attendance || !attendance.punchInTime) {
      throw new AppError('No check-in record found for today', 404, 'NO_CHECK_IN');
    }

    if (attendance.punchOutTime) {
      throw new AppError('Already checked out today', 400, 'ALREADY_CHECKED_OUT');
    }

    const now = new Date();
    const checkOutTime = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

    // Calculate working hours
    const checkInDate = new Date(`2000-01-01 ${attendance.punchInTime}`);
    const checkOutDate = new Date(`2000-01-01 ${checkOutTime}`);
    const diffMs = checkOutDate.getTime() - checkInDate.getTime();
    const totalHours = (diffMs / (1000 * 60 * 60)).toFixed(2);

    attendance.punchOutTime = checkOutTime;
    attendance.punchOutLocation = { latitude, longitude, address };
    attendance.punchOutSelfie = selfie;
    attendance.totalHours = parseFloat(totalHours);
    attendance.status = 'Present';

    // Calculate overtime (assuming 9 hours is standard)
    if (parseFloat(totalHours) > 9) {
      attendance.overtimeHours = parseFloat((parseFloat(totalHours) - 9).toFixed(2));
    }

    await attendance.save();

    return res.json({
      success: true,
      data: attendance,
      message: 'Checked out successfully',
    });
  } catch (error) {
    next(error);
  }
};

// Start Break
export const startBreak = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const attendance = await Attendance.findOne({
      userId,
      date: today,
    });

    if (!attendance || !attendance.punchInTime) {
      throw new AppError('No check-in record found for today', 404, 'NO_CHECK_IN');
    }

    if (attendance.punchOutTime) {
      throw new AppError('Cannot start break after check out', 400, 'INVALID_BREAK');
    }

    // Check if there's an active break
    const activeBreak = attendance.breaks.find(b => !b.endTime);
    if (activeBreak) {
      throw new AppError('Break already in progress', 400, 'BREAK_IN_PROGRESS');
    }

    attendance.breaks.push({
      startTime: new Date(),
    });

    await attendance.save();

    return res.json({
      success: true,
      message: 'Break started successfully',
    });
  } catch (error) {
    next(error);
  }
};

// End Break
export const endBreak = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const attendance = await Attendance.findOne({
      userId,
      date: today,
    });

    if (!attendance || !attendance.punchInTime) {
      throw new AppError('No check-in record found for today', 404, 'NO_CHECK_IN');
    }

    const activeBreak = attendance.breaks.find(b => !b.endTime);
    if (!activeBreak) {
      throw new AppError('No active break found', 404, 'NO_ACTIVE_BREAK');
    }

    const endTime = new Date();
    const duration = endTime.getTime() - activeBreak.startTime.getTime();
    const durationMinutes = Math.round(duration / (1000 * 60));

    activeBreak.endTime = endTime;
    activeBreak.duration = durationMinutes;

    // Update total break time
    attendance.totalBreakTime = attendance.breaks.reduce((total, b) => total + (b.duration || 0), 0);

    await attendance.save();

    return res.json({
      success: true,
      message: 'Break ended successfully',
      data: { duration: durationMinutes },
    });
  } catch (error) {
    next(error);
  }
};

// Get Today's Attendance
export const getTodayAttendance = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const attendance = await Attendance.findOne({
      userId,
      date: today,
    });

    const user = await User.findById(userId);
    
    return res.json({
      success: true,
      data: {
        attendance,
        user,
        currentTime: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
      },
    });
  } catch (error) {
    next(error);
  }
};

// Get Attendance by Date Range
export const getAttendanceByRange = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;
    const { startDate, endDate, status } = req.query;

    const query: any = { userId };

    if (startDate && endDate) {
      query.date = {
        $gte: new Date(startDate as string),
        $lte: new Date(endDate as string),
      };
    }

    if (status) {
      query.status = status;
    }

    const attendance = await Attendance.find(query).sort({ date: -1 });

    return res.json({
      success: true,
      data: attendance,
    });
  } catch (error) {
    next(error);
  }
};

// Get Attendance Statistics
export const getAttendanceStats = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;
    const { month, year } = req.query;

    const currentYear = year ? parseInt(year as string) : new Date().getFullYear();
    const currentMonth = month ? parseInt(month as string) : new Date().getMonth();

    const startDate = new Date(currentYear, currentMonth, 1);
    const endDate = new Date(currentYear, currentMonth + 1, 0);

    const attendance = await Attendance.find({
      userId,
      date: { $gte: startDate, $lte: endDate },
    });

    const stats = {
      presentDays: attendance.filter(a => a.status === 'Present').length,
      absentDays: attendance.filter(a => a.status === 'Absent').length,
      leaveDays: attendance.filter(a => a.status === 'Leave').length,
      lateDays: attendance.filter(a => a.isLate).length,
      halfDays: attendance.filter(a => a.status === 'Half-Day').length,
      totalHours: attendance.reduce((sum, a) => sum + (a.totalHours || 0), 0),
      totalOvertime: attendance.reduce((sum, a) => sum + (parseFloat(a.overtimeHours?.toString() || '0')), 0),
      totalBreakTime: attendance.reduce((sum, a) => sum + (a.totalBreakTime || 0), 0),
    };

    return res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    next(error);
  }
};

// Get Leave Balance
export const getLeaveBalance = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;
    const year = parseInt(req.query.year as string) || new Date().getFullYear();

    let leaveBalance = await LeaveBalance.findOne({ userId, year });

    if (!leaveBalance) {
      // Create default leave balance for the year
      const user = await User.findById(userId);
      leaveBalance = await LeaveBalance.create({
        userId,
        employeeId: user?.employeeId,
        year,
        casualLeave: 12,
        sickLeave: 8,
        earnedLeave: 15,
        maternityLeave: 180,
        paternityLeave: 15,
        unpaidLeave: 0,
      });
    }

    return res.json({
      success: true,
      data: leaveBalance,
    });
  } catch (error) {
    next(error);
  }
};

// Get Monthly Attendance Calendar
export const getMonthlyCalendar = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;
    const { month, year } = req.query;

    const currentYear = year ? parseInt(year as string) : new Date().getFullYear();
    const currentMonth = month ? parseInt(month as string) : new Date().getMonth();

    const startDate = new Date(currentYear, currentMonth, 1);
    const endDate = new Date(currentYear, currentMonth + 1, 0);

    const attendance = await Attendance.find({
      userId,
      date: { $gte: startDate, $lte: endDate },
    });

    const calendarData = attendance.map(a => ({
      date: a.date,
      status: a.status,
      isLate: a.isLate,
      checkInTime: a.punchInTime,
      checkOutTime: a.punchOutTime,
      totalHours: a.totalHours,
    }));

    return res.json({
      success: true,
      data: calendarData,
    });
  } catch (error) {
    next(error);
  }
};

// Get Attendance Summary (for HR Manager dashboard)
export const getAttendanceSummary = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { startDate, endDate } = req.query;

    // Default to last 30 days if no dates provided
    const end = endDate ? new Date(endDate as string) : new Date();
    const start = startDate ? new Date(startDate as string) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    end.setHours(23, 59, 59, 999);
    start.setHours(0, 0, 0, 0);

    const attendance = await Attendance.find({
      date: { $gte: start, $lte: end }
    });

    const summary = {
      totalEmployees: await User.countDocuments({ role: 'employee' }),
      presentToday: attendance.filter(a => a.date.toDateString() === new Date().toDateString() && a.status === 'Present').length,
      absentToday: attendance.filter(a => a.date.toDateString() === new Date().toDateString() && a.status === 'Absent').length,
      onLeaveToday: attendance.filter(a => a.date.toDateString() === new Date().toDateString() && a.status === 'Leave').length,
      lateToday: attendance.filter(a => a.date.toDateString() === new Date().toDateString() && a.isLate).length,
      presentThisMonth: attendance.filter(a => a.status === 'Present').length,
      absentThisMonth: attendance.filter(a => a.status === 'Absent').length,
      averageWorkingHours: attendance.length > 0 
        ? (attendance.reduce((sum, a) => sum + (a.totalHours || 0), 0) / attendance.length).toFixed(2)
        : 0,
    };

    return res.json({
      success: true,
      data: summary,
    });
  } catch (error) {
    next(error);
  }
};

// Get Hourly Punch Distribution
export const getHourlyPunchDistribution = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { date } = req.query;
    const queryDate = date ? new Date(date as string) : new Date();
    queryDate.setHours(0, 0, 0, 0);

    const attendance = await Attendance.find({ date: queryDate });

    const hourlyDistribution = Array.from({ length: 24 }, (_, hour) => ({
      hour: `${hour}:00`,
      count: 0,
    }));

    attendance.forEach(a => {
      if (a.punchInTime) {
        const hour = parseInt(a.punchInTime.split(':')[0]);
        if (hour >= 0 && hour < 24) {
          hourlyDistribution[hour].count++;
        }
      }
    });

    return res.json({
      success: true,
      data: hourlyDistribution,
    });
  } catch (error) {
    next(error);
  }
};

// Get Department Attendance Breakdown
export const getDepartmentAttendance = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { date } = req.query;
    const queryDate = date ? new Date(date as string) : new Date();
    queryDate.setHours(0, 0, 0, 0);

    const users = await User.find({ role: 'employee' });
    const departmentBreakdown: any = {};

    for (const user of users) {
      const dept = user.department || 'Unassigned';
      if (!departmentBreakdown[dept]) {
        departmentBreakdown[dept] = { total: 0, present: 0, absent: 0, late: 0 };
      }
      departmentBreakdown[dept].total++;

      const attendance = await Attendance.findOne({
        userId: user._id.toString(),
        date: queryDate,
      });

      if (attendance) {
        if (attendance.status === 'Present') departmentBreakdown[dept].present++;
        if (attendance.status === 'Absent') departmentBreakdown[dept].absent++;
        if (attendance.isLate) departmentBreakdown[dept].late++;
      }
    }

    const result = Object.entries(departmentBreakdown).map(([department, stats]: [string, any]) => ({
      department,
      ...stats,
      attendanceRate: stats.total > 0 ? ((stats.present / stats.total) * 100).toFixed(1) : 0,
    }));

    return res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// Get Recent Activities
export const getRecentActivities = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { limit = 20 } = req.query;

    const attendance = await Attendance.find()
      .populate('userId', 'name employeeId department')
      .sort({ date: -1, punchInTime: -1 })
      .limit(parseInt(limit as string));

    const activities = attendance.map(a => ({
      id: a._id,
      employeeName: (a.userId as any)?.name || 'Unknown',
      employeeId: (a.userId as any)?.employeeId || 'N/A',
      department: (a.userId as any)?.department || 'N/A',
      action: a.punchInTime ? (a.punchOutTime ? 'Checked Out' : 'Checked In') : 'Absent',
      time: a.punchInTime || a.punchOutTime || 'N/A',
      date: a.date,
      status: a.status,
      isLate: a.isLate,
    }));

    return res.json({
      success: true,
      data: activities,
    });
  } catch (error) {
    next(error);
  }
};

// Get Weekly Trend
export const getWeeklyTrend = async (_req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const weeklyData = [];

    for (let i = 6; i >= 0; i--) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      date.setHours(0, 0, 0, 0);

      const nextDate = new Date(date);
      nextDate.setHours(23, 59, 59, 999);

      const attendance = await Attendance.find({
        date: { $gte: date, $lte: nextDate }
      });

      weeklyData.push({
        day: days[date.getDay()],
        date: date.toISOString().split('T')[0],
        present: attendance.filter(a => a.status === 'Present').length,
        absent: attendance.filter(a => a.status === 'Absent').length,
        late: attendance.filter(a => a.isLate).length,
        total: attendance.length,
      });
    }

    return res.json({
      success: true,
      data: weeklyData,
    });
  } catch (error) {
    next(error);
  }
};

// Parse either "09:35 AM" or "09:35:12" or "14:20" into minutes since midnight
const parseTimeToMinutes = (timeStr?: string): number | null => {
  if (!timeStr) return null;
  const trimmed = timeStr.trim();
  const ampm = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
  if (ampm) {
    let h = parseInt(ampm[1], 10);
    const m = parseInt(ampm[2], 10);
    const mer = ampm[3].toUpperCase();
    if (mer === 'PM' && h < 12) h += 12;
    if (mer === 'AM' && h === 12) h = 0;
    return h * 60 + m;
  }
  const h24 = trimmed.match(/^(\d{1,2}):(\d{2})/);
  if (h24) {
    const h = parseInt(h24[1], 10);
    const m = parseInt(h24[2], 10);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) return h * 60 + m;
  }
  return null;
};

const formatDisplayTime = (timeStr?: string): string => {
  if (!timeStr) return '—';
  const mins = parseTimeToMinutes(timeStr);
  if (mins === null) return timeStr;
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const mer = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${mer}`;
};

const formatDurationMinutes = (totalMinutes: number): string => {
  const safe = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
};

const buildDayBounds = (dateStr?: string): { start: Date; end: Date; isToday: boolean } => {
  const now = new Date();
  let start: Date;
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-').map(Number);
    start = new Date(y, m - 1, d, 0, 0, 0, 0);
  } else {
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  }
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate(), 23, 59, 59, 999);
  const isToday =
    start.getFullYear() === now.getFullYear() &&
    start.getMonth() === now.getMonth() &&
    start.getDate() === now.getDate();
  return { start, end, isToday };
};

// GET /api/v1/attendance/live-overview — Real-time HR Attendance Dashboard payload
export const getLiveAttendanceOverview = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<any> => {
  try {
    const dateParam = typeof req.query.date === 'string' ? req.query.date : undefined;
    const { start, end, isToday } = buildDayBounds(dateParam);
    const now = new Date();

    // 7-day window ending on selected date
    const weekStart = new Date(start);
    weekStart.setDate(weekStart.getDate() - 6);

    const [users, dayRecords, weekRecords] = await Promise.all([
      User.find({ isActive: true, role: { $ne: 'superadmin' } })
        .select('firstName lastName email employeeId department designation role shiftId')
        .lean(),
      Attendance.find({ date: { $gte: start, $lte: end } })
        .sort({ updatedAt: -1 })
        .lean(),
      Attendance.find({ date: { $gte: weekStart, $lte: end } }).lean(),
    ]);

    // Index today's attendance by userId and employeeId (latest record wins)
    const attByUserId = new Map<string, any>();
    const attByEmpId = new Map<string, any>();
    for (const rec of dayRecords) {
      const uid = rec.userId ? String(rec.userId) : '';
      const eid = rec.employeeId ? String(rec.employeeId) : '';
      if (uid && !attByUserId.has(uid)) attByUserId.set(uid, rec);
      if (eid && !attByEmpId.has(eid)) attByEmpId.set(eid, rec);
    }

    // Build combined employee list (all active staff + any punched-in user not in active list)
    const seenUserIds = new Set<string>();
    const combinedUsers: any[] = [];
    for (const u of users) {
      const uid = String(u._id);
      seenUserIds.add(uid);
      combinedUsers.push(u);
    }

    const extraUserIds = dayRecords
      .map((r) => String(r.userId || ''))
      .filter((uid) => uid && !seenUserIds.has(uid));

    if (extraUserIds.length > 0) {
      const extraUsers = await User.find({ _id: { $in: extraUserIds } })
        .select('firstName lastName email employeeId department designation role shiftId')
        .lean();
      for (const u of extraUsers) {
        seenUserIds.add(String(u._id));
        combinedUsers.push(u);
      }
    }

    const records = combinedUsers.map((u) => {
      const uid = String(u._id);
      const empId = u.employeeId || `EMP-${uid.slice(-4).toUpperCase()}`;
      const att = attByUserId.get(uid) || (u.employeeId ? attByEmpId.get(String(u.employeeId)) : null);

      const fullName =
        `${u.firstName || ''} ${u.lastName || ''}`.trim() ||
        u.email?.split('@')[0] ||
        'Employee';
      const initials = fullName
        .split(/\s+/)
        .map((p: string) => p[0] || '')
        .join('')
        .slice(0, 2)
        .toUpperCase();

      const hasIn = Boolean(att?.punchInTime);
      const hasOut = Boolean(att?.punchOutTime);
      const activeBreak = Array.isArray(att?.breaks)
        ? att.breaks.some((b: any) => b.startTime && !b.endTime)
        : false;

      const rawSessions = Array.isArray(att?.sessions) ? att.sessions : [];
      const activeSession = [...rawSessions].reverse().find((s: any) => !s.checkOutTime) || null;
      const latestSession = rawSessions.length > 0 ? rawSessions[rawSessions.length - 1] : null;
      const sessionsCount = rawSessions.length || (hasIn ? 1 : 0);
      const crossSiteCount = rawSessions.filter((s: any) => Boolean(s.isCrossSite)).length;
      const sitesVisited: string[] = Array.isArray(att?.sitesVisited) ? att.sitesVisited : [];

      let liveStatus: 'Present' | 'Late' | 'On Break' | 'Absent' | 'Offline' | 'Leave' = 'Absent';
      if (att) {
        if (att.status === 'Leave') {
          liveStatus = 'Leave';
        } else if (activeBreak) {
          liveStatus = 'On Break';
        } else if (activeSession) {
          liveStatus = att.isLate || att.status === 'Late' ? 'Late' : 'Present';
        } else if (hasIn && hasOut) {
          liveStatus = 'Offline';
        } else if (att.isLate || att.status === 'Late') {
          liveStatus = 'Late';
        } else if (hasIn || att.status === 'Present' || att.status === 'Half-Day') {
          liveStatus = 'Present';
        }
      }

      // Compute working duration cleanly: sum of completed sessions + live elapsed time of any active session
      let durationMins = 0;
      if (rawSessions.length > 0) {
        for (const s of rawSessions) {
          if (s.checkOutTime) {
            if (s.durationMinutes && s.durationMinutes > 0) {
              durationMins += s.durationMinutes;
            } else if (s.checkInTimestamp && s.checkOutTimestamp) {
              durationMins += Math.max(
                0,
                Math.round(
                  (new Date(s.checkOutTimestamp).getTime() - new Date(s.checkInTimestamp).getTime()) /
                    60000
                )
              );
            }
          } else if (isToday && s.checkInTimestamp) {
            durationMins += Math.max(
              0,
              Math.round((now.getTime() - new Date(s.checkInTimestamp).getTime()) / 60000)
            );
          } else if (isToday && s.checkInTime) {
            const sInMins = parseTimeToMinutes(s.checkInTime);
            const nowMins = now.getHours() * 60 + now.getMinutes();
            if (sInMins !== null && nowMins >= sInMins) {
              durationMins += nowMins - sInMins;
            }
          }
        }
      } else if (att?.totalHours && att.totalHours > 0) {
        durationMins = Math.round(att.totalHours * 60);
      } else if (hasIn) {
        const inMins = parseTimeToMinutes(att.punchInTime);
        if (hasOut) {
          const outMins = parseTimeToMinutes(att.punchOutTime);
          if (inMins !== null && outMins !== null && outMins >= inMins) {
            durationMins = outMins - inMins;
          }
        } else if (isToday) {
          const nowMins = now.getHours() * 60 + now.getMinutes();
          if (inMins !== null && nowMins >= inMins) {
            durationMins = nowMins - inMins;
          } else if (att.createdAt) {
            durationMins = Math.max(
              0,
              Math.round((now.getTime() - new Date(att.createdAt).getTime()) / 60000)
            );
          }
        }
      }

      const formatLocationLabel = (locObj?: any, siteNameFallback?: string): string => {
        if (siteNameFallback && String(siteNameFallback).trim()) {
          return String(siteNameFallback).trim();
        }
        if (!locObj) return '—';
        if (locObj.address && String(locObj.address).trim()) {
          return String(locObj.address).trim();
        }
        if (
          locObj.latitude != null &&
          locObj.longitude != null &&
          (locObj.latitude !== 0 || locObj.longitude !== 0)
        ) {
          return `${Number(locObj.latitude).toFixed(4)}, ${Number(locObj.longitude).toFixed(4)}`;
        }
        return '—';
      };

      // Use active/latest session for live Punch-In location & latest closed session for Punch-Out location
      const effectiveInLoc = activeSession?.checkInLocation || latestSession?.checkInLocation || att?.punchInLocation || null;
      const effectiveOutLoc = activeSession
        ? null
        : latestSession?.checkOutLocation || att?.punchOutLocation || null;

      const punchInLocationLabel = formatLocationLabel(
        effectiveInLoc,
        activeSession?.checkInSiteName || latestSession?.checkInSiteName
      );
      const punchOutLocationLabel = activeSession
        ? '—'
        : formatLocationLabel(effectiveOutLoc, latestSession?.checkOutSiteName);

      const locationLabel =
        activeSession?.checkInSiteName ||
        (punchOutLocationLabel !== '—'
          ? punchOutLocationLabel
          : punchInLocationLabel !== '—'
          ? punchInLocationLabel
          : 'Not Punched');

      const displayPunchIn = activeSession
        ? formatDisplayTime(activeSession.checkInTime)
        : formatDisplayTime(att?.punchInTime);
      const displayPunchOut = activeSession
        ? '—'
        : formatDisplayTime(latestSession?.checkOutTime || att?.punchOutTime);

      return {
        id: att?._id ? String(att._id) : uid,
        userId: uid,
        employeeId: empId,
        name: fullName,
        email: u.email || '',
        avatar: initials || 'EM',
        department: u.department || 'General',
        designation: u.designation || u.role || 'Employee',
        shift: att?.shiftStartTime && att?.shiftEndTime
          ? `${att.shiftStartTime} - ${att.shiftEndTime}`
          : '09:00 AM - 08:00 PM',
        punchIn: displayPunchIn,
        punchOut: displayPunchOut,
        workingHours: formatDurationMinutes(durationMins),
        totalHoursNum: Number((durationMins / 60).toFixed(2)),
        status: liveStatus,
        rawStatus: att?.status || 'Absent',
        isLate: Boolean(att?.isLate || att?.status === 'Late'),
        inOut: activeSession ? 'IN' : hasIn ? (hasOut ? 'OUT' : 'IN') : '-',
        location: locationLabel,
        punchInLocationLabel,
        punchOutLocationLabel,
        punchInLocation: effectiveInLoc,
        punchOutLocation: effectiveOutLoc,
        punchInSelfie: activeSession?.checkInSelfie || att?.punchInSelfie || null,
        punchOutSelfie: activeSession ? null : latestSession?.checkOutSelfie || att?.punchOutSelfie || null,
        sessions: rawSessions,
        sessionsCount,
        crossSiteCount,
        sitesVisited,
        activeSiteName: activeSession?.checkInSiteName || null,
        notes: att?.notes || '',
        updatedAt: att?.updatedAt || null,
      };
    });

    // Sort punched-in & recently updated employees to the top
    records.sort((a, b) => {
      const rank = (r: typeof a) =>
        r.inOut === 'IN' ? 0 : r.inOut === 'OUT' ? 1 : r.status === 'Leave' ? 2 : 3;
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      const tA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
      const tB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
      return tB - tA;
    });

    const totalEmployees = records.length;
    const totalPresent = records.filter(
      (r) => r.status === 'Present' || r.status === 'Late' || r.status === 'On Break' || r.status === 'Offline'
    ).length;
    const totalLeave = records.filter((r) => r.status === 'Leave').length;
    const totalAbsent = records.filter((r) => r.status === 'Absent').length;
    const lateComers = records.filter((r) => r.isLate).length;
    const earlyOuts = records.filter((r) => {
      if (r.inOut !== 'OUT') return false;
      const outMins = parseTimeToMinutes(r.punchOut);
      return outMins !== null && outMins < 17 * 60;
    }).length;
    const activeNow = records.filter((r) => r.inOut === 'IN').length;

    // Hourly punch distribution (7AM..8PM -> 12 buckets mapped 7..18+, counting ALL multi-site sessions!)
    const hourLabels = ['7AM', '8AM', '9AM', '10AM', '11AM', '12PM', '1PM', '2PM', '3PM', '4PM', '5PM', '6PM'];
    const hourlyIn = new Array(12).fill(0);
    const hourlyOut = new Array(12).fill(0);
    for (const rec of dayRecords) {
      const recSessions = Array.isArray(rec.sessions) && rec.sessions.length > 0 ? rec.sessions : null;
      if (recSessions) {
        for (const s of recSessions) {
          const inM = parseTimeToMinutes(s.checkInTime);
          if (inM !== null) {
            const idx = Math.min(11, Math.max(0, Math.floor(inM / 60) - 7));
            hourlyIn[idx]++;
          }
          const outM = parseTimeToMinutes(s.checkOutTime);
          if (outM !== null) {
            const idx = Math.min(11, Math.max(0, Math.floor(outM / 60) - 7));
            hourlyOut[idx]++;
          }
        }
      } else {
        const inM = parseTimeToMinutes(rec.punchInTime);
        if (inM !== null) {
          const idx = Math.min(11, Math.max(0, Math.floor(inM / 60) - 7));
          hourlyIn[idx]++;
        }
        const outM = parseTimeToMinutes(rec.punchOutTime);
        if (outM !== null) {
          const idx = Math.min(11, Math.max(0, Math.floor(outM / 60) - 7));
          hourlyOut[idx]++;
        }
      }
    }

    // 7-day weekly trend
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const weeklyTrend = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(start);
      d.setDate(d.getDate() - i);
      const dStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
      const dEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
      const dayRecs = weekRecords.filter((r) => {
        const rd = new Date(r.date);
        return rd >= dStart && rd <= dEnd;
      });
      const late = dayRecs.filter((r) => r.isLate || r.status === 'Late').length;
      const present = dayRecs.filter(
        (r) => !r.isLate && (r.status === 'Present' || r.status === 'Half-Day' || Boolean(r.punchInTime))
      ).length;
      const absent = Math.max(0, totalEmployees - present - late);
      weeklyTrend.push({
        day: dayNames[d.getDay()],
        date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        present,
        late,
        absent,
      });
    }

    // Department breakdown
    const deptMap = new Map<string, { present: number; total: number }>();
    for (const r of records) {
      const entry = deptMap.get(r.department) || { present: 0, total: 0 };
      entry.total++;
      if (r.status !== 'Absent' && r.status !== 'Leave') entry.present++;
      deptMap.set(r.department, entry);
    }
    const departmentBreakdown = Array.from(deptMap.entries()).map(([name, val]) => ({
      name,
      present: val.present,
      total: val.total,
    }));

    return res.json({
      success: true,
      data: {
        date: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`,
        serverTime: now.toISOString(),
        summary: {
          totalEmployees,
          totalPresent,
          totalAbsent,
          totalLeave,
          lateComers,
          earlyOuts,
          activeNow,
        },
        records,
        hourly: {
          hours: hourLabels,
          punchIn: hourlyIn,
          punchOut: hourlyOut,
        },
        weeklyTrend,
        departmentBreakdown,
      },
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/v1/attendance/mark-manual — HR Manager manual attendance entry
export const markManualAttendance = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<any> => {
  try {
    const { userId, employeeId, date, punchIn, punchOut, status, notes } = req.body;

    if (!userId && !employeeId) {
      throw new AppError('Employee selection is required', 400, 'MISSING_EMPLOYEE');
    }

    const user = userId
      ? await User.findById(userId)
      : await User.findOne({ employeeId });

    if (!user) {
      throw new AppError('Employee not found', 404, 'USER_NOT_FOUND');
    }

    const { start, end } = buildDayBounds(date);
    const normalizedStatus: 'Present' | 'Absent' | 'Leave' | 'Late' | 'Half-Day' =
      status === 'Half Day'
        ? 'Half-Day'
        : ['Present', 'Absent', 'Leave', 'Late', 'Half-Day'].includes(status)
        ? status
        : 'Present';

    const inMins = parseTimeToMinutes(punchIn);
    const outMins = parseTimeToMinutes(punchOut);
    const totalHours =
      inMins !== null && outMins !== null && outMins > inMins
        ? Number(((outMins - inMins) / 60).toFixed(2))
        : 0;

    const existing = await Attendance.findOne({
      userId: String(user._id),
      date: { $gte: start, $lte: end },
    });

    const updateFields: any = {
      userId: String(user._id),
      employeeId: user.employeeId || `EMP-${String(user._id).slice(-4).toUpperCase()}`,
      date: start,
      status: normalizedStatus,
      isLate: normalizedStatus === 'Late',
      totalHours,
      notes: notes || 'Marked manually by HR',
      ...(normalizedStatus !== 'Absent' && normalizedStatus !== 'Leave' && punchIn
        ? { punchInTime: formatDisplayTime(punchIn), punchInLocation: { latitude: 0, longitude: 0, address: 'HR Manual Entry' } }
        : {}),
      ...(normalizedStatus !== 'Absent' && normalizedStatus !== 'Leave' && punchOut
        ? { punchOutTime: formatDisplayTime(punchOut), punchOutLocation: { latitude: 0, longitude: 0, address: 'HR Manual Entry' } }
        : {}),
    };

    const record = existing
      ? await Attendance.findByIdAndUpdate(existing._id, { $set: updateFields }, { new: true })
      : await Attendance.create(updateFields);

    return res.status(200).json({
      success: true,
      data: record,
      message: 'Attendance saved successfully',
    });
  } catch (error) {
    next(error);
  }
};
