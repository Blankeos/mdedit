import { apply, serve } from "@photonjs/hono"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import { privateEnv } from "@/env.private"
import { appRouter } from "./_app"
import { fetchMarkdownFromLink, linkError } from "./fetch-url"
import { ApiError, type ApiErrorResponse } from "./lib/error"

const app = new Hono()

// Health checks
app.get("/up", async (c) => {
  return c.newResponse("🟢 UP", { status: 200 })
})

// Open a markdown/text link into the editor. Only public hosts, text files, size-capped.
app.get("/api/fetch", async (c) => {
  const url = c.req.query("url") ?? ""
  if (!url.trim()) throw ApiError.BadRequest("Paste a link first.")
  try {
    const result = await fetchMarkdownFromLink(url)
    return c.json(result)
  } catch (failure) {
    throw linkError(failure)
  }
})

// For the Backend APIs
app.route("/api", appRouter)

// Vike
apply(app)

// Standard Errors
app.onError((error, c) => {
  // 1. Parse into a standard shape.
  const {
    status = 500,
    message = "Internal Server Error",
    cause,
  } = error instanceof HTTPException
    ? error
    : { status: 500, message: "Internal Server Error", cause: error }

  // 2. Create a standard error response shape.
  const errorResponse = {
    error: {
      message,
      code: status,
      cause: privateEnv.NODE_ENV === "production" ? undefined : cause,
      stack: privateEnv.NODE_ENV === "production" ? undefined : error.stack,
    },
  } as ApiErrorResponse

  // 3. Log and return for debugging and frontend displaying.
  const log = {
    ...errorResponse,
    endpoint: c.req.path,
    method: c.req.method,
  }

  console.error(log)

  // Sentry or any monitoring service capture
  // Sentry.captureException(error);

  return c.json(errorResponse, status)
})

export default serve(app, { port: privateEnv.PORT })
