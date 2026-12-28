import { register, login, getProfile, refreshAccessToken, logout } from '../controllers/auth.controller.js';
import express from 'express';
import { createBudget, limit } from "../middlewares/rateLimit.js";
import { protect } from '../middlewares/auth.middleware.js'

const router = express.Router();

router.post('/register', limit(createBudget(10)), register);
router.post('/login', limit(createBudget(30)), login);
router.get('/profile',protect, getProfile);
router.post('/refresh', limit(createBudget(120)), refreshAccessToken);
router.post('/logout', limit(createBudget(60)), logout);


export default router;
