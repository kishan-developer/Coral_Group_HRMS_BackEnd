import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { User } from '../../models/user.model';
import { Session } from '../../models/session.model';
import { Device } from '../../models/device.model';
import { OTP } from '../../models/otp.model';
import { LoginHistory } from '../../models/login-history.model';
import { AppError } from '../../middleware/error.middleware';
import {
  generateAccessToken,
  generateRefreshToken,
  verifyToken,
  generateOTP,
} from '../../utils/jwt.util';
import { hashPassword, comparePassword, validatePasswordStrength } from '../../utils/password.util';
import { parseDeviceInfo, getDeviceName } from '../../utils/device.util';
import {
  sendVerificationOTPEmail,
  sendPasswordResetOTPEmail,
  sendLoginSuccessEmail,
  sendPasswordResetSuccessEmail,
} from '../../utils/email.utils';

const getOtpExpiryMs = (): number => {
  const minutes = parseInt(process.env.OTP_EXPIRY_MINUTES || '15', 10);
  return (isNaN(minutes) || minutes <= 0 ? 15 : minutes) * 60 * 1000;
};

const findUserByEmailCaseInsensitive = (email: string) => {
  const cleanEmail = email.toLowerCase().trim();
  const escaped = cleanEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return User.findOne({
    email: {
      $regex: `^${escaped}$`,
      $options: 'i',
    },
  });
};

// Register - Step 1: Send OTP to email without creating user
export const register = async (req: Request, res: Response, next: NextFunction) => {
  try {
    console.log('[BACKEND AUTH] === REGISTER STEP 1 REQUEST ===');
    console.log('[BACKEND AUTH] Body:', { ...req.body, password: '[REDACTED]', confirmPassword: '[REDACTED]' });
    
    const { firstName, lastName, email, phone, password, confirmPassword, role } = req.body;

    if (!email || !password) {
      console.log('[BACKEND AUTH] Registration failed: Missing email or password');
      throw new AppError('Email and password are required', 400, 'MISSING_FIELDS');
    }

    const cleanEmail = email.toLowerCase().trim();

    // Validate passwords match
    if (password !== confirmPassword) {
      console.log('[BACKEND AUTH] Registration failed: Passwords do not match');
      throw new AppError('Passwords do not match', 400, 'PASSWORD_MISMATCH');
    }

    // Validate password strength
    const passwordValidation = validatePasswordStrength(password);
    if (!passwordValidation.isValid) {
      console.log('[BACKEND AUTH] Registration failed: Weak password', passwordValidation.errors);
      throw new AppError(passwordValidation.errors.join(', '), 400, 'WEAK_PASSWORD');
    }

    // Check if user already exists
    const existingUser = await findUserByEmailCaseInsensitive(cleanEmail);
    if (existingUser) {
      console.log(`[BACKEND AUTH] Registration failed: User with email ${cleanEmail} already exists`);
      throw new AppError('User with this email already exists', 400, 'USER_EXISTS');
    }

    // Clear any previous unverified registration OTPs for this email
    await OTP.deleteMany({
      type: 'registration',
      'metadata.email': cleanEmail,
      isVerified: false,
    });

    // Generate OTP for email verification
    const otp = generateOTP();
    console.log(`[BACKEND AUTH] Generated Registration OTP for ${cleanEmail}: ${otp}`);

    const derivedFirstName = firstName || cleanEmail.split('@')[0] || 'User';
    const derivedLastName = lastName || '';
    const derivedPhone = phone || '';

    // Store OTP with registration data (temporary)
    await OTP.create({
      type: 'registration',
      otp,
      expiresAt: new Date(Date.now() + getOtpExpiryMs()),
      metadata: {
        firstName: derivedFirstName,
        lastName: derivedLastName,
        email: cleanEmail,
        phone: derivedPhone,
        password, // Will be hashed after verification
        role: role || 'employee',
      },
      ipAddress: req.ip,
    });

    // Send OTP email
    try {
      await sendVerificationOTPEmail(cleanEmail, otp);
      console.log(`[BACKEND AUTH] Verification OTP email sent successfully to ${cleanEmail}`);
    } catch (emailErr: any) {
      console.error('[BACKEND AUTH] Failed to send verification OTP email:', emailErr?.message || emailErr);
      throw new AppError(
        `Failed to send OTP email (${emailErr?.message || 'SMTP error'}). Please check email configuration and try again.`,
        502,
        'EMAIL_SEND_FAILED'
      );
    }

    res.status(200).json({
      success: true,
      message: 'OTP sent to your email. Please verify to complete registration.',
      data: {
        email: cleanEmail,
      },
    });
  } catch (error) {
    console.error('[BACKEND AUTH] Register Step 1 Error:', error);
    next(error);
  }
};

// Complete Registration - Step 2: Verify OTP and create user
export const completeRegistration = async (req: Request, res: Response, next: NextFunction) => {
  try {
    console.log('[BACKEND AUTH] === COMPLETE REGISTRATION STEP 2 REQUEST ===');
    console.log('[BACKEND AUTH] Body:', { email: req.body.email, otp: req.body.otp });

    const { email, otp } = req.body;

    if (!email || !otp) {
      console.log('[BACKEND AUTH] Complete registration failed: Missing email or OTP');
      throw new AppError('Email and OTP are required', 400, 'MISSING_FIELDS');
    }

    const cleanEmail = email.toLowerCase().trim();

    // Find valid OTP for registration
    const otpRecord = await OTP.findOne({
      type: 'registration',
      'metadata.email': cleanEmail,
      otp: String(otp).trim(),
      isVerified: false,
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });

    if (!otpRecord) {
      console.log(`[BACKEND AUTH] Registration OTP verification failed: Invalid or expired OTP for ${cleanEmail}`);
      throw new AppError('Invalid or expired OTP', 400, 'INVALID_OTP');
    }

    if (!otpRecord.metadata?.password) {
      throw new AppError('Registration session expired. Please register again.', 400, 'REGISTRATION_EXPIRED');
    }

    // Check if user already exists
    const existingUser = await findUserByEmailCaseInsensitive(cleanEmail);
    if (existingUser) {
      console.log(`[BACKEND AUTH] Registration completion failed: User with email ${cleanEmail} already exists`);
      throw new AppError('User with this email already exists', 400, 'USER_EXISTS');
    }

    // Hash password
    const hashedPassword = await hashPassword(otpRecord.metadata.password);

    // Generate employee ID in CG-XXXX format - simple sequential approach
    let employeeId: string;
    let nextNumber = 1;
    const maxAttempts = 1000;

    while (nextNumber <= maxAttempts) {
      employeeId = `CG-${nextNumber.toString().padStart(4, '0')}`;

      try {
        // Try to create user with this ID
        const user = await User.create({
          firstName: otpRecord.metadata.firstName || cleanEmail.split('@')[0] || 'User',
          lastName: otpRecord.metadata.lastName || '',
          email: cleanEmail,
          phone: otpRecord.metadata.phone || '',
          password: hashedPassword,
          role: otpRecord.metadata.role || 'employee',
          employeeId,
          isActive: true,
        });

        console.log(`[BACKEND AUTH] User created successfully: ID=${user._id}, Email=${user.email}, EmployeeID=${user.employeeId}`);

        // Mark OTP as verified
        otpRecord.isVerified = true;
        otpRecord.userId = user._id;
        await otpRecord.save();

        // Generate tokens
        const payload = {
          userId: user._id.toString(),
          email: user.email,
          role: user.role,
        };
        const accessToken = generateAccessToken(payload);
        const refreshToken = generateRefreshToken(payload);

        // Create session
        await Session.create({
          userId: user._id,
          token: accessToken,
          refreshToken,
          deviceInfo: parseDeviceInfo(req.get('user-agent') || ''),
          ipAddress: req.ip,
          isActive: true,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
        });

        console.log('[BACKEND AUTH] Session created and tokens issued for new user');

        res.status(201).json({
          success: true,
          message: 'Registration completed successfully',
          data: {
            user: {
              id: user._id,
              email: user.email,
              role: user.role,
            },
            accessToken,
            refreshToken,
          },
        });
        return; // Success
      } catch (createError: any) {
        // If duplicate key error, try next number
        if (createError.code === 11000 && createError.keyPattern?.employeeId) {
          console.log(`Employee ID ${employeeId} exists, trying next...`);
          nextNumber++;
          continue;
        }
        throw createError; // Re-throw other errors
      }
    }

    throw new AppError('Unable to generate unique employee ID. Please contact support.', 500, 'ID_GENERATION_FAILED');
  } catch (error) {
    console.error('[BACKEND AUTH] Complete Registration Error:', error);
    next(error);
  }
};

// Login
export const login = async (req: Request, res: Response, next: NextFunction) => {
  try {
    console.log('[BACKEND AUTH] === LOGIN REQUEST ===');
    console.log('[BACKEND AUTH] Body:', { email: req.body.email, rememberMe: req.body.rememberMe });

    const { email, password, rememberMe } = req.body;
    if (!email || !password) {
      console.log('[BACKEND AUTH] Login failed: Missing email or password');
      throw new AppError('Email and password are required', 400, 'MISSING_FIELDS');
    }

    const cleanEmail = email.toLowerCase().trim();
    const ipAddress = req.ip || req.socket.remoteAddress || 'unknown';
    const userAgent = req.headers['user-agent'] || 'unknown';

    // Find user
    const user = await findUserByEmailCaseInsensitive(cleanEmail);
    if (!user) {
      console.log(`[BACKEND AUTH] Login failed: User with email ${cleanEmail} not found`);
      await LoginHistory.create({
        userId: new mongoose.Types.ObjectId(),
        email: cleanEmail,
        status: 'failed',
        failureReason: 'User not found',
        ipAddress,
        deviceInfo: parseDeviceInfo(userAgent),
      });
      throw new AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
    }

    // Check if user is active
    if (!user.isActive) {
      console.log(`[BACKEND AUTH] Login failed: User account ${cleanEmail} is inactive`);
      await LoginHistory.create({
        userId: user._id,
        email: cleanEmail,
        status: 'failed',
        failureReason: 'Account not active',
        ipAddress,
        deviceInfo: parseDeviceInfo(userAgent),
      });
      throw new AppError('Account is not active. Please verify your email or contact support.', 401, 'ACCOUNT_INACTIVE');
    }

    // Verify password
    const isPasswordValid = await comparePassword(password, user.password);
    if (!isPasswordValid) {
      console.log(`[BACKEND AUTH] Login failed: Invalid password for ${cleanEmail}`);
      throw new AppError('Invalid credentials', 401, 'INVALID_CREDENTIALS');
    }

    // Generate tokens
    const payload = {
      userId: user._id.toString(),
      email: user.email,
      role: user.role,
      employeeId: user.employeeId ? user.employeeId.toString() : undefined,
    };
    const accessToken = generateAccessToken(payload);
    const refreshToken = generateRefreshToken(payload);

    // Parse device info
    const deviceInfo = parseDeviceInfo(userAgent);

    // Create session
    const sessionExpiry = rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
    const session = await Session.create({
      userId: user._id,
      token: accessToken,
      refreshToken,
      deviceInfo,
      ipAddress,
      isActive: true,
      expiresAt: new Date(Date.now() + sessionExpiry),
    });

    // Update or create device record
    const deviceName = getDeviceName(deviceInfo);
    await Device.findOneAndUpdate(
      {
        userId: user._id,
        userAgent,
      },
      {
        name: deviceName,
        deviceType: deviceInfo.device,
        browser: deviceInfo.browser,
        os: deviceInfo.os,
        userAgent,
        ipAddress,
        lastUsed: new Date(),
      },
      { upsert: true, new: true }
    );

    // Update last login safely without triggering full document validation on legacy user fields
    await User.updateOne({ _id: user._id }, { $set: { lastLogin: new Date() } });

    // Log successful login
    await LoginHistory.create({
      userId: user._id,
      email: cleanEmail,
      status: 'success',
      ipAddress,
      deviceInfo,
      sessionId: session._id,
    });

    // Send security notification email asynchronously
    (async () => {
      try {
        const userName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email;
        const deviceString = `${deviceInfo.browser || 'Browser'} on ${deviceInfo.os || 'Device'} (${deviceInfo.device || 'Desktop'})`;
        const loginTimeStr = new Date().toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
          dateStyle: 'full',
          timeStyle: 'medium',
        });
        await sendLoginSuccessEmail(user.email, userName, ipAddress, deviceString, loginTimeStr);
      } catch (err) {
        console.error('[BACKEND AUTH] Failed to send login notification email:', err);
      }
    })();

    console.log('=== USER LOGIN SUCCESS ===');
    console.log('User ID:', user._id.toString());
    console.log('Email:', user.email);
    console.log('Role:', user.role);
    console.log('Employee ID:', user.employeeId || 'N/A');
    console.log('Is Active:', user.isActive);
    console.log('Last Login:', user.lastLogin);
    console.log('Login Time:', new Date().toISOString());
    console.log('IP Address:', ipAddress);
    console.log('==========================');

    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      path: '/',
      maxAge: rememberMe ? 30 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000,
    });

    res.status(200).json({
      success: true,
      message: 'Login successful',
      data: {
        accessToken,
        refreshToken, // Included for mobile clients (web uses the HTTP-only cookie above)
        user: {
          id: user._id,
          email: user.email,
          role: user.role,
          employeeId: user.employeeId,
          firstName: user.firstName,
          lastName: user.lastName,
        },
      },
    });
  } catch (error) {
    console.error('[BACKEND AUTH] Login Error:', error);
    next(error);
  }
};

// Logout
export const logout = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId } = req.body;

    await Session.updateMany(
      { userId, isActive: true },
      { isActive: false }
    );

    res.clearCookie('refreshToken', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      path: '/',
    });

    res.status(200).json({
      success: true,
      message: 'Logout successful',
    });
  } catch (error) {
    next(error);
  }
};

// Refresh Token
export const refreshToken = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Accept from cookie (web) or request body (mobile)
    const refreshToken = req.cookies?.refreshToken || req.body?.refreshToken;

    if (!refreshToken) {
      throw new AppError('Refresh token not found', 401, 'NO_REFRESH_TOKEN');
    }

    const payload = verifyToken(refreshToken);

    const session = await Session.findOne({
      refreshToken,
      isActive: true,
      expiresAt: { $gt: new Date() },
    });

    if (!session) {
      throw new AppError('Invalid or expired refresh token', 401, 'INVALID_REFRESH_TOKEN');
    }

    const newAccessToken = generateAccessToken({
      userId: payload.userId,
      email: payload.email,
      role: payload.role,
    });

    session.token = newAccessToken;
    session.lastActivity = new Date();
    await session.save();

    res.status(200).json({
      success: true,
      data: {
        accessToken: newAccessToken,
      },
    });
  } catch (error) {
    next(error);
  }
};

// Verify Email OTP
export const verifyEmailOTP = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId, email, otp } = req.body;

    let filter: any = {
      type: 'email_verification',
      otp: String(otp).trim(),
      isVerified: false,
      expiresAt: { $gt: new Date() },
    };

    if (userId) {
      filter.userId = userId;
    } else if (email) {
      filter['metadata.email'] = email.toLowerCase().trim();
    }

    const otpRecord = await OTP.findOne(filter).sort({ createdAt: -1 });

    if (!otpRecord) {
      throw new AppError('Invalid or expired OTP', 400, 'INVALID_OTP');
    }

    otpRecord.isVerified = true;
    await otpRecord.save();

    if (userId) {
      await User.findByIdAndUpdate(userId, { isActive: true });
    }

    res.status(200).json({
      success: true,
      message: 'Email verified successfully. You can now login.',
    });
  } catch (error) {
    next(error);
  }
};

// Unified Reset Password Controller (Handles sending OTP & resetting password)
export const resetPassword = async (req: Request, res: Response, next: NextFunction) => {
  try {
    console.log('[BACKEND AUTH] === RESET PASSWORD REQUEST ===');
    console.log('[BACKEND AUTH] Body:', { email: req.body.email, hasOtp: !!req.body.otp, action: req.body.action });

    const { email, newPassword, confirmPassword, action } = req.body;
    const rawOtp = req.body.otp;

    if (!email || typeof email !== 'string') {
      console.log('[BACKEND AUTH] Reset Password failed: Missing email');
      throw new AppError('Email is required', 400, 'MISSING_EMAIL');
    }

    const cleanEmail = email.toLowerCase().trim();
    const otp = rawOtp ? String(rawOtp).trim() : undefined;

    // 1. If OTP or newPassword is not supplied (or action is explicitly set to send OTP), generate & dispatch OTP
    if (!otp || !newPassword || action === 'request_otp' || action === 'send_otp') {
      console.log(`[BACKEND AUTH] Processing OTP request for email: ${cleanEmail}`);
      const user = await User.findOne({
        email: {
          $regex: '^' + cleanEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$',
          $options: 'i',
        },
      });

      if (!user) {
        console.log(`[BACKEND AUTH] Reset Password OTP: No user found for ${cleanEmail}`);
        throw new AppError(
          'No account found with this email address. Please check the email or sign up.',
          404,
          'USER_NOT_FOUND'
        );
      }

      // Delete any previous unverified password reset OTPs for this user
      await OTP.deleteMany({
        userId: user._id,
        type: 'password_reset',
        isVerified: false,
      });

      const generatedOtp = generateOTP();
      console.log(`[BACKEND AUTH] Generated Password Reset OTP for ${cleanEmail}: ${generatedOtp}`);

      await OTP.create({
        userId: user._id,
        type: 'password_reset',
        otp: generatedOtp,
        expiresAt: new Date(Date.now() + getOtpExpiryMs()),
      });

      try {
        await sendPasswordResetOTPEmail(user.email, generatedOtp);
        console.log(`[BACKEND AUTH] Password Reset OTP email dispatched to ${user.email}`);
      } catch (emailErr: any) {
        console.error('[BACKEND AUTH] Failed to send password reset OTP email:', emailErr?.message || emailErr);
        throw new AppError(
          `Failed to send password reset OTP email (${emailErr?.message || 'SMTP error'}). Please try again.`,
          502,
          'EMAIL_SEND_FAILED'
        );
      }

      return res.status(200).json({
        success: true,
        message: `Password reset OTP sent to ${user.email}. Please check your inbox and spam folder.`,
      });
    }

    // 2. Perform Password Reset using OTP
    console.log(`[BACKEND AUTH] Attempting password reset execution for ${cleanEmail} with OTP: ${otp}`);
    if (newPassword !== confirmPassword) {
      console.log('[BACKEND AUTH] Password reset failed: Passwords do not match');
      throw new AppError('Passwords do not match', 400, 'PASSWORD_MISMATCH');
    }

    const passwordValidation = validatePasswordStrength(newPassword);
    if (!passwordValidation.isValid) {
      console.log('[BACKEND AUTH] Password reset failed: Weak password');
      throw new AppError(passwordValidation.errors.join(', '), 400, 'WEAK_PASSWORD');
    }

    const user = await User.findOne({
      email: {
        $regex: '^' + cleanEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$',
        $options: 'i',
      },
    });

    if (!user) {
      console.log(`[BACKEND AUTH] Password reset execution failed: User not found for ${cleanEmail}`);
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    const otpRecord = await OTP.findOne({
      userId: user._id,
      type: 'password_reset',
      otp,
      isVerified: false,
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });

    if (!otpRecord) {
      console.log(`[BACKEND AUTH] Password reset failed: Invalid or expired OTP (${otp}) for user ${cleanEmail}`);
      throw new AppError('Invalid or expired OTP', 400, 'INVALID_OTP');
    }

    otpRecord.isVerified = true;
    await otpRecord.save();

    const hashedPassword = await hashPassword(newPassword);

    // Update password safely without failing full document validation on legacy users
    await User.updateOne({ _id: user._id }, { $set: { password: hashedPassword } });

    await Session.updateMany(
      { userId: user._id, isActive: true },
      { isActive: false }
    );

    console.log(`[BACKEND AUTH] Password reset successful for user ID ${user._id} (${user.email})`);

    // Send password reset success email asynchronously
    (async () => {
      try {
        const resetTimeStr = new Date().toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
          dateStyle: 'full',
          timeStyle: 'medium',
        });
        await sendPasswordResetSuccessEmail(user.email, resetTimeStr);
      } catch (err) {
        console.error('[BACKEND AUTH] Failed to send password reset success email:', err);
      }
    })();

    return res.status(200).json({
      success: true,
      message: 'Password reset successful. Please login with your new password.',
    });

  } catch (error) {
    console.error('[BACKEND AUTH] Reset Password Error:', error);
    return next(error);
  }
};


// Resend OTP for Registration, Verification, or Password Reset
export const resendOTP = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    console.log('[BACKEND AUTH] === RESEND OTP REQUEST ===');
    console.log('[BACKEND AUTH] Body:', {
      email: req.body.email,
      userId: req.body.userId,
      type: req.body.type,
      hasPassword: Boolean(req.body.password),
    });

    const { email, userId, type, password, role, firstName, lastName, phone } = req.body;
    const targetEmail = typeof email === 'string' ? email.toLowerCase().trim() : '';

    // 1. Handle Registration OTP resend (before user document exists)
    if (type === 'registration') {
      if (!targetEmail) {
        console.log('[BACKEND AUTH] Resend OTP failed: Missing email for registration');
        throw new AppError('Email is required to resend registration OTP', 400, 'MISSING_EMAIL');
      }

      // Prevent resending registration OTP if user is already registered
      const existingUser = await findUserByEmailCaseInsensitive(targetEmail);
      if (existingUser) {
        throw new AppError('User with this email already exists. Please sign in.', 400, 'USER_EXISTS');
      }

      // Find previous OTP metadata so password/profile details are preserved
      const lastOtp = await OTP.findOne({
        type: 'registration',
        'metadata.email': targetEmail,
      }).sort({ createdAt: -1 });

      const preservedMetadata = lastOtp?.metadata?.password
        ? lastOtp.metadata
        : password
          ? {
              firstName: firstName || targetEmail.split('@')[0] || 'User',
              lastName: lastName || '',
              email: targetEmail,
              phone: phone || '',
              password,
              role: role || 'employee',
            }
          : null;

      if (!preservedMetadata) {
        console.log(`[BACKEND AUTH] Resend Registration OTP failed: No pending registration metadata for ${targetEmail}`);
        throw new AppError(
          'Registration session expired. Please go back and submit the registration form again.',
          400,
          'REGISTRATION_EXPIRED'
        );
      }

      // Delete older unverified registration OTPs
      await OTP.deleteMany({
        type: 'registration',
        'metadata.email': targetEmail,
        isVerified: false,
      });

      const otp = generateOTP();
      console.log(`[BACKEND AUTH] Resent Registration OTP for ${targetEmail}: ${otp}`);

      await OTP.create({
        type: 'registration',
        otp,
        expiresAt: new Date(Date.now() + getOtpExpiryMs()),
        metadata: preservedMetadata,
        ipAddress: req.ip,
      });

      await sendVerificationOTPEmail(targetEmail, otp);

      return res.status(200).json({
        success: true,
        message: `New verification OTP sent successfully to ${targetEmail}`,
      });
    }

    // 2. Handle Password Reset OTP resend
    if (type === 'password_reset') {
      let targetUser = null;
      if (userId) {
        targetUser = await User.findById(userId);
      } else if (targetEmail) {
        targetUser = await findUserByEmailCaseInsensitive(targetEmail);
      } else {
        throw new AppError('Email is required to resend password reset OTP', 400, 'MISSING_EMAIL');
      }

      if (!targetUser) {
        console.log(`[BACKEND AUTH] Resend Password Reset OTP: User not found for email ${targetEmail}`);
        throw new AppError(
          'No account found with this email address. Please check the email or sign up.',
          404,
          'USER_NOT_FOUND'
        );
      }

      await OTP.deleteMany({
        userId: targetUser._id,
        type: 'password_reset',
        isVerified: false,
      });

      const otp = generateOTP();
      console.log(`[BACKEND AUTH] Resent Password Reset OTP for ${targetUser.email}: ${otp}`);

      await OTP.create({
        userId: targetUser._id,
        type: 'password_reset',
        otp,
        expiresAt: new Date(Date.now() + getOtpExpiryMs()),
      });

      try {
        await sendPasswordResetOTPEmail(targetUser.email, otp);
      } catch (emailErr: any) {
        console.error('[BACKEND AUTH] Failed to resend password reset OTP email:', emailErr?.message || emailErr);
        throw new AppError(
          `Failed to send OTP email (${emailErr?.message || 'SMTP error'}). Please try again.`,
          502,
          'EMAIL_SEND_FAILED'
        );
      }

      return res.status(200).json({
        success: true,
        message: `New password reset OTP sent successfully to ${targetUser.email}`,
      });
    }

    // 3. Handle User-bound Email Verification OTP resend
    let targetUser = null;
    if (userId && mongoose.Types.ObjectId.isValid(userId)) {
      targetUser = await User.findById(userId);
    }
    if (!targetUser && targetEmail) {
      targetUser = await findUserByEmailCaseInsensitive(targetEmail);
    }

    if (!targetUser) {
      throw new AppError('User not found for OTP resend', 404, 'USER_NOT_FOUND');
    }

    const otpType = type || 'email_verification';

    await OTP.deleteMany({
      userId: targetUser._id,
      type: otpType,
      isVerified: false,
    });

    const otp = generateOTP();
    console.log(`[BACKEND AUTH] Resent ${otpType} OTP for ${targetUser.email}: ${otp}`);

    await OTP.create({
      userId: targetUser._id,
      type: otpType,
      otp,
      expiresAt: new Date(Date.now() + getOtpExpiryMs()),
      metadata: { email: targetUser.email.toLowerCase().trim() },
      ipAddress: req.ip,
    });

    await sendVerificationOTPEmail(targetUser.email, otp);

    return res.status(200).json({
      success: true,
      message: `New OTP sent successfully to ${targetUser.email}`,
    });
  } catch (error) {
    console.error('[BACKEND AUTH] Resend OTP Error:', error);
    next(error);
  }
};

// Change Password (Authenticated User — uses same password strength rules as Register/Reset)
export const changePassword = async (req: Request, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = (req as any).userId;
    const { currentPassword, newPassword } = req.body;

    if (!userId) {
      throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    }
    if (!currentPassword || !newPassword) {
      throw new AppError('Current password and new password are required', 400, 'MISSING_FIELDS');
    }

    const passwordValidation = validatePasswordStrength(newPassword);
    if (!passwordValidation.isValid) {
      throw new AppError(passwordValidation.errors.join(', '), 400, 'WEAK_PASSWORD');
    }

    const user = await User.findById(userId).select('+password');
    if (!user) {
      throw new AppError('User not found', 404, 'USER_NOT_FOUND');
    }

    const isCurrentValid = await comparePassword(currentPassword, user.password);
    if (!isCurrentValid) {
      throw new AppError('Current password is incorrect', 400, 'INVALID_CURRENT_PASSWORD');
    }

    const isSameAsOld = await comparePassword(newPassword, user.password);
    if (isSameAsOld) {
      throw new AppError('New password must be different from your current password', 400, 'SAME_PASSWORD');
    }

    const hashedPassword = await hashPassword(newPassword);
    await User.updateOne({ _id: user._id }, { $set: { password: hashedPassword } });

    return res.status(200).json({
      success: true,
      message: 'Password updated successfully!',
    });
  } catch (error) {
    console.error('[BACKEND AUTH] Change Password Error:', error);
    next(error);
  }
};

