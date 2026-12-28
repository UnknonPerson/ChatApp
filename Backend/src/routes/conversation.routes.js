import express from "express";
import { createConversation, getConversations } from "../controllers/conversation.controller.js";
import { protect } from "../middlewares/auth.middleware.js";
import { createGroup, changeGroup } from "../controllers/group.controller.js";

const router = express.Router();

import { createBudget, limit } from "../middlewares/rateLimit.js";
router.post("/", protect, limit(createBudget(30)), createConversation);
router.get("/", protect, getConversations);
const groupLimit = limit(createBudget(60));
router.post("/groups", protect, groupLimit, createGroup);
router.put("/groups/:id/members/:memberId", protect, groupLimit, changeGroup("add"));
router.delete("/groups/:id/members/:memberId", protect, groupLimit, changeGroup("remove"));
router.delete("/groups/:id", protect, groupLimit, changeGroup("delete"));
router.put("/groups/:id/owner/:memberId", protect, groupLimit, changeGroup("transfer"));
router.delete("/groups/:id/membership", protect, groupLimit, changeGroup("leave"));

export default router;
