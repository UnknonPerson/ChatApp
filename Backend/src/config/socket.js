import { Server } from "socket.io";
import { verifyAccessToken } from "../utils/token.js";
import Conversation from "../models/conversation.model.js";
import Message from "../models/message.model.js";
import {
    registerReceiptSocketHandlers,
} from "../utils/receiptSocketHandlers.js";
import { registerMessageSocketHandler } from "../utils/registerMessageSocketHandler.js";
import { createTypingSocketHandlers } from "../utils/typingSocketHandlers.js";
import { createPresenceSocketHandlers } from "../utils/presenceSocketHandlers.js";

// Extract a specific cookie from the request header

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
        cors: {
            origin: process.env.CLIENT_URL,
            credentials: true
        }
    });
    const typingSocketHandlers = createTypingSocketHandlers({ io, Conversation });
    const presenceSocketHandlers = createPresenceSocketHandlers({ io, Conversation });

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
                return next(new Error("Authentication required"));
            }

            const decoded = verifyAccessToken(token);

            socket.userId = decoded.userId;

            next();

        } catch (error) {
            console.error("Socket authentication failed:", error.message);
            next(new Error("Invalid or expired access token"));
        }
    });

    // Handle authenticated connections
    io.on("connection", (socket) => {

        console.log("Authenticated user connected:", socket.userId);
        console.log("Socket ID:", socket.id);


        const userId = socket.userId;
        presenceSocketHandlers.connect(socket);

        registerReceiptSocketHandlers(socket, { Conversation, Message, io });
        typingSocketHandlers.register(socket);



        // Join a conversation room
        socket.on("join_conversation", async (conversationId) => {
            try {
                // Validate conversation ID
                if (
                    typeof conversationId !== "string" ||
                    !/^[0-9a-fA-F]{24}$/.test(conversationId)
                ) {
                    return socket.emit("socket_error", {
                        message: "Invalid conversation ID"
                    });
                }

                // Find conversation
                const conversation = await Conversation.findById(
                    conversationId
                );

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

                console.log(
                    `User ${socket.userId} joined room ${conversationId}`
                );

                socket.emit("conversation_joined", {
                    conversationId,
                    message: "Successfully joined conversation"
                });

            } catch (error) {
                console.error("Join conversation error:", error);

                socket.emit("socket_error", {
                    message: "Failed to join conversation"
                });
            }
        });




        registerMessageSocketHandler(socket, { Conversation, Message, io });




        // Handle disconnection
        socket.on("disconnect", (reason) => {
            presenceSocketHandlers.disconnect(socket);
            console.log("User disconnected:", userId, reason);
        });

    });

    return io;
};
