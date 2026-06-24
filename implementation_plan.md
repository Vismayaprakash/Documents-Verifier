# Document Matcher Implementation Plan

This document outlines the plan to build a web application that takes user details (Name, DOB, Phone, Address) and an uploaded identity document (like an Aadhaar card), extracts text from the document, and verifies if the entered data matches the document.

## User Review Required

## User Review Required

> [!IMPORTANT]
> **Choosing an Extraction Method**: You asked about OCR accuracy and alternatives. Here is a breakdown of your options:
>
> **1. Local OCR (EasyOCR / Tesseract)**
> - **How it works:** Uses a library installed on your machine to recognize text character by character.
> - **Accuracy:** Good for clear, high-quality scans. **Struggles** with mobile phone photos, glare, blurry images, complex backgrounds, and the watermarks/security features common on ID cards like Aadhaar.
> - **Pros:** Free, runs entirely locally (good for privacy).
> - **Cons:** Lower accuracy, requires complex "fuzzy matching" logic to make sense of the jumbled text it returns.
> 
> **2. Multimodal LLM (e.g., Gemini API or OpenAI API) - *Recommended for Accuracy***
> - **How it works:** We send the image and the user's data to an AI model and ask it: "Does the provided data match the document in the image?"
> - **Accuracy:** Extremely high. It can read through glare, understand the layout of an ID card, and natively understand variations (e.g., "DOB: 01/01/90" vs "Date of Birth: 1 Jan 1990").
> - **Pros:** Best accuracy, requires very little custom parsing logic.
> - **Cons:** Requires an internet connection and an API key (which you would need to provide).
>
> **3. Specialized Cloud Document APIs (AWS Textract, Google Cloud Document AI)**
> - **How it works:** Specialized services trained specifically for ID cards.
> - **Accuracy:** High.
> - **Cons:** Requires cloud accounts and API keys.
>
> **How would you like to proceed?** 
> - **Option A:** Use local OCR (`EasyOCR`) - free and private, but less accurate on bad photos.
> - **Option B:** Use an LLM API (like Gemini) - highly accurate, but you'll need to provide an API key. 

## Proposed Changes

We will build this as a local web app with a beautiful, modern UI and a Python backend.

### Backend (FastAPI)

- We will use FastAPI to serve the application and handle file uploads.
- **Dependencies to install**: `fastapi`, `uvicorn`, `python-multipart`, `easyocr` (or `pytesseract`), `thefuzz` (for fuzzy string matching), `opencv-python` (for image processing).

#### [NEW] main.py
The main entry point for the FastAPI server. It will contain:
- Static file mounting for the frontend.
- A POST endpoint `/api/match` that accepts the form data and the uploaded image.
- Logic to run OCR on the image.
- Logic to parse the OCR results and compare them against the provided Name, DOB, Phone, and Address using fuzzy matching.
- Returns a JSON response with match percentages and a final verification status.

### Frontend (HTML/CSS/JS)

We will create a stunning, modern frontend with a glassmorphism design, smooth animations, and a premium dark mode aesthetic.

#### [NEW] static/index.html
The main user interface. It will feature:
- A clean, centered layout.
- A form to input Name, DOB, Phone Number, and Address.
- A drag-and-drop zone for uploading the document image.
- A results section that dynamically displays the matching scores with animated progress bars.

#### [NEW] static/style.css
The stylesheet. Will include:
- A dark, vibrant color palette (e.g., deep purples, blues, or sleek charcoal).
- Glassmorphism effects (backdrop-filter blur, semi-transparent backgrounds).
- Smooth hover transitions and micro-animations.
- Responsive design for mobile and desktop.

#### [NEW] static/script.js
The client-side logic to:
- Handle form submission and prevent default page reload.
- Show a loading spinner/animation while the backend processes the image.
- Send the data via `fetch` to the `/api/match` endpoint.
- Parse the response and animate the results onto the screen.

## Verification Plan

### Automated Tests
1. Start the FastAPI server using `uvicorn main:app --reload`.
2. Access the application in the browser at `http://localhost:8000`.

### Manual Verification
1. Open the UI, enter sample details (e.g., a test name, DOB).
2. Upload a sample image of an ID card (you can use a fake/sample ID from the internet for testing).
3. Submit the form and verify that the loading state appears.
4. Verify that the results accurately reflect whether the entered text was found in the uploaded document.
