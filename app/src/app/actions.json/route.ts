import { ACTION_HEADERS } from "@/lib/blink";

/** Solana Actions discovery: a shared /cover link unfurls as a Blink in wallets and on X. */
export function GET() {
  return Response.json(
    {
      rules: [
        { pathPattern: "/cover", apiPath: "/api/actions/cover" },
        { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
      ],
    },
    { headers: ACTION_HEADERS },
  );
}

export function OPTIONS() {
  return new Response(null, { headers: ACTION_HEADERS });
}
