import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";

export const generateAccessToken = (userId) => {
    return jwt.sign(
        { userId },
        process.env.JWT_SECRET,
        {
            expiresIn: process.env.JWT_EXPIRES_IN || "15m"
        }
    );
};

export const generateRefreshToken = (userId) => {
    return jwt.sign(
        { userId },
        process.env.JWT_REFRESH_SECRET,
        // Independent logins and rotations can share the same issuance second.
        { expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "7d", jwtid: randomUUID() }
    );
};

export const verifyAccessToken = (token) => {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    return decoded;
};

export const verifyRefreshToken = (token) => {
    const decoded = jwt.verify(token, process.env.JWT_REFRESH_SECRET);
    return decoded;
}

//This Decoded variable will contain 
// {
//     userId: "12345",
//     iat: 1793894400,
//     exp: 1794499200
// }
