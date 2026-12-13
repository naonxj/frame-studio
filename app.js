const $ = id => document.getElementById(id);

const canvas = $("canvas");
const ctx = canvas.getContext("2d");

const state = {
    image: null,
    fileName: "",
    text: "오늘의 순간",
    fontSize: 72,
    color: "#ffffff",
    x: 50,
    y: 80
};

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_PIXELS = 20000000;
let uploadSequence = 0;

function setStatus(message, type = "") {
    $("status").textContent = message;
    $("status").className = type;
}


// Card 3 - Safe text layout

const FONT_FAMILY =
    'Arial, "Apple SD Gothic Neo", "Malgun Gothic", ' +
    '"Apple Color Emoji", "Segoe UI Emoji", sans-serif';

function splitCharacters(text) {
    if (typeof Intl.Segmenter === "function") {
        const segmenter = new Intl.Segmenter("ko", {
            granularity: "grapheme"
        });

        return Array.from(
            segmenter.segment(text),
            item => item.segment
        );
    }

    return Array.from(text);
}

function wrapText(text, maxWidth) {
    const lines = [];

    for (const paragraph of text.split("\n")) {
        let line = "";

        for (const char of splitCharacters(paragraph)) {
            const next = line + char;

            if (
                line &&
                ctx.measureText(next).width > maxWidth
            ) {
                lines.push(line);
                line = char;
            } else {
                line = next;
            }
        }

        lines.push(line);
    }

    return lines;
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function render() {
    const w = canvas.width;
    const h = canvas.height;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#33394f";
    ctx.fillRect(0, 0, w, h);

    // Preserve the existing image cover behavior
    if (state.image) {
        const img = state.image;

        const scale = Math.max(
            w / img.width,
            h / img.height
        );

        const dw = img.width * scale;
        const dh = img.height * scale;

        ctx.drawImage(
            img,
            (w - dw) / 2,
            (h - dh) / 2,
            dw,
            dh
        );
    }

    // Empty text: image only
    if (!state.text) return;

    ctx.save();

    const padding = 40;
    const maxWidth = w - padding * 2;
    const maxHeight = h - padding * 2;

    let fontSize = state.fontSize;
    let lines;
    let lineHeight;
    let blockHeight;
    let blockWidth;

    // Fit the complete text inside the canvas
    while (true) {
        ctx.font = `bold ${fontSize}px ${FONT_FAMILY}`;

        lines = wrapText(state.text, maxWidth);

        lineHeight = fontSize * 1.25;
        blockHeight = lines.length * lineHeight;

        blockWidth = lines.reduce(
            (max, line) => Math.max(
                max,
                ctx.measureText(line).width
            ),
            0
        );

        if (
            blockHeight <= maxHeight &&
            blockWidth <= maxWidth
        ) break;

        if (fontSize <= 1) break;

        fontSize = Math.max(
            1,
            Math.floor(fontSize * 0.9)
        );
    }

    ctx.fillStyle = state.color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    ctx.shadowColor = "rgba(0,0,0,0.55)";
    ctx.shadowBlur = 6;

    const x = clamp(
        w * state.x / 100,
        padding + blockWidth / 2,
        w - padding - blockWidth / 2
    );

    const firstY = clamp(
        h * state.y / 100,
        padding + lineHeight / 2,
        h - padding - blockHeight + lineHeight / 2
    );

    lines.forEach((line, index) => {
        ctx.fillText(
            line,
            x,
            firstY + index * lineHeight
        );
    });

    ctx.restore();
}

function detectFormat(bytes) {
    const png = [137, 80, 78, 71, 13, 10, 26, 10];

    if (png.every((value, i) => bytes[i] === value)) {
        return "png";
    }

    if (
        bytes[0] === 255 &&
        bytes[1] === 216 &&
        bytes[2] === 255
    ) {
        return "jpeg";
    }

    return null;
}

function readDimensions(bytes, format) {
    const view = new DataView(bytes.buffer);

    if (format === "png" && bytes.length >= 24) {
        if (view.getUint32(12) !== 0x49484452) {
            throw new Error("잘못된 PNG 헤더입니다.");
        }
        return [
            view.getUint32(16),
            view.getUint32(20)
        ];
    }

    if (format === "jpeg") {
        let i = 2;

        while (i + 4 < bytes.length) {
            if (bytes[i++] !== 255) break;

            while (bytes[i] === 255) i++;

            const marker = bytes[i++];

            if (marker === 0xda || marker === 0xd9) break;
            if (marker === 0x01 ||
                (marker >= 0xd0 && marker <= 0xd7)) continue;

            if (i + 2 > bytes.length) break;

            const length = view.getUint16(i);

            if (length < 2 || i + length > bytes.length) break;

            const sof = [
                0xc0, 0xc1, 0xc2, 0xc3,
                0xc5, 0xc6, 0xc7, 0xc9,
                0xca, 0xcb, 0xcd, 0xce, 0xcf
            ];

            if (sof.includes(marker) && length >= 8) {
                return [
                    view.getUint16(i + 5),
                    view.getUint16(i + 3)
                ];
            }

            i += length;
        }
    }

    throw new Error("이미지 크기 정보를 확인할 수 없습니다.");
}

function validateDimensions(width, height) {
    if (
        width <= 0 ||
        height <= 0 ||
        width > 8192 ||
        height > 8192 ||
        width * height > MAX_PIXELS
    ) {
        throw new Error("허용된 이미지 해상도를 초과했습니다.");
    }
}

async function loadImage(file, sequence) {
    if (!file) return;

    let decoded = null;

    try {
        if (file.size > MAX_FILE_SIZE) {
            throw new Error("파일 용량이 10MB를 초과합니다.");
        }

        if (!/\.(png|jpe?g)$/i.test(file.name)) {
            throw new Error(
                "지원하지 않는 파일 형식입니다. PNG 또는 JPEG만 가능합니다."
            );
        }

        const bytes = new Uint8Array(await file.arrayBuffer());
        const format = detectFormat(bytes);

        if (!format) {
            throw new Error("올바른 PNG 또는 JPEG 파일이 아닙니다.");
        }

        const expectedMime = format === "png"
            ? "image/png" : "image/jpeg";

        const expectedExtension = format === "png"
            ? /\.png$/i : /\.jpe?g$/i;

        if (!expectedExtension.test(file.name) ||
            (file.type && file.type !== expectedMime)) {
            throw new Error("파일 형식과 실제 이미지 데이터가 일치하지 않습니다.");
        }

        const [width, height] = readDimensions(bytes, format);
        validateDimensions(width, height);

        const blob = new Blob([bytes], {
            type: expectedMime
        });

        try {
            decoded = await createImageBitmap(blob);
        } catch {
            throw new Error("손상되었거나 읽을 수 없는 이미지입니다.");
        }

        validateDimensions(decoded.width, decoded.height);

        if (sequence !== uploadSequence) return;

        const oldImage = state.image;

        state.image = decoded;
        decoded = null;
        state.fileName = file.name;

        if (oldImage) oldImage.close();

        $("fileName").textContent = file.name;

        render();

        setStatus(
            "이미지를 정상적으로 불러왔습니다.",
            "success"
        );

    } catch (error) {
        if (sequence === uploadSequence) {
            setStatus(
                error.message + " 기존 작업은 유지됩니다.",
                "error"
            );
        }
    } finally {
        if (decoded) decoded.close();
    }
}

$("imageInput").addEventListener("change", async event => {
    const file = event.target.files[0];

    if (file) {
        const sequence = ++uploadSequence;
        await loadImage(file, sequence);
    }

    event.target.value = "";
});

function updateText() {
    state.text = $("textInput").value;
    state.fontSize = Number($("fontSize").value);
    state.color = $("textColor").value;
    state.x = Number($("posX").value);
    state.y = Number($("posY").value);

    $("sizeValue").textContent = state.fontSize;
    $("xValue").textContent = state.x;
    $("yValue").textContent = state.y;

    render();
}

[
    "textInput",
    "fontSize",
    "textColor",
    "posX",
    "posY"
].forEach(id => {
    $(id).addEventListener("input", updateText);
});

render();

// Card 2 - Aspect ratio and PNG export

const RATIOS = {
    "1:1": { width: 1080, height: 1080 },
    "4:5": { width: 1080, height: 1350 },
    "9:16": { width: 1080, height: 1920 }
};

state.ratio = "1:1";

function setRatio(ratio) {
    if (!Object.hasOwn(RATIOS, ratio)) return;

    const dimensions = RATIOS[ratio];

    state.ratio = ratio;

    canvas.width = dimensions.width;
    canvas.height = dimensions.height;

    $("resolution").textContent =
        `${dimensions.width} × ${dimensions.height}`;

    document.querySelectorAll(".ratio-btn")
        .forEach(button => {
            const active = button.dataset.ratio === ratio;

            button.classList.toggle("active", active);
            button.setAttribute("aria-pressed", String(active));
        });

    render();

    $("downloadStatus").textContent = "";
}

document.querySelectorAll(".ratio-btn")
    .forEach(button => {
        button.addEventListener("click", () => {
            setRatio(button.dataset.ratio);
        });
    });

async function downloadPNG() {
    const button = $("downloadBtn");
    const status = $("downloadStatus");

    button.disabled = true;
    status.className = "";

    try {
        status.textContent = "이미지를 준비하고 있습니다.";

        await document.fonts.ready;

        render();

        const width = canvas.width;
        const height = canvas.height;

        const filename =
            `frame-studio-${state.ratio.replace(":", "x")}.png`;

        const blob = await new Promise((resolve, reject) => {
            canvas.toBlob(result => {
                if (result) {
                    resolve(result);
                } else {
                    reject(new Error("PNG 생성에 실패했습니다."));
                }
            }, "image/png");
        });

        const url = URL.createObjectURL(blob);

        const link = document.createElement("a");

        link.href = url;
        link.download = filename;

        document.body.appendChild(link);
        link.click();
        link.remove();

        setTimeout(() => URL.revokeObjectURL(url), 1000);

        status.textContent =
            `PNG 다운로드 요청 완료 · ${width} × ${height}`;

    } catch (error) {
        status.className = "error";
        status.textContent =
            `다운로드 실패: ${error.message} 기존 작업은 유지됩니다.`;
    } finally {
        button.disabled = false;
    }
}

$("downloadBtn").addEventListener("click", downloadPNG);

document.fonts.ready.then(render);
