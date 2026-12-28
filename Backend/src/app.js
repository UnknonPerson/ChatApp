
import express from "express";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import cors from "cors";
import cookieParser from "cookie-parser";
import { checkBrowserOrigin } from "./middlewares/browserOrigin.js";

import authRouter from "./routes/auth.route.js";
import userRouter from "./routes/user.route.js";
import conversationRouter from "./routes/conversation.routes.js";
import messageRoutes from "./routes/message.route.js";

const app = express();

// CORS configuration
app.use("/api/v1", checkBrowserOrigin);
app.use(cors({
    origin: process.env.CLIENT_URL?.replace(/\/+$/, ""),
    credentials: true
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

if (process.env.SERVE_FRONTEND === "true") {
    const dist = fileURLToPath(new URL("../../Frontend/dist/", import.meta.url));
    app.use(express.static(dist));
    app.get(["/login", "/register", "/app", "/app/settings", "/app/developer"],
        (_req, res) => res.sendFile(join(dist, "index.html")));
} else {
    app.get("/", (_req, res) => res.send("API is running..."));
}

app.use("/api/v1/auth", authRouter);
app.use("/api/v1/users", userRouter);
app.use("/api/v1/conversations", conversationRouter);
app.use("/api/v1/messages", messageRoutes);

export default app;
