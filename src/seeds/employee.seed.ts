import dotenv from 'dotenv';
import { User } from '../models/user.model';
import { Employee } from '../models/employee.model';
import { LeaveBalance } from '../models/leave-balance.model';
import { hashPassword } from '../utils/password.util';
import { connectDatabase } from '../config/database.config';

dotenv.config();

const EMPLOYEE_EMAIL = (process.env.EMPLOYEE_EMAIL || 'employee@coral-group.in').toLowerCase().trim();
const DEFAULT_PASSWORD = process.env.EMPLOYEE_PASSWORD || 'Employee@2026';

const seedEmployee = async () => {
  try {
    const connected = await connectDatabase();
    if (!connected) {
      console.error('Failed to connect to database. Aborting employee seed.');
      process.exit(1);
    }

    const hashedPassword = await hashPassword(DEFAULT_PASSWORD);
    let user = await User.findOne({ email: EMPLOYEE_EMAIL });
    const employeeId = user?.employeeId || 'CG-EMP-101';

    if (user) {
      console.log(`User ${EMPLOYEE_EMAIL} already exists. Updating role, status, and password...`);
      user.role = 'employee';
      user.isActive = true;
      user.password = hashedPassword;
      if (!user.salary) user.salary = 35000;
      if (!user.salaryCurrency) user.salaryCurrency = 'INR';
      await user.save();
    } else {
      console.log(`Creating new employee account for ${EMPLOYEE_EMAIL}...`);
      user = await User.create({
        email: EMPLOYEE_EMAIL,
        password: hashedPassword,
        role: 'employee',
        isActive: true,
        employeeId,
        employeeCode: 'CG-101',
        firstName: 'Demo',
        lastName: 'Employee',
        phone: '+91 9876543210',
        mobile: '+91 9876543210',
        designation: 'Field Executive',
        department: 'Operations',
        workType: 'On Field',
        employmentType: 'full-time',
        joiningDate: new Date(),
        salary: 35000,
        salaryCurrency: 'INR',
      });
    }

    const existingEmployee = await Employee.findOne({ email: EMPLOYEE_EMAIL });
    if (!existingEmployee) {
      await Employee.create({
        employeeId: user.employeeId,
        firstName: user.firstName || 'Demo',
        lastName: user.lastName || 'Employee',
        email: EMPLOYEE_EMAIL,
        phone: user.phone || '+91 9876543210',
        joiningDate: new Date(),
        status: 'Active',
        workType: 'On Field',
      });
    }

    const currentYear = new Date().getFullYear();
    await LeaveBalance.findOneAndUpdate(
      { employeeId: user.employeeId, year: currentYear },
      {
        $setOnInsert: {
          userId: user._id.toString(),
          employeeId: user.employeeId,
          year: currentYear,
          casualLeave: 12,
          sickLeave: 8,
          earnedLeave: 15,
          unpaidLeave: 0,
        },
      },
      { upsert: true, new: true }
    );

    console.log('\n=============================================');
    console.log('🎉 EMPLOYEE ACCOUNT READY (MOBILE + WEB)');
    console.log(`Email:       ${EMPLOYEE_EMAIL}`);
    console.log(`Role:        employee`);
    console.log(`Employee ID: ${user.employeeId}`);
    console.log(`Password:    ${DEFAULT_PASSWORD}`);
    console.log('=============================================\n');

    process.exit(0);
  } catch (error) {
    console.error('Error seeding employee:', error);
    process.exit(1);
  }
};

seedEmployee();
