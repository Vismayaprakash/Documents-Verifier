/**
 * Document Matcher — Client-side logic
 * Handles form submission, drag-and-drop, and result rendering.
 */

(function () {
    "use strict";

    const form        = document.getElementById("match-form");
    const submitBtn   = document.getElementById("submit-btn");
    const btnText     = submitBtn.querySelector(".btn-text");
    const btnLoader   = document.getElementById("btn-loader");
    
    const zones = [
        {
            zone: document.getElementById("upload-zone-front"),
            input: document.getElementById("document_front"),
            content: document.getElementById("upload-content-front"),
            preview: document.getElementById("upload-preview-front"),
            img: document.getElementById("preview-img-front"),
            remove: document.getElementById("remove-btn-front"),
            required: true
        },
        {
            zone: document.getElementById("upload-zone-back"),
            input: document.getElementById("document_back"),
            content: document.getElementById("upload-content-back"),
            preview: document.getElementById("upload-preview-back"),
            img: document.getElementById("preview-img-back"),
            remove: document.getElementById("remove-btn-back"),
            required: false
        }
    ];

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
    const CIRCUMFERENCE = 2 * Math.PI * 52; // r=52 in SVG

    const STATUS_META = {
        verified: { icon: "✅", label: "Verified",       color: "var(--success)" },
        partial:  { icon: "⚠️", label: "Partial Match",  color: "var(--warning)" },
        mismatch: { icon: "❌", label: "Mismatch",       color: "var(--danger)"  },
        skipped:  { icon: "⏭️", label: "Skipped",        color: "var(--text-muted)" },
    };

    const FIELD_LABELS = {
        name:    "Name",
        dob:     "DOB",
        phone:   "Phone",
        address: "Address",
    };

    // ---- File upload handling ----
    zones.forEach(({ zone, input, content, preview, img, remove }) => {
        zone.addEventListener("click", () => input.click());
        zone.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); }
        });

        input.addEventListener("change", () => {
            if (input.files.length) showPreview(input.files[0], content, preview, img);
        });

        // Drag & drop
        ["dragenter", "dragover"].forEach((evt) =>
            zone.addEventListener(evt, (e) => { e.preventDefault(); zone.classList.add("drag-over"); })
        );
        ["dragleave", "drop"].forEach((evt) =>
            zone.addEventListener(evt, () => zone.classList.remove("drag-over"))
        );
        zone.addEventListener("drop", (e) => {
            e.preventDefault();
            const file = e.dataTransfer.files[0];
            if (file && file.type.startsWith("image/")) {
                const dt = new DataTransfer();
                dt.items.add(file);
                input.files = dt.files;
                showPreview(file, content, preview, img);
            }
        });

        remove.addEventListener("click", (e) => {
            e.stopPropagation();
            input.value = "";
            hidePreview(content, preview, img);
        });
    });

    function showPreview(file, contentEl, previewEl, imgEl) {
        const reader = new FileReader();
        reader.onload = (e) => {
            imgEl.src = e.target.result;
            contentEl.classList.add("hidden");
            previewEl.classList.remove("hidden");
        };
        reader.readAsDataURL(file);
    }

    function hidePreview(contentEl, previewEl, imgEl) {
        contentEl.classList.remove("hidden");
        previewEl.classList.add("hidden");
        imgEl.src = "";
    }

    // ---- Form submit ----
    form.addEventListener("submit", async (e) => {
        e.preventDefault();

        const frontZone = zones[0];
        if (!frontZone.input.files.length) {
            shakeElement(frontZone.zone);
            return;
        }

        setLoading(true);

        const formData = new FormData(form);

        // Allow up to 5 minutes — multi-pass OCR can be slow on first run
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5 * 60 * 1000);

        try {
            const res = await fetch("/api/match", {
                method: "POST",
                body: formData,
                signal: controller.signal,
            });
            clearTimeout(timeout);
            if (!res.ok) {
                const err = await res.json().catch(() => ({ error: "Server error" }));
                throw new Error(err.error || `HTTP ${res.status}`);
            }
            const data = await res.json();
            renderResults(data);
        } catch (err) {
            clearTimeout(timeout);
            if (err.name === "AbortError") {
                alert("The request timed out. The OCR processing is taking too long. Please try with a smaller or clearer image.");
            } else if (err.message === "Failed to fetch") {
                alert("Cannot connect to the server. Make sure the server is running (py -m uvicorn main:app --reload)");
            } else {
                alert("Error: " + err.message);
            }
        } finally {
            setLoading(false);
        }
    });

    function setLoading(on) {
        submitBtn.disabled = on;
        btnText.classList.toggle("hidden", on);
        btnLoader.classList.toggle("hidden", !on);
    }

    // ---- Render results ----
    function renderResults(data) {
        // Show section
        resultsSection.classList.remove("hidden");
        resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });

        // Overall
        const score  = data.overall_score || 0;
        const status = data.overall_status || "mismatch";
        const meta   = STATUS_META[status] || STATUS_META.mismatch;

        overallBadge.className = "overall-badge status-" + status;
        overallStatus.textContent = meta.label;
        resultsIcon.textContent = meta.icon;

        // Animate ring
        const offset = CIRCUMFERENCE - (CIRCUMFERENCE * score) / 100;
        ringFill.style.strokeDashoffset = CIRCUMFERENCE; // reset
        requestAnimationFrame(() => {
            ringFill.style.strokeDashoffset = offset;
        });

        // Animate score counter
        animateCounter(overallScore, score);

        // Fields
        fieldResults.innerHTML = "";
        for (const [key, val] of Object.entries(data.fields)) {
            fieldResults.appendChild(buildFieldRow(key, val));
        }

        // Animate bars after a tick
        requestAnimationFrame(() => {
            document.querySelectorAll(".field-bar[data-target]").forEach((bar) => {
                bar.style.width = bar.dataset.target + "%";
            });
        });

        // Extracted text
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
            <div class="field-bar-wrapper">
                <div class="field-bar" data-target="${score}"></div>
            </div>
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
        zones.forEach(({ content, preview, img }) => hidePreview(content, preview, img));
        formSection.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    // ---- Utility ----
    function shakeElement(el) {
        el.style.animation = "none";
        el.offsetHeight; // reflow
        el.style.animation = "shake 0.4s ease";
        el.addEventListener("animationend", () => { el.style.animation = ""; }, { once: true });
    }

    // Inject shake keyframes
    const style = document.createElement("style");
    style.textContent = `
        @keyframes shake {
            0%, 100% { transform: translateX(0); }
            20%      { transform: translateX(-8px); }
            40%      { transform: translateX(8px); }
            60%      { transform: translateX(-5px); }
            80%      { transform: translateX(5px); }
        }
    `;
    document.head.appendChild(style);
})();
