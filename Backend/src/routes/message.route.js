import express from "express";
import multer from "multer";
import { downloadAttachment } from "../controllers/message.controller.js";
import { matchesImage } from "../middlewares/upload.middleware.js";
import { createBudget, limit, sendBudget } from "../middlewares/rateLimit.js";
import { sendMessage, getMessages } from '../controllers/message.controller.js'
import { protect } from "../middlewares/auth.middleware.js";

const router = express.Router();

router.post("/", protect, limit(sendBudget), sendMessage);
const upload = multer({ limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 3, fieldSize: 20000 } }).single("attachment");
router.post("/attachments", protect, limit(sendBudget), limit(createBudget(12)), (req, res, next) => {
    upload(req, res, error => {
        const file = req.file;
        if (error || !file?.size || file.originalname.length > 150 || /[\x00-\x1f]/.test(file.originalname)) {
            return res.status(400).json({ message: "Select a file up to 5 MB with a short filename." });
        }
        const ext = file.originalname.split(".").pop().toLowerCase();
        const valid = ext === "pdf" ? file.buffer.toString("ascii", 0, 5) === "%PDF-"
            : ext === "txt" ? !file.buffer.includes(0)
            : matchesImage({ buffer: file.buffer, mimetype: "image/" + (ext === "jpg" ? "jpeg" : ext) });
        if (!valid || !/\.(jpeg|jpg|png|webp|pdf|txt)$/i.test(file.originalname)) return res.status(400).json({ message: "Choose a JPG, PNG, WebP, PDF or TXT file." });
        next();
    });
}, sendMessage);
router.get("/attachments/:id", protect, limit(createBudget(60)), downloadAttachment);
router.get("/:conversationId", protect, getMessages);

export default router;
