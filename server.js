const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PORT = Number(process.env.PORT || 4173);
const ROOT = __dirname;
const MAX_BODY_BYTES = 55 * 1024 * 1024;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Request is larger than 55 MB. Try one smaller PDF at a time."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function extractOutputText(response) {
  if (typeof response.output_text === "string") {
    return response.output_text;
  }

  const parts = [];
  for (const item of response.output || []) {
    for (const content of item.content || []) {
      if (content.type === "output_text" && content.text) {
        parts.push(content.text);
      }
    }
  }
  return parts.join("\n");
}

function parseJsonOutput(text) {
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error("The model returned text instead of JSON.");
    }
    return JSON.parse(match[0]);
  }
}

function buildPrompt(options) {
  const activeColorFallback = options.activeColorFallback || "w";
  const orientationFallback = options.orientationFallback || "white-bottom";

  return [
    "You extract chess positions from PDFs.",
    "Find every chessboard diagram or chessboard photo visible in the supplied PDF, in reading order.",
    "For each board, output a legal FEN with all six fields: piece placement, active color, castling, en passant, halfmove clock, and fullmove number.",
    `If the active color is not stated, use ${activeColorFallback}.`,
    "If castling rights are not explicitly inferable, use '-'. If en passant is not explicitly inferable, use '-'.",
    "If halfmove or fullmove counters are not explicitly inferable, use '0 1'.",
    `If board orientation is ambiguous, assume ${orientationFallback === "black-bottom" ? "Black is at the bottom" : "White is at the bottom"}.`,
    "Use surrounding captions, move numbers, labels, and coordinates when they help.",
    "Do not include non-chess checkerboards or decorative grids.",
    "Return only JSON matching the requested schema."
  ].join("\n");
}

function buildSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      fileName: { type: "string" },
      boards: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            boardNumber: { type: "integer" },
            page: { type: ["integer", "null"] },
            fen: { type: "string" },
            confidence: { type: "string", enum: ["high", "medium", "low"] },
            orientation: { type: "string" },
            evidence: { type: "string" },
            warnings: { type: "array", items: { type: "string" } }
          },
          required: ["boardNumber", "page", "fen", "confidence", "orientation", "evidence", "warnings"]
        }
      }
    },
    required: ["fileName", "boards"]
  };
}

async function analyzePdf({ apiKey, model, fileName, fileData, options }) {
  const payload = {
    model,
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_file",
            filename: fileName,
            file_data: fileData
          },
          {
            type: "input_text",
            text: buildPrompt(options)
          }
        ]
      }
    ],
    text: {
      format: {
        type: "json_schema",
        name: "fen_extraction",
        strict: false,
        schema: buildSchema()
      }
    },
    store: false
  };

  if (/^gpt-5/i.test(model)) {
    payload.reasoning = { effort: "none" };
  }

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  const bodyText = await response.text();
  let body;
  try {
    body = JSON.parse(bodyText);
  } catch {
    body = { raw: bodyText };
  }

  if (!response.ok) {
    const message = body?.error?.message || bodyText || `OpenAI request failed with ${response.status}`;
    throw new Error(message);
  }

  const outputText = extractOutputText(body);
  const parsed = parseJsonOutput(outputText);
  return {
    fileName,
    boards: Array.isArray(parsed.boards) ? parsed.boards : [],
    usage: body.usage || null
  };
}

async function handleAnalyze(req, res) {
  try {
    const raw = await readRequestBody(req);
    const body = JSON.parse(raw || "{}");
    const { apiKey, model, fileName, fileData, options = {} } = body;

    if (!apiKey || typeof apiKey !== "string") {
      sendJson(res, 400, { error: "Enter an OpenAI API key first." });
      return;
    }
    if (!model || typeof model !== "string") {
      sendJson(res, 400, { error: "Choose a model." });
      return;
    }
    if (!fileName || !fileData || !fileData.startsWith("data:application/pdf;base64,")) {
      sendJson(res, 400, { error: "Upload a valid PDF file." });
      return;
    }

    const result = await analyzePdf({ apiKey, model, fileName, fileData, options });
    sendJson(res, 200, result);
  } catch (error) {
    sendJson(res, 500, { error: error.message || "Analysis failed." });
  }
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const requested = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const filePath = path.normalize(path.join(ROOT, requested));

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const contentType = mimeTypes[path.extname(filePath)] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": contentType });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/api/analyze") {
    handleAnalyze(req, res);
    return;
  }

  if (req.method === "GET") {
    serveStatic(req, res);
    return;
  }

  res.writeHead(405);
  res.end("Method not allowed");
});

server.listen(PORT, () => {
  console.log(`PDF Chess FEN Extractor running at http://localhost:${PORT}`);
});
