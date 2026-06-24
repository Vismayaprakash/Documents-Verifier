/**
 * Document Matcher -- Client-side only version
 * Uses Tesseract.js for in-browser OCR and fuzzball for fuzzy matching.
 * No backend required -- everything runs in the user's browser.
 */

(function () {
    "use strict";

    // ---- DOM refs ----
    const form           = document.getElementById("match-form");
    const submitBtn      = document.getElementById("submit-btn");
    const btnText        = submitBtn.querySelector(".btn-text");
    const btnLoader      = document.getElementById("btn-loader");
    const uploadZone     = document.getElementById("upload-zone");
    const fileInput      = document.getElementById("document");
    const uploadContent  = document.getElementById("upload-content");
    const uploadPreview  = document.getElementById("upload-preview");
    const previewImg     = document.getElementById("preview-img");
    const removeBtn      = document.getElementById("remove-btn");
    const ocrProgress    = document.getElementById("ocr-progress");
    const progressStatus = document.getElementById("progress-status");
    const progressPct    = document.getElementById("progress-pct");
    const progressFill   = document.getElementById("progress-fill");

    const formSection    = document.getElementById("form-section");
    const resultsSection = document.getElementById("results-section");
    const resultsIcon    = document.getElementById("results-icon");
    const overallBadge   = document.getElementById("overall-badge");
    const ringFill       = document.getElementById("ring-fill");
    const overallScore   = document.getElementById("overall-score");
    const overallLabel   = document.getElementById("overall-label");
    const overallStatus  = document.getElementById("overall-status");
    const fieldResults   = document.getElementById("field-results");
    const extractedText  = document.getElementById("extracted-text");
    const resetBtn       = document.getElementById("reset-btn");

    // ---- Constants ----
    const CIRCUMFERENCE = 2 * Math.PI * 52;
    const fuzz = window.fuzzball;

    const STATUS_META = {
        verified: { icon: "\u2705", label: "Verified",      color: "var(--success)" },
        partial:  { icon: "\u26A0\uFE0F", label: "Partial Match", color: "var(--warning)" },
        mismatch: { icon: "\u274C", label: "Mismatch",      color: "var(--danger)"  },
        skipped:  { icon: "\u23ED\uFE0F", label: "Skipped",       color: "var(--text-muted)" },
    };

    const FIELD_LABELS = { name: "Name", dob: "DOB", phone: "Phone", address: "Address" };

    // ---- Tesseract worker (lazy init) ----
    let workerReady = false;
    let worker = null;

    async function getWorker() {
        if (worker && workerReady) return worker;
        worker = await Tesseract.createWorker("eng", 1, {
            logger: (m) => {
                if (m.status === "recognizing text") {
                    const pct = Math.round((m.progress || 0) * 100);
                    progressStatus.textContent = "Recognising text...";
                    progressPct.textContent = pct + "%";
                    progressFill.style.width = pct + "%";
                } else if (m.status) {
                    progressStatus.textContent = m.status.charAt(0).toUpperCase() + m.status.slice(1) + "...";
                }
            },
        });
        workerReady = true;
        return worker;
    }

    // ---- File upload ----
    uploadZone.addEventListener("click", () => fileInput.click());
    uploadZone.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); }
    });
    fileInput.addEventListener("change", () => { if (fileInput.files.length) showPreview(fileInput.files[0]); });

    ["dragenter", "dragover"].forEach((evt) =>
        uploadZone.addEventListener(evt, (e) => { e.preventDefault(); uploadZone.classList.add("drag-over"); })
    );
    ["dragleave", "drop"].forEach((evt) =>
        uploadZone.addEventListener(evt, () => uploadZone.classList.remove("drag-over"))
    );
    uploadZone.addEventListener("drop", (e) => {
        e.preventDefault();
        const file = e.dataTransfer.files[0];
        if (file && file.type.startsWith("image/")) {
            const dt = new DataTransfer();
            dt.items.add(file);
            fileInput.files = dt.files;
            showPreview(file);
        }
    });

    removeBtn.addEventListener("click", (e) => { e.stopPropagation(); fileInput.value = ""; hidePreview(); });

    function showPreview(file) {
        const reader = new FileReader();
        reader.onload = (e) => {
            previewImg.src = e.target.result;
            uploadContent.classList.add("hidden");
            uploadPreview.classList.remove("hidden");
        };
        reader.readAsDataURL(file);
    }
    function hidePreview() {
        uploadContent.classList.remove("hidden");
        uploadPreview.classList.add("hidden");
        previewImg.src = "";
    }

    // ---- Image preprocessing (canvas-based) ----
    function preprocessImage(file) {
        return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
                const canvas = document.createElement("canvas");
                let w = img.width, h = img.height;

                // Upscale small images
                if (Math.max(w, h) < 1200) {
                    const scale = 1200 / Math.max(w, h);
                    w = Math.round(w * scale);
                    h = Math.round(h * scale);
                }
                canvas.width = w;
                canvas.height = h;

                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, w, h);

                // Convert to grayscale with contrast boost
                const imageData = ctx.getImageData(0, 0, w, h);
                const data = imageData.data;
                for (let i = 0; i < data.length; i += 4) {
                    // Luminance
                    let gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
                    // Simple contrast stretch
                    gray = Math.min(255, Math.max(0, (gray - 80) * 1.5 + 80));
                    data[i] = data[i + 1] = data[i + 2] = gray;
                }
                ctx.putImageData(imageData, 0, 0);

                canvas.toBlob((blob) => resolve(blob), "image/png");
            };
            img.src = URL.createObjectURL(file);
        });
    }

    // ---- OCR ----
    async function runOCR(file) {
        ocrProgress.classList.remove("hidden");
        progressFill.style.width = "0%";
        progressPct.textContent = "0%";
        progressStatus.textContent = "Preparing image...";

        // Preprocess
        const processed = await preprocessImage(file);
        progressStatus.textContent = "Loading OCR engine...";
        progressFill.style.width = "10%";

        const w = await getWorker();

        // Run OCR on both original and preprocessed for best results
        progressStatus.textContent = "Analysing document (pass 1/2)...";
        const result1 = await w.recognize(file);

        progressStatus.textContent = "Analysing document (pass 2/2)...";
        const result2 = await w.recognize(processed);

        const text1 = result1.data.text || "";
        const text2 = result2.data.text || "";

        // Merge both results
        const merged = text1 + " ||| " + text2;

        progressFill.style.width = "100%";
        progressPct.textContent = "100%";
        progressStatus.textContent = "Done!";

        return { merged, best: text1.length >= text2.length ? text1 : text2 };
    }

    // ---- Matching logic ----
    function normalise(text) {
        return text.toLowerCase().trim().replace(/[^a-z0-9\s/\-.]/g, "").replace(/\s+/g, " ");
    }

    function matchField(query, docText) {
        if (!query || !query.trim()) return { score: 0, status: "skipped" };

        const q = normalise(query);
        const doc = normalise(docText);

        if (doc.includes(q)) return { score: 100, status: "verified" };

        // Token-level
        const tokens = q.split(/\s+/);
        const tokenScores = tokens.map((t) => fuzz.partial_ratio(t, doc));
        const tokenAvg = Math.round(tokenScores.reduce((a, b) => a + b, 0) / tokenScores.length);

        const partial  = fuzz.partial_ratio(q, doc);
        const tokenSet = fuzz.token_set_ratio(q, doc);

        const score = Math.max(partial, tokenSet, tokenAvg);
        const status = score >= 85 ? "verified" : score >= 60 ? "partial" : "mismatch";
        return { score, status };
    }

    function matchDate(query, docText) {
        if (!query || !query.trim()) return { score: 0, status: "skipped" };
        const qDigits = query.replace(/[^0-9]/g, "");
        const docDigits = docText.replace(/[^0-9]/g, "");
        if (qDigits && docDigits.includes(qDigits)) return { score: 100, status: "verified" };
        return matchField(query, docText);
    }

    function matchPhone(query, docText) {
        if (!query || !query.trim()) return { score: 0, status: "skipped" };
        const qDigits = query.replace(/[^0-9]/g, "");
        const docDigits = docText.replace(/[^0-9]/g, "");
        if (qDigits && docDigits.includes(qDigits)) return { score: 100, status: "verified" };
        return matchField(qDigits, docDigits);
    }

    // ---- Form submit ----
    form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!fileInput.files.length) { shakeElement(uploadZone); return; }

        setLoading(true);

        try {
            const { merged, best } = await runOCR(fileInput.files[0]);
            const name    = document.getElementById("name").value;
            const dob     = document.getElementById("dob").value;
            const phone   = document.getElementById("phone").value;
            const address = document.getElementById("address").value;

            const fields = {
                name:    matchField(name, merged),
                dob:     matchDate(dob, merged),
                phone:   matchPhone(phone, merged),
                address: matchField(address, merged),
            };

            const scored = Object.values(fields).filter((f) => f.status !== "skipped");
            const overall_score = scored.length
                ? Math.round(scored.reduce((s, f) => s + f.score, 0) / scored.length)
                : 0;
            const overall_status = overall_score >= 85 ? "verified" : overall_score >= 60 ? "partial" : "mismatch";

            renderResults({ fields, overall_score, overall_status, extracted_text: best.substring(0, 500) });
        } catch (err) {
            console.error(err);
            alert("Error during OCR: " + err.message);
        } finally {
            setLoading(false);
            ocrProgress.classList.add("hidden");
        }
    });

    function setLoading(on) {
        submitBtn.disabled = on;
        btnText.classList.toggle("hidden", on);
        btnLoader.classList.toggle("hidden", !on);
    }

    // ---- Render results ----
    function renderResults(data) {
        resultsSection.classList.remove("hidden");
        resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });

        const score  = data.overall_score || 0;
        const status = data.overall_status || "mismatch";
        const meta   = STATUS_META[status] || STATUS_META.mismatch;

        overallBadge.className = "overall-badge status-" + status;
        overallStatus.textContent = meta.label;
        resultsIcon.textContent = meta.icon;

        const offset = CIRCUMFERENCE - (CIRCUMFERENCE * score) / 100;
        ringFill.style.strokeDashoffset = CIRCUMFERENCE;
        requestAnimationFrame(() => { ringFill.style.strokeDashoffset = offset; });

        animateCounter(overallScore, score);

        fieldResults.innerHTML = "";
        for (const [key, val] of Object.entries(data.fields)) {
            fieldResults.appendChild(buildFieldRow(key, val));
        }
        requestAnimationFrame(() => {
            document.querySelectorAll(".field-bar[data-target]").forEach((bar) => {
                bar.style.width = bar.dataset.target + "%";
            });
        });

        extractedText.textContent = data.extracted_text || "(none)";
    }

    function buildFieldRow(key, val) {
        const status = val.status || "skipped";
        const score  = val.score || 0;
        const meta   = STATUS_META[status] || STATUS_META.skipped;
        const row = document.createElement("div");
        row.className = "field-row status-" + status;
        row.innerHTML = `
            <span class="field-status-icon">${meta.icon}</span>
            <span class="field-name">${FIELD_LABELS[key] || key}</span>
            <div class="field-bar-wrapper"><div class="field-bar" data-target="${score}"></div></div>
            <span class="field-score">${score}%</span>
        `;
        return row;
    }

    function animateCounter(el, target) {
        let current = 0;
        const step = Math.max(1, Math.round(target / 40));
        const timer = setInterval(() => {
            current = Math.min(current + step, target);
            el.textContent = current + "%";
            if (current >= target) clearInterval(timer);
        }, 25);
    }

    // ---- Reset ----
    resetBtn.addEventListener("click", () => {
        resultsSection.classList.add("hidden");
        form.reset();
        hidePreview();
        formSection.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    // ---- Utility ----
    function shakeElement(el) {
        el.style.animation = "none";
        el.offsetHeight;
        el.style.animation = "shake 0.4s ease";
        el.addEventListener("animationend", () => { el.style.animation = ""; }, { once: true });
    }

    const style = document.createElement("style");
    style.textContent = `@keyframes shake {
        0%, 100% { transform: translateX(0); }
        20% { transform: translateX(-8px); }
        40% { transform: translateX(8px); }
        60% { transform: translateX(-5px); }
        80% { transform: translateX(5px); }
    }`;
    document.head.appendChild(style);
})();
