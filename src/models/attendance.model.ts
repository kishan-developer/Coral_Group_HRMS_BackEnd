import mongoose, { Document, Schema } from 'mongoose';

export interface IGeoPoint {
  latitude: number;
  longitude: number;
  address?: string;
}

export interface IAttendanceSession {
  _id?: mongoose.Types.ObjectId;
  sessionNumber: number;
  checkInTime: string;
  checkInTimestamp: Date;
  checkInSiteId?: string;
  checkInSiteName?: string;
  checkInLocation?: IGeoPoint;
  checkInSelfie?: string;
  checkOutTime?: string;
  checkOutTimestamp?: Date;
  checkOutSiteId?: string;
  checkOutSiteName?: string;
  checkOutLocation?: IGeoPoint;
  checkOutSelfie?: string;
  durationMinutes?: number;
  isCrossSite?: boolean;
  notes?: string;
}

export interface IAttendance extends Document {
  userId: string;
  employeeId: string;
  date: Date;
  punchInTime?: string;
  punchOutTime?: string;
  punchInLocation?: IGeoPoint;
  punchOutLocation?: IGeoPoint;
  punchInSelfie?: string;
  punchOutSelfie?: string;
  sessions: IAttendanceSession[];
  sessionsCount: number;
  crossSiteCount: number;
  sitesVisited: string[];
  deviceInfo?: {
    deviceId: string;
    mobileModel: string;
    ipAddress: string;
    osVersion: string;
  };
  biometricInfo?: {
    biometricDeviceId: string;
    biometricUserId: string;
    verifyMode: string;
    ioMode: string;
    workCode: number;
  };
  totalHours?: number;
  overtimeHours?: number;
  status: 'Present' | 'Absent' | 'Leave' | 'Late' | 'Half-Day';
  isLate?: boolean;
  breaks: Array<{
    startTime: Date;
    endTime?: Date;
    duration?: number;
  }>;
  totalBreakTime: number;
  shiftId?: string;
  shiftStartTime?: string;
  shiftEndTime?: string;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const geoPointSchema = new Schema<IGeoPoint>(
  {
    latitude: Number,
    longitude: Number,
    address: String,
  },
  { _id: false }
);

const attendanceSessionSchema = new Schema<IAttendanceSession>(
  {
    sessionNumber: { type: Number, required: true },
    checkInTime: { type: String, required: true },
    checkInTimestamp: { type: Date, required: true },
    checkInSiteId: String,
    checkInSiteName: String,
    checkInLocation: geoPointSchema,
    checkInSelfie: String,
    checkOutTime: String,
    checkOutTimestamp: Date,
    checkOutSiteId: String,
    checkOutSiteName: String,
    checkOutLocation: geoPointSchema,
    checkOutSelfie: String,
    durationMinutes: { type: Number, default: 0 },
    isCrossSite: { type: Boolean, default: false },
    notes: String,
  },
  { _id: true }
);

const attendanceSchema = new Schema<IAttendance>(
  {
    userId: {
      type: String,
      required: true,
      ref: 'User',
    },
    employeeId: {
      type: String,
      required: true,
      ref: 'Employee',
    },
    date: {
      type: Date,
      required: true,
    },
    punchInTime: {
      type: String,
    },
    punchOutTime: {
      type: String,
    },
    punchInLocation: geoPointSchema,
    punchOutLocation: geoPointSchema,
    punchInSelfie: {
      type: String,
    },
    punchOutSelfie: {
      type: String,
    },
    sessions: {
      type: [attendanceSessionSchema],
      default: [],
    },
    sessionsCount: {
      type: Number,
      default: 0,
    },
    crossSiteCount: {
      type: Number,
      default: 0,
    },
    sitesVisited: {
      type: [String],
      default: [],
    },
    deviceInfo: {
      deviceId: String,
      mobileModel: String,
      ipAddress: String,
      osVersion: String,
    },
    biometricInfo: {
      biometricDeviceId: String,
      biometricUserId: String,
      verifyMode: String,
      ioMode: String,
      workCode: Number,
    },
    totalHours: {
      type: Number,
      default: 0,
    },
    overtimeHours: {
      type: Number,
      default: 0,
    },
    status: {
      type: String,
      enum: ['Present', 'Absent', 'Leave', 'Late', 'Half-Day'],
      default: 'Present',
    },
    isLate: {
      type: Boolean,
      default: false,
    },
    breaks: [
      {
        startTime: {
          type: Date,
          required: true,
        },
        endTime: {
          type: Date,
        },
        duration: {
          type: Number,
        },
      },
    ],
    totalBreakTime: {
      type: Number,
      default: 0,
    },
    shiftId: {
      type: String,
      ref: 'Shift',
    },
    shiftStartTime: {
      type: String,
      default: '09:00 AM',
    },
    shiftEndTime: {
      type: String,
      default: '08:00 PM',
    },
    notes: {
      type: String,
    },
  },
  {
    timestamps: true,
  }
);

// Compound index for unique attendance per user per day
attendanceSchema.index({ userId: 1, date: 1 }, { unique: true });

export const Attendance = mongoose.model<IAttendance>('Attendance', attendanceSchema);
