import { Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { Task, ITaskChecklistItem } from '../models/task.model';
import { User } from '../models/user.model';
import { AuthRequest } from '../middleware/auth.middleware';
import { AppError } from '../middleware/error.middleware';

const computeChecklistProgress = (checklist: ITaskChecklistItem[] = [], status: string, fallback = 0): number => {
  if (status === 'completed') return 100;
  if (checklist.length > 0) {
    const done = checklist.filter((item) => item.completed).length;
    return Math.round((done / checklist.length) * 100);
  }
  return Math.max(0, Math.min(100, Number(fallback) || 0));
};

const getUserDisplayName = (u: any) =>
  `${u?.firstName || ''} ${u?.lastName || ''}`.trim() || u?.email?.split('@')[0] || 'User';

// GET /api/v1/tasks/assignees - Role-aware list of active users for task assignment
export const getTaskAssignees = async (req: AuthRequest, res: Response, next: NextFunction): Promise<any> => {
  try {
    const role = req.role || 'employee';
    const userId = req.userId;

    const filter: any = { isActive: true };
    if (role === 'employee' && userId && mongoose.isValidObjectId(userId)) {
      filter._id = new mongoose.Types.ObjectId(userId);
    } else if (role === 'accounts') {
      filter.role = { $in: ['accounts', 'employee', 'hr_manager'] };
    } else if (role === 'support') {
      filter.role = { $in: ['support', 'employee', 'hr_manager'] };
    }

    const users = await User.find(filter)
      .select('_id firstName lastName email role department designation employeeId')
      .sort({ firstName: 1, email: 1 })
      .limit(200)
      .lean();

    const data = users.map((u: any) => ({
      id: u._id.toString(),
      name: getUserDisplayName(u),
      email: u.email,
      role: u.role,
      department: u.department || '',
      designation: u.designation || '',
      employeeId: u.employeeId || '',
    }));

    return res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

// GET /api/v1/tasks - List tasks with role-wise visibility, filters, calendar date ranges & summary KPIs
export const getTasks = async (req: AuthRequest, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = req.userId;
    const role = req.role || 'employee';
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const {
      status,
      priority,
      category,
      targetRole,
      assigneeId,
      search,
      startDate,
      endDate,
      scope,
    } = req.query as Record<string, string | undefined>;

    const userObjectId = mongoose.isValidObjectId(userId)
      ? new mongoose.Types.ObjectId(userId)
      : undefined;

    const query: any = {};

    // Role-wise visibility scoping
    if (role === 'superadmin') {
      if (scope === 'my' && userObjectId) {
        query.$or = [{ assignedTo: userObjectId }, { createdBy: userObjectId }];
      }
      if (targetRole && targetRole !== 'all') {
        query.targetRole = targetRole;
      }
    } else if (role === 'hr_manager') {
      if (scope === 'my' && userObjectId) {
        query.assignedTo = userObjectId;
      } else if (scope === 'created' && userObjectId) {
        query.createdBy = userObjectId;
      } else {
        query.$or = [
          { targetRole: { $in: ['hr_manager', 'employee', 'all'] } },
          { category: { $in: ['hr', 'operations', 'general', 'meeting'] } },
          ...(userObjectId ? [{ assignedTo: userObjectId }, { createdBy: userObjectId }] : []),
        ];
      }
    } else if (role === 'accounts') {
      if (scope === 'my' && userObjectId) {
        query.assignedTo = userObjectId;
      } else if (scope === 'created' && userObjectId) {
        query.createdBy = userObjectId;
      } else {
        query.$or = [
          { targetRole: { $in: ['accounts', 'all'] } },
          { category: { $in: ['payroll', 'compliance'] } },
          ...(userObjectId ? [{ assignedTo: userObjectId }, { createdBy: userObjectId }] : []),
        ];
      }
    } else if (role === 'support') {
      if (scope === 'my' && userObjectId) {
        query.assignedTo = userObjectId;
      } else if (scope === 'created' && userObjectId) {
        query.createdBy = userObjectId;
      } else {
        query.$or = [
          { targetRole: { $in: ['support', 'all'] } },
          { category: 'support' },
          ...(userObjectId ? [{ assignedTo: userObjectId }, { createdBy: userObjectId }] : []),
        ];
      }
    } else {
      // employee: sees tasks assigned to them, created by them, or broadcast to all
      query.$or = [
        ...(userObjectId ? [{ assignedTo: userObjectId }, { createdBy: userObjectId }] : []),
        { targetRole: 'all' },
      ];
    }

    if (status && status !== 'all') query.status = status;
    if (priority && priority !== 'all') query.priority = priority;
    if (category && category !== 'all') query.category = category;
    if (assigneeId && assigneeId !== 'all' && mongoose.isValidObjectId(assigneeId)) {
      query.assignedTo = new mongoose.Types.ObjectId(assigneeId);
    }

    if (startDate || endDate) {
      query.dueDate = {};
      if (startDate) query.dueDate.$gte = new Date(startDate);
      if (endDate) query.dueDate.$lte = new Date(endDate);
    }

    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      const searchCond = {
        $or: [
          { title: regex },
          { description: regex },
          { assigneeName: regex },
          { department: regex },
          { tags: regex },
        ],
      };
      if (query.$or) {
        query.$and = [{ $or: query.$or }, searchCond];
        delete query.$or;
      } else {
        Object.assign(query, searchCond);
      }
    }

    const tasks = await Task.find(query).sort({ dueDate: 1, createdAt: -1 }).lean();

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    const summary = {
      total: tasks.length,
      todo: tasks.filter((t) => t.status === 'todo').length,
      inProgress: tasks.filter((t) => t.status === 'in_progress').length,
      inReview: tasks.filter((t) => t.status === 'in_review').length,
      completed: tasks.filter((t) => t.status === 'completed').length,
      blocked: tasks.filter((t) => t.status === 'blocked').length,
      overdue: tasks.filter(
        (t) => t.status !== 'completed' && t.dueDate && new Date(t.dueDate) < todayStart
      ).length,
      dueToday: tasks.filter(
        (t) =>
          t.status !== 'completed' &&
          t.dueDate &&
          new Date(t.dueDate) >= todayStart &&
          new Date(t.dueDate) <= todayEnd
      ).length,
      completionRate:
        tasks.length > 0
          ? Math.round((tasks.filter((t) => t.status === 'completed').length / tasks.length) * 100)
          : 0,
    };

    return res.status(200).json({
      success: true,
      data: {
        tasks,
        summary,
      },
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/v1/tasks - Create new task
export const createTask = async (req: AuthRequest, res: Response, next: NextFunction): Promise<any> => {
  try {
    const userId = req.userId;
    const role = req.role || 'employee';
    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');

    const {
      title,
      description,
      status = 'todo',
      priority = 'medium',
      category,
      targetRole,
      department,
      startDate,
      dueDate,
      assignedTo,
      tags,
      checklist,
      estimatedHours,
      recurrence = 'none',
    } = req.body;

    if (!title || !String(title).trim()) {
      throw new AppError('Task title is required', 400, 'MISSING_TITLE');
    }
    if (!dueDate) {
      throw new AppError('Due date is required', 400, 'MISSING_DUE_DATE');
    }

    const creator = await User.findById(userId).select('firstName lastName email role department').lean();
    const creatorName = getUserDisplayName(creator);

    // Employees can only assign tasks to themselves
    const resolvedAssigneeId =
      role === 'employee'
        ? userId
        : assignedTo && mongoose.isValidObjectId(assignedTo)
        ? assignedTo
        : userId;

    const assignee = await User.findById(resolvedAssigneeId)
      .select('firstName lastName email role department')
      .lean();

    const defaultCategory =
      category ||
      (role === 'hr_manager'
        ? 'hr'
        : role === 'accounts'
        ? 'payroll'
        : role === 'support'
        ? 'support'
        : 'general');

    const resolvedTargetRole =
      role === 'employee'
        ? 'employee'
        : targetRole || (assignee?.role as any) || role;

    const cleanChecklist: ITaskChecklistItem[] = Array.isArray(checklist)
      ? checklist
          .filter((item: any) => item?.title && String(item.title).trim())
          .map((item: any) => ({
            title: String(item.title).trim(),
            completed: Boolean(item.completed),
          }))
      : [];

    const progress = computeChecklistProgress(cleanChecklist, status, 0);

    const task = await Task.create({
      title: String(title).trim(),
      description: description ? String(description).trim() : '',
      status,
      priority,
      category: defaultCategory,
      targetRole: resolvedTargetRole,
      department: department || assignee?.department || creator?.department || '',
      startDate: startDate ? new Date(startDate) : new Date(),
      dueDate: new Date(dueDate),
      completedAt: status === 'completed' ? new Date() : undefined,
      assignedTo: assignee?._id || new mongoose.Types.ObjectId(userId),
      assigneeName: getUserDisplayName(assignee || creator),
      assigneeEmail: assignee?.email || creator?.email || '',
      assigneeRole: assignee?.role || role,
      createdBy: new mongoose.Types.ObjectId(userId),
      creatorName,
      creatorRole: role,
      tags: Array.isArray(tags)
        ? tags.map((t: any) => String(t).trim()).filter(Boolean)
        : [],
      checklist: cleanChecklist,
      progress,
      estimatedHours: Number(estimatedHours) || 0,
      loggedHours: 0,
      recurrence,
    });

    return res.status(201).json({
      success: true,
      data: task,
      message: 'Task created successfully',
    });
  } catch (error) {
    next(error);
  }
};

// GET /api/v1/tasks/:id
export const getTaskById = async (req: AuthRequest, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { id } = req.params;
    const task = await Task.findById(id).lean();
    if (!task) throw new AppError('Task not found', 404, 'TASK_NOT_FOUND');
    return res.status(200).json({ success: true, data: task });
  } catch (error) {
    next(error);
  }
};

// PUT /api/v1/tasks/:id - Full or partial update
export const updateTask = async (req: AuthRequest, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { id } = req.params;
    const role = req.role || 'employee';
    const userId = req.userId;

    const task = await Task.findById(id);
    if (!task) throw new AppError('Task not found', 404, 'TASK_NOT_FOUND');

    const {
      title,
      description,
      status,
      priority,
      category,
      targetRole,
      department,
      startDate,
      dueDate,
      assignedTo,
      tags,
      checklist,
      progress,
      estimatedHours,
      loggedHours,
      recurrence,
    } = req.body;

    if (title !== undefined) task.title = String(title).trim();
    if (description !== undefined) task.description = String(description).trim();
    if (status !== undefined) {
      task.status = status;
      task.completedAt = status === 'completed' ? new Date() : undefined;
    }
    if (priority !== undefined) task.priority = priority;
    if (category !== undefined) task.category = category;
    if (targetRole !== undefined && role !== 'employee') task.targetRole = targetRole;
    if (department !== undefined) task.department = department;
    if (startDate !== undefined) task.startDate = startDate ? new Date(startDate) : undefined;
    if (dueDate !== undefined) task.dueDate = new Date(dueDate);
    if (estimatedHours !== undefined) task.estimatedHours = Number(estimatedHours) || 0;
    if (loggedHours !== undefined) task.loggedHours = Number(loggedHours) || 0;
    if (recurrence !== undefined) task.recurrence = recurrence;
    if (Array.isArray(tags)) {
      task.tags = tags.map((t: any) => String(t).trim()).filter(Boolean);
    }

    if (role !== 'employee' && assignedTo && mongoose.isValidObjectId(assignedTo)) {
      const assignee = await User.findById(assignedTo)
        .select('firstName lastName email role department')
        .lean();
      if (assignee) {
        task.assignedTo = assignee._id as mongoose.Types.ObjectId;
        task.assigneeName = getUserDisplayName(assignee);
        task.assigneeEmail = assignee.email;
        task.assigneeRole = assignee.role;
      }
    }

    if (Array.isArray(checklist)) {
      task.checklist = checklist
        .filter((item: any) => item?.title && String(item.title).trim())
        .map((item: any) => ({
          _id: item._id && mongoose.isValidObjectId(item._id) ? item._id : new mongoose.Types.ObjectId(),
          title: String(item.title).trim(),
          completed: Boolean(item.completed),
        }));
    }

    if (progress !== undefined && task.checklist.length === 0) {
      task.progress = task.status === 'completed' ? 100 : Math.max(0, Math.min(100, Number(progress) || 0));
    } else {
      task.progress = computeChecklistProgress(task.checklist, task.status, task.progress);
    }

    // Prevent unauthorized non-creator employee from editing others' tasks
    if (
      role === 'employee' &&
      task.assignedTo?.toString() !== userId &&
      task.createdBy?.toString() !== userId
    ) {
      throw new AppError('Not allowed to update this task', 403, 'FORBIDDEN');
    }

    await task.save();

    return res.status(200).json({
      success: true,
      data: task,
      message: 'Task updated successfully',
    });
  } catch (error) {
    next(error);
  }
};

// PATCH /api/v1/tasks/:id/status - Fast status transition (Kanban / Table)
export const updateTaskStatus = async (req: AuthRequest, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const valid = ['todo', 'in_progress', 'in_review', 'completed', 'blocked'];
    if (!valid.includes(status)) {
      throw new AppError('Invalid task status', 400, 'INVALID_STATUS');
    }

    const task = await Task.findById(id);
    if (!task) throw new AppError('Task not found', 404, 'TASK_NOT_FOUND');

    task.status = status;
    task.completedAt = status === 'completed' ? new Date() : undefined;
    task.progress = computeChecklistProgress(task.checklist, status, status === 'in_progress' ? Math.max(task.progress, 25) : task.progress);

    await task.save();

    return res.status(200).json({
      success: true,
      data: task,
      message: 'Task status updated',
    });
  } catch (error) {
    next(error);
  }
};

// PATCH /api/v1/tasks/:id/checklist/:itemId - Toggle checklist subtask
export const toggleChecklistItem = async (req: AuthRequest, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { id, itemId } = req.params;
    const task = await Task.findById(id);
    if (!task) throw new AppError('Task not found', 404, 'TASK_NOT_FOUND');

    const item = task.checklist.find((c) => c._id?.toString() === itemId);
    if (!item) throw new AppError('Checklist item not found', 404, 'ITEM_NOT_FOUND');

    item.completed = !item.completed;
    task.progress = computeChecklistProgress(task.checklist, task.status, task.progress);
    if (task.progress === 100 && task.status !== 'completed') {
      task.status = 'completed';
      task.completedAt = new Date();
    }

    await task.save();

    return res.status(200).json({
      success: true,
      data: task,
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/v1/tasks/:id/comments - Add comment to task
export const addTaskComment = async (req: AuthRequest, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { id } = req.params;
    const { text } = req.body;
    const userId = req.userId;
    const role = req.role || 'employee';

    if (!userId) throw new AppError('Unauthorized', 401, 'UNAUTHORIZED');
    if (!text || !String(text).trim()) {
      throw new AppError('Comment text is required', 400, 'MISSING_COMMENT');
    }

    const task = await Task.findById(id);
    if (!task) throw new AppError('Task not found', 404, 'TASK_NOT_FOUND');

    const author = await User.findById(userId).select('firstName lastName email role').lean();

    task.comments.push({
      authorId: new mongoose.Types.ObjectId(userId),
      authorName: getUserDisplayName(author),
      authorRole: role,
      text: String(text).trim(),
      createdAt: new Date(),
    });

    await task.save();

    return res.status(201).json({
      success: true,
      data: task,
      message: 'Comment added',
    });
  } catch (error) {
    next(error);
  }
};

// DELETE /api/v1/tasks/:id - Delete task (role-checked)
export const deleteTask = async (req: AuthRequest, res: Response, next: NextFunction): Promise<any> => {
  try {
    const { id } = req.params;
    const role = req.role || 'employee';
    const userId = req.userId;

    const task = await Task.findById(id);
    if (!task) throw new AppError('Task not found', 404, 'TASK_NOT_FOUND');

    if (role === 'employee' && task.createdBy?.toString() !== userId) {
      throw new AppError('Employees can only delete tasks they created themselves', 403, 'FORBIDDEN');
    }

    await Task.deleteOne({ _id: task._id });

    return res.status(200).json({
      success: true,
      message: 'Task deleted successfully',
    });
  } catch (error) {
    next(error);
  }
};
