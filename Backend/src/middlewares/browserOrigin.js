// Same-origin GETs and non-browser clients may omit Origin.
// Authentication and membership checks still apply.
export function allowedBrowserOrigin(origin) {
    if (origin === undefined) return true;
    try {
        const client = new URL(process.env.CLIENT_URL);
        return ["http:", "https:"].includes(client.protocol) && origin === client.origin;
    } catch {
        return false;
    }
}

export function checkBrowserOrigin(req, res, next) {
    if (allowedBrowserOrigin(req.headers.origin)) return next();
    return res.status(403).json({ success: false, message: "Origin not allowed" });
}
