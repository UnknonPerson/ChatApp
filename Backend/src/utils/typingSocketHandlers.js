const CONVERSATION_ID_PATTERN = /^[0-9a-fA-F]{24}$/;

export const createTypingSocketHandlers = ({
    io,
    Conversation,
    staleAfterMs = 10000,
    schedule = setTimeout,
    cancelSchedule = clearTimeout,
}) => {
    const typingByConversation = new Map();
    const conversationsBySocket = new Map();

    const getSocketConversations = (socketId) => {
        if (!conversationsBySocket.has(socketId)) {
            conversationsBySocket.set(socketId, new Set());
        }
        return conversationsBySocket.get(socketId);
    };

    const emitStopped = (conversationId, userId, exceptSocket) => {
        const payload = { conversationId, userId };
        if (exceptSocket?.to) {
            exceptSocket.to(conversationId).emit("user_stopped_typing", payload);
        } else {
            io.to(conversationId).emit("user_stopped_typing", payload);
        }
    };

    const removeSocketFromConversation = (socket, conversationId) => {
        const users = typingByConversation.get(conversationId);
        const userKey = String(socket.userId);
        const typingUser = users?.get(userKey);
        const socketConversations = conversationsBySocket.get(socket.id);
        socketConversations?.delete(conversationId);
        if (socketConversations?.size === 0) conversationsBySocket.delete(socket.id);

        if (!typingUser) return;
        typingUser.sockets.delete(socket.id);
        if (typingUser.sockets.size > 0) return;

        cancelSchedule(typingUser.timer);
        users.delete(userKey);
        if (users.size === 0) typingByConversation.delete(conversationId);
        emitStopped(conversationId, typingUser.userId, socket);
    };

    const clearExpiredTypingUser = (conversationId, userKey, expectedUser) => {
        const users = typingByConversation.get(conversationId);
        if (users?.get(userKey) !== expectedUser) return;

        for (const socketId of expectedUser.sockets) {
            const socketConversations = conversationsBySocket.get(socketId);
            socketConversations?.delete(conversationId);
            if (socketConversations?.size === 0) conversationsBySocket.delete(socketId);
        }

        users.delete(userKey);
        if (users.size === 0) typingByConversation.delete(conversationId);
        emitStopped(conversationId, expectedUser.userId);
    };

    const findParticipantConversation = async (socket, conversationId) =>
        Conversation.findOne({
            _id: conversationId,
            participants: socket.userId,
        });

    const register = (socket, cancelJoin) => {
        // A stop or leave can arrive while MongoDB checks membership.
        const pending = new Map();
        socket.on("typing", async (conversationId) => {
            const attempt = Symbol();
            try {
                if (
                    typeof conversationId !== "string" ||
                    !CONVERSATION_ID_PATTERN.test(conversationId) ||
                    !socket.rooms?.has(conversationId)
                ) return;

                pending.set(conversationId, attempt);
                const conversation = await findParticipantConversation(socket, conversationId);
                if (pending.get(conversationId) !== attempt || !conversation ||
                    !socket.rooms.has(conversationId) || socket.disconnected) return;

                let users = typingByConversation.get(conversationId);
                if (!users) {
                    users = new Map();
                    typingByConversation.set(conversationId, users);
                }

                const userKey = String(socket.userId);
                let typingUser = users.get(userKey);
                const isFirstTypingSocket = !typingUser;
                if (!typingUser) {
                    typingUser = {
                        userId: socket.userId,
                        sockets: new Set(),
                        timer: null,
                    };
                    users.set(userKey, typingUser);
                }

                typingUser.sockets.add(socket.id);
                getSocketConversations(socket.id).add(conversationId);
                cancelSchedule(typingUser.timer);
                typingUser.timer = schedule(
                    () => clearExpiredTypingUser(conversationId, userKey, typingUser),
                    staleAfterMs
                );

                if (isFirstTypingSocket) {
                    socket.to(conversationId).emit("user_typing", {
                        conversationId,
                        userId: socket.userId,
                    });
                }
            } catch (error) {
                console.error("Typing event processing failed:", error);
            } finally {
                if (pending.get(conversationId) === attempt) pending.delete(conversationId);
            }
        });

        socket.on("stop_typing", async (conversationId) => {
            try {
                if (
                    typeof conversationId !== "string" ||
                    !CONVERSATION_ID_PATTERN.test(conversationId)
                ) return;

                pending.delete(conversationId);
                if (!conversationsBySocket.get(socket.id)?.has(conversationId)) return;
                removeSocketFromConversation(socket, conversationId);
            } catch (error) {
                console.error("Stop typing event processing failed:", error);
            }
        });

        socket.on("leave_conversation", async (conversationId) => {
            try {
                if (
                    typeof conversationId !== "string" ||
                    !CONVERSATION_ID_PATTERN.test(conversationId)
                ) return;

                cancelJoin?.(conversationId);
                pending.delete(conversationId);
                if (!socket.rooms.has(conversationId)) return;

                removeSocketFromConversation(socket, conversationId);
                await socket.leave(conversationId);
            } catch (error) {
                console.error("Leave conversation processing failed:", error);
            }
        });

        socket.on("disconnect", () => {
            pending.clear();
            const conversations = [...(conversationsBySocket.get(socket.id) || [])];
            for (const conversationId of conversations) {
                removeSocketFromConversation(socket, conversationId);
            }
        });
    };

    return { register, removeSocketFromConversation };
};
