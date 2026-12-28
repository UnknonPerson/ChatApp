
import mongoose from "mongoose";

const receiptSchema = new mongoose.Schema(
    {
        user: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },

        deliveredAt: {
            type: Date,
            default: null
        },

        readAt: {
            type: Date,
            default: null
        }
    },
    {
        _id: false
    }
);

const messageSchema = new mongoose.Schema(
    {
        conversation: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Conversation",
            required: true
        },

        sender: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },

        content: {
            type: String,
            trim: true,
            default: ""
        },

        // Optional for compatibility with older clients; new clients always send it.
        clientMessageId: {
            type: String,
            trim: true,
            lowercase: true,
            minlength: 36,
            maxlength: 36,
        },

        messageType: {
            type: String,
            enum: ["text", "image", "file"],
            default: "text"
        },

        attachmentName: String,
        attachmentHash: String,
        attachmentBytes: { type: Buffer, select: false },

        // Delivery and read status for each recipient
        receipts: {
            type: [receiptSchema],
            default: []
        }
    },
    {
        timestamps: true
    }
);

messageSchema.index({
    conversation: 1,
    createdAt: -1,
    _id: -1
});

messageSchema.index(
    { sender: 1, conversation: 1, clientMessageId: 1 },
    {
        unique: true,
        partialFilterExpression: {
            clientMessageId: { $type: "string" },
        },
    }
);

const Message = mongoose.model("Message", messageSchema);

export default Message;
