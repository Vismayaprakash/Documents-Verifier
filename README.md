# Document Matcher - Identity Verification App

A lightweight, local, privacy-first web application that extracts text from ID cards using Optical Character Recognition (OCR) and performs advanced fuzzy matching against user-provided details (Name, DOB, Phone, Address) to verify identity.

## 🚀 Key Features

*   **Dual Image Uploads:** Dedicated drag-and-drop zones for uploading both the Front and Back images of an ID document simultaneously.
*   **Smart Auto-Rotation:** Automatically detects if an ID card is scanned upside-down or sideways. It natively fixes the rotation by testing angles against a confidence-weighted OCR score before the final extraction.
*   **Advanced OCR Filtering:** Uses `OpenCV` with Adaptive Thresholding and CLAHE contrast enhancement to penetrate through holograms, watermarks, and plastic glare on physical ID cards.
*   **Strict Fuzzy Matching:** Employs the Levenshtein distance algorithm (`thefuzz`) for strict alphabet-to-alphabet sequence matching. This ensures high accuracy and prevents entirely different addresses from matching, while remaining tolerant of minor spelling typos.
*   **OCR Correction Layer:** Automatically corrects common OCR hallucinations for numbers (e.g., misreading the letter 'O' for '0', or 'l' for '1'). This ensures Dates of Birth and Phone Numbers don't fail due to noisy image artifacts.
*   **Beautiful UI/UX:** A modern, fully responsive frontend featuring a sleek dark mode, animated radial progress rings, and dynamic verification badges.

## 🛠️ Tech Stack

*   **Backend:** Python, FastAPI, Uvicorn
*   **Computer Vision & OCR:** EasyOCR, OpenCV, NumPy
*   **Text Processing:** TheFuzz, Python Regex (`re`)
*   **Frontend:** Vanilla HTML5, CSS3, JavaScript

## ⚙️ Installation & Setup

1.  **Clone the repository**
    ```bash
    git clone https://github.com/yourusername/document-matcher.git
    cd document-matcher
    ```

2.  **Install the requirements**
    Make sure you have Python installed, then run:
    ```bash
    pip install -r requirements.txt
    ```

3.  **Run the local server**
    ```bash
    python -m uvicorn main:app --reload
    ```
    *(If your system uses the python launcher, you may need to use `py -m uvicorn main:app --reload`)*

4.  **Open the App**
    Open your web browser and navigate to: `http://localhost:8000`

## 🧠 How the Matching Works

The system calculates match scores dynamically based on the field type:
*   **Name & Address:** Uses `partial_ratio` for a strict alphabet-to-alphabet sequential comparison to heavily penalize missing words or incorrect street names.
*   **DOB & Phone:** Routes through a custom OCR-cleaning pipeline before checking for exact numerical subset matches.
*   **Status Indicators:**
    *   `100%`: Flawless match.
    *   `85% - 99%`: Verified (Minor OCR typo or spacing difference).
    *   `60% - 84%`: Partial Match (Significant missing data or spelling differences).
    *   `< 60%`: Mismatch.
