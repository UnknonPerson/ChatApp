import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { allowedBrowserOrigin } from "./browserOrigin.js";
import { generateRefreshToken, verifyRefreshToken } from "../utils/token.js";

test("browser origin requires an exact scheme, host and port", t => {
    const previous = process.env.CLIENT_URL;
    t.after(() => {
        if (previous === undefined) delete process.env.CLIENT_URL;
        else process.env.CLIENT_URL = previous;
    });
    process.env.CLIENT_URL = "https://chat.example.test:8443/";
    assert.equal(allowedBrowserOrigin("https://chat.example.test:8443"), true);
    assert.equal(allowedBrowserOrigin(undefined), true);
    for (const origin of ["null", "http://chat.example.test:8443", "https://chat.example.test",
        "https://chat.example.test.other.test:8443"]) {
        assert.equal(allowedBrowserOrigin(origin), false);
    }
});

test("two refresh tokens issued in the same second identify distinct sessions", t => {
    const previous = process.env.JWT_REFRESH_SECRET;
    t.after(() => {
        if (previous === undefined) delete process.env.JWT_REFRESH_SECRET;
        else process.env.JWT_REFRESH_SECRET = previous;
    });
    process.env.JWT_REFRESH_SECRET = randomUUID();
    t.mock.method(Date, "now", () => 1800000000000);
    const first = verifyRefreshToken(generateRefreshToken("alice"));
    const second = verifyRefreshToken(generateRefreshToken("alice"));
    assert.equal(first.iat, second.iat);
    assert.equal(first.userId, second.userId);
    assert.notEqual(first.jti, second.jti);
});
