import { Router } from 'express';
import {
  getTasks,
  getTaskAssignees,
  createTask,
  getTaskById,
  updateTask,
  updateTaskStatus,
  toggleChecklistItem,
  addTaskComment,
  deleteTask,
} from '../../controllers/task.controller';
import { authMiddleware } from '../../middleware/auth.middleware';

const router = Router();

router.use(authMiddleware);

router.get('/assignees', getTaskAssignees);
router.get('/', getTasks);
router.post('/', createTask);
router.get('/:id', getTaskById);
router.put('/:id', updateTask);
router.patch('/:id/status', updateTaskStatus);
router.patch('/:id/checklist/:itemId', toggleChecklistItem);
router.post('/:id/comments', addTaskComment);
router.delete('/:id', deleteTask);

export default router;
