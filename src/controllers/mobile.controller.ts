import { Request, Response, NextFunction } from 'express';
import axios from 'axios';
import { AppError } from '../middleware/error.middleware';
import { Device } from '../models/device.model';
import { User } from '../models/user.model';
import { Attendance, IAttendance, IAttendanceSession } from '../models/attendance.model';
import { Holiday } from '../models/holiday.model';
import { WorkLocation, ensureDefaultWorkLocations } from '../models/work-location.model';
import { isS3Configured, uploadBase64ToS3 } from '../config/s3.config';

const reverseGeocodeCache = new Map<string, { address: string; expiresAt: number }>();
const GEOCODE_CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes

const reverseGeocodeCoords = async (latitude: number, longitude: number): Promise<string | null> => {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude === 0 && longitude === 0) return null;

  const cacheKey = `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
  const cached = reverseGeocodeCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.address;
  }

  try {
    const response = await axios.get('https://nominatim.openstreetmap.org/reverse', {
      params: {
        format: 'jsonv2',
        lat: latitude,
        lon: longitude,
        addressdetails: 1,
      },
      headers: {
        'User-Agent': 'HRMS-Attendance-App/1.0',
        'Accept-Language': 'en',
      },
      timeout: 4500,
    });

    const data = response.data;
    const displayName: string | undefined = data?.display_name;
    if (displayName && displayName.trim()) {
      const cleanAddress = displayName.trim();
      reverseGeocodeCache.set(cacheKey, {
        address: cleanAddress,
        expiresAt: Date.now() + GEOCODE_CACHE_TTL_MS,
      });
      return cleanAddress;
    }
  } catch (err) {
    console.warn('Reverse geocoding failed (falling back to coordinates):', (err as Error)?.message);
  }

  return null;
};

// Reverse Geocode coordinates to human-readable text address
export const reverseGeocode = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const lat = Number(req.query.lat ?? req.query.latitude);
    const lng = Number(req.query.lng ?? req.query.longitude);

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
      throw new AppError('Valid latitude and longitude are required', 400, 'INVALID_COORDINATES');
    }

    const address =
      (await reverseGeocodeCoords(lat, lng)) ||
      `Lat ${lat.toFixed(6)}, Lng ${lng.toFixed(6)}`;

    return res.json({
      success: true,
      data: {
        latitude: lat,
        longitude: lng,
        address,
      },
    });
  } catch (error) {
    next(error);
  }
};

const OFFICE_START_HOUR = 9; // 09:00 AM
const OFFICE_END_HOUR = 20;  // 08:00 PM
const MAX_DAILY_SESSIONS = 5;

const getOfficeWindowInfo = (now: Date = new Date()) => {
  const mins = now.getHours() * 60 + now.getMinutes();
  const startMins = OFFICE_START_HOUR * 60;
  const endMins = OFFICE_END_HOUR * 60;
  return {
    start: '09:00 AM',
    end: '08:00 PM',
    startHour: OFFICE_START_HOUR,
    endHour: OFFICE_END_HOUR,
    isWithinWindow: mins >= startMins && mins <= endMins,
  };
};

const getTodayBounds = (now: Date = new Date()) => {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  return { start, end };
};

const formatClockTime = (date: Date): string =>
  date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

const resolveSiteInfo = async (
  latitude?: number,
  longitude?: number,
  address?: string,
  siteId?: string,
  siteName?: string
): Promise<{
  siteId?: string;
  siteName: string;
  address: string;
  latitude: number;
  longitude: number;
}> => {
  const locations = await ensureDefaultWorkLocations();
  const lat = Number(latitude) || 0;
  const lng = Number(longitude) || 0;

  let resolvedAddress = address?.trim() || '';
  const isGenericAddress =
    !resolvedAddress ||
    resolvedAddress.startsWith('Web GPS') ||
    resolvedAddress.startsWith('GPS (') ||
    resolvedAddress.startsWith('Lat ');

  if (isGenericAddress && (lat !== 0 || lng !== 0)) {
    const geocoded = await reverseGeocodeCoords(lat, lng);
    if (geocoded) {
      resolvedAddress = geocoded;
    }
  }

  if (siteId) {
    const byId = locations.find((l) => String(l._id) === String(siteId));
    if (byId) {
      return {
        siteId: String(byId._id),
        siteName: byId.name,
        address: resolvedAddress || `${byId.name} — ${byId.address}`,
        latitude: lat || byId.latitude,
        longitude: lng || byId.longitude,
      };
    }
  }

  if (siteName && siteName.trim()) {
    const clean = siteName.trim();
    const byName = locations.find((l) => l.name.toLowerCase() === clean.toLowerCase());
    return {
      siteId: byName ? String(byName._id) : undefined,
      siteName: byName ? byName.name : clean,
      address: resolvedAddress || (byName ? `${byName.name} — ${byName.address}` : clean),
      latitude: lat || byName?.latitude || 0,
      longitude: lng || byName?.longitude || 0,
    };
  }

  // Match nearest site by GPS if valid coordinates provided
  if (lat !== 0 || lng !== 0) {
    let nearest: { loc: any; dist: number } | null = null;
    for (const loc of locations) {
      const dist = calculateDistance(lat, lng, loc.latitude, loc.longitude);
      if (!nearest || dist < nearest.dist) {
        nearest = { loc, dist };
      }
    }
    if (nearest && nearest.dist <= Math.max(nearest.loc.radius || 250, 300)) {
      return {
        siteId: String(nearest.loc._id),
        siteName: nearest.loc.name,
        address: resolvedAddress || `${nearest.loc.name} — ${nearest.loc.address}`,
        latitude: lat,
        longitude: lng,
      };
    }
  }

  const fallbackLabel =
    resolvedAddress || (lat !== 0 || lng !== 0 ? `GPS (${lat.toFixed(6)}, ${lng.toFixed(6)})` : 'Remote / Field Site');
  return {
    siteName: fallbackLabel,
    address: fallbackLabel,
    latitude: lat,
    longitude: lng,
  };
};

const backfillLegacySession = (attendance: IAttendance): void => {
  if ((!attendance.sessions || attendance.sessions.length === 0) && attendance.punchInTime) {
    const legacySession: IAttendanceSession = {
      sessionNumber: 1,
      checkInTime: attendance.punchInTime,
      checkInTimestamp: attendance.createdAt || new Date(),
      checkInSiteName: attendance.punchInLocation?.address || 'Primary Site',
      checkInLocation: attendance.punchInLocation,
      checkInSelfie: attendance.punchInSelfie,
      ...(attendance.punchOutTime
        ? {
            checkOutTime: attendance.punchOutTime,
            checkOutTimestamp: attendance.updatedAt || new Date(),
            checkOutSiteName:
              attendance.punchOutLocation?.address ||
              attendance.punchInLocation?.address ||
              'Primary Site',
            checkOutLocation: attendance.punchOutLocation,
            checkOutSelfie: attendance.punchOutSelfie,
            durationMinutes: Math.round((attendance.totalHours || 0) * 60),
            isCrossSite:
              Boolean(
                attendance.punchInLocation?.address &&
                  attendance.punchOutLocation?.address &&
                  attendance.punchInLocation.address !== attendance.punchOutLocation.address
              ),
          }
        : {}),
    };
    attendance.sessions = [legacySession];
  }
};

const recalculateDailyAttendanceSummary = (attendance: IAttendance): void => {
  const sessions = attendance.sessions || [];
  attendance.sessionsCount = sessions.length;

  const siteSet = new Set<string>();
  let totalMinutes = 0;
  let crossSiteCount = 0;

  for (const s of sessions) {
    if (s.checkInSiteName) siteSet.add(s.checkInSiteName);
    if (s.checkOutSiteName) siteSet.add(s.checkOutSiteName);
    if (s.durationMinutes && s.durationMinutes > 0) {
      totalMinutes += s.durationMinutes;
    }
    if (s.isCrossSite) {
      crossSiteCount++;
    }
  }

  attendance.sitesVisited = Array.from(siteSet);
  attendance.crossSiteCount = crossSiteCount;

  if (sessions.length > 0) {
    const first = sessions[0];
    const last = sessions[sessions.length - 1];
    attendance.punchInTime = first.checkInTime;
    attendance.punchInLocation = first.checkInLocation;
    if (first.checkInSelfie) attendance.punchInSelfie = first.checkInSelfie;

    // Reflect latest completed check-out or clear while a session is active
    if (last.checkOutTime) {
      attendance.punchOutTime = last.checkOutTime;
      attendance.punchOutLocation = last.checkOutLocation;
      if (last.checkOutSelfie) attendance.punchOutSelfie = last.checkOutSelfie;
    } else {
      attendance.punchOutTime = undefined;
      const prevClosed = [...sessions].reverse().find((s) => s.checkOutLocation);
      attendance.punchOutLocation = prevClosed?.checkOutLocation;
    }
  }

  const totalHours = Number((totalMinutes / 60).toFixed(2));
  attendance.totalHours = totalHours;
  attendance.overtimeHours = totalHours > 9 ? Number((totalHours - 9).toFixed(2)) : 0;
  attendance.shiftStartTime = '09:00 AM';
  attendance.shiftEndTime = '08:00 PM';
};

// Push Notification - Register Device
export const registerDevice = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;
    const { deviceType, deviceName, os, appVersion } = req.body;

    // Check if device already registered
    const existingDevice = await Device.findOne({ userId, deviceType: 'mobile' });
    
    if (existingDevice) {
      // Update existing device
      existingDevice.name = deviceName || existingDevice.name;
      existingDevice.userAgent = req.headers['user-agent'] || '';
      existingDevice.lastUsed = new Date();
      await existingDevice.save();
      
      return res.json({
        success: true,
        data: existingDevice,
        message: 'Device updated successfully',
      });
    }

    // Create new device
    const device = await Device.create({
      userId,
      name: deviceName || 'Mobile Device',
      deviceType: deviceType || 'mobile',
      browser: appVersion,
      os: os,
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip,
      lastUsed: new Date(),
      isTrusted: true,
    });

    return res.json({
      success: true,
      data: device,
      message: 'Device registered successfully',
    });
  } catch (error) {
    next(error);
  }
};

// Push Notification - Unregister Device
export const unregisterDevice = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;

    const device = await Device.findOneAndUpdate(
      { userId, deviceType: 'mobile' },
      { isBlocked: true },
      { new: true }
    );

    if (!device) {
      throw new AppError('Device not found', 404, 'DEVICE_NOT_FOUND');
    }

    return res.json({
      success: true,
      message: 'Device unregistered successfully',
    });
  } catch (error) {
    next(error);
  }
};

// Push Notification - Send Push
export const sendPushNotification = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { userIds } = req.body;

    if (!userIds || !Array.isArray(userIds)) {
      throw new AppError('User IDs array is required', 400, 'MISSING_USER_IDS');
    }

    // Get devices for all users
    const devices = await Device.find({
      userId: { $in: userIds },
      deviceType: 'mobile',
      isBlocked: false,
    });

    if (devices.length === 0) {
      throw new AppError('No active devices found', 404, 'NO_DEVICES');
    }

    // TODO: Implement actual FCM push notification here
    // This would use firebase-admin to send notifications
    
    return res.json({
      success: true,
      message: `Push notification sent to ${devices.length} devices`,
      data: {
        devicesSent: devices.length,
        userIds,
      },
    });
  } catch (error) {
    next(error);
  }
};

// Get Registered Devices
export const getRegisteredDevices = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { userId } = req.params;

    const devices = await Device.find({ userId, isBlocked: false })
      .sort({ lastUsed: -1 })
      .limit(10);

    return res.json({
      success: true,
      data: devices,
    });
  } catch (error) {
    next(error);
  }
};

// GPS Location - Verify Location against MongoDB WorkLocations
export const verifyLocation = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { latitude, longitude } = req.body;

    if (latitude == null || longitude == null) {
      throw new AppError('Latitude and longitude are required', 400, 'MISSING_COORDINATES');
    }

    const locations = await ensureDefaultWorkLocations();
    let nearest: any = null;
    let minDistance = Infinity;

    for (const loc of locations) {
      const dist = calculateDistance(Number(latitude), Number(longitude), loc.latitude, loc.longitude);
      if (dist < minDistance) {
        minDistance = dist;
        nearest = loc;
      }
    }

    const isWithinAllowedArea = nearest ? minDistance <= (nearest.radius || 250) : true;

    return res.json({
      success: true,
      data: {
        isWithinAllowedArea,
        distance: Number.isFinite(minDistance) ? Math.round(minDistance) : 0,
        nearestLocation: nearest?.name || 'Remote / Field Site',
        nearestLocationId: nearest ? String(nearest._id) : null,
      },
      message: isWithinAllowedArea
        ? `Within ${nearest?.name || 'allowed'} geofence`
        : `Nearest site is ${nearest?.name} (${Math.round(minDistance)}m away)`,
    });
  } catch (error) {
    next(error);
  }
};

const serializeWorkLocation = (loc: any) => ({
  id: String(loc._id),
  _id: String(loc._id),
  name: loc.name,
  code: loc.code,
  siteType: loc.siteType || 'branch',
  address: loc.address,
  city: loc.city || '',
  state: loc.state || '',
  pincode: loc.pincode || '',
  latitude: loc.latitude,
  longitude: loc.longitude,
  radius: loc.radius ?? 250,
  officeStartTime: loc.officeStartTime || '09:00',
  officeEndTime: loc.officeEndTime || '20:00',
  slotHint: loc.slotHint || 'any',
  geofenceStrict: Boolean(loc.geofenceStrict),
  requireSelfie: loc.requireSelfie !== false,
  allowCrossSiteCheckout: loc.allowCrossSiteCheckout !== false,
  managerName: loc.managerName || '',
  contactPhone: loc.contactPhone || '',
  notes: loc.notes || '',
  isActive: loc.isActive !== false,
  createdAt: loc.createdAt,
  updatedAt: loc.updatedAt,
});

// GPS Location - Get Allowed Locations (from MongoDB)
export const getAllowedLocations = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const includeInactive =
      req.query.includeInactive === 'true' || req.query.includeInactive === '1';
    const locations = await ensureDefaultWorkLocations(includeInactive);
    const formatted = locations.map(serializeWorkLocation);

    return res.json({
      success: true,
      data: formatted,
    });
  } catch (error) {
    next(error);
  }
};

// GPS Location - Add Allowed Location (persisted in MongoDB)
export const addAllowedLocation = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;
    const {
      name,
      code,
      siteType,
      address,
      city,
      state,
      pincode,
      latitude,
      longitude,
      radius,
      officeStartTime,
      officeEndTime,
      slotHint,
      geofenceStrict,
      requireSelfie,
      allowCrossSiteCheckout,
      managerName,
      contactPhone,
      notes,
      isActive,
    } = req.body;

    if (!name || !String(name).trim()) {
      throw new AppError('Location name is required', 400, 'MISSING_LOCATION_NAME');
    }

    const existingCount = await WorkLocation.countDocuments();
    const created = await WorkLocation.create({
      name: String(name).trim(),
      code: (code && String(code).trim().toUpperCase()) || `SITE-${existingCount + 1}`,
      siteType: ['head_office', 'branch', 'client_site', 'warehouse', 'factory', 'field'].includes(siteType)
        ? siteType
        : 'branch',
      address: (address && String(address).trim()) || String(name).trim(),
      city: city ? String(city).trim() : '',
      state: state ? String(state).trim() : '',
      pincode: pincode ? String(pincode).trim() : '',
      latitude: Number(latitude) || 0,
      longitude: Number(longitude) || 0,
      radius: Math.max(25, Number(radius) || 250),
      officeStartTime: officeStartTime || '09:00',
      officeEndTime: officeEndTime || '20:00',
      slotHint: ['any', 'morning', 'afternoon', 'evening'].includes(slotHint) ? slotHint : 'any',
      geofenceStrict: Boolean(geofenceStrict),
      requireSelfie: requireSelfie !== undefined ? Boolean(requireSelfie) : true,
      allowCrossSiteCheckout:
        allowCrossSiteCheckout !== undefined ? Boolean(allowCrossSiteCheckout) : true,
      managerName: managerName ? String(managerName).trim() : '',
      contactPhone: contactPhone ? String(contactPhone).trim() : '',
      notes: notes ? String(notes).trim() : '',
      isActive: isActive !== undefined ? Boolean(isActive) : true,
      createdBy: userId ? String(userId) : undefined,
    });

    return res.status(201).json({
      success: true,
      data: serializeWorkLocation(created),
      message: `Site "${created.name}" created successfully`,
    });
  } catch (error) {
    next(error);
  }
};

// GPS Location - Update Allowed Location (Super Admin / HR edit)
export const updateAllowedLocation = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { id } = req.params;
    const {
      name,
      code,
      siteType,
      address,
      city,
      state,
      pincode,
      latitude,
      longitude,
      radius,
      officeStartTime,
      officeEndTime,
      slotHint,
      geofenceStrict,
      requireSelfie,
      allowCrossSiteCheckout,
      managerName,
      contactPhone,
      notes,
      isActive,
    } = req.body;

    const updates: Record<string, any> = {};
    if (name !== undefined && String(name).trim()) updates.name = String(name).trim();
    if (code !== undefined && String(code).trim()) updates.code = String(code).trim().toUpperCase();
    if (['head_office', 'branch', 'client_site', 'warehouse', 'factory', 'field'].includes(siteType)) {
      updates.siteType = siteType;
    }
    if (address !== undefined) updates.address = String(address).trim();
    if (city !== undefined) updates.city = String(city).trim();
    if (state !== undefined) updates.state = String(state).trim();
    if (pincode !== undefined) updates.pincode = String(pincode).trim();
    if (latitude !== undefined && latitude !== '') updates.latitude = Number(latitude);
    if (longitude !== undefined && longitude !== '') updates.longitude = Number(longitude);
    if (radius !== undefined && radius !== '') updates.radius = Math.max(25, Number(radius));
    if (officeStartTime !== undefined) updates.officeStartTime = String(officeStartTime);
    if (officeEndTime !== undefined) updates.officeEndTime = String(officeEndTime);
    if (['any', 'morning', 'afternoon', 'evening'].includes(slotHint)) updates.slotHint = slotHint;
    if (geofenceStrict !== undefined) updates.geofenceStrict = Boolean(geofenceStrict);
    if (requireSelfie !== undefined) updates.requireSelfie = Boolean(requireSelfie);
    if (allowCrossSiteCheckout !== undefined) {
      updates.allowCrossSiteCheckout = Boolean(allowCrossSiteCheckout);
    }
    if (managerName !== undefined) updates.managerName = String(managerName).trim();
    if (contactPhone !== undefined) updates.contactPhone = String(contactPhone).trim();
    if (notes !== undefined) updates.notes = String(notes).trim();
    if (isActive !== undefined) updates.isActive = Boolean(isActive);

    const updated = await WorkLocation.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true }
    );

    if (!updated) {
      throw new AppError('Work location not found', 404, 'LOCATION_NOT_FOUND');
    }

    return res.json({
      success: true,
      data: serializeWorkLocation(updated),
      message: `Site "${updated.name}" updated successfully`,
    });
  } catch (error) {
    next(error);
  }
};

// GPS Location - Remove Allowed Location (hard delete when ?hard=true, otherwise soft deactivate)
export const removeAllowedLocation = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { id } = req.params;
    const hardDelete = req.query.hard === 'true' || req.query.hard === '1';

    if (hardDelete) {
      const deleted = await WorkLocation.findByIdAndDelete(id);
      if (!deleted) {
        throw new AppError('Work location not found', 404, 'LOCATION_NOT_FOUND');
      }
      return res.json({
        success: true,
        message: `Site "${deleted.name}" permanently deleted`,
      });
    }

    const updated = await WorkLocation.findByIdAndUpdate(
      id,
      { $set: { isActive: false } },
      { new: true }
    );

    if (!updated) {
      throw new AppError('Work location not found', 404, 'LOCATION_NOT_FOUND');
    }

    return res.json({
      success: true,
      message: `Site "${updated.name}" deactivated successfully`,
    });
  } catch (error) {
    next(error);
  }
};

// GPS Location - Multi-Site Check In (09:00 AM - 08:00 PM, up to 5 location sessions/day)
export const checkInWithLocation = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;
    const { latitude, longitude, address, selfie, siteId, siteName, switchSite, notes } = req.body;

    const now = new Date();
    const officeWindow = getOfficeWindowInfo(now);
    if (!officeWindow.isWithinWindow) {
      throw new AppError(
        `Punch-in is only allowed during office hours (${officeWindow.start} – ${officeWindow.end}).`,
        400,
        'OUTSIDE_OFFICE_HOURS'
      );
    }

    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    const { start, end } = getTodayBounds(now);
    const checkInTime = formatClockTime(now);
    const resolvedSite = await resolveSiteInfo(latitude, longitude, address, siteId, siteName);

    let selfieUrl = selfie;
    if (selfie && typeof selfie === 'string' && selfie.startsWith('data:image/') && isS3Configured()) {
      const uploaded = await uploadBase64ToS3(selfie, `images/attendance/${userId}`, 'checkin-selfie');
      selfieUrl = uploaded.url;
    }

    let attendance = await Attendance.findOne({
      userId: String(userId),
      date: { $gte: start, $lte: end },
    });

    if (!attendance) {
      const isLateFirst = now.getHours() > 9 || (now.getHours() === 9 && now.getMinutes() > 15);
      const firstSession: IAttendanceSession = {
        sessionNumber: 1,
        checkInTime,
        checkInTimestamp: now,
        checkInSiteId: resolvedSite.siteId,
        checkInSiteName: resolvedSite.siteName,
        checkInLocation: {
          latitude: resolvedSite.latitude,
          longitude: resolvedSite.longitude,
          address: resolvedSite.address,
        },
        checkInSelfie: selfieUrl,
        notes: notes || undefined,
      };

      attendance = new Attendance({
        userId: String(userId),
        employeeId: user.employeeId || `EMP-${String(userId).slice(-4).toUpperCase()}`,
        date: start,
        punchInTime: checkInTime,
        punchInLocation: firstSession.checkInLocation,
        punchInSelfie: selfieUrl,
        sessions: [firstSession],
        status: isLateFirst ? 'Late' : 'Present',
        isLate: isLateFirst,
        shiftId: user.shiftId,
        shiftStartTime: '09:00 AM',
        shiftEndTime: '08:00 PM',
      });

      recalculateDailyAttendanceSummary(attendance);
      await attendance.save();

      return res.json({
        success: true,
        data: attendance,
        message: `Checked in at ${resolvedSite.siteName} (Session 1 of ${MAX_DAILY_SESSIONS})`,
      });
    }

    // Migrate any legacy single-punch record into sessions[]
    backfillLegacySession(attendance);

    const openSession = attendance.sessions.find((s) => !s.checkOutTime);
    if (openSession) {
      if (!switchSite) {
        throw new AppError(
          `You are currently checked in at "${openSession.checkInSiteName || 'your site'}". Please Punch Out first or use Switch Site.`,
          400,
          'ACTIVE_SESSION_EXISTS'
        );
      }

      // Auto-close previous session when switching to a new location
      const durationMs = Math.max(
        0,
        now.getTime() - new Date(openSession.checkInTimestamp).getTime()
      );
      openSession.checkOutTime = checkInTime;
      openSession.checkOutTimestamp = now;
      openSession.checkOutSiteId = resolvedSite.siteId;
      openSession.checkOutSiteName = resolvedSite.siteName;
      openSession.checkOutLocation = {
        latitude: resolvedSite.latitude,
        longitude: resolvedSite.longitude,
        address: resolvedSite.address,
      };
      openSession.durationMinutes = Math.round(durationMs / 60000);
      openSession.isCrossSite =
        (openSession.checkInSiteName || '').toLowerCase() !== resolvedSite.siteName.toLowerCase();
    }

    if (attendance.sessions.length >= MAX_DAILY_SESSIONS) {
      throw new AppError(
        `Maximum ${MAX_DAILY_SESSIONS} location punch sessions per day reached (${officeWindow.start} – ${officeWindow.end}).`,
        400,
        'MAX_SESSIONS_REACHED'
      );
    }

    const nextNumber = attendance.sessions.length + 1;
    const newSession: IAttendanceSession = {
      sessionNumber: nextNumber,
      checkInTime,
      checkInTimestamp: now,
      checkInSiteId: resolvedSite.siteId,
      checkInSiteName: resolvedSite.siteName,
      checkInLocation: {
        latitude: resolvedSite.latitude,
        longitude: resolvedSite.longitude,
        address: resolvedSite.address,
      },
      checkInSelfie: selfieUrl,
      notes: notes || undefined,
    };

    attendance.sessions.push(newSession);
    recalculateDailyAttendanceSummary(attendance);
    await attendance.save();

    return res.json({
      success: true,
      data: attendance,
      message: switchSite
        ? `Switched site to ${resolvedSite.siteName} (Session ${nextNumber} of ${MAX_DAILY_SESSIONS})`
        : `Checked in at ${resolvedSite.siteName} (Session ${nextNumber} of ${MAX_DAILY_SESSIONS})`,
    });
  } catch (error) {
    console.error('Check-in error:', error);
    next(error);
  }
};

// Calculate distance between two coordinates (Haversine formula)
function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3; // Earth's radius in meters
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c; // Distance in meters
}

// GPS Location - Multi-Site Check Out (supports punching out at a DIFFERENT site!)
export const checkOutWithLocation = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;
    const { latitude, longitude, address, selfie, siteId, siteName, notes } = req.body;

    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    const now = new Date();
    const { start, end } = getTodayBounds(now);

    const attendance = await Attendance.findOne({
      userId: String(userId),
      date: { $gte: start, $lte: end },
    });

    if (!attendance) {
      throw new AppError('No active check-in record found for today. Please check in first.', 404, 'NO_CHECK_IN');
    }

    backfillLegacySession(attendance);

    const activeSession = [...attendance.sessions].reverse().find((s) => !s.checkOutTime);
    if (!activeSession) {
      throw new AppError(
        'No active location session to punch out from. Please Punch In at a site first.',
        400,
        'NO_ACTIVE_SESSION'
      );
    }

    const checkOutTime = formatClockTime(now);
    const resolvedSite = await resolveSiteInfo(latitude, longitude, address, siteId, siteName);

    let selfieUrl = selfie;
    if (selfie && typeof selfie === 'string' && selfie.startsWith('data:image/') && isS3Configured()) {
      const uploaded = await uploadBase64ToS3(selfie, `images/attendance/${userId}`, 'checkout-selfie');
      selfieUrl = uploaded.url;
    }

    const durationMs = Math.max(
      0,
      now.getTime() - new Date(activeSession.checkInTimestamp).getTime()
    );
    const durationMinutes = Math.max(1, Math.round(durationMs / 60000));

    // Detect cross-site movement (punched in at Site A, punched out at Site B)
    const sameSiteByName =
      (activeSession.checkInSiteName || '').trim().toLowerCase() ===
      resolvedSite.siteName.trim().toLowerCase();
    const sameSiteById =
      Boolean(activeSession.checkInSiteId && resolvedSite.siteId) &&
      activeSession.checkInSiteId === resolvedSite.siteId;

    let isCrossSite = !(sameSiteByName || sameSiteById);
    if (
      !isCrossSite &&
      activeSession.checkInLocation?.latitude &&
      activeSession.checkInLocation?.longitude &&
      resolvedSite.latitude &&
      resolvedSite.longitude
    ) {
      const dist = calculateDistance(
        activeSession.checkInLocation.latitude,
        activeSession.checkInLocation.longitude,
        resolvedSite.latitude,
        resolvedSite.longitude
      );
      if (dist > 300) {
        isCrossSite = true;
      }
    }

    activeSession.checkOutTime = checkOutTime;
    activeSession.checkOutTimestamp = now;
    activeSession.checkOutSiteId = resolvedSite.siteId;
    activeSession.checkOutSiteName = resolvedSite.siteName;
    activeSession.checkOutLocation = {
      latitude: resolvedSite.latitude,
      longitude: resolvedSite.longitude,
      address: resolvedSite.address,
    };
    activeSession.checkOutSelfie = selfieUrl;
    activeSession.durationMinutes = durationMinutes;
    activeSession.isCrossSite = isCrossSite;
    if (notes) {
      activeSession.notes = activeSession.notes ? `${activeSession.notes} | ${notes}` : notes;
    }

    recalculateDailyAttendanceSummary(attendance);
    await attendance.save();

    const remaining = Math.max(0, MAX_DAILY_SESSIONS - attendance.sessions.length);

    return res.json({
      success: true,
      data: attendance,
      message: isCrossSite
        ? `Cross-site Punch Out at ${resolvedSite.siteName} (In: ${activeSession.checkInSiteName}). ${remaining} site punch(es) remaining today.`
        : `Checked out from ${resolvedSite.siteName}. ${remaining} site punch(es) remaining today.`,
    });
  } catch (error) {
    next(error);
  }
};

// Offline Sync - Get Pending Actions
export const getPendingActions = async (_req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    // TODO: Implement actual pending actions from database
    // For now, return empty array
    return res.json({
      success: true,
      data: [],
    });
  } catch (error) {
    next(error);
  }
};

// Offline Sync - Upload Offline Data
export const uploadOfflineData = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;
    const { actions } = req.body;

    if (!Array.isArray(actions)) {
      throw new AppError('Actions array is required', 400, 'MISSING_ACTIONS');
    }

    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    const sorted = [...actions].sort(
      (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
    );
    const results: Array<{ id: string; status: 'synced' | 'skipped' | 'failed'; reason?: string }> = [];

    for (const action of sorted) {
      const at = new Date(action.timestamp);
      if (isNaN(at.getTime())) {
        results.push({ id: action.id, status: 'failed', reason: 'Invalid timestamp' });
        continue;
      }

      const date = new Date(at);
      date.setHours(0, 0, 0, 0);
      const time = at.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
      const location = { latitude: action.latitude, longitude: action.longitude, address: action.address };

      if (action.type === 'CHECK_IN') {
        const existing = await Attendance.findOne({ userId, date });
        if (existing) {
          results.push({ id: action.id, status: 'skipped', reason: 'Attendance already exists for this day' });
          continue;
        }
        await Attendance.create({
          userId,
          employeeId: user.employeeId,
          date,
          punchInTime: time,
          punchInLocation: location,
          punchInSelfie: action.selfie,
          status: 'Present',
          shiftId: user.shiftId,
          notes: 'Synced from offline queue',
        });
        results.push({ id: action.id, status: 'synced' });
      } else if (action.type === 'CHECK_OUT') {
        const attendance = await Attendance.findOne({
          userId,
          date,
          punchInTime: { $exists: true },
          punchOutTime: { $exists: false },
        }).sort({ createdAt: -1 });
        if (!attendance) {
          results.push({ id: action.id, status: 'failed', reason: 'No open check-in for this day' });
          continue;
        }
        const diffMs =
          new Date(`2000-01-01 ${time}`).getTime() - new Date(`2000-01-01 ${attendance.punchInTime}`).getTime();
        const totalHours = parseFloat((diffMs / (1000 * 60 * 60)).toFixed(2));
        attendance.punchOutTime = time;
        attendance.punchOutLocation = location;
        attendance.punchOutSelfie = action.selfie;
        attendance.totalHours = totalHours;
        if (totalHours > 9) {
          attendance.overtimeHours = parseFloat((totalHours - 9).toFixed(2));
        }
        await attendance.save();
        results.push({ id: action.id, status: 'synced' });
      } else {
        results.push({ id: action.id, status: 'failed', reason: `Unknown action type: ${action.type}` });
      }
    }

    return res.json({
      success: true,
      message: 'Offline data uploaded successfully',
      data: {
        processed: results.length,
        synced: results.filter(r => r.status === 'synced').length,
        skipped: results.filter(r => r.status === 'skipped').length,
        failed: results.filter(r => r.status === 'failed').length,
        results,
      },
    });
  } catch (error) {
    next(error);
  }
};

// Offline Sync - Get Last Sync Timestamp
export const getLastSyncTimestamp = async (_req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {

    // TODO: Implement actual last sync timestamp from database
    return res.json({
      success: true,
      data: {
        lastSync: new Date(),
      },
    });
  } catch (error) {
    next(error);
  }
};

// Offline Sync - Mark Sync Complete
export const markSyncComplete = async (_req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {

    // TODO: Implement actual sync completion marking
    
    return res.json({
      success: true,
      message: 'Sync marked as complete',
    });
  } catch (error) {
    next(error);
  }
};

// Offline Sync - Get Offline Data
export const getOfflineData = async (_req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {

    // TODO: Implement actual offline data retrieval
    // This would return data needed for offline mode (shifts, holidays, etc.)
    
    return res.json({
      success: true,
      data: {
        shifts: [],
        holidays: [],
        leaveTypes: [],
      },
    });
  } catch (error) {
    next(error);
  }
};

// Mobile Dashboard - Get Employee Dashboard
export const getEmployeeDashboard = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { userId } = req.params;

    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayAttendance = await Attendance.findOne({ userId, date: today });

    // Get this month's stats
    const startDate = new Date(today.getFullYear(), today.getMonth(), 1);
    const endDate = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    const monthlyAttendance = await Attendance.find({
      userId,
      date: { $gte: startDate, $lte: endDate },
    });

    const dashboard = {
      user: {
        name: (user as any).name || 'Unknown',
        email: user.email,
        employeeId: (user as any).employeeId,
        department: (user as any).department,
      },
      today: {
        status: todayAttendance?.status || 'Not Checked In',
        checkInTime: todayAttendance?.punchInTime || null,
        checkOutTime: todayAttendance?.punchOutTime || null,
        totalHours: todayAttendance?.totalHours || 0,
        isLate: todayAttendance?.isLate || false,
      },
      monthly: {
        presentDays: monthlyAttendance.filter(a => a.status === 'Present').length,
        absentDays: monthlyAttendance.filter(a => a.status === 'Absent').length,
        leaveDays: monthlyAttendance.filter(a => a.status === 'Leave').length,
        totalHours: monthlyAttendance.reduce((sum, a) => sum + (a.totalHours || 0), 0),
        totalOvertime: monthlyAttendance.reduce((sum, a) => sum + (parseFloat(a.overtimeHours?.toString() || '0')), 0),
      },
    };

    return res.json({
      success: true,
      data: dashboard,
    });
  } catch (error) {
    next(error);
  }
};

// Mobile Dashboard - Get HR Manager Dashboard
export const getHRManagerDashboard = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { userId } = req.params;

    const user = await User.findById(userId);
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayAttendance = await Attendance.find({ date: today });

    // Get this month's stats
    const startDate = new Date(today.getFullYear(), today.getMonth(), 1);
    const endDate = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    const monthlyAttendance = await Attendance.find({
      date: { $gte: startDate, $lte: endDate },
    });

    const dashboard = {
      today: {
        totalEmployees: await User.countDocuments({ role: 'employee' }),
        present: todayAttendance.filter(a => a.status === 'Present').length,
        absent: todayAttendance.filter(a => a.status === 'Absent').length,
        onLeave: todayAttendance.filter(a => a.status === 'Leave').length,
        late: todayAttendance.filter(a => a.isLate).length,
      },
      monthly: {
        presentDays: monthlyAttendance.filter(a => a.status === 'Present').length,
        absentDays: monthlyAttendance.filter(a => a.status === 'Absent').length,
        leaveDays: monthlyAttendance.filter(a => a.status === 'Leave').length,
      },
    };

    return res.json({
      success: true,
      data: dashboard,
    });
  } catch (error) {
    next(error);
  }
};

// Mobile Dashboard - Get Mobile Stats
export const getMobileStats = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { userId } = req.params;

    const today = new Date();
    today.setHours(0, 0, 0);
    const todayAttendance = await Attendance.findOne({ userId, date: today });

    const stats = {
      todayStatus: todayAttendance?.status || 'Not Checked In',
      checkInTime: todayAttendance?.punchInTime || null,
      checkOutTime: todayAttendance?.punchOutTime || null,
      workingHours: todayAttendance?.totalHours || 0,
      isLate: todayAttendance?.isLate || false,
    };

    return res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    next(error);
  }
};

// Mobile Attendance - Get Today Status (with multi-site sessions + 9AM-8PM office window)
export const getTodayStatus = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { userId } = req.params;
    const now = new Date();
    const { start, end } = getTodayBounds(now);
    const officeHours = getOfficeWindowInfo(now);

    const attendance = await Attendance.findOne({
      userId: String(userId),
      date: { $gte: start, $lte: end },
    });

    if (attendance) {
      backfillLegacySession(attendance);
    }

    const sessions = attendance?.sessions || [];
    const activeSession = [...sessions].reverse().find((s) => !s.checkOutTime) || null;
    const completedSessions = sessions.filter((s) => Boolean(s.checkOutTime)).length;
    const remainingSessions = Math.max(0, MAX_DAILY_SESSIONS - sessions.length);

    return res.json({
      success: true,
      data: attendance
        ? {
            ...attendance.toObject(),
            sessions,
            activeSession,
            completedSessions,
            remainingSessions,
            maxSessions: MAX_DAILY_SESSIONS,
            officeHours,
          }
        : {
            status: 'Not Checked In',
            punchInTime: null,
            punchOutTime: null,
            totalHours: 0,
            sessions: [],
            sessionsCount: 0,
            crossSiteCount: 0,
            sitesVisited: [],
            activeSession: null,
            completedSessions: 0,
            remainingSessions: MAX_DAILY_SESSIONS,
            maxSessions: MAX_DAILY_SESSIONS,
            officeHours,
          },
    });
  } catch (error) {
    next(error);
  }
};

// Mobile Attendance - Get Weekly Summary
export const getWeeklySummary = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { userId } = req.params;

    const today = new Date();
    const startOfWeek = new Date(today);
    startOfWeek.setDate(today.getDate() - today.getDay());
    startOfWeek.setHours(0, 0, 0, 0);

    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setDate(startOfWeek.getDate() + 6);
    endOfWeek.setHours(23, 59, 59, 999);

    const attendance = await Attendance.find({
      userId,
      date: { $gte: startOfWeek, $lte: endOfWeek },
    });

    const summary = {
      presentDays: attendance.filter(a => a.status === 'Present').length,
      absentDays: attendance.filter(a => a.status === 'Absent').length,
      leaveDays: attendance.filter(a => a.status === 'Leave').length,
      totalHours: attendance.reduce((sum, a) => sum + (a.totalHours || 0), 0),
      lateDays: attendance.filter(a => a.isLate).length,
    };

    return res.json({
      success: true,
      data: summary,
    });
  } catch (error) {
    next(error);
  }
};

// Mobile Attendance - Get Monthly Summary
export const getMonthlySummary = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { userId } = req.params;
    const { month, year } = req.query;

    const currentYear = year ? parseInt(year as string) : new Date().getFullYear();
    // Frontend sends 1-based month (January = 1). Convert to 0-based for Date constructor.
    const currentMonth = month ? parseInt(month as string) - 1 : new Date().getMonth();

    const startDate = new Date(currentYear, currentMonth, 1);
    const endDate = new Date(currentYear, currentMonth + 1, 0);

    const attendance = await Attendance.find({
      userId,
      date: { $gte: startDate, $lte: endDate },
    });

    const summary = {
      presentDays: attendance.filter(a => a.status === 'Present').length,
      absentDays: attendance.filter(a => a.status === 'Absent').length,
      leaveDays: attendance.filter(a => a.status === 'Leave').length,
      totalHours: attendance.reduce((sum, a) => sum + (a.totalHours || 0), 0),
      totalOvertime: attendance.reduce((sum, a) => sum + (parseFloat(a.overtimeHours?.toString() || '0')), 0),
      lateDays: attendance.filter(a => a.isLate).length,
    };

    return res.json({
      success: true,
      data: summary,
    });
  } catch (error) {
    next(error);
  }
};

// Mobile Leave - Get My Leave Balance
export const getMyLeaveBalance = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { userId } = req.params;
    const year = parseInt(req.query.year as string) || new Date().getFullYear();

    const { LeaveBalance } = require('../models/leave-balance.model');
    
    let leaveBalance = await LeaveBalance.findOne({ userId, year });

    if (!leaveBalance) {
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
      data: {
        ...leaveBalance.toObject(),
        totalAvailable: leaveBalance.casualLeave + leaveBalance.sickLeave + leaveBalance.earnedLeave,
      },
    });
  } catch (error) {
    next(error);
  }
};

// Mobile Leave - Get Upcoming Holidays
export const getUpcomingHolidays = async (_req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const holidays = await Holiday.find({ date: { $gte: today } }).sort({ date: 1 }).limit(10);

    return res.json({
      success: true,
      data: holidays,
    });
  } catch (error) {
    next(error);
  }
};

// Mobile Payslip - Get Recent Payslips (calculated from real User salary + Attendance records)
export const getRecentPayslips = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { userId } = req.params;
    const user = await User.findById(userId).select('salary salaryCurrency firstName lastName employeeId');
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    const monthlySummary = await Attendance.aggregate([
      { $match: { userId: user._id } },
      {
        $group: {
          _id: { year: { $year: '$date' }, month: { $month: '$date' } },
          daysPresent: {
            $sum: { $cond: [{ $in: ['$status', ['Present', 'Half Day']] }, 1, 0] },
          },
          totalHours: { $sum: { $ifNull: ['$totalHours', 0] } },
          lastDate: { $max: '$date' },
        },
      },
      { $sort: { '_id.year': -1, '_id.month': -1 } },
      { $limit: 12 },
    ]);

    const baseSalary = Number(user.salary || 0);
    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
    ];

    const payslips = monthlySummary.map((entry) => {
      const monthName = monthNames[(entry._id.month || 1) - 1] || 'Month';
      const year = entry._id.year;
      const workingDays = 26;
      const calculatedNet =
        baseSalary > 0
          ? Math.round((baseSalary / workingDays) * Math.min(entry.daysPresent, workingDays))
          : 0;

      return {
        _id: `${user._id}-${year}-${entry._id.month}`,
        month: `${monthName} ${year}`,
        year,
        monthNumber: entry._id.month,
        daysPresent: entry.daysPresent,
        totalHours: Number((entry.totalHours || 0).toFixed(1)),
        grossSalary: baseSalary,
        netSalary: calculatedNet.toLocaleString('en-IN'),
        currency: user.salaryCurrency || 'INR',
        issuedDate: new Date(entry.lastDate).toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        }),
      };
    });

    return res.json({
      success: true,
      data: payslips,
    });
  } catch (error) {
    next(error);
  }
};

// Mobile Payslip - Download Payslip PDF
export const downloadPayslipPDF = async (_req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    // TODO: Implement actual PDF download
    return res.json({
      success: true,
      message: 'PDF download endpoint',
    });
  } catch (error) {
    next(error);
  }
};

// Mobile Attendance - Get Detailed Attendance Records
export const getAttendanceRecords = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { userId } = req.params;
    const { month, year } = req.query;
    
    const selectedMonth = month ? parseInt(month as string) : new Date().getMonth() + 1;
    const selectedYear = year ? parseInt(year as string) : new Date().getFullYear();
    
    const startDate = new Date(selectedYear, selectedMonth - 1, 1);
    const endDate = new Date(selectedYear, selectedMonth, 0);
    endDate.setHours(23, 59, 59, 999);
    
    const attendanceRecords = await Attendance.find({
      userId,
      date: { $gte: startDate, $lte: endDate }
    }).sort({ date: -1, punchInTime: -1 });
    
    return res.json({
      success: true,
      data: attendanceRecords,
      message: 'Attendance records retrieved successfully',
    });
  } catch (error) {
    next(error);
  }
};
