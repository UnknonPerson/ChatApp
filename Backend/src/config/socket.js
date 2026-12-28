import { Server } from "socket.io";
import { conversationWrite } from "../utils/conversationWrite.js";
import { allowedBrowserOrigin } from "../middlewares/browserOrigin.js";
import { guardSocket } from "../middlewares/rateLimit.js";
import { verifyAccessToken } from "../utils/token.js";
import Conversation from "../models/conversation.model.js";
import Message from "../models/message.model.js";
import {
    registerReceiptSocketHandlers,
} from "../utils/receiptSocketHandlers.js";
import { registerMessageSocketHandler } from "../utils/registerMessageSocketHandler.js";
import { createTypingSocketHandlers } from "../utils/typingSocketHandlers.js";
import { createPresenceSocketHandlers } from "../utils/presenceSocketHandlers.js";

const sessionError = (message) => {
    const error = new Error(message);
    error.data = { code: "SESSION_REQUIRED" };
    return error;
};

const getCookieValue = (cookieHeader, name) => {
    const cookies = cookieHeader.split(";");

    for (const item of cookies) {
        const separatorIndex = item.indexOf("=");

        if (separatorIndex === -1) continue;

        const key = item.slice(0, separatorIndex).trim();
        const value = item.slice(separatorIndex + 1).trim();

        if (key === name) {
            try {
                return decodeURIComponent(value);
            } catch {
                return value;
            }
        }
    }

    return undefined;
};

export const initializeSocket = (httpServer) => {

    const io = new Server(httpServer, {
        maxHttpBufferSize: 65536,
        cors: {
            origin: process.env.CLIENT_URL?.replace(/\/+$/, ""),
            credentials: true
        }
    });
    // Cover initial handshakes and upgrades from polling to WebSocket.
    io.engine.use((req, _res, next) => {
        if (!allowedBrowserOrigin(req.headers.origin)) return next(new Error("Origin not allowed"));
        next();
    });
    const typingSocketHandlers = createTypingSocketHandlers({ io, Conversation });
    const presenceSocketHandlers = createPresenceSocketHandlers({ io, Conversation });
    io.of("/").adapter.on("leave-room", (room, id) => {
        const socket = io.sockets.sockets.get(id);
        if (socket && /^[0-9a-f]{24}$/.test(room)) typingSocketHandlers.removeSocketFromConversation(socket, room);
    });

    // Authenticate every incoming socket connection
    io.use((socket, next) => {
        try {
            const cookieHeader =
                socket.handshake.headers.cookie || "";

            const token = getCookieValue(
                cookieHeader,
                "accessToken"
            );

            if (!token) {
                return next(sessionError("Authentication required"));
            }

            const decoded = verifyAccessToken(token);
            // A different tab may have replaced the cookie with another account's.
            const expected = socket.handshake.auth?.accountId;
            if (expected !== undefined && expected !== String(decoded.userId)) {
                return next(sessionError("Session changed"));
            }

            socket.userId = decoded.userId;
            socket.data.expiresAt = decoded.exp * 1000;

            next();

        } catch (error) {
            console.error("Socket authentication failed:", error.message);
            next(sessionError("Invalid or expired access token"));
        }
    });

    // Handle authenticated connections
    io.on("connection", (socket) => {
        // Close the transport so the normal reconnect path rechecks the cookie.
        let expiryTimer;
        const checkExpiry = () => {
            const remaining = socket.data.expiresAt - Date.now();
            if (remaining <= 0) return socket.conn.close();
            expiryTimer = setTimeout(checkExpiry, Math.min(remaining, 2147483647));
        };
        if (Number.isFinite(socket.data.expiresAt)) {
            expiryTimer = setTimeout(checkExpiry, Math.max(0, Math.min(socket.data.expiresAt - Date.now(), 2147483647)));
        }
        guardSocket(socket);
        presenceSocketHandlers.connect(socket);

        registerReceiptSocketHandlers(socket, { Conversation, Message, io });
        // A rapid chat switch can leave a room before its join lookup resolves.
        const joining = new Map();
        typingSocketHandlers.register(socket, id => joining.delete(id));
        socket.on("join_conversation", (conversationId) => {
            if (typeof conversationId !== "string" || !/^[0-9a-fA-F]{24}$/.test(conversationId)) {
                return socket.emit("socket_error", { message: "Invalid conversation ID" });
            }
            const attempt = Symbol();
            conversationId = conversationId.toLowerCase();
            joining.set(conversationId, attempt);
            return conversationWrite(conversationId, async () => {
                try {
                    const conversation = await Conversation.findById(
                        conversationId
                    );
                    if (socket.disconnected || joining.get(conversationId) !== attempt) return;

                    if (!conversation) {
                        return socket.emit("socket_error", {
                            message: "Conversation not found"
                        });
                    }

                    // Verify participant membership
                    const isParticipant = conversation.participants.some(
                        (participant) =>
                            participant.equals(socket.userId)
                    );

                    if (!isParticipant) {
                        return socket.emit("socket_error", {
                            message: "You are not allowed to join this conversation"
                        });
                    }

                    // Join room only after authorization
                    await socket.join(conversationId);

                    socket.emit("conversation_joined", {
                        conversationId,
                        message: "Successfully joined conversation"
                    });

                } catch (error) {
                    console.error("Join conversation error:", error);

                    socket.emit("socket_error", {
                        message: "Failed to join conversation"
                    });
                } finally {
                    if (joining.get(conversationId) === attempt) joining.delete(conversationId);
                }
            });
        });

        registerMessageSocketHandler(socket, { Conversation, Message, io });

        // Handle disconnection
        socket.on("disconnect", () => {
            clearTimeout(expiryTimer);
            presenceSocketHandlers.disconnect(socket);
        });

    });

    return io;
};
