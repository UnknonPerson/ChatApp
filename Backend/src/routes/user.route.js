import express from 'express';
import { createBudget, limit } from "../middlewares/rateLimit.js";
import { protect } from '../middlewares/auth.middleware.js'
import { searchUsers, getUserById, updateProfile, uploadProfilePicture } from '../controllers/user.controller.js'
import {  uploadProfilePictureMiddleware } from '../middlewares/upload.middleware.js'

const router = express.Router();

router.get("/search", protect, limit(createBudget(120)), searchUsers);
router.get("/:userId", protect, limit(createBudget(180)), getUserById);
router.patch("/profile", protect, limit(createBudget(30)), updateProfile);
router.post("/profile-picture", protect, limit(createBudget(10)), uploadProfilePictureMiddleware, uploadProfilePicture);

export default router;
