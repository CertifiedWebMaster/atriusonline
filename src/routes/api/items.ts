import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";

// Static list — items/ folders in the original export are empty.
// Drop image files into public/items/<category>/ and add filenames here.
const ITEMS: Record<string, string[]> = {
  heads: [],
  bodies: [],
  hats: [],
  glasses: [],
};

export const Route = createFileRoute("/api/items")({
  server: {
    handlers: {
      GET: () =>
        new Response(JSON.stringify(ITEMS), {
          headers: { "Content-Type": "application/json", "Cache-Control": "no-cache" },
        }),
    },
  },
});
