import { getUserRoomName } from "./receiptSocketHandlers.js";

const idOf = (value) => String(value?._id ?? value);

export const createPresenceSocketHandlers = ({ io, Conversation }) => {
    const socketsByUser = new Map();

    const conversationPeers = async (userId) => {
        const conversations = Conversation.find(
            { participants: userId },
            { participants: 1 }
        ).lean().cursor({ batchSize: 100 });
        const peers = new Set();
        for await (const conversation of conversations) {
            for (const participant of conversation.participants || []) {
                const peerId = idOf(participant);
                if (peerId !== userId) peers.add(peerId);
            }
        }
        return peers;
    };

    const broadcastToOnlinePeers = async (userId, event, stillRelevant) => {
        try {
            const peers = await conversationPeers(userId);
            if (!stillRelevant()) return;
            for (const peerId of peers) {
                if (socketsByUser.has(peerId)) {
                    io.to(getUserRoomName(peerId)).emit(event, { userId });
                }
            }
        } catch (error) {
            console.error("Presence broadcast failed:", error);
        }
    };

    const connect = (socket) => {
        const userId = idOf(socket.userId);
        const wasOnline = socketsByUser.has(userId);
        let sockets = socketsByUser.get(userId);
        if (!sockets) {
            sockets = new Set();
            socketsByUser.set(userId, sockets);
        }

        sockets.add(socket.id);
        socket.join(getUserRoomName(userId));

        const remainsOnline = () => socketsByUser.get(userId)?.has(socket.id) ?? false;
        if (!wasOnline) {
            void broadcastToOnlinePeers(userId, "user_online", remainsOnline);
        }

        void (async () => {
            try {
                const peers = await conversationPeers(userId);
                if (!remainsOnline()) return;
                const onlineUsers = [userId, ...[...peers].filter((peerId) => socketsByUser.has(peerId))];
                socket.emit("online_users", [...new Set(onlineUsers)]);
            } catch (error) {
                console.error("Online user snapshot failed:", error);
                if (remainsOnline()) socket.emit("online_users", [userId]);
            }
        })();
    };

    const disconnect = (socket) => {
        const userId = idOf(socket.userId);
        const sockets = socketsByUser.get(userId);
        if (!sockets || !sockets.delete(socket.id)) return;
        if (sockets.size > 0) return;

        socketsByUser.delete(userId);
        void broadcastToOnlinePeers(
            userId,
            "user_offline",
            () => !socketsByUser.has(userId)
        );
    };

    return {
        connect,
        disconnect,
        getOnlineUserIds: () => [...socketsByUser.keys()],
    };
};
