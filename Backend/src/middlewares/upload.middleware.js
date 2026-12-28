import multer from 'multer';

const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
    const allowedTypes = [
        "image/jpeg",
        "image/png",
        "image/webp"
    ];

    if (allowedTypes.includes(file.mimetype)) {
        cb(null, true);
    } else {
        cb(new Error("Only JPEG, PNG and WEBP images are allowed"), false);
    }
};

const upload = multer({
    storage,
    fileFilter,
    limits: {
        fileSize: 5 * 1024 * 1024,
        files: 1, fields: 8, fieldSize: 8192
    }
});

const single = upload.single("profilePicture");
const png = Buffer.from("89504e470d0a1a0a", "hex");

export function matchesImage({ buffer, mimetype }) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 16) return false;
    if (mimetype === "image/jpeg") return buffer.readUIntBE(0, 3) === 0xffd8ff;
    if (mimetype === "image/png") return buffer.subarray(0, 8).equals(png)
        && buffer.toString("latin1", 12, 16) === "IHDR";
    return mimetype === "image/webp" && buffer.toString("latin1", 0, 4) === "RIFF"
        && buffer.toString("latin1", 8, 12) === "WEBP"
        && ["VP8 ", "VP8L", "VP8X"].includes(buffer.toString("latin1", 12, 16));
}

export const uploadProfilePictureMiddleware = (req, res, next) => {
    single(req, res, error => {
        if (error?.code === "LIMIT_FILE_SIZE") {
            return res.status(413).json({ success: false, message: "Image exceeds 5 MB" });
        }
        if (error || (req.file && !matchesImage(req.file))) {
            return res.status(400).json({ success: false, message: "Invalid JPEG, PNG or WebP upload" });
        }
        next();
    });
};
