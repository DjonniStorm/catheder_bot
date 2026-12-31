import { Elysia } from "elysia";

const serveFile = async (relative: string): Promise<Response> => {
  const file = Bun.file(new URL(`../../../web/dist/${relative}`, import.meta.url));
  return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
};

export const staticRoutes = new Elysia()
  .get("/", () => serveFile("index.html"))
  .get("/assets/:name", ({ params, status }) =>
    /^[\w.-]+\.[\w]+$/u.test(params.name)
      ? serveFile(`assets/${params.name}`)
      : status(404, { error: "Файл не найден" }),
  );
