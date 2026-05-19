# PDF Chess FEN Extractor

A local web app for bulk-extracting chess positions from chessboard diagrams and images inside PDF files.

## Run

```powershell
npm start
```

On Windows, you can also run:

```powershell
.\start-app.ps1
```

Open `http://localhost:4173`, upload one or more PDFs, enter an OpenAI API key, and click **Analyze PDFs**.

The app sends each PDF as a PDF file input to the OpenAI Responses API. The model receives both extracted PDF text and rendered page images, which helps it read chessboard diagrams. Output can be copied as a plain FEN list or downloaded as CSV/JSON.

## Notes

- The default model is `gpt-5.1`; you can change it in the app.
- PDFs should be under the API file input limit, currently 50 MB per file.
- When a diagram does not state side to move, castling, en passant, or move counters, the app asks the model to use standard placeholders.
