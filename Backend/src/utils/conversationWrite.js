// Serialize sends and membership changes for one conversation in this server.
const pending = new Map();

export async function conversationWrite(id, operation) {
    if (typeof id !== "string" || !/^[a-f0-9]{24}$/i.test(id)) return operation();
    const key = id.toLowerCase();
    const previous = pending.get(key);
    let release;
    const current = new Promise(resolve => { release = resolve; });
    pending.set(key, current);
    try {
        if (previous) await previous;
        return await operation();
    } finally {
        if (pending.get(key) === current) pending.delete(key);
        release();
    }
}
