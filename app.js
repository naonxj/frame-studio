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

// Card 4 - Template CRUD

document.addEventListener("DOMContentLoaded", () => {
    const STORAGE_KEY = "frame-studio.templates.v1";

    const nameInput =
        document.getElementById("templateName");

    const list =
        document.getElementById("templateList");

    const status =
        document.getElementById("templateStatus");

    let templates = [];
    let storageReady = true;

    function notify(message, error = false) {
        status.textContent = message;
        status.style.color =
            error ? "#fca5a5" : "#86efac";
    }

    function readTemplates() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            const data = raw ? JSON.parse(raw) : [];

            if (!Array.isArray(data)) {
                throw new Error("잘못된 저장 데이터");
            }

            return data;
        } catch (error) {
            storageReady = false;
            notify("저장 데이터를 읽을 수 없습니다.", true);
            return [];
        }
    }

    function persist(next) {
        if (!storageReady) {
            notify("저장 데이터 확인이 필요합니다.", true);
            return false;
        }

        try {
            localStorage.setItem(
                STORAGE_KEY,
                JSON.stringify(next)
            );

            templates = next;
            renderTemplates();
            return true;
        } catch (error) {
            notify(
                "저장 실패: 기존 템플릿은 유지됩니다.",
                true
            );
            return false;
        }
    }

    function currentSettings() {
        return {
            text: state.text,
            fontSize: state.fontSize,
            color: state.color,
            x: state.x,
            y: state.y,
            ratio: state.ratio
        };
    }

    // CREATE
    function createTemplate() {
        const name = nameInput.value.trim();

        if (!name || name.length > 40) {
            notify("이름을 1~40자로 입력하세요.", true);
            return;
        }

        const item = {
            id: crypto.randomUUID(),
            name,
            ...currentSettings(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        if (persist([...templates, item])) {
            nameInput.value = "";
            notify(`"${name}" 템플릿 저장 완료`);
        }
    }

    // READ
    function loadTemplate(id) {
        const item = templates.find(t => t.id === id);
        if (!item) return;

        state.text = item.text;
        state.fontSize = item.fontSize;
        state.color = item.color;
        state.x = item.x;
        state.y = item.y;

        const controls = {
            textInput: item.text,
            fontSize: item.fontSize,
            textColor: item.color,
            posX: item.x,
            posY: item.y
        };

        for (const [key, value] of Object.entries(controls)) {
            const el = document.getElementById(key);
            el.value = value;
            el.dispatchEvent(
                new Event("input", { bubbles: true })
            );
        }

        setRatio(item.ratio);
        nameInput.value = item.name;

        render();
        notify(`"${item.name}" 불러오기 완료`);
    }

    // UPDATE
    function updateTemplate(id) {
        const old = templates.find(t => t.id === id);
        if (!old) return;

        const name = prompt(
            "템플릿 이름을 입력하세요.",
            old.name
        );

        if (name === null) return;

        if (!name.trim() || name.trim().length > 40) {
            notify("이름을 1~40자로 입력하세요.", true);
            return;
        }

        const next = templates.map(t =>
            t.id === id
                ? {
                    ...t,
                    ...currentSettings(),
                    name: name.trim(),
                    updatedAt: new Date().toISOString()
                }
                : t
        );

        if (persist(next)) {
            notify(`"${name.trim()}" 수정 완료`);
        }
    }

    // DELETE
    function deleteTemplate(id) {
        const item = templates.find(t => t.id === id);
        if (!item) return;

        if (!confirm(`"${item.name}"을 삭제할까요?`)) {
            return;
        }

        if (persist(templates.filter(t => t.id !== id))) {
            notify(`"${item.name}" 삭제 완료`);
        }
    }

    function renderTemplates() {
        list.replaceChildren();

        if (!templates.length) {
            const empty = document.createElement("p");
            empty.textContent = "저장된 템플릿이 없습니다.";
            list.append(empty);
            return;
        }

        for (const item of templates) {
            const card = document.createElement("article");
            card.className = "template-item";
            card.dataset.id = item.id;

            const title = document.createElement("h3");
            title.textContent = item.name;

            const meta = document.createElement("p");
            meta.className = "template-meta";
            meta.textContent =
                `${item.ratio} · ${item.fontSize}px\n` +
                `${item.text}`;

            const actions = document.createElement("div");
            actions.className = "template-actions";

            const buttons = [
                ["불러오기", () => loadTemplate(item.id)],
                ["수정", () => updateTemplate(item.id)],
                ["삭제", () => deleteTemplate(item.id)]
            ];

            for (const [label, handler] of buttons) {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.textContent = label;
                btn.addEventListener("click", handler);

                if (label === "삭제") {
                    btn.className = "delete-template";
                }

                actions.append(btn);
            }

            card.append(title, meta, actions);
            list.append(card);
        }
    }


    // Card 5 - JSON backup and restore

    const jsonStatus =
        document.getElementById("jsonStatus");

    const jsonInput =
        document.getElementById("importJsonInput");

    function jsonNotify(message, error = false) {
        jsonStatus.textContent = message;
        jsonStatus.style.color =
            error ? "#fca5a5" : "#86efac";
    }

    function validateBackup(data) {
        if (
            !data ||
            data.version !== 1 ||
            !Array.isArray(data.templates)
        ) {
            throw new Error("JSON 백업 구조가 올바르지 않습니다.");
        }

        if (data.templates.length > 100) {
            throw new Error("템플릿은 최대 100개까지 가능합니다.");
        }

        const ids = new Set();

        return data.templates.map((t, index) => {
            const required = [
                "id", "name", "text", "fontSize",
                "color", "x", "y", "ratio",
                "createdAt", "updatedAt"
            ];

            if (!t || typeof t !== "object") {
                throw new Error(`${index + 1}번 데이터 오류`);
            }

            for (const key of required) {
                if (!Object.hasOwn(t, key)) {
                    throw new Error(
                        `필수 필드 누락: ${key}`
                    );
                }
            }

            if (
                typeof t.id !== "string" ||
                !t.id.trim() ||
                t.id.length > 100 ||
                ids.has(t.id)
            ) {
                throw new Error("ID가 잘못되었거나 중복되었습니다.");
            }

            if (
                typeof t.name !== "string" ||
                !t.name.trim() ||
                t.name.length > 40 ||
                typeof t.text !== "string" ||
                t.text.length > 20000
            ) {
                throw new Error("이름 또는 문구 형식 오류");
            }

            if (
                !Number.isInteger(t.fontSize) ||
                t.fontSize < 16 ||
                t.fontSize > 180
            ) {
                throw new Error("문구 크기 범위 오류");
            }

            if (
                typeof t.color !== "string" ||
                !/^#[0-9a-fA-F]{6}$/.test(t.color)
            ) {
                throw new Error("색상 형식 오류");
            }

            if (
                !Number.isFinite(t.x) ||
                !Number.isFinite(t.y) ||
                t.x < 0 || t.x > 100 ||
                t.y < 0 || t.y > 100
            ) {
                throw new Error("문구 위치 범위 오류");
            }

            if (!["1:1", "4:5", "9:16"].includes(t.ratio)) {
                throw new Error("지원하지 않는 화면비");
            }

            if (
                typeof t.createdAt !== "string" ||
                typeof t.updatedAt !== "string" ||
                !Number.isFinite(Date.parse(t.createdAt)) ||
                !Number.isFinite(Date.parse(t.updatedAt))
            ) {
                throw new Error("저장 시간 형식 오류");
            }

            ids.add(t.id);

            return Object.fromEntries(
                required.map(key => [key, t[key]])
            );
        });
    }

    function exportJSON() {
        try {
            if (!storageReady) {
                throw new Error("저장 데이터를 확인하세요.");
            }

            const backup = {
                version: 1,
                exportedAt: new Date().toISOString(),
                templates: validateBackup({
                    version: 1,
                    templates
                })
            };

            const blob = new Blob(
                [JSON.stringify(backup, null, 2)],
                { type: "application/json" }
            );

            if (blob.size > 1024 * 1024) {
                throw new Error("백업 파일이 1MB를 초과합니다.");
            }

            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");

            link.href = url;
            link.download = "frame-studio-templates.json";

            document.body.append(link);
            link.click();
            link.remove();

            setTimeout(() => URL.revokeObjectURL(url), 1000);

            jsonNotify(
                `JSON 내보내기 완료: ${templates.length}개`
            );
        } catch (error) {
            jsonNotify(`내보내기 실패: ${error.message}`, true);
        }
    }

    async function importJSON(file) {
        try {
            if (!file) return;

            if (!file.name.toLowerCase().endsWith(".json")) {
                throw new Error("JSON 파일만 가져올 수 있습니다.");
            }

            if (file.size > 1024 * 1024) {
                throw new Error("파일 용량이 1MB를 초과합니다.");
            }

            let data;

            try {
                data = JSON.parse(await file.text());
            } catch {
                throw new Error("JSON 문법 오류");
            }

            // Validate everything before saving
            const validated = validateBackup(data);

            if (!confirm(
                `기존 템플릿을 ${validated.length}개의 ` +
                "백업 템플릿으로 교체할까요?"
            )) {
                jsonNotify("가져오기가 취소되었습니다.");
                return;
            }

            if (!persist(validated)) {
                throw new Error("저장 실패");
            }

            jsonNotify(
                `JSON 가져오기 완료: ${validated.length}개 복원`
            );

        } catch (error) {
            jsonNotify(
                `가져오기 실패: ${error.message}. ` +
                "기존 데이터는 유지됩니다.",
                true
            );
        } finally {
            jsonInput.value = "";
        }
    }

    document
        .getElementById("exportJsonBtn")
        .addEventListener("click", exportJSON);

    document
        .getElementById("importJsonBtn")
        .addEventListener("click", () => jsonInput.click());

    jsonInput.addEventListener("change", () => {
        importJSON(jsonInput.files[0]);
    });

    templates = readTemplates();
    renderTemplates();

    document
        .getElementById("saveTemplateBtn")
        .addEventListener("click", createTemplate);
});

