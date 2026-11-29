const handlers: ((request: Request) => Response | Promise<Response>)[] = [];
const serve = Deno.serve;
Object.assign(Deno, {
  serve(handler: (typeof handlers)[number]) {
    handlers.push(handler);
  },
});
await import(Deno.env.get("CONTRACT_TEST_FUNCTION") || "../supabase/functions/contract-access/index.ts");
await import("../supabase/functions/ownership-qr/index.ts");
serve(
  {
    hostname: "127.0.0.1",
    port: 0,
    onListen: ({ port }) => console.log("READY " + port),
  },
  (r) => handlers[new URL(r.url).pathname.endsWith("/ownership-qr") ? 1 : 0](r),
);
