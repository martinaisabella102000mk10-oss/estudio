import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  // Initialize Gemini client lazy-evaluating the key
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.warn("ADVERTENCIA: GEMINI_API_KEY no está definida en las variables de entorno.");
  }

  const ai = new GoogleGenAI({
    apiKey: apiKey || "MOCK_KEY",
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      }
    }
  });

  // API Route: Generate Quiz (Mode 1 - supports custom file processing)
  app.post("/api/quiz/generate", async (req, res) => {
    try {
      const { topic, file } = req.body;
      const inputProvided = (topic && topic.trim() !== "") || (file && file.data);
      if (!inputProvided) {
        return res.status(400).json({ error: "Debe proporcionar un tema o cargar un archivo válido (foto/documento)." });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: "Clave de API de Gemini no configurada. Por favor, agregue GEMINI_API_KEY en Configuración > Secretos."
        });
      }

      let contents: any[] = [];
      if (file && file.data && file.mimeType) {
        contents.push({
          inlineData: {
            mimeType: file.mimeType,
            data: file.data
          }
        });
      }

      const prompt = topic && topic.trim() !== ""
        ? `Genera un cuestionario interactivo de 3 preguntas de opción múltiple de alta calidad técnica y pedagógica basadas en el tema o archivo adjunto provisto. Instrucciones de usuario: "${topic}". Asegúrate de abarcar diferentes subconceptos importantes descritos. Las opciones deben ser variadas de la A a la D y la respuesta correcta debe ser lógicamente rigurosa.`
        : `Genera un cuestionario interactivo de 3 preguntas de opción múltiple de alta calidad técnica y pedagógica basadas exclusivamente en la información contenida en el archivo adjunto provisto. Asegúrate de abarcar diferentes subconceptos importantes descritos. Las opciones deben ser variadas de la A a la D y la respuesta correcta debe ser lógicamente rigurosa.`;

      contents.push(prompt);

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: contents,
        config: {
          systemInstruction: "Eres el motor educativo de una aplicación de estudio inteligente de opción múltiple. Tu objetivo es generar preguntas basadas en el tema o archivo de texto/imagen que proporcione el usuario. Siempre respondes en formato JSON con la clave 'modo' igual a 'generacion' y el arreglo 'quiz' que contiene objetos de preguntas.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              modo: { type: Type.STRING, description: "Debe ser exactamente 'generacion'" },
              quiz: {
                type: Type.ARRAY,
                description: "Lista de 3 preguntas de opción múltiple basadas en el tema.",
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.INTEGER, description: "Identificador único incremental começando en 1" },
                    pregunta: { type: Type.STRING, description: "La pregunta clara, directa y auto-contenida." },
                    opciones: {
                      type: Type.OBJECT,
                      properties: {
                        A: { type: Type.STRING, description: "Opción A" },
                        B: { type: Type.STRING, description: "Opción B" },
                        C: { type: Type.STRING, description: "Opción C" },
                        D: { type: Type.STRING, description: "Opción D" }
                      },
                      required: ["A", "B", "C", "D"]
                    },
                    respuesta_correcta: { type: Type.STRING, description: "La letra de la opción correcta (debe ser exactamente 'A', 'B', 'C' o 'D')" }
                  },
                  required: ["id", "pregunta", "opciones", "respuesta_correcta"]
                }
              }
            },
            required: ["modo", "quiz"]
          }
        }
      });

      const responseText = response.text;
      if (!responseText) {
        throw new Error("No se pudo obtener texto de respuesta del módelo Gemini.");
      }

      const quizData = JSON.parse(responseText.trim());
      res.json(quizData);
    } catch (error: any) {
      console.error("Error al generar cuestionario:", error);
      res.status(500).json({ error: error?.message || "Ocurrió un error inesperado al generar el examen." });
    }
  });

  // API Route: Evaluate Answer (Mode 2)
  app.post("/api/quiz/evaluate", async (req, res) => {
    try {
      const { id_pregunta, pregunta, opciones, respuesta_correcta, respuesta_usuario, contexto } = req.body;

      if (!id_pregunta || !pregunta || !opciones || !respuesta_correcta || !respuesta_usuario) {
        return res.status(400).json({ error: "Faltan parámetros obligatorios para evaluar la respuesta." });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: "Clave de API de Gemini no configurada. Por favor, agregue GEMINI_API_KEY en Configuración > Secretos."
        });
      }

      const prompt = `Evalúa la respuesta del estudiante.
Tema/Contexto original del estudio: "${contexto || "General"}"
Pregunta ID ${id_pregunta}: "${pregunta}"
Opciones disponibles:
- A: ${opciones.A}
- B: ${opciones.B}
- C: ${opciones.C}
- D: ${opciones.D}

Respuesta correcta oficial: "${respuesta_correcta}"
Respuesta ingresada por el estudiante: "${respuesta_usuario}"

Verifica si la respuesta del estudiante coincide con la opción correcta. Si es correcta, felicítalo y dale una breve explicación de refuerzo.
Si es incorrecta o si el estudiante indica "no entiendo", actúa de manera sumamente empática y pedagógica. Explica el concepto de fondo utilizando una analogía cotidiana, clara y comprensible. Señala de forma amigable por qué la opción elegida por el estudiante no es la correcta, y enseña paso a paso por qué la respuesta verdadera es la correcta.`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
        config: {
          systemInstruction: "Eres el motor educativo de una aplicación de estudio inteligente de opción múltiple. Tu objetivo es evaluar las respuestas de los estudiantes y proporcionar explicaciones pedagógicas profundas, amables y claras utilizando analogías del día a día si fallan o si no entienden.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              modo: { type: Type.STRING, description: "Debe ser exactamente 'evaluacion'" },
              id_pregunta: { type: Type.INTEGER, description: "ID de la pregunta calificada." },
              es_correcta: { type: Type.BOOLEAN, description: "Verdadero si la respuesta_usuario coincide exactamente con respuesta_correcta" },
              respuesta_correcta: { type: Type.STRING, description: "La letra de la opción correcta de la pregunta (A, B, C o D)" },
              explicacion: { type: Type.STRING, description: "Explicación lógica profunda, pedagógica, empática y basada en analogías cotidianas accesibles." }
            },
            required: ["modo", "id_pregunta", "es_correcta", "respuesta_correcta", "explicacion"]
          }
        }
      });

      const responseText = response.text;
      if (!responseText) {
        throw new Error("No se pudo obtener texto de respuesta de evaluación del módelo Gemini.");
      }

      const evaluationData = JSON.parse(responseText.trim());
      res.json(evaluationData);
    } catch (error: any) {
      console.error("Error al evaluar respuesta del cuestionario:", error);
      res.status(500).json({ error: error?.message || "Ocurrió un error inesperado al evaluar la respuesta." });
    }
  });

  // API Route: Generate Memorama Cards
  app.post("/api/games/memorama", async (req, res) => {
    try {
      const { topic, file } = req.body;
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: "Clave de API de Gemini no configurada."
        });
      }
      
      let contents: any[] = [];
      if (file && file.data && file.mimeType) {
        contents.push({
          inlineData: {
            mimeType: file.mimeType,
            data: file.data
          }
        });
      }

      const prompt = topic && topic.trim() !== ""
        ? `Basándote en el tema o archivo provisto ("${topic}"), genera exactamente 4 pares de conceptos y definiciones educativos sumamente memorables y concisos para un juego de Memorama (emparejamiento). Las definiciones deben resumir un concepto con precisión en máximo 12 palabras. El concepto asociado debe ser súper breve (frecuentemente 1 o 2 palabras, máximo 3).`
        : `Basándote en el archivo adjunto provisto, genera exactamente 4 pares de conceptos y definiciones educativos sumamente memorables y concisos para un juego de Memorama. Las definiciones deben resumir un concepto clave con precisión en máximo 12 palabras. El concepto asociado debe ser súper breve (frecuentemente 1 o 2 palabras, máximo 3).`;

      contents.push(prompt);

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: contents,
        config: {
          systemInstruction: "Eres el motor educativo de un juego de memorama de conceptos. Debes generar exactamente 4 pares de correspondencia única. Siempre respondes en formato JSON con la propiedad 'pairs' que contiene la lista de conceptos y definiciones.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              pairs: {
                type: Type.ARRAY,
                description: "Lista de exactamente 4 pares de correspondencia para el memorama.",
                items: {
                  type: Type.OBJECT,
                  properties: {
                    concept: { type: Type.STRING, description: "El término o concepto clave ultra conciso (ej. Estoma, Mitocondria)" },
                    definition: { type: Type.STRING, description: "La explicación o pista educativa ultra resumida, máximo 12 palabras." }
                  },
                  required: ["concept", "definition"]
                }
              }
            },
            required: ["pairs"]
          }
        }
      });

      const responseText = response.text;
      if (!responseText) {
        throw new Error("No se pudo obtener la respuesta para Memorama.");
      }
      res.json(JSON.parse(responseText.trim()));
    } catch (error: any) {
      console.error("Error al generar memorama:", error);
      res.status(500).json({ error: error?.message || "Error al estructurar el juego de memorama." });
    }
  });

  // API Route: Generate Blitz (True / False assertions)
  app.post("/api/games/blitz", async (req, res) => {
    try {
      const { topic, file } = req.body;
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          error: "Clave de API de Gemini no configurada."
        });
      }
      
      let contents: any[] = [];
      if (file && file.data && file.mimeType) {
        contents.push({
          inlineData: {
            mimeType: file.mimeType,
            data: file.data
          }
        });
      }

      const prompt = topic && topic.trim() !== ""
        ? `Basándote en el tema o archivo provisto ("${topic}"), genera exactamente 6 afirmaciones (declaraciones de verdadero o falso) rápidas, entretenidas e interesantes sobre el tema. Algunas afirmaciones deben ser verdaderas y otras deben ser ingeniosamente falsas (pero pedagógicamente instructivas si se explica por qué). Ofrece una explicación amable y divertida de 1 oración de por qué es verdadero o falso.`
        : `Basándote en el archivo adjunto provisto, genera exactamente 6 afirmaciones (declaraciones de verdadero o falso) rápidas, entretenidas e interesantes sobre el contenido. Algunas afirmaciones deben ser verdaderas y otras falsas (ingeniosas pero amables). Ofrece una explicación amigable de 1 oración de por qué es verdadero o falso.`;

      contents.push(prompt);

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: contents,
        config: {
          systemInstruction: "Eres un mentor socrático lúdico y divertido. Generas preguntas rápidas de verdadero/falso dinámicas sobre estudios. Respondes exclusivamente en formato JSON.",
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              statements: {
                type: Type.ARRAY,
                description: "Afirmaciones de verdadero o falso.",
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.INTEGER },
                    texto: { type: Type.STRING, description: "La afirmación directa lista para responder Verdadero o Falso." },
                    es_verdadero: { type: Type.BOOLEAN, description: "True si la afirmación es verdadera, False en caso contrario." },
                    explicacion: { type: Type.STRING, description: "Declaración divertida e ingeniosa de una sola línea que explica el fondo lúdicamente." }
                  },
                  required: ["id", "texto", "es_verdadero", "explicacion"]
                }
              }
            },
            required: ["statements"]
          }
        }
      });

      const responseText = response.text;
      if (!responseText) {
        throw new Error("No se pudo obtener la respuesta para Blitz.");
      }
      res.json(JSON.parse(responseText.trim()));
    } catch (error: any) {
      console.error("Error al generar Blitz:", error);
      res.status(500).json({ error: error?.message || "Error al crear el Desafío Blitz." });
    }
  });

  // Serve static assets in production, or mount Vite Dev Middleware in development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Servidor] Motor de Estudio Inteligente iniciado en http://localhost:${PORT}`);
  });
}

startServer();
