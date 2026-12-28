// One budget per account across tabs and transports. Public auth routes use IPs.
export function createBudget(max, windowMs = 60000, now = Date.now) {
    const buckets = new Map();
    let sweepAt = 0;
    return key => {
        const time = now();
        if (time >= sweepAt) {
            for (const [id, bucket] of buckets) {
                if (bucket.until <= time) buckets.delete(id);
            }
            sweepAt = time + windowMs;
        }
        let bucket = buckets.get(key);
        if (!bucket || bucket.until <= time) {
            bucket = { count: 0, until: time + windowMs };
            buckets.set(key, bucket);
        }
        if (++bucket.count <= max) return null;
        return {
            success: false, code: "RATE_LIMITED", retryable: true,
            retryAfterMs: bucket.until - time,
            message: "Too many requests. Please try again shortly.",
        };
    };
}

export const limit = budget => (req, res, next) => {
    const error = budget(String(req.user?.userId ?? req.ip));
    if (!error) return next();
    res.set("Retry-After", String(Math.ceil(error.retryAfterMs / 1000)));
    return res.status(429).json(error);
};

export const sendBudget = createBudget(120);
const events = new Map([
    ["send_message", sendBudget],
    ["join_conversation", createBudget(180)],
    ["typing", createBudget(240)],
    ["message_delivered", createBudget(1200)],
    ["mark_messages_read", createBudget(600)],
]);

export function guardSocket(socket) {
    socket.use(([event, ...args], next) => {
        const error = events.get(event)?.(String(socket.userId));
        if (!error) return next();
        const ack = args.at(-1);
        if (typeof ack === "function") ack(error);
        else socket.emit("socket_error", error);
    });
}
